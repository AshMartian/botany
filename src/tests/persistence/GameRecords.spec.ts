import '@/stores/terrainStore';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, expect, it, vi } from 'vitest';
import Game, { PLAYER_ID_STORAGE_KEY } from '@/models/Game';
import Canvas from '@/models/scene/Canvas';
import { gainExperience, onExperienceGain } from '@/services/Experience';
import { checkpoint } from '@/services/MissionCheckpoint';
import * as saves from '@/services/GameSaves';
import { hydrateRecords, savedRecord, updateRecord } from '@/services/GameRecords';
import { COLONY_KEY } from '@/services/saves/gameKeys';
import { useColonyStore } from '@/stores/colonyStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { createTestGameClient } from './testTransport';
import { failRecord, freshStorage } from './gameStorage';

vi.mock('@babylonjs/inspector', () => ({}));
freshStorage();
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});

async function restart() {
  saves.setGameSaveClient(createTestGameClient());
  await hydrateRecords();
  setActivePinia(createPinia());
}

it('imports only once, leaving deleted keys absent, backups unchanged and reserved keys intact', async () => {
  const db = saves.gameSaves().database(saves.inventorySchema);
  await db.saveJSON('inventory-revision:test', 'protected');
  localStorage.setItem('inventory-revision:test', 'old-revision');
  localStorage.setItem(PLAYER_ID_STORAGE_KEY, 'old-player');
  localStorage.setItem(COLONY_KEY, '{"xp":12}');
  localStorage.setItem('replicator:recipe:one', '{"recipe":"wire"}');
  await hydrateRecords();
  expect(savedRecord('replicator:recipe:one')).toEqual({ recipe: 'wire' });
  expect(savedRecord(PLAYER_ID_STORAGE_KEY)).toBe('old-player');
  expect(await db.readJSON('inventory-revision:test')).toBe('protected');
  expect(await useColonyStore().earn(4)).toBe(true);
  await updateRecord(PLAYER_ID_STORAGE_KEY, () => undefined);
  await restart();
  expect(savedRecord(PLAYER_ID_STORAGE_KEY)).toBeUndefined();
  expect(useColonyStore().data.xp).toBe(16);
  expect(localStorage.getItem(COLONY_KEY)).toBe('{"xp":12}');
  expect(localStorage.getItem(PLAYER_ID_STORAGE_KEY)).toBe('old-player');
});

it('rolls back the entire import on a malformed record and refuses a corrupt authoritative save', async () => {
  localStorage.setItem(PLAYER_ID_STORAGE_KEY, 'old-player');
  localStorage.setItem(COLONY_KEY, 'not json');
  await expect(hydrateRecords()).rejects.toThrow();
  const db = saves.gameSaves().database(saves.inventorySchema);
  expect(await db.readJSON(PLAYER_ID_STORAGE_KEY)).toBeUndefined();
  localStorage.setItem(COLONY_KEY, '{"xp":5}');
  await restart();
  await saves.gameSaves().database(saves.inventorySchema).saveJSON(COLONY_KEY, { xp: -2 });
  await expect(restart()).rejects.toThrow();
  expect(savedRecord(COLONY_KEY)).toBeUndefined();
  expect(localStorage.getItem(COLONY_KEY)).toBe('{"xp":5}');
});

it('serializes first-use identity creation even across independent clients', async () => {
  const first = saves.gameSaves();
  const second = createTestGameClient();
  try {
    vi.spyOn(saves, 'gameSaves').mockReturnValueOnce(first).mockReturnValueOnce(second);
    const [a, b] = await Promise.all([new Game().getPlayerId(), new Game().getPlayerId()]);
    expect(a).toBe(b);
    expect(await first.database(saves.inventorySchema).readJSON(PLAYER_ID_STORAGE_KEY)).toBe(a);
  } finally {
    second.close();
  }
});

it('combines concurrent gains and deduplicates receipts without notifying before acknowledgement', async () => {
  const event = vi.fn(),
    stop = onExperienceGain(event);
  const once = { source: 'paid', amount: 7, once: { key: 'receipt' } };
  try {
    const gains = Promise.all([
      gainExperience(once),
      gainExperience({ source: 'other', amount: 3 }),
      gainExperience(once),
    ]);
    expect(event).not.toHaveBeenCalled();
    expect(await gains).toEqual(['awarded', 'awarded', 'already-awarded']);
    expect(event).toHaveBeenCalledTimes(2);
    await restart();
    expect(useColonyStore().data.xp).toBe(10);
    expect(await gainExperience(once)).toBe('already-awarded');
  } finally {
    stop();
  }
});

it('keeps failed tick changes out of live actors and reconciles references on retry', async () => {
  const colony = useColonyStore();
  await colony.edit((d) => {
    d.settlers = 1;
    d.food = 4;
  });
  const sites = [{ id: 'home', blueprintId: 'habitat_dome_01', position: { x: 0, y: 0, z: 0 } }];
  await colony.tick(sites, new Map(), 1, 0);
  const live = colony.data,
    resident = live.residents[0];
  expect(resident).toBeDefined();
  const before = JSON.parse(JSON.stringify(live));
  const fail = failRecord();
  await colony.tick([], new Map(), 0, 2);
  expect(live).toEqual(before);
  expect(live.residents[0]).toBe(resident);
  fail.mockRestore();
  await colony.tick([], new Map(), 0, 2);
  expect(colony.data).toBe(live);
  expect(live.clock).toBe(before.clock + 1);
  expect(live.residents[0]).toBe(resident);
});

it('only clears a confirmed quota abort after a successful checkpoint retry', async () => {
  const fail = failRecord();
  await expect(checkpoint(() => undefined)).rejects.toThrow();
  fail.mockRestore();
  await expect(saves.gameSaves().flush()).rejects.toThrow();
  await expect(checkpoint(() => undefined)).resolves.toBeUndefined();
  await expect(saves.gameSaves().flush()).resolves.toBeUndefined();
});

it('rejects a newer error and never recovers a dead client with a checkpoint retry', async () => {
  const first = failRecord();
  await expect(checkpoint(() => undefined)).rejects.toThrow();
  first.mockRestore();
  failRecord();
  expect(await useColonyStore().earn(9)).toBe(false);
  await expect(checkpoint(() => undefined)).rejects.toThrow();
  saves.gameSaves().close();
  await expect(checkpoint(() => undefined)).rejects.toThrow();
  await expect(saves.gameSaves().flush()).rejects.toThrow();
});

it('cannot spawn after an in-flight start is cancelled', async () => {
  const game = new Game();
  let ready!: (id: string) => void;
  vi.spyOn(game, 'getPlayerId').mockImplementation(
    () =>
      new Promise((resolve) => {
        ready = resolve;
      })
  );
  const canvas = vi.spyOn(Canvas, 'setCanvas');
  const enter = game.init();
  game.cleanup();
  ready('cancelled');
  await enter;
  expect(usePlayerStore().selfPlayerId).not.toBe('cancelled');
  expect(canvas).not.toHaveBeenCalled();
});

it('refuses to initialize a scene if building hydration fails', async () => {
  const game = new Game();
  const canvas = vi.spyOn(Canvas, 'setCanvas');
  vi.spyOn(useBuildingStore(), 'initializeBuildingStore').mockRejectedValue(Error('Cannot load'));
  try {
    await expect(game.init()).rejects.toThrow('Cannot load');
    expect(canvas).not.toHaveBeenCalled();
  } finally {
    game.cleanup();
  }
});

it.each([
  [
    'terraform.machine-controls.v1',
    { key: { F: 'F', E: 'F', Power: 'Q' }, pad: { F: 'A', E: 'X', Power: '' } },
  ],
  [
    'terraform.machine-controls.v1',
    { key: { F: 'W', E: 'E', Power: 'Q' }, pad: { F: 'A', E: 'X', Power: '' } },
  ],
  ['terraform-navigation-v1', { waypointLabel: 7 }],
  ['terraform-guidance-v1', { trackedQuestId: false }],
  ['terraform-terr-a-favorites-v1', [{ name: 'Damaged', frame: {} }]],
] as const)('rejects malformed authoritative %s and preserves the row', async (key, value) => {
  const db = saves.gameSaves().database(saves.inventorySchema);
  await db.saveJSON(key, value);
  await expect(hydrateRecords()).rejects.toThrow();
  expect(await db.readJSON(key)).toEqual(value);
});

it.each(['water', 'waypoint'])(
  'rolls back only the failed %s when another map edit succeeds',
  async (first) => {
    const { useNavigationStore } = await import('@/stores/navigationStore');
    const key = 'terraform-navigation-v1',
      map = useNavigationStore();
    const a = { x: 3010, z: 4000 },
      b = { x: 6010, z: 1000 };
    await map.setWaypoint(a, 'A');
    await map.setWaterLevel(20);
    const failed = failRecord(key);
    const setPoint = () => map.setWaypoint(b, 'B'),
      setWater = () => map.setWaterLevel(40);
    const result = await Promise.all(
      first === 'water' ? [setWater(), setPoint()] : [setPoint(), setWater()]
    );
    failed.mockRestore();
    expect(result).toEqual([false, true]);
    expect(map.storageMessage).toMatch(/not saved/);
    expect(map.waypointLabel).toBe(first === 'water' ? 'B' : 'A');
    expect(map.waypoint).toEqual(first === 'water' ? b : a);
    expect(map.planningWaterLevel).toBe(first === 'water' ? 20 : 40);
    expect(savedRecord(key)).toMatchObject({
      waypoint: map.waypoint,
      planningWaterLevel: map.planningWaterLevel,
    });
    const duplicate = failRecord(key);
    await map.setWaypoint(map.waypoint, map.waypointLabel);
    await map.setWaterLevel(map.planningWaterLevel);
    expect(duplicate).not.toHaveBeenCalled();
  }
);

it('never includes a failed sea-level preview in a legacy waypoint-only record', async () => {
  const { useNavigationStore } = await import('@/stores/navigationStore');
  const key = 'terraform-navigation-v1';
  localStorage.setItem(key, JSON.stringify({ waypoint: { x: 1, z: 1 } }));
  await hydrateRecords();
  const map = useNavigationStore();
  const failed = failRecord(key);
  try {
    expect(await Promise.all([map.setWaterLevel(40), map.setWaypoint({ x: 3, z: 4 })])).toEqual([
      false,
      true,
    ]);
  } finally {
    failed.mockRestore();
  }
  await restart();
  expect(useNavigationStore().planningWaterLevel).toBe(256);
  expect(useNavigationStore().waypoint).toEqual({ x: 3, z: 4 });
});

it.each([false, true])(
  'keeps delayed craft hooks with their owner and skips replaced clients (replaced %s)',
  async (replace) => {
    const { startColonyExperience } = await import('@/services/ColonyExperience');
    const { useInventoryStore } = await import('@/stores/inventoryStore');
    const { useProductionStore } = await import('@/stores/productionStore');
    const { productionItem } = await import('@/models/machines/Production');
    const a = useColonyStore(),
      buildings = useBuildingStore(),
      inventory = useInventoryStore();
    usePlayerStore().setPlayerId('crafter');
    await inventory.initializeInventory('crafter');
    await useProductionStore().load();
    await inventory.addItem('crafter', productionItem('iron', 2));
    const switchOnSuccess = buildings.$onAction(({ name, after }) => {
      if (name === 'craftRecipe')
        after(() => {
          if (replace) saves.setGameSaveClient(createTestGameClient());
        });
    });
    const stop = startColonyExperience();
    try {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const blocked = saves.gameSaves().withCommand('inventory', () => gate);
      const crafting = buildings.craftRecipe('craft_wire');
      setActivePinia(createPinia());
      const b = useColonyStore();
      release();
      await blocked;
      expect((await crafting).success).toBe(true);
      await saves.gameSaves().flush();
      expect(a.data.xp).toBe(replace ? 0 : 1);
      expect(b.data.xp).toBe(0);
      if (replace) expect(savedRecord(COLONY_KEY)).toBeUndefined();
    } finally {
      stop();
      switchOnSuccess();
    }
  }
);

it('keeps late production publication on its original Pinia store', async () => {
  const { useInventoryStore } = await import('@/stores/inventoryStore');
  const { useProductionStore } = await import('@/stores/productionStore');
  localStorage.setItem(COLONY_KEY, '{"xp":2}');
  await hydrateRecords();
  const a = useColonyStore();
  usePlayerStore().setPlayerId('producer');
  await useInventoryStore().initializeInventory('producer');
  const p = useProductionStore();
  await p.load();
  const saving = p.transact(({ colony }) => {
    colony.stage({ xp: 5 });
    return '';
  });
  setActivePinia(createPinia());
  const b = useColonyStore();
  expect(await saving).toBe(true);
  expect(a.data.xp).toBe(5);
  expect(b.data.xp).toBe(2);
});

it('refuses failed polar data and cancellation after polar load before installing a manager', async () => {
  const { useInventoryStore } = await import('@/stores/inventoryStore');
  const { default: TerrainInitService } = await import('@/services/TerrainInitService');
  const { Vector3 } = await import('@babylonjs/core');
  const original = window.terrainManager;
  const load = vi.spyOn(useInventoryStore(), 'loadPolarDeposits').mockResolvedValueOnce(false);
  await expect(TerrainInitService.init(Vector3.Zero())).rejects.toThrow(/polar/);
  expect(window.terrainManager).toBe(original);
  let current = true;
  load.mockResolvedValueOnce(true);
  const pending = TerrainInitService.init(Vector3.Zero(), () => current);
  current = false;
  await pending;
  expect(window.terrainManager).toBe(original);
});

it('keeps the latest immediate quality and supersampling choices through an older native failure', async () => {
  await restart();
  const { usePerformanceStore } = await import('@/stores/performanceStore');
  const store = usePerformanceStore();
  const mode = 'terraform-performance-v1';
  const detail = 'terraform-supersample-v1';
  for (const field of ['mode', 'supersample'] as const) {
    const abort = failRecord(field === 'mode' ? mode : detail);
    try {
      const pending =
        field === 'mode'
          ? [store.setMode('high'), store.setMode('auto'), store.setMode('high')]
          : [store.setSupersample(true), store.setSupersample(false), store.setSupersample(true)];
      expect(store.saving).toBe(3);
      await pending[0];
      expect(store[field]).toBe(field === 'mode' ? 'high' : true);
      await Promise.all(pending);
      expect(store[field]).toBe(field === 'mode' ? 'high' : true);
      expect(store.saving).toBe(0);
      expect(store.storageMessage).toBe('');
    } finally {
      abort.mockRestore();
    }
  }
  await restart();
  expect(usePerformanceStore()).toMatchObject({ mode: 'high', supersample: true });
});

it('rolls a failed quality change back to the worker-confirmed choice even with an initial URL override', async () => {
  const url = location.href;
  try {
    history.replaceState({}, '', '?quality=low');
    await restart();
    const { usePerformanceStore } = await import('@/stores/performanceStore');
    const store = usePerformanceStore();
    expect(store.mode).toBe('low');
    await store.setMode('high');
    failRecord('terraform-performance-v1');
    await Promise.all([store.setMode('balanced'), store.setSupersample(true)]);
    expect(store.mode).toBe('high');
    expect(store.supersample).toBe(true);
    expect(store.storageMessage).toContain('Could not save');
    expect(savedRecord('terraform-performance-v1')).toBe('high');
    await store.setMode('balanced');
    expect(store.storageMessage).toBe('');
    expect(savedRecord('terraform-performance-v1')).toBe('balanced');
  } finally {
    history.replaceState({}, '', url);
  }
});

it('blocks room boot and mutations before accessing solo saves pending replica integration', async () => {
  const { worldScope } = await import('@/services/shared/WorldScope');
  const { withSharedMutation, connectColony } = await import('@/services/shared/SharedClient');
  const before = worldScope.code;
  const attempt = vi.fn();
  try {
    worldScope.code = 'ABCDEFGH';
    expect(() => saves.gameSaves()).toThrow('room-scoped');
    expect(() => withSharedMutation(attempt)).toThrow('room-scoped');
    expect(attempt).not.toHaveBeenCalled();
    await expect(connectColony()).rejects.toThrow('room-scoped');
  } finally {
    worldScope.code = before;
  }
});
