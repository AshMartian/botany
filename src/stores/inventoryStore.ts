import { shovelModes, type ShovelMode } from '@/models/terrain/ShovelBrush';
import performanceService from '@/services/PerformanceService';
import {
  CONSTRUCTION_PAYMENTS_KEY,
  restoreConstructionPayments,
  type ConstructionPayments,
} from '@/models/machines/ConstructionPayment';
// src/stores/inventoryStore.ts
import { equipment, gearId, type EquipmentSlot } from '@/models/inventory/Equipment';
import { SurveyScout } from '@/models/inventory/SurveyScout';
import { Tool } from '@/models/inventory/Tool';
import { defineStore } from 'pinia';
import { toRaw } from 'vue';
import { restoreProduction, type ProductionState } from '@/models/machines/Production';
import { packedClaimId } from '@/models/machines/Recovery';
import { IInventoryItem } from '@/models/inventory/InventoryItem';
import { openDB, type IDBPDatabase } from '@/services/shared/WorldDatabase';
import type { IDBPTransaction } from 'idb';
import { withSharedMutation } from '@/services/shared/SharedClient';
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

// Serialize inventory writes so a late snapshot cannot erase a pickup or another purchase.
const mutationQueues = new WeakMap<object, Promise<void>>();
const mutationVersions = new WeakMap<object, number>();
function markMutation(store: object): void {
  mutationVersions.set(store, (mutationVersions.get(store) ?? 0) + 1);
}
function enqueueInventory<T>(store: object, operation: () => Promise<T>): Promise<T> {
  // Always acquire the colony transaction before joining the local inventory queue.
  // Registering a local waiter earlier can block the active colony command behind itself.
  return withSharedMutation(() => {
    const previous = mutationQueues.get(store) ?? Promise.resolve();
    const result = previous.then(operation);
    mutationQueues.set(
      store,
      result.then(
        () => undefined,
        () => undefined
      )
    );
    return result;
  });
}

// Database configuration
const DB_NAME = 'game-inventory';
const DB_VERSION = 3;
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

/** Prepare bounded stacks without mutating the live inventory or claiming unaccepted units. */
export function planInventoryAddition(
  current: InventoryItemWithPosition[],
  item: IInventoryItem,
  capacity: number
): { items: InventoryItemWithPosition[]; added: number } {
  const next = current.map((entry) => ({ ...entry, position: { ...entry.position } }));
  if (!Number.isFinite(item.quantity) || item.quantity <= 0) return { items: next, added: 0 };
  const requested = Math.floor(item.quantity);
  let remaining = requested;
  const limit =
    item.stackable && Number.isFinite(item.maxStackSize)
      ? Math.max(1, Math.floor(item.maxStackSize))
      : 1;
  if (item.stackable)
    for (const entry of next) {
      if (entry.id !== item.id || !entry.stackable || remaining <= 0) continue;
      const take = Math.max(0, Math.min(remaining, entry.maxStackSize - entry.quantity));
      entry.quantity += take;
      remaining -= take;
    }
  while (remaining > 0) {
    const occupied = new Set(
      next
        .filter((entry) => entry.position.type === 'inventory')
        .map((entry) => entry.position.index)
    );
    let index = 0;
    while (occupied.has(index) && index < capacity) index++;
    if (index >= capacity) break;
    const quantity = Math.min(remaining, limit);
    next.push({
      ...item,
      ...(item.flower ? { flower: { ...item.flower } } : {}),
      quantity,
      stackId: generateUUID(),
      position: { type: 'inventory', index },
    });
    remaining -= quantity;
  }
  return { items: next, added: requested - remaining };
}

export interface ProductionDraft {
  production: ProductionState;
  items: InventoryItemWithPosition[];
  polarSpent: Record<string, number>;
  constructionPayments?: ConstructionPayments;
}
export interface ProductionCommitResult {
  success: boolean;
  message: string;
  production?: ProductionState;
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
  polarReady: boolean;
  lastPolarChange: PolarPoint | null;
  polarMessage: string;
}

let inventoryDbPromise: Promise<IDBPDatabase> | null = null;
const inFlightInitByStore = new WeakMap<object, { playerId: string; promise: Promise<void> }>();

function getInventoryDB(): Promise<IDBPDatabase> {
  if (!inventoryDbPromise) {
    inventoryDbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
        if (!db.objectStoreNames.contains(POLAR_STORE)) db.createObjectStore(POLAR_STORE);
      },
    }).catch((err) => {
      inventoryDbPromise = null;
      throw err;
    });
  }
  return inventoryDbPromise;
}

/**
 * Unwrap Vue reactive proxies and produce plain structured-cloneable objects
 * so IndexedDB never fails with DataCloneError.
 */
function toPlainInventoryItems(items: InventoryItemWithPosition[]): InventoryItemWithPosition[] {
  const rawItems = toRaw(items);
  return rawItems.map((item) => {
    const rawItem = toRaw(item);
    const rawPosition = rawItem.position
      ? toRaw(rawItem.position)
      : { type: 'inventory' as const, index: 0 };

    return JSON.parse(
      JSON.stringify({
        ...rawItem,
        position: {
          type: rawPosition.type === 'hotbar' ? 'hotbar' : 'inventory',
          index: Number(rawPosition.index ?? 0),
        },
      })
    ) as InventoryItemWithPosition;
  });
}

// Helper functions for IndexedDB operations
async function saveToIndexedDB(
  playerId: string,
  items: InventoryItemWithPosition[]
): Promise<boolean> {
  try {
    const serializedItems = toPlainInventoryItems(items);
    const db = await getInventoryDB();
    await db.put(STORE_NAME, serializedItems, playerId);
    return true;
  } catch (e) {
    console.warn('Failed to save inventory to IndexedDB:', e);
    return false;
  }
}

async function loadFromIndexedDB(playerId: string): Promise<InventoryItemWithPosition[] | null> {
  try {
    const db = await getInventoryDB();

    const storedItems: InventoryItemWithPosition[] = await db.get(STORE_NAME, playerId);
    if (storedItems && Array.isArray(storedItems)) {
      // Filter out any duplicate stack IDs
      const uniqueStackIds = new Set<string>();
      const filteredItems = storedItems.filter((item: any) => {
        if (item?.stackId && uniqueStackIds.has(item.stackId)) {
          return false; // Skip duplicates
        }
        if (item?.stackId) {
          uniqueStackIds.add(item.stackId);
        }
        return true; // Keep unique items
      });

      // Ensure all items have stackId and valid position
      return filteredItems.map((item: any, index: number) => {
        const validItem: InventoryItemWithPosition = {
          ...item,
          stackId: item.stackId || generateUUID(),
          position: item.position || {
            type: 'inventory',
            index: index % 27, // Ensure index is within inventory bounds
          },
        };
        return validItem;
      });
    }
    return [];
  } catch (e) {
    console.warn('Failed to load inventory from IndexedDB:', e);
    return null;
  }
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
    async productionTransaction(
      playerId: string,
      operation: (draft: ProductionDraft) => string
    ): Promise<ProductionCommitResult> {
      return enqueueInventory(this, () => this.commitProductionDraft(playerId, operation));
    },

    /** Internal commit primitive; callers must already hold this store's inventory queue. */
    async commitProductionDraft(
      playerId: string,
      operation: (draft: ProductionDraft) => string,
      includeConstruction = false
    ): Promise<ProductionCommitResult> {
      const resolved = this.resolvePlayerId(playerId);
      if (!resolved.ok || !resolved.playerId)
        return { success: false, message: 'Player inventory unavailable.' };
      let tx: IDBPTransaction<unknown, string[], 'readwrite'> | undefined;
      try {
        const db = await getInventoryDB();
        tx = db.transaction([STORE_NAME, POLAR_STORE], 'readwrite');
        void tx.done.catch(() => undefined);
        const inventories = tx.objectStore(STORE_NAME),
          ledger = tx.objectStore(POLAR_STORE);
        const [saved, savedProduction, records, constructionPayments] = await Promise.all([
          inventories.get(resolved.playerId),
          inventories.get('terraform-production-v1'),
          ledger.getAll(),
          includeConstruction
            ? inventories.get(CONSTRUCTION_PAYMENTS_KEY)
            : Promise.resolve(undefined),
        ]);
        if (saved !== undefined && !Array.isArray(saved))
          throw new Error('Invalid saved inventory.');
        const polarSpent: Record<string, number> = {};
        for (const record of records) {
          if (
            typeof record?.key !== 'string' ||
            !record.key.startsWith('polar-v1:') ||
            !Number.isFinite(record.spent) ||
            record.spent < 0
          )
            throw new Error('Invalid polar stock record.');
          polarSpent[record.key] = record.spent;
        }
        const draft: ProductionDraft = {
          production: performanceService.measure('save.production.restore', () =>
            restoreProduction(savedProduction)
          ),
          items: toPlainInventoryItems(saved ?? this.items),
          polarSpent: { ...polarSpent },
          ...(includeConstruction
            ? { constructionPayments: restoreConstructionPayments(constructionPayments) }
            : {}),
        };
        const message = performanceService.measure('simulation.production', () => operation(draft));
        performanceService.measure('save.production.validate', () =>
          restoreProduction(draft.production)
        );
        // IndexedDB already snapshots plain drafts with the native structured clone.
        // Most drafts came from IDB and need no JSON string, parse or extra copy.
        // An action may attach a nested Vue proxy; preserve the existing JSON
        // conversion for that case, inside this SAME atomic transaction.
        try {
          await performanceService.measure('save.production.clone', () =>
            inventories.put(draft.production, 'terraform-production-v1')
          );
        } catch (error) {
          if (!(error instanceof Error) || error.name !== 'DataCloneError') throw error;
          await performanceService.measure('save.production.proxyClone', () =>
            inventories.put(JSON.parse(JSON.stringify(draft.production)), 'terraform-production-v1')
          );
        }
        await inventories.put(toPlainInventoryItems(draft.items), resolved.playerId);
        if (includeConstruction)
          await inventories.put(
            restoreConstructionPayments(draft.constructionPayments),
            CONSTRUCTION_PAYMENTS_KEY
          );
        for (const [key, spent] of Object.entries(draft.polarSpent)) {
          if (
            !key.startsWith('polar-v1:') ||
            !Number.isFinite(spent) ||
            spent < (polarSpent[key] ?? 0)
          )
            throw new Error('Invalid polar depletion.');
          if (spent !== (polarSpent[key] ?? 0)) await ledger.put({ key, spent }, key);
        }
        await tx.done;
        markMutation(this);
        this.items = draft.items;
        const polarChanged = Object.entries(draft.polarSpent).some(
          ([key, spent]) => spent !== (this.polarSpent[key] ?? 0)
        );
        this.polarSpent = draft.polarSpent;
        this.polarReady = true;
        if (polarChanged) {
          this.polarRevision++;
          this.lastPolarChange = null;
        }
        return { success: true, message, production: draft.production };
      } catch (error) {
        if (tx) {
          try {
            tx.abort();
          } catch {
            /* Transaction already ended. */
          }
          await tx.done.catch(() => undefined);
        }
        return {
          success: false,
          message:
            error instanceof Error
              ? error.message
              : 'Production was not saved. Retry after freeing browser storage.',
        };
      }
    },

    /** Read only inside exclusive construction access, before opening an edit transaction. */
    async readConstructionPayments(): Promise<ConstructionPayments> {
      const db = await getInventoryDB();
      return restoreConstructionPayments(await db.get(STORE_NAME, CONSTRUCTION_PAYMENTS_KEY));
    },

    /** Payment, external building persistence and compensation occupy one queue slot. */
    async withExclusiveProductionAccess<T>(
      playerId: string,
      operation: (
        commit: (edit: (draft: ProductionDraft) => string) => Promise<ProductionCommitResult>
      ) => Promise<T>
    ): Promise<T> {
      return enqueueInventory(this, () =>
        operation((edit) => this.commitProductionDraft(playerId, edit, true))
      );
    },

    /** Hold payment and compensation in one queue slot; queued pickups run afterward. */
    async withExclusiveAccess<T>(
      playerId: string,
      operation: (commit: (items: InventoryItemWithPosition[]) => Promise<boolean>) => Promise<T>
    ): Promise<T> {
      return enqueueInventory(this, async () =>
        operation(async (nextItems) => {
          const resolved = this.resolvePlayerId(playerId);
          if (!resolved.ok || !resolved.playerId) return false;
          if (!(await saveToIndexedDB(resolved.playerId, nextItems))) return false;
          markMutation(this);
          this.items = nextItems;
          return true;
        })
      );
    },

    /** Reject a stale purchase plan rather than paying for two outputs with one snapshot. */
    async commitItems(playerId: string, nextItems: InventoryItemWithPosition[]): Promise<boolean> {
      const expectedVersion = mutationVersions.get(this) ?? 0;
      return this.withExclusiveAccess(playerId, async (commit) => {
        if ((mutationVersions.get(this) ?? 0) !== expectedVersion) return false;
        return commit(nextItems);
      });
    },

    // Initialize the inventory from storage
    async initializeInventory(playerId: string) {
      return enqueueInventory(this, async () => {
        markMutation(this);
        const normalizedPlayerId = playerId?.trim();
        if (!normalizedPlayerId) {
          console.error('Player ID not found. Cannot initialize inventory.');
          return;
        }

        // Already initialized for this player — do not overwrite loaded/in-memory items
        if (this.isInitialized && this.currentPlayerId === normalizedPlayerId) {
          return;
        }

        // Reuse in-flight initialization for the same store & player
        const inFlight = inFlightInitByStore.get(this);
        if (inFlight && inFlight.playerId === normalizedPlayerId) {
          return inFlight.promise;
        }

        const wasInitialized = this.isInitialized;
        const previousPlayerId = this.currentPlayerId;
        this.currentPlayerId = normalizedPlayerId;

        const loadPromise = (async () => {
          const loadedItems = await loadFromIndexedDB(normalizedPlayerId);

          // If loadFromIndexedDB failed (null), keep existing items intact
          if (loadedItems === null) {
            return;
          }

          // Ignore stale load if playerId changed while loading
          if (this.currentPlayerId !== normalizedPlayerId) {
            return;
          }

          if (loadedItems.length > 0) {
            this.items = loadedItems;
          } else if (wasInitialized && previousPlayerId !== normalizedPlayerId) {
            this.items = [];
          } else {
            console.log('No items found in IndexedDB for player:', normalizedPlayerId);
          }

          this.isInitialized = true;
        })();

        inFlightInitByStore.set(this, { playerId: normalizedPlayerId, promise: loadPromise });

        try {
          await loadPromise;
        } finally {
          const currentInFlight = inFlightInitByStore.get(this);
          if (currentInFlight?.promise === loadPromise) {
            inFlightInitByStore.delete(this);
          }
        }
      });
    },

    // Add an item to the inventory
    async loadPolarDeposits(): Promise<boolean> {
      return enqueueInventory(this, async () => {
        try {
          const db = await getInventoryDB();
          const records: Array<{ key: string; spent: number }> = await db.getAll(POLAR_STORE);
          this.polarSpent = Object.fromEntries(
            records
              .filter(
                (r) =>
                  typeof r.key === 'string' &&
                  r.key.startsWith('polar-v1:') &&
                  Number.isFinite(r.spent) &&
                  r.spent >= 0
              )
              .map((r) => [r.key, r.spent])
          );
          this.polarReady = true;
          this.lastPolarChange = null;
          this.polarRevision++;
          return true;
        } catch {
          this.polarReady = false;
          return false;
        }
      });
    },

    async harvestPolar(
      playerId: string,
      point: PolarPoint,
      kind: PolarResource,
      quantity = 1
    ): Promise<{ added: number; reason: string }> {
      return enqueueInventory(this, async () => {
        const resolved = this.resolvePlayerId(playerId);
        if (!resolved.ok || !resolved.playerId) return { added: 0, reason: 'identity' };
        if (
          !Number.isFinite(quantity) ||
          quantity < 1 ||
          !Number.isFinite(point.x) ||
          !Number.isFinite(point.z) ||
          (kind !== 'water_ice' && kind !== 'frozen_co2')
        )
          return { added: 0, reason: 'invalid' };
        const water = polarDepositAt(point, 'water_ice'),
          co2 = polarDepositAt(point, 'frozen_co2');
        const deposit = kind === 'water_ice' ? water : co2;
        let tx: IDBPTransaction<unknown, string[], 'readwrite'> | undefined;
        try {
          const db = await getInventoryDB();
          tx = db.transaction([STORE_NAME, POLAR_STORE], 'readwrite');
          // Handle aborts even if a synchronous storage error occurs before awaiting tx.done.
          void tx.done.catch(() => undefined);
          const ledger = tx.objectStore(POLAR_STORE);
          const observed: Record<string, number> = {};
          for (const entry of [water, co2]) {
            const record = await ledger.get(entry.key);
            if (record && (!Number.isFinite(record.spent) || record.spent < 0))
              throw new Error('Invalid polar stock record');
            observed[entry.key] = record?.spent ?? 0;
          }
          const surface = polarSurfaceAt(point, observed);
          const available = polarDepositAt(point, kind, observed).left;
          const remember = () => {
            if (
              !Object.entries(observed).some(
                ([key, value]) => (this.polarSpent[key] ?? 0) !== value
              )
            )
              return;
            this.polarSpent = { ...this.polarSpent, ...observed };
            this.lastPolarChange = { ...point };
            this.polarRevision++;
          };
          if (!available || surface.kind !== kind) {
            await tx.done;
            remember();
            return { added: 0, reason: available ? 'covered' : 'empty' };
          }
          // Re-read the durable inventory inside the same transaction, including other tabs' grants.
          const stored = await tx.objectStore(STORE_NAME).get(resolved.playerId);
          if (stored !== undefined && !Array.isArray(stored))
            throw new Error('Invalid saved inventory');
          const current: InventoryItemWithPosition[] = (stored ?? this.items).map(
            (entry: InventoryItemWithPosition, index: number) => ({
              ...entry,
              stackId: entry.stackId || generateUUID(),
              position: entry.position ?? { type: 'inventory', index },
            })
          );
          const amount = Math.min(Math.floor(quantity), available);
          const item =
            kind === 'water_ice' ? new items.WaterIce(amount) : new items.FrozenCO2(amount);
          const plan = planInventoryAddition(current, item, this.maxInventorySize);
          if (!plan.added) {
            await tx.done;
            remember();
            return { added: 0, reason: 'full' };
          }
          await tx
            .objectStore(STORE_NAME)
            .put(toPlainInventoryItems(plan.items), resolved.playerId);
          observed[deposit.key] += plan.added;
          await ledger.put({ key: deposit.key, spent: observed[deposit.key] }, deposit.key);
          await tx.done;
          markMutation(this);
          this.items = plan.items;
          this.polarReady = true;
          remember();
          return { added: plan.added, reason: 'collected' };
        } catch {
          if (tx) {
            try {
              tx.abort();
            } catch {
              /* Already aborted or complete. */
            }
            await tx.done.catch(() => undefined);
          }
          return { added: 0, reason: 'save' };
        }
      });
    },

    async addItem(playerId: string, item: IInventoryItem): Promise<number> {
      return enqueueInventory(this, async () => {
        const resolved = this.resolvePlayerId(playerId);
        if (!resolved.ok || !resolved.playerId) return 0;
        const prepared = planInventoryAddition(this.items, item, this.maxInventorySize);
        if (
          prepared.added !== item.quantity ||
          !(await saveToIndexedDB(resolved.playerId, prepared.items))
        )
          return 0;
        markMutation(this);
        this.items = prepared.items;
        return prepared.added;
      });
    },

    // Remove an item from the inventory
    async removeItem(playerId: string, stackId: string) {
      return enqueueInventory(this, async () => {
        const { useProductionStore } = await import('./productionStore');
        const production = useProductionStore();
        if (production.data.surveyEquipment?.devices[stackId]?.mission) {
          production.message = 'Recall this survey scout before removing it.';
          return;
        }
        markMutation(this);
        const resolved = this.resolvePlayerId(playerId);
        if (!resolved.ok) {
          return;
        }

        this.items = this.items.filter((item) => item.stackId !== stackId);

        // Save inventory state to IndexedDB
        if (resolved.playerId) {
          await saveToIndexedDB(resolved.playerId, this.items);
        } else {
          console.warn('Player ID not found. Cannot save inventory to IndexedDB.');
        }
      });
    },

    // Update the quantity of an item
    async updateItemQuantity(playerId: string, stackId: string, quantity: number) {
      return enqueueInventory(this, async () => {
        markMutation(this);
        const resolved = this.resolvePlayerId(playerId);
        if (!resolved.ok) {
          return;
        }

        const item = this.items.find((item) => item.stackId === stackId);
        if (item) {
          item.quantity = Math.min(quantity, item.maxStackSize);

          // Remove if quantity reaches 0
          if (item.quantity <= 0) {
            this.items = this.items.filter((i) => i !== item);
          }

          // Save inventory state to IndexedDB
          if (resolved.playerId) {
            await saveToIndexedDB(resolved.playerId, this.items);
          } else {
            console.warn('Player ID not found. Cannot save inventory to IndexedDB.');
          }
        }
      });
    },

    // Toggle the inventory open/closed state
    toggleInventory() {
      this.isInventoryOpen = !this.isInventoryOpen;
    },

    // Move an item to a new position
    async moveItem(playerId: string, stackId: string, newPosition: ItemPosition) {
      return enqueueInventory(this, async () => {
        markMutation(this);
        const resolved = this.resolvePlayerId(playerId);
        if (!resolved.ok) {
          return;
        }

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
        if (resolved.playerId && (await saveToIndexedDB(resolved.playerId, newItems)))
          this.items = newItems;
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

    // Create a new stack by splitting an existing one
    async addSplitStack(
      playerId: string,
      originalItem: InventoryItemWithPosition,
      quantity: number,
      position: ItemPosition
    ) {
      return enqueueInventory(this, async () => {
        markMutation(this);
        const resolved = this.resolvePlayerId(playerId);
        if (!resolved.ok) {
          return;
        }

        // Create a new stack based on the original item
        const newStack: InventoryItemWithPosition = {
          ...originalItem,
          stackId: generateUUID(), // Generate new unique ID for the split stack
          quantity: quantity,
          position: position,
        };

        this.items.push(newStack);

        // Save inventory state to IndexedDB
        if (resolved.playerId) {
          await saveToIndexedDB(resolved.playerId, this.items);
        } else {
          console.warn('Player ID not found. Cannot save inventory to IndexedDB.');
        }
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
      return enqueueInventory(this, async () => {
        markMutation(this);
        const resolved = this.resolvePlayerId(playerId);
        if (!resolved.ok) {
          return;
        }

        const effectivePlayerId = resolved.playerId ?? playerId;

        const item = this.getItemByStackId(stackId);
        if (!item) {
          return;
        }
        // For consumable/stackable items, reduce quantity after use
        const itemClass = this.getItemClass(item);
        itemClass?.use();
        if (item.stackable && item.quantity > 1 && item.consumable) {
          this.items = this.items.map((entry) =>
            entry.stackId === stackId ? { ...entry, quantity: entry.quantity - 1 } : entry
          );
          await saveToIndexedDB(effectivePlayerId, this.items);
        } else if (item.consumable) {
          // If the item is consumable but not stackable, remove it from inventory
          this.items = this.items.filter((entry) => entry.stackId !== stackId);
          await saveToIndexedDB(effectivePlayerId, this.items);
        }
      });
    },

    // Force a refresh of the inventory from storage
    async forceRefreshInventory(playerId: string) {
      return enqueueInventory(this, async () => {
        markMutation(this);
        const resolved = this.resolvePlayerId(playerId);
        if (!resolved.ok) {
          return;
        }

        if (!resolved.playerId) {
          console.error('Player ID not found. Cannot refresh inventory.');
          return;
        }

        console.log('Forcing inventory refresh from IndexedDB');

        // Load fresh data from IndexedDB
        const loadedItems = await loadFromIndexedDB(resolved.playerId);
        if (loadedItems && loadedItems.length > 0) {
          this.items = loadedItems;
        }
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
      markMutation(this);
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
