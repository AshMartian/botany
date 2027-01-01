import { newShip, STARSHIP_STORAGE_KEY, type DurableShip } from '@/models/starship/ShipState';
import {
  WRECKS_STORAGE_KEY,
  emptyWrecks,
  ownedWrecks,
  planWreckRecovery,
  type PioneerWreck,
  type PioneerWrecks,
} from '@/models/starship/WreckInventory';
import { publishRecord } from '@/services/GameRecords';
import { useColonyStore } from './colonyStore';
import {
  publishColony,
  readColony,
  stageColony,
  type ColonyDraft,
  type OwnedColonyEdit,
} from '@/services/ColonySession';
import { notifyExperience, planExperience } from '@/services/Experience';
import { shovelModes, type ShovelMode } from '@/models/terrain/ShovelBrush';
import performanceService from '@/services/PerformanceService';
import {
  CONSTRUCTION_PAYMENTS_KEY,
  type ConstructionPayments,
} from '@/models/machines/ConstructionPayment';
// src/stores/inventoryStore.ts
import { equipment, gearId, type EquipmentSlot } from '@/models/inventory/Equipment';
import { SurveyScout } from '@/models/inventory/SurveyScout';
import { Tool } from '@/models/inventory/Tool';
import { defineStore } from 'pinia';
import { newProduction, type ProductionState } from '@/models/machines/Production';
import { packedClaimId } from '@/models/machines/Recovery';
import { planInventoryAddition } from '@/models/inventory/InventoryAddition';
import { IInventoryItem } from '@/models/inventory/InventoryItem';
import {
  gameSaves,
  inventorySchema,
  terrainSchema,
  type RecordTerrainChange,
} from '@/services/GameSaves';
import type { SaveObjectStore, SaveTransaction } from '@/services/saves';
import { afterCommit, withSharedMutation, type RoomOwner } from '@/services/shared/SharedActions';
import { v4 as generateUUID } from 'uuid';
import * as items from '@/models/inventory/items';
import {
  IndustrialPart,
  isIndustrialPart,
} from '@/models/inventory/items/components/IndustrialPart';
import {
  polarDepositAt,
  polarSurfaceAt,
  type PolarPoint,
  type PolarResource,
} from '@/models/terrain/PolarBiome';

export { planInventoryAddition };

// The worker holds a world-wide command lock, including external persistence
// and any compensating transaction. Production and polar deposits are shared.
// A child must present the original live capability, even if Pinia has
// wrapped its receiver in another proxy. Retained closures cannot reenter.
const liveCommands = new WeakSet<InventoryCommand>();
export interface InventoryCommand {
  readonly room?: RoomOwner;
  colony: Pick<ReturnType<typeof useColonyStore>, 'data'>;
  client: ReturnType<typeof gameSaves>;
  editColony: OwnedColonyEdit;
}
export function withInventoryCommand<T>(
  operation: (command: InventoryCommand) => Promise<T>,
  colony: InventoryCommand['colony'] = useColonyStore(),
  room?: RoomOwner
) {
  const client = gameSaves();
  return withSharedMutation(
    (authority) =>
      client.withCommand(
        'inventory',
        async () => {
          if (client !== gameSaves()) throw Error('Save connection changed.');
          await settleTerrainChange(undefined, colony, authority);
          if (client !== gameSaves()) throw Error('Save connection changed.');
          let open = true;
          const editColony: OwnedColonyEdit = async (edit, includeProduction) => {
            if (!open || client !== gameSaves()) throw Error('Inventory command ended.');
            const { saved, accepted } = await getInventoryDB(authority).transaction(async (tx) => {
              const draft = await readColony(tx);
              const production = includeProduction
                ? ((await tx
                    .objectStore(STORE_NAME)
                    .get<ProductionState>(PRODUCTION, 'production')) ?? newProduction())
                : undefined;
              const accepted = edit(draft.data, production) !== false;
              if (accepted) draft.stage();
              const saved = accepted ? await stageColony(tx, draft) : (await readColony(tx)).data;
              return { saved, accepted };
            });
            if (client !== gameSaves()) throw Error('Save connection changed.');
            if (saved) afterCommit(authority, () => publishColony(colony.data, saved));
            return accepted;
          };
          const command = Object.freeze({ editColony, colony, client, room: authority });
          liveCommands.add(command);
          try {
            return await operation(command);
          } finally {
            open = false;
            liveCommands.delete(command);
          }
        },
        authority
      ),
    room
  );
}
function getInventoryDB(room?: RoomOwner) {
  return gameSaves().database(inventorySchema, room);
}
const PRODUCTION = 'terraform-production-v1';
const STORE_NAME = 'player-inventories';
const POLAR_STORE = 'polar-deposits';

// Define the position type for inventory items
export interface ItemPosition {
  type: 'inventory' | 'hotbar';
  index: number;
}

// Extended inventory item with position information
export interface InventoryItemWithPosition extends IInventoryItem {
  equipped?: boolean;
  stackId: string; // Unique ID for each stack in the inventory
  position: ItemPosition;
}

export interface ProductionDraft {
  playerId?: string;
  colony: ColonyDraft;
  production: ProductionState;
  items: InventoryItemWithPosition[];
  polarSpent: Record<string, number>;
  constructionPayments?: ConstructionPayments;
}
export interface ProductionCommitResult {
  success: boolean;
  message: string;
  production?: ProductionState;
  ship?: DurableShip;
}

// State interface for the inventory store
interface InventoryState {
  items: InventoryItemWithPosition[];
  isInventoryOpen: boolean;
  maxInventorySize: number;
  activeHotbarSlot: number;
  shovelMode: ShovelMode;
  fuel: number;
  gliding: boolean;
  hovering: boolean;
  stroke: number;
  currentPlayerId: string | null;
  isInitialized: boolean;
  polarSpent: Record<string, number>;
  polarRevision: number;
  polarChanges: string[] | null;
  polarReady: boolean;
  lastPolarChange: PolarPoint | null;
  polarMessage: string;
}

// The pack contains bounded stacks. Detach the small mutable fields before
// queueing a caller-owned item or staging a plan that shares live stacks.
function ownItem<T extends IInventoryItem>(item: T): T {
  const flower = item.flower;
  return {
    ...item,
    ...(item.lineage && { lineage: { ...item.lineage } }),
    ...(flower && {
      flower: {
        ...flower,
        ...(flower.kinds && { kinds: [...flower.kinds] }),
        ...(flower.art && {
          art: Object.fromEntries(
            Object.entries(flower.art).map(([key, value]) => [key, { ...value }])
          ),
        }),
      },
    }),
  };
}
function ownStacks(items: InventoryItemWithPosition[]) {
  return items.map((item) => ({ ...ownItem(item), position: { ...item.position } }));
}

async function readItems(store: SaveObjectStore, player: string, state: InventoryState) {
  const loaded = await store.get<InventoryItemWithPosition[]>(player, 'inventory');
  // Uninitialized packs can contain explicitly supplied starter items.
  return loaded ?? (state.isInitialized ? [] : ownStacks(state.items));
}
// An opaque revision fences full-pack plans prepared before command
// ownership, including changes to metadata without a quantity change.
const revisions = new WeakMap<InventoryState, string | undefined>();
const revisionKey = (player: string) => 'inventory-revision:' + player;
interface SavedPack {
  items: InventoryItemWithPosition[];
  revision?: string;
}
function publishPack(state: InventoryState, pack: SavedPack) {
  revisions.set(state, pack.revision);
  state.items = pack.items;
}
async function stageItems(tx: SaveTransaction, player: string, items: InventoryItemWithPosition[]) {
  const store = tx.objectStore(STORE_NAME);
  const revision = generateUUID();
  await store.put(items, player, 'inventory');
  await tx.saveJSON(revisionKey(player), revision);
  const committed = await store.get<InventoryItemWithPosition[]>(player);
  if (!committed) throw Error('Missing staged inventory.');
  return { items: committed, revision };
}
// Keep the existing journal and proof keys. There is only one pending
// operation across both shovel strokes and finite surface resource grants.
const TERRAIN_CLAIM = 'pending-shovel';
export interface TerrainExperience {
  source: 'terrain.iron' | 'terrain.water' | 'terrain.regolith';
  amount: number;
}
type Beds = NonNullable<ProductionState['biology']>['beds'];
interface PendingTerrainChange {
  id: string;
  player: string;
  revision: string;
  previousProof: string | null;
  previousItems: InventoryItemWithPosition[];
  previousBeds: Beds;
  experience?: TerrainExperience;
}
async function terrainProof(room?: RoomOwner) {
  const saved = await gameSaves()
    .database(terrainSchema, room)
    .get<string>('terrain-metadata', 'last-shovel');
  if (saved === undefined) return null;
  if (typeof saved !== 'string' || !saved) throw Error('Invalid terrain receipt.');
  return saved;
}

// Only under the cross-tab inventory lock. The proof slot can change only
// while this lock is held. An unknown value or failed read is NOT an abort.
async function settleTerrainChange(
  expectedId?: string,
  colony: InventoryCommand['colony'] = useColonyStore(),
  room?: RoomOwner
) {
  const client = gameSaves();
  const db = getInventoryDB(room);
  const pending = await db.readJSON<PendingTerrainChange>(TERRAIN_CLAIM, 'pendingShovel');
  if (expectedId && pending?.id !== expectedId) throw Error('Terrain receipt changed.');
  if (!pending) return;
  const proof = await terrainProof(room);
  const committed = proof === pending.id;
  if (!committed && proof !== pending.previousProof)
    throw Error('Unrecognized terrain receipt. Recovery required.');
  const gain =
    committed && pending.experience
      ? { ...pending.experience, once: { key: pending.id } }
      : undefined;
  const result = await db.transaction(async (tx) => {
    const revision = await tx.readJSON(revisionKey(pending.player));
    if (revision !== pending.revision) throw Error('Inventory changed during terrain recovery.');
    if (!committed) {
      // The matching revision proves that no other pack edit can be lost.
      await stageItems(tx, pending.player, pending.previousItems);
      const beds = Object.entries(pending.previousBeds);
      if (beds.length) {
        const store = tx.objectStore(STORE_NAME);
        const production = await store.get<ProductionState>(PRODUCTION, 'production');
        if (!production?.biology) throw Error('Missing beds during terrain recovery.');
        for (const [id, bed] of beds) {
          if (!Object.hasOwn(production.biology.beds, id)) throw Error('Missing shovel bed.');
          production.biology.beds[id] = bed;
        }
        await store.put(production, PRODUCTION, 'production');
      }
    }
    let award;
    if (gain) {
      const draft = await readColony(tx);
      const status = planExperience(draft.data, gain);
      if (status === 'invalid') throw Error('Terrain XP needs recovery.');
      if (status === 'awarded') {
        draft.stage();
        award = await stageColony(tx, draft);
      }
    }
    await tx.deleteJSON(TERRAIN_CLAIM);
    return award;
  });
  if (client !== gameSaves()) throw Error('Save connection changed.');
  if (result && gain) {
    afterCommit(room, () => {
      publishColony(colony.data, result);
      notifyExperience(gain);
    });
  }
  return committed;
}

async function refreshPack(
  state: InventoryState,
  player: string,
  room?: RoomOwner,
  current = () => true
) {
  const client = gameSaves();
  const pack = await getInventoryDB(room).transaction(async (tx) => {
    const store = tx.objectStore(STORE_NAME);
    const saved = await store.get<{ items: InventoryItemWithPosition[]; legacy: boolean }>(
      player,
      'inventoryLoad'
    );
    // Persist generated legacy identities once. Subsequent commands
    // always re-read this row under inventory ownership.
    if (room?.kind !== 'read' && saved?.legacy) return stageItems(tx, player, saved.items);
    if (
      room?.kind !== 'read' &&
      !saved &&
      !state.isInitialized &&
      !revisions.has(state) &&
      (!state.currentPlayerId || state.currentPlayerId === player) &&
      state.items.length
    )
      return stageItems(tx, player, ownStacks(state.items));
    const revision = await tx.readJSON<string>(revisionKey(player));
    if (revision !== undefined && (typeof revision !== 'string' || !revision))
      throw Error('Invalid inventory revision.');
    return { items: saved?.items ?? [], revision };
  });
  if (client !== gameSaves() || !current()) throw Error('Save connection changed.');
  publishPack(state, pack);
  return pack.items;
}
// The revision distinguishes a local edit from another tab changing arbitrary
// cells. It is written atomically with the affected rows, never in localStorage.
const POLAR_REVISION = 'polar-revision-v1';
const polarVersions = new WeakMap<InventoryState, string | undefined>();
async function readPolar(tx: SaveTransaction) {
  const revision = await tx.readJSON<string>(POLAR_REVISION);
  if (revision !== undefined && (typeof revision !== 'string' || !revision))
    throw Error('Invalid polar ledger revision.');
  const spent = await tx.request<Record<string, number>>({
    op: 'polarLedger',
    store: POLAR_STORE,
  });
  return { revision, spent };
}

// Only the planner can touch the proxy. Capture the original balance on first
// assignment and revoke synchronously, before any staging or publication.
function trackPolar(spent: Record<string, number>) {
  const originals = new Map<string, number>();
  const { proxy, revoke } = Proxy.revocable(spent, {
    set(target, key, value) {
      if (typeof key !== 'string' || !key.startsWith('polar-v1:'))
        throw Error('Invalid polar cell.');
      if (!originals.has(key)) originals.set(key, target[key] ?? 0);
      target[key] = value;
      return true;
    },
    defineProperty: () => false,
    deleteProperty: () => false,
    preventExtensions: () => false,
    setPrototypeOf: () => false,
  });
  return { proxy, revoke, originals };
}

// Define the Pinia store
export const useInventoryStore = defineStore('inventory', {
  state: () =>
    ({
      items: [],
      isInventoryOpen: false,
      maxInventorySize: 27 * 3, // Three bays of 27 slots
      activeHotbarSlot: 0,
      shovelMode: 'Dig',
      fuel: 1,
      gliding: false,
      hovering: false,
      stroke: 0,
      currentPlayerId: null,
      isInitialized: false,
      polarSpent: {},
      polarRevision: 0,
      polarChanges: null,
      polarReady: false,
      lastPolarChange: null,
      polarMessage: '',
    }) as InventoryState,

  getters: {
    // Get all items in the inventory
    allItems: (state) => state.items,

    // Find an item by stack ID
    getItemByStackId: (state) => (stackId: string) =>
      state.items.find((item) => item.stackId === stackId),

    // Find an item by its ID (type)
    getItemById: (state) => (id: string) => state.items.find((item) => item.id === id),

    // Check if inventory is open
    isOpen: (state) => state.isInventoryOpen,

    // Get all items in the main inventory (not hotbar)
    inventoryItems: (state) => state.items.filter((item) => item.position.type === 'inventory'),

    // Get all items in the hotbar
    hotbarItems: (state) => state.items.filter((item) => item.position.type === 'hotbar'),

    // Find an item at a specific position
    getItemAtPosition: (state) => (type: 'inventory' | 'hotbar', index: number) =>
      state.items.find((item) => item.position.type === type && item.position.index === index),

    // Get the number of items in the inventory
    inventoryItemCount: (state) => {
      const inventoryItems = state.items.filter((item) => item.position.type === 'inventory');
      return inventoryItems.length;
    },
    // Get the number of items in the hotbar
    hotbarItemCount: (state) => {
      const hotbarItems = state.items.filter((item) => item.position.type === 'hotbar');
      return hotbarItems.length;
    },
    loadout(state) {
      const slots: Partial<Record<EquipmentSlot, InventoryItemWithPosition>> = {};
      for (const item of state.items) {
        const id = gearId(item.id);
        if (!id || !(item.quantity > 0)) continue;
        const slot = equipment[id].slot;
        if (
          slot === 'hand'
            ? item.position.type === 'hotbar' && item.position.index === state.activeHotbarSlot
            : item.equipped === true
        )
          slots[slot] = item;
      }
      return slots;
    },
    // Get the active hotbar item
    activeHotbarItem: (state) => {
      const activeSlot = state.items.find(
        (item) => item.position.type === 'hotbar' && item.position.index === state.activeHotbarSlot
      );
      return activeSlot;
    },
  },

  actions: {
    /** Read the current player's wrecks under the same room fencing as their pack. */
    async loadWrecks(playerId: string): Promise<PioneerWrecks> {
      return withInventoryCommand(async (owner) => {
        const resolved = this.resolvePlayerId(playerId);
        if (!resolved.ok || !resolved.playerId) throw Error('Player inventory unavailable.');
        const records =
          (await getInventoryDB(owner.room).transaction((tx) =>
            tx.readJSON<PioneerWrecks>(WRECKS_STORAGE_KEY, 'pioneerWrecks')
          )) ?? emptyWrecks();
        if (owner.client !== gameSaves() || this.currentPlayerId !== resolved.playerId)
          throw Error('Save connection changed. Reload to view wrecks.');
        return ownedWrecks(records, resolved.playerId);
      });
    },

    /** Pack, crash record and replacement-ship state share a single durable commit. */
    async crashToWreck(
      playerId: string,
      impact: Pick<PioneerWreck, 'id' | 'anchor' | 'speed'>,
      expectedShipRevision: string,
      editShip: (ship: DurableShip) => void,
      crewAboard = true
    ): Promise<{ success: boolean; message: string; wrecks?: PioneerWrecks; ship?: DurableShip }> {
      try {
        return await withInventoryCommand(async (owner) => {
          const resolved = this.resolvePlayerId(playerId);
          const player = resolved.playerId;
          if (!resolved.ok || !player)
            return { success: false, message: 'Player inventory unavailable.' };
          const result = await getInventoryDB(owner.room).transaction(async (tx) => {
            const records =
              (await tx.readJSON<PioneerWrecks>(WRECKS_STORAGE_KEY, 'pioneerWrecks')) ??
              emptyWrecks();
            ownedWrecks(records, player);
            const ship =
              (await tx.readJSON<DurableShip>(STARSHIP_STORAGE_KEY, 'starship')) ?? newShip();
            const existing = records.wrecks.find((wreck) => wreck.id === impact.id);
            if (existing) {
              if (existing.owner !== player)
                return { success: false as const, message: 'Crash identifier is unavailable.' };
              if (
                existing.speed !== impact.speed ||
                existing.anchor.x !== impact.anchor.x ||
                existing.anchor.y !== impact.anchor.y ||
                existing.anchor.z !== impact.anchor.z
              )
                return {
                  success: false as const,
                  message: 'Crash identifier already belongs to another wreck.',
                };
              return {
                success: true as const,
                message: 'Crash already recorded.',
                records,
                ship,
                pack: undefined,
              };
            }
            if (ship.revision !== expectedShipRevision)
              return {
                success: false as const,
                message: 'Ship state changed. Reload before retrying.',
              };
            // A remotely summoned ship carries none of the walking player's pack.
            const pack = crewAboard ? await readItems(tx.objectStore(STORE_NAME), player, this) : [];
            records.wrecks.push({
              id: impact.id,
              owner: player,
              anchor: { ...impact.anchor },
              speed: impact.speed,
              items: ownStacks(pack),
            });
            if (editShip(ship) !== undefined) throw Error('Crash ship edit must be synchronous.');
            ship.revision = generateUUID();
            const empty = crewAboard ? await stageItems(tx, player, []) : undefined;
            await tx.saveJSON(WRECKS_STORAGE_KEY, records, 'pioneerWrecks');
            await tx.saveJSON(STARSHIP_STORAGE_KEY, ship, 'starship');
            return {
              success: true as const,
              message: 'Inventory secured at the wreck.',
              records,
              ship,
              pack: empty,
            };
          });
          if (owner.client !== gameSaves() || this.currentPlayerId !== player)
            throw Error('Save connection changed. Reload to confirm the crash.');
          if (!result.success) return result;
          afterCommit(owner.room, () => {
            if (this.currentPlayerId !== player || owner.client !== gameSaves()) return;
            if (result.pack) publishPack(this.$state, result.pack);
            publishRecord(WRECKS_STORAGE_KEY, result.records, owner.client);
            publishRecord(STARSHIP_STORAGE_KEY, result.ship, owner.client);
          });
          return {
            success: true,
            message: result.message,
            wrecks: ownedWrecks(result.records, player),
            ship: result.ship,
          };
        });
      } catch (error) {
        return {
          success: false,
          message: error instanceof Error ? error.message : 'Crash could not be saved.',
        };
      }
    },

    /** Move whole original stacks; keep whatever does not fit at the wreck. */
    async recoverWreck(
      playerId: string,
      id: string
    ): Promise<{ success: boolean; message: string; recovered: number; wrecks?: PioneerWrecks }> {
      try {
        return await withInventoryCommand(async (owner) => {
          const resolved = this.resolvePlayerId(playerId);
          const player = resolved.playerId;
          if (!resolved.ok || !player)
            return { success: false, message: 'Player inventory unavailable.', recovered: 0 };
          const result = await getInventoryDB(owner.room).transaction(async (tx) => {
            const records =
              (await tx.readJSON<PioneerWrecks>(WRECKS_STORAGE_KEY, 'pioneerWrecks')) ??
              emptyWrecks();
            ownedWrecks(records, player);
            const wreck = records.wrecks.find((entry) => entry.id === id && entry.owner === player);
            if (!wreck)
              return { success: false as const, message: 'Wreck unavailable.', recovered: 0 };
            const current = await readItems(tx.objectStore(STORE_NAME), player, this);
            const plan = planWreckRecovery(current, wreck.items, this.maxInventorySize);
            const recovered = wreck.items.length - plan.remaining.length;
            if (!recovered)
              return {
                success: true as const,
                message: wreck.items.length ? 'Need an empty slot.' : 'Wreck already empty.',
                recovered,
                records,
                pack: undefined,
              };
            wreck.items = plan.remaining;
            const pack = await stageItems(tx, player, plan.items);
            await tx.saveJSON(WRECKS_STORAGE_KEY, records, 'pioneerWrecks');
            return {
              success: true as const,
              message: wreck.items.length
                ? 'Some items remain at the wreck.'
                : 'Wreck inventory recovered.',
              recovered,
              records,
              pack,
            };
          });
          if (owner.client !== gameSaves() || this.currentPlayerId !== player)
            throw Error('Save connection changed. Reload to confirm recovery.');
          if (!result.success) return result;
          afterCommit(owner.room, () => {
            if (this.currentPlayerId !== player || owner.client !== gameSaves()) return;
            if (result.pack) publishPack(this.$state, result.pack);
            publishRecord(WRECKS_STORAGE_KEY, result.records, owner.client);
          });
          return {
            success: true,
            message: result.message,
            recovered: result.recovered,
            wrecks: ownedWrecks(result.records, player),
          };
        });
      } catch (error) {
        return {
          success: false,
          message: error instanceof Error ? error.message : 'Recovery could not be saved.',
          recovered: 0,
        };
      }
    },
    // Resolve and validate playerId against active store playerId.
    // Returns { ok: false } when playerId mismatches currentPlayerId;
    // returns { ok: true, playerId } where playerId may be null if missing.
    resolvePlayerId(playerId?: string): { ok: boolean; playerId: string | null } {
      const normalized = playerId?.trim() || null;

      if (normalized && this.currentPlayerId && normalized !== this.currentPlayerId) {
        console.warn(
          `Player ID mismatch in inventoryStore: active "${this.currentPlayerId}", received "${normalized}". Ignoring operation.`
        );
        return { ok: false, playerId: null };
      }

      const effectivePlayerId = normalized || this.currentPlayerId;
      if (effectivePlayerId && !this.currentPlayerId) {
        this.currentPlayerId = effectivePlayerId;
      }

      return { ok: true, playerId: effectivePlayerId };
    },

    /** Inventory, machine buffers, in-transit cargo and finite ice share one commit.
     * Run synchronous draft operations only: no external await inside this transaction.
     */
    async hydrateShared(
      player: string,
      room: RoomOwner,
      pack: boolean,
      polar: boolean,
      current: () => boolean
    ) {
      if (room.kind !== 'read' || this.currentPlayerId !== player)
        throw Error('Invalid player hydration.');
      if (pack) await refreshPack(this.$state, player, room, current);
      if (polar) {
        const { spent, revision } = await getInventoryDB(room).transaction(readPolar);
        if (!current()) return;
        polarVersions.set(this.$state, revision);
        this.polarSpent = spent;
        this.polarReady = true;
        this.polarChanges = null;
        this.lastPolarChange = null;
        this.polarRevision++;
      }
    },

    async productionTransaction(
      playerId: string,
      operation: (draft: ProductionDraft) => string,
      room?: RoomOwner
    ): Promise<ProductionCommitResult> {
      try {
        return await withInventoryCommand(
          (owned) => this.commitProductionDraft(owned, playerId, operation),
          undefined,
          room
        );
      } catch (error) {
        return {
          success: false,
          message: error instanceof Error ? error.message : 'Production was not saved.',
        };
      }
    },

    /** Internal primitive for a caller holding inventory command ownership.
     * The synchronous planner transfers its draft to the transaction. Do not
     * retain or mutate draft data while staging or attach live mutable state.
     */
    async commitProductionDraft(
      owner: InventoryCommand,
      playerId: string,
      operation: (draft: ProductionDraft) => string,
      includeConstruction = false,
      shipEdit?: (draft: ProductionDraft, ship: DurableShip) => void
    ): Promise<ProductionCommitResult> {
      if (!liveCommands.has(owner) || owner.client !== gameSaves())
        throw Error('Production requires inventory command ownership.');
      const resolved = this.resolvePlayerId(playerId);
      const player = resolved.playerId;
      if (!resolved.ok || !player)
        return { success: false, message: 'Player inventory unavailable.' };
      try {
        const result = await getInventoryDB(owner.room).transaction(async (tx) => {
          const inventories = tx.objectStore(STORE_NAME);
          const ledger = tx.objectStore(POLAR_STORE);
          const { spent: polarSpent, revision } = await readPolar(tx);
          const tracked = trackPolar(polarSpent);
          const draft: ProductionDraft = {
            playerId: player,
            colony: await readColony(tx),
            production:
              (await inventories.get<ProductionState>(PRODUCTION, 'production')) ?? newProduction(),
            items: await readItems(inventories, player, this),
            polarSpent: tracked.proxy,
            ...(includeConstruction
              ? {
                  constructionPayments:
                    (await inventories.get<ConstructionPayments>(
                      CONSTRUCTION_PAYMENTS_KEY,
                      'constructionPayments'
                    )) ?? {},
                }
              : {}),
          };
          const ship = shipEdit
            ? ((await tx.readJSON<DurableShip>(STARSHIP_STORAGE_KEY, 'starship')) ?? newShip())
            : undefined;
          // Gameplay refusals happen before any staged writes. Return a
          // result instead of poisoning flush with a rejected worker session.
          let message: string;
          try {
            message = performanceService.measure('simulation.production', () => operation(draft));
            if (ship && shipEdit) {
              if (shipEdit(draft, ship) !== undefined) throw Error('Invalid refuel plan.');
              ship.revision = generateUUID();
            }
          } catch (error) {
            if (!(error instanceof Error)) throw error;
            return { declined: true as const, message: error.message };
          } finally {
            tracked.revoke();
          }
          if (draft.polarSpent !== tracked.proxy) throw Error('Cannot replace polar ledger.');
          if (typeof message !== 'string') throw Error('Production plan must be synchronous.');
          if (
            !draft.colony.data.landed &&
            Object.values(draft.production.trades ?? {}).some((order) => order.completed > 0)
          )
            draft.colony.stage({ landed: true });
          const colony = await stageColony(tx, draft.colony);
          await inventories.put(draft.production, PRODUCTION, 'production');
          const pack = await stageItems(tx, player, draft.items);
          if (includeConstruction)
            await inventories.put(
              draft.constructionPayments,
              CONSTRUCTION_PAYMENTS_KEY,
              'constructionPayments'
            );
          if (ship) await tx.saveJSON(STARSHIP_STORAGE_KEY, ship, 'starship');
          const changes: string[] = [];
          for (const [key, previous] of tracked.originals) {
            const spent = polarSpent[key];
            if (!Number.isFinite(spent) || spent < previous)
              throw Error('Invalid polar depletion.');
            if (spent === previous) continue;
            await ledger.put({ key, spent }, key, 'polar');
            changes.push(key);
          }
          const nextRevision = changes.length ? generateUUID() : revision;
          if (changes.length) await tx.saveJSON(POLAR_REVISION, nextRevision);
          // Worker validation can migrate legacy fields. Publish exactly what
          // the native commit will write, detached from the planner's input.
          const production = await inventories.get<ProductionState>(PRODUCTION);
          if (!production) throw Error('Missing staged production.');
          return {
            declined: false as const,
            message,
            production,
            pack,
            polarSpent,
            changes,
            revision,
            nextRevision,
            ship,
            colony,
          };
        });
        if (result.declined) return { success: false, message: result.message };
        if (owner.client !== gameSaves()) throw Error('Save connection changed.');
        afterCommit(owner.room, () => {
          if (this.currentPlayerId !== player) return;
          if (result.colony) publishColony(owner.colony.data, result.colony);
          publishPack(this.$state, result.pack);
          const reloaded =
            !this.polarReady ||
            !polarVersions.has(this.$state) ||
            polarVersions.get(this.$state) !== result.revision;
          if (reloaded || result.changes.length) {
            this.polarSpent = result.polarSpent;
            this.polarChanges = reloaded ? null : result.changes;
            this.lastPolarChange = null;
            this.polarRevision++;
          }
          this.polarReady = true;
          polarVersions.set(this.$state, result.nextRevision);
          if (result.ship) publishRecord(STARSHIP_STORAGE_KEY, result.ship, owner.client);
        });
        return {
          success: true,
          message: result.message,
          production: result.production,
          ship: result.ship,
        };
      } catch (error) {
        return {
          success: false,
          message:
            error instanceof Error && /recover/i.test(error.message)
              ? error.message
              : 'Production was not saved. Retry after freeing browser storage.',
        };
      }
    },

    async refuelStarship(
      player: string,
      edit: (draft: ProductionDraft, ship: DurableShip) => void
    ): Promise<ProductionCommitResult> {
      return withInventoryCommand((owned) =>
        this.commitProductionDraft(owned, player, () => '', true, edit)
      );
    },

    /** Read only inside exclusive construction access, before opening an edit transaction. */
    async readConstructionPayments(room?: RoomOwner): Promise<ConstructionPayments> {
      return (
        (await getInventoryDB(room).get<ConstructionPayments>(
          STORE_NAME,
          CONSTRUCTION_PAYMENTS_KEY,
          'constructionPayments'
        )) ?? {}
      );
    },

    /** Payment, external building persistence and compensation occupy one queue slot. */
    async withExclusiveProductionAccess<T>(
      playerId: string,
      operation: (
        commit: (edit: (draft: ProductionDraft) => string) => Promise<ProductionCommitResult>,
        owned: InventoryCommand
      ) => Promise<T>,
      room?: RoomOwner
    ): Promise<T> {
      return withInventoryCommand(
        (owned) =>
          operation((edit) => this.commitProductionDraft(owned, playerId, edit, true), owned),
        undefined,
        room
      );
    },

    /** Hold payment and compensation in one queue slot; queued pickups run afterward. */
    async withExclusiveAccess<T>(
      playerId: string,
      operation: (
        commit: (items: InventoryItemWithPosition[]) => Promise<boolean>,
        owned: InventoryCommand,
        items: InventoryItemWithPosition[]
      ) => Promise<T>,
      room?: RoomOwner
    ): Promise<T> {
      return withInventoryCommand(
        async (owned) => {
          const resolved = this.resolvePlayerId(playerId);
          const player = resolved.playerId;
          if (!resolved.ok || !player) return operation(async () => false, owned, []);
          const db = getInventoryDB(owned.room);
          // A nested pickup or craft must see the parent's provisional
          // debits without exposing them in the confirmed pack.
          const current = room
            ? await db.transaction((tx) => readItems(tx.objectStore(STORE_NAME), player, this))
            : await refreshPack(this.$state, player, owned.room);
          let open = true;
          try {
            return await operation(
              async (nextItems) => {
                if (!open) throw Error('Inventory command ended.');
                const items = ownStacks(nextItems);
                try {
                  const pack = await db.transaction((tx) => stageItems(tx, player, items));
                  afterCommit(owned.room, () => {
                    if (this.currentPlayerId === player) publishPack(this.$state, pack);
                  });
                  return true;
                } catch (error) {
                  console.warn('Failed to save inventory:', error);
                  return false;
                }
              },
              owned,
              current
            );
          } finally {
            open = false;
          }
        },
        undefined,
        room
      );
    },

    /** Inside withExclusiveAccess. The pack and any root edits must be
     * durable before changing terrain, but remain unpublished until proved.
     */
    async commitTerrainChange(
      owner: InventoryCommand,
      player: string,
      items: InventoryItemWithPosition[],
      apply: (recordChange: RecordTerrainChange) => Promise<boolean> | boolean,
      experience: TerrainExperience | undefined,
      injure?: (production: ProductionState) => Beds
    ) {
      if (!liveCommands.has(owner) || this.currentPlayerId !== player)
        throw Error('Terrain change requires inventory ownership.');
      const next = ownStacks(items);
      const award = experience && { ...experience };
      const id = generateUUID();
      const previousProof = await terrainProof(owner.room);
      const result = await getInventoryDB(owner.room).transaction(async (tx) => {
        if ((await tx.readJSON(revisionKey(player))) !== revisions.get(this.$state))
          throw Error('Inventory changed during terrain edit.');
        const store = tx.objectStore(STORE_NAME);
        const previousItems = await readItems(store, player, this);
        let previousBeds: Beds = {};
        let production: ProductionState | undefined;
        if (injure) {
          production = await store.get<ProductionState>(PRODUCTION, 'production');
          if (!production) throw Error('Missing production for shovel stroke.');
          previousBeds = injure(production);
          await store.put(production, PRODUCTION, 'production');
          production = await store.get<ProductionState>(PRODUCTION);
        }
        const pack = await stageItems(tx, player, next);
        await tx.saveJSON(
          TERRAIN_CLAIM,
          {
            id,
            player,
            previousProof,
            revision: pack.revision,
            previousItems,
            previousBeds,
            ...(award && { experience: award }),
          } satisfies PendingTerrainChange,
          'pendingShovel'
        );
        return { pack, production };
      });
      let active = true;
      try {
        await apply(async (tx) => {
          if (!active || !liveCommands.has(owner)) throw Error('Expired terrain command.');
          active = false;
          await tx.objectStore('terrain-metadata').put(id, 'last-shovel');
        });
      } catch (error) {
        // A worker may have committed before reporting an error. Only
        // settle against durable evidence. A dead worker leaves the claim.
        console.warn('Checking receipt after a failed terrain edit:', error);
      } finally {
        active = false;
      }
      if (!liveCommands.has(owner) || owner.client !== gameSaves())
        throw Error('Expired terrain command.');
      if (!(await settleTerrainChange(id, owner.colony, owner.room))) return;
      afterCommit(owner.room, () => {
        if (this.currentPlayerId === player) publishPack(this.$state, result.pack);
      });
      return { production: result.production };
    },

    /** Reject a stale purchase plan, including one raced by another tab. */
    async commitItems(playerId: string, nextItems: InventoryItemWithPosition[]): Promise<boolean> {
      const expectedRevision = revisions.get(this.$state),
        expected = ownStacks(this.items),
        plan = ownStacks(nextItems);
      return this.withExclusiveAccess(playerId, async (commit) => {
        if (
          expectedRevision !== revisions.get(this.$state) ||
          this.items.length !== expected.length ||
          this.items.some((item, index) => {
            const old = expected[index];
            return (
              item.stackId !== old.stackId ||
              item.id !== old.id ||
              item.quantity !== old.quantity ||
              item.equipped !== old.equipped ||
              item.position.type !== old.position.type ||
              item.position.index !== old.position.index
            );
          })
        )
          return false;
        return commit(plan);
      });
    },

    async initializeInventory(playerId: string) {
      return withInventoryCommand(async (owned) => {
        const player = playerId?.trim();
        if (!player) throw Error('Player ID not found. Cannot initialize inventory.');
        if (this.isInitialized && this.currentPlayerId === player) return;
        await refreshPack(this.$state, player, owned.room);
        this.currentPlayerId = player;
        this.isInitialized = true;
      });
    },

    async loadPolarDeposits(): Promise<boolean> {
      try {
        return await withInventoryCommand(async (owned) => {
          const { spent, revision } = await getInventoryDB(owned.room).transaction(readPolar);
          this.polarSpent = spent;
          polarVersions.set(this.$state, revision);
          this.polarChanges = null;
          this.polarReady = true;
          this.lastPolarChange = null;
          this.polarRevision++;
          return true;
        });
      } catch {
        this.polarReady = false;
        return false;
      }
    },

    async harvestPolar(
      playerId: string,
      point: PolarPoint,
      kind: PolarResource,
      quantity = 1
    ): Promise<{ added: number; reason: string }> {
      // Native world coordinates may be Babylon Vector3 prototype accessors.
      point = { x: point.x, z: point.z };
      try {
        return await withInventoryCommand(async (owned) => {
          const resolved = this.resolvePlayerId(playerId);
          const player = resolved.playerId;
          if (!resolved.ok || !player) return { added: 0, reason: 'identity' };
          if (
            !Number.isFinite(quantity) ||
            quantity < 1 ||
            !Number.isFinite(point.x) ||
            !Number.isFinite(point.z) ||
            (kind !== 'water_ice' && kind !== 'frozen_co2')
          )
            return { added: 0, reason: 'invalid' };
          const observed: Record<string, number> = {};
          const result = await getInventoryDB(owned.room).transaction(async (tx) => {
            const ledger = tx.objectStore(POLAR_STORE);
            const inventories = tx.objectStore(STORE_NAME);
            for (const resource of ['water_ice', 'frozen_co2'] as const) {
              const { key } = polarDepositAt(point, resource);
              const record = await ledger.get(key, 'polar');
              if (record && record.key !== key) throw Error('Mismatched polar stock record.');
              observed[key] = record?.spent ?? 0;
            }
            const surface = polarSurfaceAt(point, observed);
            const { key, left } = polarDepositAt(point, kind, observed);
            if (!left || surface.kind !== kind)
              return { added: 0, reason: left ? 'covered' : 'empty' };
            const current = await readItems(inventories, player, this);
            const amount = Math.min(Math.floor(quantity), left);
            const item =
              kind === 'water_ice' ? new items.WaterIce(amount) : new items.FrozenCO2(amount);
            const plan = planInventoryAddition(current, item, this.maxInventorySize);
            if (!plan.added) return { added: 0, reason: 'full' };
            const accepted = await stageItems(tx, player, plan.items);
            observed[key] += plan.added;
            await ledger.put({ key, spent: observed[key] }, key, 'polar');
            await tx.saveJSON(POLAR_REVISION, generateUUID());
            return { added: plan.added, reason: 'collected', accepted };
          });
          afterCommit(owned.room, () => {
            if (result.accepted) {
              publishPack(this.$state, result.accepted);
              this.polarReady = true;
            }
            if (
              Object.entries(observed).some(([key, value]) => (this.polarSpent[key] ?? 0) !== value)
            ) {
              Object.assign(this.polarSpent, observed);
              this.polarChanges = Object.keys(observed);
              this.lastPolarChange = point;
              this.polarRevision++;
            }
          });
          return { added: result.added, reason: result.reason };
        });
      } catch {
        return { added: 0, reason: 'save' };
      }
    },

    async addItem(playerId: string, item: IInventoryItem, room?: RoomOwner): Promise<number> {
      const addition = ownItem(item);
      try {
        return await this.withExclusiveAccess(
          playerId,
          async (commit, _owned, items) => {
            const prepared = planInventoryAddition(items, addition, this.maxInventorySize);
            if (prepared.added !== addition.quantity || !(await commit(prepared.items))) return 0;
            return prepared.added;
          },
          room
        );
      } catch {
        return 0;
      }
    },

    async removeItem(playerId: string, stackId: string) {
      return this.withExclusiveAccess(playerId, async (commit) => {
        const { useProductionStore } = await import('./productionStore');
        const production = useProductionStore();
        if (production.data.surveyEquipment?.devices[stackId]?.mission) {
          production.message = 'Recall this survey scout before removing it.';
          return;
        }
        await commit(this.items.filter((item) => item.stackId !== stackId));
      });
    },

    async updateItemQuantity(playerId: string, stackId: string, quantity: number) {
      const expected = this.getItemByStackId(stackId)?.quantity;
      return this.withExclusiveAccess(playerId, async (commit) => {
        const item = this.getItemByStackId(stackId);
        if (!item || item.quantity !== expected) return;
        await commit(
          quantity <= 0
            ? this.items.filter((i) => i !== item)
            : this.items.map((i) =>
                i === item ? { ...i, quantity: Math.min(quantity, item.maxStackSize) } : i
              )
        );
      });
    },

    // Toggle the inventory open/closed state
    toggleInventory() {
      this.isInventoryOpen = !this.isInventoryOpen;
    },

    // Move an item to a new position
    async moveItem(playerId: string, stackId: string, newPosition: ItemPosition) {
      newPosition = { ...newPosition };
      return this.withExclusiveAccess(playerId, async (commit) => {
        const size = newPosition.type === 'hotbar' ? 9 : this.maxInventorySize;
        if (
          !Number.isInteger(newPosition.index) ||
          newPosition.index < 0 ||
          newPosition.index >= size
        )
          return;
        const sourceIndex = this.items.findIndex((i) => i.stackId === stackId);
        if (sourceIndex === -1) return;

        const sourceItem = this.items[sourceIndex];
        const targetIndex = this.items.findIndex(
          (i) => i.position.type === newPosition.type && i.position.index === newPosition.index
        );

        // Create a new array with all items except source and target
        const newItems = this.items.filter(
          (_, index) => index !== sourceIndex && index !== targetIndex
        );

        if (targetIndex !== -1) {
          const targetItem = this.items[targetIndex];

          if (targetItem.stackId === sourceItem.stackId) {
            return; // Prevent moving to the same stack
          }

          // If items are the same type and stackable
          if (targetItem.id === sourceItem.id && sourceItem.stackable && targetItem.stackable) {
            const totalQuantity = targetItem.quantity + sourceItem.quantity;

            if (totalQuantity <= targetItem.maxStackSize) {
              // Combine stacks
              newItems.push({
                ...targetItem,
                quantity: totalQuantity,
              });
            } else {
              // Fill target stack to max and keep remainder in source
              newItems.push(
                {
                  ...targetItem,
                  quantity: targetItem.maxStackSize,
                },
                {
                  ...sourceItem,
                  quantity: totalQuantity - targetItem.maxStackSize,
                  position: sourceItem.position,
                }
              );
            }
          } else {
            // Swap positions
            newItems.push(
              { ...sourceItem, position: newPosition },
              { ...targetItem, position: sourceItem.position }
            );
          }
        } else {
          // Move source item to new position
          newItems.push({ ...sourceItem, position: newPosition });
        }

        // A failed drag must leave both the selected tool and the saved
        // hotbar in their previous positions.
        await commit(newItems);
      });
    },

    /** Split one stack in a single durable inventory transaction. */
    async splitStack(
      playerId: string,
      stackId: string,
      mode: 'half' | 'one' = 'half'
    ): Promise<boolean> {
      return this.withExclusiveAccess(playerId, async (commit) => {
        const item = this.items.find((entry) => entry.stackId === stackId);
        if (!item?.stackable || item.quantity < 2) return false;
        const index = Array.from({ length: this.maxInventorySize }, (_, i) => i).find(
          (i) =>
            !this.items.some(
              (entry) => entry.position.type === 'inventory' && entry.position.index === i
            )
        );
        if (index === undefined) return false;
        const quantity = mode === 'one' ? 1 : Math.floor(item.quantity / 2);
        const next = this.items.map((entry) =>
          entry.stackId === stackId ? { ...entry, quantity: entry.quantity - quantity } : entry
        );
        next.push({
          ...item,
          stackId: generateUUID(),
          quantity,
          position: { type: 'inventory', index },
        });
        return commit(next);
      });
    },

    cycleShovel() {
      this.shovelMode =
        shovelModes[(shovelModes.indexOf(this.shovelMode) + 1) % shovelModes.length];
    },
    // Wearables stay on their original stack. Selecting a hand tool reserves
    // a free quick slot or swaps with the current one if all nine are full.
    async equipItem(playerId: string, stackId: string, remove = false) {
      return this.withExclusiveAccess(playerId, async (commit) => {
        const item = this.getItemByStackId(stackId);
        const id = gearId(item?.id);
        if (
          !id ||
          !item ||
          item.quantity !== 1 ||
          item.stackable ||
          !this.resolvePlayerId(playerId).ok
        )
          return false;
        const slot = equipment[id].slot;
        if (slot !== 'hand') {
          return commit(
            this.items.map((other) => {
              const key = gearId(other.id);
              if (!key || equipment[key].slot !== slot) return other;
              return { ...other, equipped: !remove && other.stackId === stackId };
            })
          );
        }
        if (!remove && item.position.type === 'hotbar') {
          this.setActiveHotbarSlot(item.position.index);
          return true;
        }
        if (remove) {
          if (this.loadout.hand?.stackId === stackId) this.setActiveHotbarSlot(-1);
          return true;
        }
        const type = remove ? 'inventory' : 'hotbar';
        const count = remove ? this.maxInventorySize : 9;
        let index = 0;
        while (index < count && this.getItemAtPosition(type, index)) index++;
        if (index === count) {
          if (remove) return false;
          index = Math.max(0, this.activeHotbarSlot);
        }
        const target = this.getItemAtPosition(type, index);
        const next = this.items.map((other) =>
          other.stackId === stackId
            ? { ...other, position: { type, index } as ItemPosition }
            : other.stackId === target?.stackId
              ? { ...other, position: item.position }
              : other
        );
        if (!(await commit(next))) return false;
        if (!remove) this.setActiveHotbarSlot(index);
        return true;
      });
    },
    // Use an item from inventory
    async useItem(playerId: string, stackId: string) {
      if (gearId(this.getItemByStackId(stackId)?.id)) {
        await this.equipItem(playerId, stackId);
        return;
      }
      return this.withExclusiveAccess(playerId, async (commit) => {
        const item = this.getItemByStackId(stackId);
        if (!item) return;
        if (item.consumable) {
          const next =
            item.stackable && item.quantity > 1
              ? this.items.map((entry) =>
                  entry.stackId === stackId ? { ...entry, quantity: entry.quantity - 1 } : entry
                )
              : this.items.filter((entry) => entry.stackId !== stackId);
          if (!(await commit(next))) return;
        }
        this.getItemClass(item)?.use();
      });
    },

    async forceRefreshInventory(playerId: string) {
      return withInventoryCommand(async (owned) => {
        const resolved = this.resolvePlayerId(playerId);
        if (!resolved.ok || !resolved.playerId) return;
        await refreshPack(this.$state, resolved.playerId, owned.room);
      });
    },

    // set active hotbar slot
    setActiveHotbarSlot(slotIndex: number) {
      if (Number.isInteger(slotIndex) && slotIndex >= -1 && slotIndex < 9) {
        this.activeHotbarSlot = slotIndex;
      }
    },

    // Set the inventory items directly (for testing or initialization)
    setItems(items: InventoryItemWithPosition[]) {
      this.items = items.map((item, index) => ({
        ...item,
        stackId: item.stackId || generateUUID(),
        position: item.position || {
          type: 'inventory',
          index: index % this.maxInventorySize,
        },
      }));
    },

    // Check if player has space for an item
    hasSpaceForItem(item: IInventoryItem): boolean {
      // Check if there's an existing stack with space
      if (item.stackable) {
        const existingStack = this.items.find(
          (i) => i.id === item.id && i.quantity < i.maxStackSize
        );

        if (existingStack) {
          return true;
        }
      }

      // Check if there's space for a new item
      const inventoryItems = this.items.filter((i) => i.position.type === 'inventory');
      return inventoryItems.length < this.maxInventorySize;
    },

    // New functions for Item class handling

    /**
     * Create an item class instance from an item ID
     * @param id The ID of the item
     * @param quantity The quantity to create
     * @returns The item class instance or null if not found
     */
    createItemClassFromId(id: string, quantity = 1) {
      if (id === 'survey_scout') return new SurveyScout(quantity);
      if (isIndustrialPart(id)) return new IndustrialPart(id, quantity);
      const key = gearId(id);
      if (key) return key === 'pickaxe' ? new items.Pickaxe(quantity) : new Tool(key, quantity);
      const itemClasses = items;
      for (const ItemClass of Object.values(itemClasses)) {
        const item = new ItemClass(quantity);
        if (item.id === id) {
          return item;
        }
      }
      console.warn(`Item with ID ${id} not found`);
      return null;
    },

    /**
     * Create a serialized item from an item ID
     * @param id The ID of the item
     * @param quantity The quantity to create
     * @returns The serialized item or null if not found
     */
    createItemFromId(id: string, quantity = 1): IInventoryItem | null {
      const itemClass = this.createItemClassFromId(id, quantity);
      if (!itemClass) {
        return null;
      }
      return itemClass.serialize();
    },

    /**
     * Get the item class for an inventory item
     * This allows accessing item class methods on inventory items
     * @param item The inventory item
     * @returns The corresponding item class instance
     */
    getItemClass(item: IInventoryItem) {
      if (item.placeableBlueprintId && packedClaimId(item.id)) {
        const kit = new items.PlaceableKit({
          ...item,
          placeableBlueprintId: item.placeableBlueprintId,
          description: 'Ready to redeploy. Only new earthworks cost materials.',
        });
        kit.stackable = false;
        return kit;
      }
      if (item.id === 'flower_seed') return new items.FlowerSeed(item.quantity, item.flower);
      return this.createItemClassFromId(item.id, item.quantity);
    },
  },
});
