import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { Vector3, type Scene } from '@babylonjs/core';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useSurveyToolStore } from '@/stores/surveyToolStore';
import { useColonyStore } from '@/stores/colonyStore';
import {
  bankOre,
  candidatesNear,
  claimOre,
  discoverOre,
  type OreDeposit,
} from '@/models/terrain/UndergroundOre';
import WorldManager from '@/models/terrain/WorldManager';

let player: string,
  serial = 0;
let oldScene: Scene, oldManager: typeof window.terrainManager, oldOrigin: Vector3;
let foot: { position: Vector3 }, sample: ReturnType<typeof vi.fn>;
const productionKey = 'terraform-production-v1';
function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}
function place(deposit: OreDeposit, distance = 12, y = 0): void {
  const position = { x: deposit.center.x - distance, y, z: deposit.center.z };
  useBuildingStore().placedBuildings = [
    {
      id: 'C',
      blueprintId: 'excavator_01',
      position,
      globalPosition: { ...position },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: player,
    },
  ];
}
async function scanHere(): Promise<boolean> {
  const tool = useSurveyToolStore();
  tool.mode = 'Nearby';
  tool.preview = null;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  try {
    const scan = tool.scan();
    await vi.advanceTimersByTimeAsync(1550);
    return await scan;
  } finally {
    vi.useRealTimers();
  }
}
function resources() {
  return useInventoryStore().items.filter((item) => item.id !== 'scanner');
}
function ledger(data: ReturnType<typeof useProductionStore>['data']) {
  const { surveyEquipment, ...production } = plain(data);
  void surveyEquipment;
  return production;
}
async function surveyed(): Promise<OreDeposit> {
  expect(await scanHere()).toBe(true);
  return plain(useProductionStore().data.ore!.deposits['ore-v1:raster:0:0']);
}
async function persisted() {
  const db = await openDB('game-inventory');
  const result = await db.get('player-inventories', productionKey);
  db.close();
  return result;
}
async function reload(): Promise<void> {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
  expect(await useProductionStore().load()).toBe(true);
  const inv = useInventoryStore();
  expect(await inv.equipItem(player, inv.getItemById('scanner')!.stackId)).toBe(true);
}
function log(event: string, details: Record<string, unknown> = {}): void {
  console.info(
    'ORE_STORE',
    JSON.stringify({
      event,
      known: Object.keys(useProductionStore().data.ore?.deposits ?? {}).length,
      items: useInventoryStore().items.reduce((n, item) => n + item.quantity, 0),
      xp: useColonyStore().data.xp,
      ...details,
    })
  );
}

beforeEach(async () => {
  vi.restoreAllMocks();
  localStorage.clear();
  setActivePinia(createPinia());
  oldScene = globalThis.scene;
  oldManager = window.terrainManager;
  oldOrigin = WorldManager.getGlobalPlayerPosition();
  // Existing scanner fixtures explicitly exercise raster metric coordinates.
  WorldManager.setGlobalPlayerPosition(Vector3.Zero(), 'raster');
  player = `ore-store-${++serial}`;
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', productionKey);
  db.close();
  expect(await useProductionStore().load()).toBe(true);
  foot = { position: new Vector3(12, 0, 12) };
  globalThis.scene = {
    getMeshByName: (name: string) => (name === `playerFoot_${player}` ? foot : null),
  } as unknown as Scene;
  sample = vi.fn(() => ({ y: 0 }));
  window.terrainManager = { sampleHeightAtEngine: sample } as unknown as NonNullable<
    typeof window.terrainManager
  >;
  const inv = useInventoryStore(),
    scanner = inv.createItemFromId('scanner');
  if (!scanner) throw Error('Scanner item missing');
  expect(await inv.addItem(player, scanner)).toBe(1);
  expect(await inv.equipItem(player, inv.getItemById('scanner')!.stackId)).toBe(true);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  globalThis.scene = oldScene;
  window.terrainManager = oldManager;
  WorldManager.setGlobalPlayerPosition(oldOrigin);
});

describe('ore survey and assignment store transactions', () => {
  it('surveys from a real Babylon Vector3 without granting inventory, machine stock or XP', async () => {
    expect(foot.position).toBeInstanceOf(Vector3);
    const xpBefore = useColonyStore().data.xp;
    const deposit = await surveyed();
    expect(deposit).toBeDefined();
    expect(sample).toHaveBeenCalled();
    expect(Object.keys(useProductionStore().data.ore!.deposits).length).toBeGreaterThan(1);
    expect(
      new Set(
        Object.values(useProductionStore().data.ore!.deposits).map((deposit) => deposit.itemId)
      )
    ).toEqual(new Set(['iron_ore', 'silica_ore']));
    expect(resources()).toEqual([]);
    expect(useProductionStore().data.units).toEqual({});
    expect(useProductionStore().data.ore!.loose).toEqual({});
    expect(useProductionStore().data.ore!.delivered).toEqual({ iron_ore: 0, silica_ore: 0 });
    expect(useColonyStore().data.xp).toBe(xpBefore);
    expect((await persisted()).ore).toEqual(plain(useProductionStore().data.ore));
    log('vector-survey-no-grants');
  });

  it('preserves existing geometry, spent reserve and physical loose rock on repeated survey and store reload', async () => {
    const deposit = await surveyed(),
      store = useProductionStore();
    expect(
      await store.transact(({ production }) => {
        bankOre(production.ore!, deposit.id, 7);
        expect(claimOre(production.ore!, deposit.id, 2)).toBe(2);
        production.units.C = {
          stock: { [deposit.itemId]: 2 },
          produced: { [deposit.itemId]: 2 },
          batches: 0,
          progress: 0,
        };
        return 'existing paid extraction fixture';
      })
    ).toBe(true);
    const before = plain(store.data);
    expect(await scanHere()).toBe(true);
    expect(ledger(store.data)).toEqual(ledger(before));
    const scanner = useInventoryStore().getItemById('scanner')!;
    expect(store.data.surveyEquipment!.devices[scanner.stackId].charge).toBe(6);
    await reload();
    expect(await scanHere()).toBe(true);
    expect(ledger(useProductionStore().data)).toEqual(ledger(before));
    expect(useProductionStore().data.surveyEquipment!.devices[scanner.stackId].charge).toBe(5);
    expect(useProductionStore().data.ore!.deposits[deposit.id].spent).toBe(2);
    expect(useProductionStore().data.ore!.loose[deposit.id]).toBe(3);
    expect(resources()).toEqual([]);
    expect(useColonyStore().data.xp).toBe(0);
    log('repeat-and-reload-preserved-reserve', { spent: 2, loose: 3 });
  });

  it('retains the old production ledger when native terrain is unloaded or the resource save is not ready', async () => {
    const store = useProductionStore(),
      before = await persisted();
    store.ready = false;
    expect(await scanHere()).toBe(false);
    expect(useSurveyToolStore().status).toMatch(/Equip.*Scanner/);
    store.ready = true;
    sample.mockReturnValue(null);
    expect(await scanHere()).toBe(false);
    expect(useSurveyToolStore().status).toMatch(/area is still loading/);
    expect(await persisted()).toEqual(before);
    expect(store.data.ore).toBeUndefined();
    log('unloaded-terrain-retained-ledger');
  });

  it.each(['unknown', 'exhausted', 'different-chart', 'near', 'far', 'vertical'] as const)(
    'rejects %s assignment without altering the persisted work order or reserves',
    async (failure) => {
      const deposit = await surveyed(),
        store = useProductionStore();
      place(deposit);
      expect(
        await store.transact(({ production }) => {
          production.units.C = { stock: {}, batches: 0, progress: 3, oreCursor: 7 };
          return 'seed work state';
        })
      ).toBe(true);
      let target = deposit.id;
      if (failure === 'unknown') target = 'ore-v1:raster:unknown';
      if (failure === 'exhausted')
        expect(
          await store.transact(({ production }) => {
            production.ore!.deposits[deposit.id].spent = 48;
            return 'historically exhausted vein';
          })
        ).toBe(true);
      if (failure === 'different-chart') {
        const polar = candidatesNear({ x: 12, y: 0, z: 12 }, 48, () => 0, 'north').find(
          (deposit) => deposit.id === 'ore-v1:north:0:0'
        )!;
        expect(
          await store.transact(({ production }) => {
            production.ore = discoverOre(production.ore!, [polar]);
            return 'known inactive chart';
          })
        ).toBe(true);
        target = polar.id;
      }
      if (failure === 'near') place(deposit, 5.99);
      if (failure === 'far') place(deposit, 24.01);
      if (failure === 'vertical') place(deposit, 12, deposit.center.y + 24.01);
      const before = plain(store.data);
      expect(await store.assignOre('C', target)).toBe(false);
      expect(store.message).toMatch(
        failure === 'unknown'
          ? /Survey/
          : failure === 'exhausted'
            ? /exhausted/
            : failure === 'different-chart'
              ? /6–24/
              : /6–24/
      );
      expect(store.data).toEqual(before);
      expect(await persisted()).toEqual(before);
      log('assignment-rejected', { failure });
    }
  );

  it.each([6, 24])(
    'persists a valid %i-metre assignment, retains a same-target cursor and clears to regolith without changing ore',
    async (distance) => {
      const deposit = await surveyed(),
        store = useProductionStore();
      place(deposit, distance);
      const ore = plain(store.data.ore);
      expect(await store.assignOre('C', deposit.id)).toBe(true);
      expect(store.data.units.C.oreDepositId).toBe(deposit.id);
      expect(store.data.units.C.oreCursor).toBe(0);
      expect(
        await store.transact(({ production }) => {
          production.units.C.oreCursor = 17;
          production.units.C.progress = 2;
          return 'partial access work';
        })
      ).toBe(true);
      expect(await store.assignOre('C', deposit.id)).toBe(true);
      expect(store.data.units.C.oreCursor).toBe(17);
      expect(store.data.units.C.progress).toBe(2);
      expect(await store.assignOre('C', deposit.itemId)).toBe(true);
      expect(store.data.units.C).toMatchObject({
        oreDepositId: deposit.id,
        progress: 2,
        oreCursor: 17,
      });
      await reload();
      place(deposit, distance);
      const restored = useProductionStore();
      expect(restored.data.units.C.oreCursor).toBe(17);
      expect(restored.data.units.C.oreDepositId).toBe(deposit.id);
      expect(await restored.assignOre('C', null)).toBe(true);
      expect(restored.data.units.C.oreDepositId).toBeUndefined();
      expect(restored.data.ore).toEqual(ore);
      expect((await persisted()).ore).toEqual(ore);
      expect(resources()).toEqual([]);
      expect(useColonyStore().data.xp).toBe(0);
      log('valid-assignment-and-clear', { distance, retainedCursor: 17 });
    }
  );
});
