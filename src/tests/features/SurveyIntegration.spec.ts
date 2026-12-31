import { gameSaves } from '@/services/GameSaves';
import { savedRecord } from '@/services/GameRecords';
import 'fake-indexeddb/auto';
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { Vector3, type Scene } from '@babylonjs/core';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useProductionStore } from '@/stores/productionStore';
import { useSurveyToolStore } from '@/stores/surveyToolStore';
import { useAppStore } from '@/stores/appStore';
import { useMachineStore } from '@/stores/machineStore';
import { newProduction, type ProductionSite } from '@/models/machines/Production';
import {
  newSurveyEquipment,
  ensureSurveyDevice,
  scannerFootprint,
  recordSurveyDiscovery,
} from '@/models/terrain/SurveyEquipment';
import { chargeSurveyAtStations } from '@/services/SurveyOperations';
import { startColonyExperience } from '@/services/ColonyExperience';
import { useColonyStore } from '@/stores/colonyStore';
import { productionPower } from '@/models/machines/TransferFlow';
import WorldManager from '@/models/terrain/WorldManager';

let oldOrigin: Vector3;
const productionKey = 'terraform-production-v1';
let serial = 0,
  player: string,
  foot: { position: Vector3 },
  scannerId: string;
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
async function saved() {
  const db = await openDB('game-inventory');
  const state = await db.get('player-inventories', productionKey);
  db.close();
  return state;
}
beforeEach(async () => {
  vi.restoreAllMocks();
  localStorage.clear();
  setActivePinia(createPinia());
  player = 'survey-integration-' + ++serial;
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', productionKey);
  db.close();
  expect(await useProductionStore().load()).toBe(true);
  oldOrigin = WorldManager.getGlobalPlayerPosition();
  // Existing scanner fixtures explicitly exercise raster metric coordinates.
  WorldManager.setGlobalPlayerPosition(Vector3.Zero(), 'raster');
  foot = { position: new Vector3(12, 0, 12) };
  vi.stubGlobal('scene', {
    getMeshByName: (name: string) => (name === 'playerFoot_' + player ? foot : null),
  } as unknown as Scene);
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 0 }) });
  useAppStore().isWorldLoading = false;
  useSurveyToolStore().preview = scannerFootprint('Nearby', { x: 12, y: 0, z: 12 });
  const inv = useInventoryStore(),
    item = inv.createItemFromId('scanner');
  if (!item) throw Error('Scanner item missing');
  expect(await inv.addItem(player, item)).toBe(1);
  scannerId = inv.getItemById('scanner')!.stackId;
  expect(await inv.equipItem(player, scannerId)).toBe(true);
  expect(
    await useProductionStore().transact((draft) => {
      draft.production.surveyEquipment = ensureSurveyDevice(
        newSurveyEquipment(),
        draft.items,
        scannerId
      );
      return 'charged scanner';
    })
  ).toBe(true);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  WorldManager.setGlobalPlayerPosition(oldOrigin);
});
function fakeWarmup() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
}
function station(): ProductionSite {
  return {
    id: 'charging-station',
    blueprintId: 'replicator_01',
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
  };
}
async function chargeFixture() {
  const inv = useInventoryStore();
  for (let i = 0; i < 2; i++) {
    const scout = inv.createItemFromId('survey_scout');
    if (!scout) throw Error('Scout item missing');
    expect(await inv.addItem(player, scout)).toBe(1);
  }
  const state = newProduction();
  state.surveyEquipment = newSurveyEquipment();
  for (const item of inv.items) {
    state.surveyEquipment = ensureSurveyDevice(state.surveyEquipment, inv.items, item.stackId);
    const d = state.surveyEquipment.devices[item.stackId];
    d.charge = 0;
    d.status = 'Charging';
    d.chargeStationId = 'charging-station';
  }
  return { state, items: clone(inv.items), site: station() };
}
describe('survey power allocation integration', () => {
  it('shares a single 5kW host allocation across scanner and two scouts', async () => {
    const { state, items, site } = await chargeFixture();
    const reserved = chargeSurveyAtStations(state, items, [site], () => 1, Vector3.Zero());
    expect(reserved.get(site.id)).toBeCloseTo(5, 8);
    const charge = Object.values(state.surveyEquipment!.devices).reduce(
      (sum, d) => sum + d.charge,
      0
    );
    expect(charge * 0.00025 * 3600).toBeCloseTo(5, 8);
    expect(state.surveyEquipment!.chargedKwh).toBeCloseTo(5 / 3600, 10);
    expect(charge).toBeGreaterThan(0);
    expect(charge).toBeLessThan(8 / 60 + 200 / 30);
  });
  it.each(['no power', 'away', 'no player'] as const)(
    'does not recharge with %s',
    async (issue) => {
      const { state, items, site } = await chargeFixture();
      const before = clone(state);
      const reserved = chargeSurveyAtStations(
        state,
        items,
        [site],
        () => (issue === 'no power' ? 0 : 1),
        issue === 'no player' ? null : issue === 'away' ? new Vector3(10, 0, 0) : Vector3.Zero()
      );
      expect(reserved.size).toBe(0);
      expect(state).toEqual(before);
    }
  );
  it('respects the actual disabled-host production power adapter', async () => {
    const { state, items, site } = await chargeFixture(),
      before = clone(state);
    const result = chargeSurveyAtStations(
      state,
      items,
      [site],
      productionPower({ [site.id]: true }, 1),
      Vector3.Zero()
    );
    expect(result.size).toBe(0);
    expect(state).toEqual(before);
  });
  it('reserves only the final paid fraction before a full battery', async () => {
    const { state, items, site } = await chargeFixture();
    const scanner = state.surveyEquipment!.devices[scannerId];
    scanner.charge = 7.99;
    const scannerOnly = items.filter((i) => i.stackId === scannerId);
    const reserved = chargeSurveyAtStations(state, scannerOnly, [site], () => 1, Vector3.Zero());
    expect(reserved.get(site.id)).toBeCloseTo(0.01 * 0.00025 * 3600, 10);
    expect(state.surveyEquipment!.devices[scannerId]).toMatchObject({ charge: 8, status: 'Ready' });
    expect(state.surveyEquipment!.devices[scannerId].chargeStationId).toBeUndefined();
  });
});
describe('scanner warmup and atomic discovery integration', () => {
  it('handles a scanner action without an already rendered preview', async () => {
    useSurveyToolStore().preview = null;
    fakeWarmup();
    const pending = useSurveyToolStore().scan();
    const failure = pending.catch((error) => error);
    await vi.advanceTimersByTimeAsync(1550);
    expect(await failure).toBe(true);
  });
  it('the legacy menu survey endpoint cannot create discoveries without the equipped field action', async () => {
    const before = clone(useProductionStore().data);
    expect(await useProductionStore().surveyOre()).toBe(false);
    expect(useProductionStore().message).toMatch(/Equip.*Scanner/);
    expect(useProductionStore().data).toEqual(before);
    expect(await saved()).toEqual(before);
  });
  it.each(['switch', 'move', 'menu'] as const)(
    'cancels a warmup after %s without spending charge or saving information',
    async (issue) => {
      fakeWarmup();
      const tool = useSurveyToolStore(),
        production = useProductionStore(),
        before = clone(production.data);
      const pending = tool.scan();
      expect(tool.busy).toBe(true);
      await vi.advanceTimersByTimeAsync(100);
      if (issue === 'switch') useInventoryStore().setActiveHotbarSlot(-1);
      if (issue === 'move') foot.position.x += 2;
      if (issue === 'menu') useMachineStore().openMachine('terr_a', 'terr_a');
      await vi.advanceTimersByTimeAsync(100);
      expect(await pending).toBe(false);
      expect(tool.status).toMatch(/cancelled/);
      expect(tool.busy).toBe(false);
      expect(production.data).toEqual(before);
      expect(await saved()).toEqual(before);
    }
  );
  it('commits scanner charge, footprints and water signals together and restores them without collecting items', async () => {
    fakeWarmup();
    const tool = useSurveyToolStore(),
      inv = useInventoryStore(),
      beforeItems = clone(inv.items),
      beforeXP = savedRecord('terraform-colony-v1');
    tool.preview = scannerFootprint('Nearby', { x: 12, y: 0, z: 12 });
    const pending = tool.scan();
    await vi.advanceTimersByTimeAsync(1550);
    expect(await pending).toBe(true);
    const production = useProductionStore(),
      snapshot = clone(production.data);
    expect(snapshot.surveyEquipment!.devices[scannerId].charge).toBe(7);
    expect(snapshot.surveyEquipment!.history).toHaveLength(1);
    expect(Object.keys(snapshot.surveyEquipment!.waterSignals).length).toBeGreaterThan(0);
    expect(inv.items).toEqual(beforeItems);
    expect(savedRecord('terraform-colony-v1')).toBe(beforeXP);
    expect(await saved()).toEqual(snapshot);
    vi.useRealTimers();
    setActivePinia(createPinia());
    usePlayerStore().setPlayerId(player);
    await useInventoryStore().initializeInventory(player);
    expect(await useProductionStore().load()).toBe(true);
    expect(useProductionStore().data).toEqual(snapshot);
    expect(useInventoryStore().items).toEqual(beforeItems);
  });
  it('credits new discoveries once and pays ordinary XP for repeated paid scans', async () => {
    const stop = startColonyExperience();
    fakeWarmup();
    try {
      const tool = useSurveyToolStore(),
        colony = useColonyStore();
      const first = tool.scan();
      await vi.advanceTimersByTimeAsync(1550);
      expect(await first).toBe(true);
      await gameSaves().flush();
      expect(colony.data.xp).toBe(3);
      // A separate scout records a distant signal while this scan warms up.
      // It must not be counted as a discovery made by the scanner.
      const inv = useInventoryStore();
      const scout = inv.createItemFromId('survey_scout')!;
      expect(await inv.addItem(player, scout)).toBe(1);
      const scoutId = inv.getItemById('survey_scout')!.stackId;
      const repeat = tool.scan();
      await vi.advanceTimersByTimeAsync(100);
      expect(
        await useProductionStore().transact((draft) => {
          const state = ensureSurveyDevice(draft.production.surveyEquipment!, draft.items, scoutId);
          const footprint = scannerFootprint('Nearby', { x: 1000, y: 0, z: 1000 });
          draft.production.surveyEquipment = recordSurveyDiscovery(
            state,
            'scout',
            scoutId,
            footprint,
            [{ key: 'remote-scout-test', frame: footprint.frame, x: 1000, z: 1000, left: 1 }]
          );
          return 'Scout discovery saved.';
        })
      ).toBe(true);
      await vi.advanceTimersByTimeAsync(1450);
      expect(await repeat).toBe(true);
      await gameSaves().flush();
      expect(colony.data.xp).toBe(4);
      tool.mode = 'Directional';
      const directional = tool.scan();
      await vi.advanceTimersByTimeAsync(3050);
      expect(await directional).toBe(true);
      await gameSaves().flush();
      expect(colony.data.xp).toBe(6);
      useInventoryStore().setActiveHotbarSlot(-1);
      expect(await tool.scan()).toBe(false);
      await gameSaves().flush();
      expect(colony.data.xp).toBe(6);
    } finally {
      stop();
    }
  });
  it('rechecks scanner selection inside the queued production transaction', async () => {
    const inv = useInventoryStore(),
      production = useProductionStore(),
      before = clone(production.data);
    const commit = inv.productionTransaction.bind(inv);
    vi.spyOn(inv, 'productionTransaction').mockImplementation(async (playerId, operation) => {
      inv.setActiveHotbarSlot(-1);
      return commit(playerId, operation);
    });
    fakeWarmup();
    const pending = useSurveyToolStore().scan();
    await vi.advanceTimersByTimeAsync(1550);
    expect(await pending).toBe(false);
    expect(production.message).toMatch(/selection changed/);
    expect(production.data).toEqual(before);
    expect(await saved()).toEqual(before);
  });

  it('a quota failure after preparing discoveries preserves both charge and the prior durable save', async () => {
    const production = useProductionStore(),
      inv = useInventoryStore(),
      before = clone(production.data),
      beforeItems = clone(inv.items);
    const original = IDBObjectStore.prototype.put;
    let prepared = false;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey
    ) {
      if (key === productionKey) {
        const draft = value as {
          surveyEquipment?: { devices: Record<string, { charge: number }>; history: unknown[] };
        };
        prepared =
          draft.surveyEquipment?.devices[scannerId]?.charge === 7 &&
          draft.surveyEquipment.history.length === 1;
        throw new DOMException('Survey save quota failure', 'QuotaExceededError');
      }
      return original.call(this, value, key);
    });
    fakeWarmup();
    const pending = useSurveyToolStore().scan();
    await vi.advanceTimersByTimeAsync(1550);
    expect(await pending).toBe(false);
    expect(production.message).toMatch(/not saved.*storage/i);
    expect(prepared).toBe(true);
    expect(production.data).toEqual(before);
    expect(inv.items).toEqual(beforeItems);
    expect(await saved()).toEqual(before);
  });
});
