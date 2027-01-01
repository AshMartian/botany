import 'fake-indexeddb/auto';
import { useTerrainStore, type TerrainChunkData } from '@/stores/terrainStore';
import { createServer } from 'node:http';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  Mesh,
  VertexData,
  PickingInfo,
  NullEngine,
  Scene,
  Vector3,
  Quaternion,
} from '@babylonjs/core';
// @ts-expect-error Native Node service has no TypeScript declarations.
import { createColonies } from '@/server/colonies.mjs';
import {
  gameSaves,
  flushSaves,
  setGameSaveClient,
  inventorySchema,
  terrainSchema,
  buildingSchema,
} from '@/services/GameSaves';
import { hydrateRecords } from '@/services/GameRecords';
import { SaveClient, type RoomHydrate } from '@/services/saves';
import { RoomNetwork } from '@/services/saves/roomNetwork';
import { toPatch } from '@/services/saves/roomRecords';
import { DOME, newBiosphere, newHabitat } from '@/models/biology/Biosphere';
import { createCraftedItem } from '@/models/building/CraftingRecipe';
import { operator } from '@/models/machines/ToolControl';
import TerrainChunk from '@/models/terrain/TerrainChunk';
import TerrainModificationManager from '@/models/terrain/TerrainModificationManager';
import { buildTerrainMeshBuffers } from '@/models/terrain/HeightmapParser';
import collector from '@/services/RegolithCollector';
import { gameValidators } from '@/services/saves/gameValidators';
import { TestSavePort } from './testTransport';
import { startSharedView } from '@/services/shared/SharedView';
import * as shared from '@/services/shared/SharedClient';
import { withSharedMutation } from '@/services/shared/SharedActions';
import { checkpoint } from '@/services/MissionCheckpoint';
import BuildingSpawnService from '@/services/BuildingSpawnService';
import { remoteHeight, remoteObstacles, warmRemoteTerrain } from '@/services/RemoteTerrain';
import WorldManager from '@/models/terrain/WorldManager';
import { groundDeposit, productionItem, unitFor } from '@/models/machines/Production';
import { TANK } from '@/models/machines/Irrigation';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useUtilityStore } from '@/stores/utilityStore';
import { useRecoveryStore } from '@/stores/recoveryStore';
import { usePlaytestStore } from '@/stores/playtestStore';
import type { PlaytestRecord } from '@/models/machines/OnboardingMetrics';
import { useQuarryStore } from '@/stores/quarryStore';

vi.mock('@/services/BuildingPlacementService', () => ({ historyPlacementIssue: () => '' }));
vi.mock('@/services/shared/WorldScope', () => ({
  worldScope: { code: '' },
  sharedActive: () => true,
}));

let player: string, code: string, token: string;
let close: () => Promise<void>;
let peer: SaveClient;
let scene: Scene;
let hydrate: RoomHydrate | undefined;
let intercept: (send: () => Promise<Response>, init: RequestInit) => Promise<Response>;
const pass = (send: () => Promise<Response>) => send();
const realFetch = globalThis.fetch;
const fresh = () => new SaveClient(new TestSavePort(gameValidators));

async function enter() {
  hydrate = undefined;
  const client = fresh();
  const id = await client.joinRoom(code ? { code, token } : {});
  player = id.playerId;
  code = id.code;
  token = id.token;
  shared.sharedStatus.connection = 'connected';
  setGameSaveClient(client, fresh());
  setActivePinia(createPinia());
  await hydrateRecords('device');
  await client.initializeRoom(undefined, async (change, owner) => {
    if (change.reset || change.stores.includes('game-json')) await hydrateRecords('room', owner);
    await hydrate?.(change, owner);
  });
  usePlayerStore().setPlayerId(player);
  // This headless fixture owns the606m colony; it has no rendering pose pulse.
  shared.sharedStatus.activity=[{id:player,x:606,y:3,z:606,yaw:0,chart:'raster'}];
  await useInventoryStore().initializeInventory(player);
  expect(await useProductionStore().load()).toBe(true);
  await useBuildingStore().initializeBuildingStore();
  await startSharedView(scene);
}
beforeEach(async () => {
  code = token = '';
  localStorage.clear();
  WorldManager.setGlobalPlayerPosition(Vector3.Zero(), 'raster');
  scene = new Scene(new NullEngine());
  vi.spyOn(shared, 'bindSharedView').mockImplementation((view) => {
    hydrate = view.hydrate;
    return () => undefined;
  });
  vi.spyOn(BuildingSpawnService, 'spawnPlacedBuildings').mockResolvedValue(undefined);
  const service = createColonies({ filename: ':memory:' });
  const server = createServer((req, res) => void service.handle(req, res));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw Error('Missing address.');
  const base = 'http://127.0.0.1:' + addr.port;
  intercept = pass;
  vi.stubGlobal('fetch', (path: string, init: RequestInit) => {
    const send = () => realFetch(base + path, init);
    return path.endsWith('/commit') ? intercept(send, init) : send();
  });
  close = async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    service.close();
  };
  await enter();
  peer = fresh();
  await peer.joinRoom({ code });
  await peer.initializeRoom(undefined, async () => undefined);
});
afterEach(async () => {
  operator.value = undefined;
  scene.getEngine().dispose();
  peer?.close();
  setGameSaveClient(fresh());
  shared.sharedStatus.connection = 'connected';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await close();
});
const site = (id: string, blueprintId: string, x = 0, z = 0) => {
  const point = { x: 606 + x, y: 3, z: 606 + z };
  return {
    id,
    blueprintId,
    position: point,
    globalPosition: point,
    placedByPlayerId: player,
    rotation: { x: 0, y: 0, z: 0, w: 1 },
  };
};
async function place(...sites: PlacedBuildingData[]) {
  await gameSaves().withRoomCommand((owner) =>
    gameSaves()
      .database(buildingSchema, owner)
      .transaction(async (tx) => {
        for (const row of sites) await tx.objectStore('placed-structures').put(row);
      })
  );
}
function gate() {
  let signal!: () => void;
  const wait = new Promise<void>((resolve) => {
    signal = resolve;
  });
  return { signal, wait };
}

it('commissions an automatic room quarry on wait 1 in one tick with one charge across rejoin', async () => {
  const mine = site('mine', 'excavator_01');
  await place(
    mine,
    site('truck', 'hauler_01', 14, 10),
    site('depot', 'storage_depot_01', 28, 0),
    site('power', 'solar_array_01', 16, -22),
    site('pad', 'rover_pad_01', -12, 16)
  );
  const p = useProductionStore();
  expect(
    await p.transact(({ production: s }) => {
      const cell = groundDeposit(mine, s.groundSpent);
      s.groundSpent[cell.key] = cell.capacity;
      (s.groundCapacity ??= {})[cell.key] = cell.capacity;
      unitFor(s, 'depot').stock = { iron: 9, wire: 6, regolith: 6 };
      s.quarries = { proven: true, orders: [] };
      return '';
    }),
    p.message
  ).toBe(true);
  expect(await p.configureRoute('truck', 'mine', 'depot', 'regolith'), p.message).toBe(true);
  expect(await useQuarryStore().configure('mine', ['truck'], 1), useQuarryStore().message).toBe(
    true
  );
  expect(
    await p.transact(({ production: s }) => {
      if (!s.quarries) throw Error('No replacement order.');
      s.quarries.orders[0].wait = 1;
      return '';
    })
  ).toBe(true);
  const ground = {
    engineOrigin: { x: 0, z: 0 },
    ground: { sample: () => 3, obstacles: [] },
    excavate: () => true,
  };
  await withSharedMutation((owner) => p.tick(() => ground, undefined, owner));
  function check() {
    const state = useProductionStore().data;
    const rigs = useBuildingStore().placedBuildings.filter((b) => b.replacesQuarryId === 'mine');
    expect(rigs, JSON.stringify(state.quarries)).toHaveLength(1);
    expect(state.quarries?.orders[0]).toMatchObject({ sourceId: rigs[0].id, budget: 0 });
    expect(state.units.depot.stock).toMatchObject({ iron: 6, wire: 4, regolith: 4 });
    expect(useColonyStore().data.disabled.mine).toBe(true);
    return rigs[0].id;
  }
  const replacement = check();
  await enter();
  expect(check()).toBe(replacement);
});
const turn = Quaternion.Identity();
const flat = { regolithNeeded: 0, regolithYield: 0 };
const position = new Vector3(0, 0, 5);
function begin(id?: string) {
  const b = useBuildingStore();
  b.worldBuild = { focusId: '', moving: id ? { id, planned: true } : undefined };
  b.selectBlueprintToBuild('replicator_01');
  b.setPlacementStatus(true);
  return b;
}
const grant = (n: number) => useInventoryStore().addItem(player, productionItem('regolith', n));
const total = () => useBuildingStore().getResourceCount('Regolith');
const refuse = async () => new Response('{"rejected":true}', { status: 409 });
it('records a planned move, replays both directions and preserves both stacks on rejected actions', async () => {
  await grant(5);
  const b = begin();
  const id = await b.confirmWorksite(position, turn, 0);
  if (!id) throw Error(String(b.placementError));
  const pose = () => useProductionStore().data.worksites?.[id].building.position;
  begin(id);
  expect(await b.confirmPlacement(new Vector3(6, 0, 0), turn, flat), b.placementError ?? '').toBe(
    true
  );
  expect(pose()?.x).toBe(6);
  expect(await b.undoConstruction(), b.placementError ?? '').toMatchObject({ id });
  expect(pose()?.z).toBe(5);
  expect(await b.redoConstruction()).toMatchObject({ id });
  expect(pose()?.x).toBe(6);
  const stacks = () => JSON.stringify([b.undoStack, b.redoStack]);
  let old = stacks();
  intercept = refuse;
  await expect(b.undoConstruction()).rejects.toMatchObject({ name: 'RoomRejected' });
  expect(stacks()).toBe(old);
  intercept = pass;
  expect(await b.undoConstruction()).toMatchObject({ id });
  old = stacks();
  begin(id);
  intercept = refuse;
  await expect(b.confirmPlacement(new Vector3(8, 0, 0), turn, flat)).rejects.toMatchObject({
    name: 'RoomRejected',
  });
  expect(stacks()).toBe(old);
  expect(pose()?.z).toBe(5);
  expect(total()).toBe(5);
});

it.each(['accepted', 'rejected', 'uncertain'])(
  'holds paid placement and each yield until a room receipt (%s)',
  async (outcome) => {
    await grant(10);
    const b = begin(),
      held = gate(),
      release = gate();
    let attempts = 0;
    intercept = async (send) => {
      attempts++;
      const response = outcome === 'rejected' ? await refuse() : await send();
      held.signal();
      await release.wait;
      if (outcome === 'uncertain') throw Error('Lost reply');
      return response;
    };
    const before = () => {
      expect(total()).toBe(10);
      expect(b.placedBuildings).toHaveLength(0);
      expect(b.undoStack).toHaveLength(0);
    };
    const result = b.confirmPlacement(position, turn, { ...flat, regolithYield: 2 });
    await held.wait;
    before();
    release.signal();
    if (outcome === 'accepted') {
      expect(await result).toBe(true);
      expect(total()).toBe(9);
      expect(b.placedBuildings).toHaveLength(1);
    } else {
      await expect(result).rejects.toThrow();
      before();
      expect(gameSaves().unavailable).toBe(outcome === 'uncertain');
      if (outcome === 'uncertain') await expect(flushSaves()).rejects.toThrow();
    }
    expect(attempts).toBe(outcome === 'uncertain' ? 2 : 1);
  }
);
it('declines full-pack bottling without exposing an outbox or poisoning checkpoints', async () => {
  await place(site('tank', TANK), site('source', 'water_extractor_01'));
  const c = useColonyStore(),
    pack = useInventoryStore(),
    water = useUtilityStore();
  expect(
    await c.edit((d) => {
      d.stored.tank = 5;
    })
  ).toBe(true);
  const xp = c.data.xp;
  await grant(1);
  const size = pack.maxInventorySize;
  pack.maxInventorySize = 1;
  const spent = JSON.stringify(c.data.spent);
  expect(await water.transfer('tank', 'bottle', 1)).toBe(false);
  expect(water.message).toContain('inventory space');
  expect(await water.extract('source')).toBe(false);
  expect(water.message).toContain('inventory space');
  expect(JSON.stringify(c.data.spent)).toBe(spent);
  expect(c.data.stored.tank).toBe(5);
  expect(c.data.xp).toBe(xp);
  expect(c.data.waterOutbox).toEqual({});
  expect(pack.getItemById('water')).toBeFalsy();
  await peer.refreshRoom();
  expect(await peer.database(inventorySchema).readJSON('terraform-colony-v1')).toMatchObject({
    stored: { tank: 5 },
    waterOutbox: {},
  });
  pack.maxInventorySize = size;
  await checkpoint(() => undefined);
  expect(await water.transfer('tank', 'bottle', 1)).toBe(true);
  await flushSaves();
  expect(c.data.stored.tank).toBe(4);
});

const key = '4_6',
  x = 4 * 128 + (10 * 128) / 127,
  z = 6 * 128 + (11 * 128) / 127;
function tile(height: number, mined: boolean): TerrainChunkData {
  const base = useTerrainStore().emptyChunk(key);
  delete base.resourcesPending;
  return {
    ...base,
    baseGrid: new Float32Array(128 * 128).fill(0.4),
    vertexData: [{ x: 10, y: 11, height }],
    resourceNodes: [
      {
        x: 10,
        y: 11,
        z: 0,
        nodeId: 'vein',
        type: 'iron',
        quantity: mined ? 0 : 3,
        mined,
        loose: false,
      },
    ],
  };
}
async function grade(height: number, mined: boolean) {
  await peer.withRoomCommand((owner) =>
    peer.database(terrainSchema, owner).put('terrain-chunks', tile(height, mined), key)
  );
}
async function checkTile(height: number, mined: boolean) {
  await warmRemoteTerrain(x, z);
  expect(remoteHeight(x, z)).toBeCloseTo(height, 5);
  expect(remoteObstacles().some((node) => node.id === 'resource_vein')).toBe(!mined);
}
it('a lost reply followed by a peer terrain edit publishes only the newer replay revision', async () => {
  const store = useTerrainStore();
  const refresh = vi.fn();
  vi.stubGlobal('terrainManager', {
    loadedChunks: new Map([[key, { getPersistenceKey: () => key, refreshSharedTerrain: refresh }]]),
    syncChunkNormals: vi.fn(),
  });
  await grade(1, false);
  await gameSaves().refreshRoom();
  // A different browser does not share our origin's IndexedDB lock.
  const other = await RoomNetwork.join({ code });
  let replayed = false,
    latest = 0;
  intercept = async (send) => {
    const response = await send();
    if (replayed) return response;
    replayed = true;
    const { fence, revision } = await other.begin(0, 'action');
    const patch = toPatch(
      { db: terrainSchema.name, store: 'terrain-chunks', key, value: tile(7, true) },
      other.identity.playerId,
      gameValidators
    );
    latest = (await other.commit(fence, revision, [patch])).revision;
    throw Error('Reply lost after SQL');
  };
  await store.updateVerticesBatch(key, [{ x: 10, y: 11, properties: { height: 2 } }]);
  expect(replayed).toBe(true);
  expect(store.chunks[key].vertexData[0].height).toBe(7);
  expect(refresh.mock.calls.at(-1)?.[0].resourceNodes[0].mined).toBe(true);
  expect(latest).toBeGreaterThan(0);
  expect(gameSaves().roomRevision).toBe(latest);
});
it('invalidates remote height, obstacles and pending reads across room deltas and reset', async () => {
  await grade(1, false);
  await gameSaves().refreshRoom();
  await checkTile(1, false);
  await grade(2, true);
  await gameSaves().refreshRoom();
  await checkTile(2, true);
  await grade(3, false);
  await gameSaves().refreshRoom(true);
  await checkTile(3, false);
  const terrain = useTerrainStore(),
    start = gate(),
    release = gate();
  const read = terrain.loadPersistedChunk;
  vi.spyOn(terrain, 'loadPersistedChunk').mockImplementationOnce(async (...args) => {
    const row = await read(...args);
    start.signal();
    await release.wait;
    return row;
  });
  await gameSaves().refreshRoom(true);
  const old = warmRemoteTerrain(x, z);
  await start.wait;
  await grade(4, true);
  await gameSaves().refreshRoom();
  await checkTile(4, true);
  release.signal();
  await old;
  await checkTile(4, true);
});

it.each(['accepted', 'rejected', 'uncertain'])(
  'delays a loaded shovel mesh, paint, roots, pack and XP until a receipt (%s)',
  async (outcome) => {
    const center = (64 * 128) / 127;
    const baseGrid = new Float32Array(128 * 128).fill(10 / 512);
    const { positions, indices } = buildTerrainMeshBuffers({
      heightmapData: baseGrid,
      chunkX: 0,
      chunkY: 0,
      chunkSize: 128,
      resolution: 128,
      heightScale: 512,
      skirtDepth: 2,
    });
    const initial = positions[(64 * 128 + 64) * 3 + 1];
    const point = { x: center + 10, y: initial, z: center };
    await place({ ...site('dome', DOME), position: point, globalPosition: point });
    const p = useProductionStore(),
      pack = useInventoryStore(),
      c = useColonyStore();
    expect(
      await p.transact(({ production: s }) => {
        s.biology = newBiosphere();
        s.biology.beds.dome = { ...newHabitat('dome'), growth: 1 };
        return '';
      }),
      p.message
    ).toBe(true);
    await pack.addItem(player, createCraftedItem('shovel'));
    const shovel = pack.getItemById('shovel');
    if (!shovel) throw Error('Missing shovel');
    await pack.equipItem(player, shovel.stackId);
    const terrain = new TerrainChunk(0, 0, 128, scene);
    const mesh = new Mesh('terrain_chunk_0_0', scene);
    mesh.metadata = { isTerrainChunk: true, terrainChunk: terrain };
    const data = new VertexData();
    data.positions = positions;
    data.indices = indices;
    data.normals = new Float32Array(positions.length);
    data.applyToMesh(mesh, true);
    const paint = new Uint8Array(64 * 64 * 4);
    Object.assign(terrain, { mesh, baseGrid, splatBuffer: paint, splatMap: { update: vi.fn() } });
    vi.stubGlobal('terrainManager', {
      loadedChunks: new Map([['0_0', terrain]]),
      syncChunkNormals: vi.fn(),
    });
    vi.stubGlobal('scene', scene);
    TerrainModificationManager.getInstance().setScene(scene);
    const hit = new PickingInfo();
    hit.pickedMesh = mesh;
    hit.pickedPoint = new Vector3(center, initial, center);
    const height = () => mesh.getVerticesData('position')?.[(64 * 128 + 64) * 3 + 1];
    const integrity = () => p.data.biology?.beds.dome.rootIntegrity ?? 1;
    const painted = () => paint.some((v, i) => i % 4 === 1 && v > 0);
    const held = gate(),
      release = gate();
    const beforeXp = c.data.xp;
    const report = vi.fn();
    intercept = async (send) => {
      const response = outcome === 'rejected' ? await refuse() : await send();
      held.signal();
      await release.wait;
      if (outcome === 'uncertain') throw Error('Lost reply');
      return response;
    };
    const before = () => {
      expect(height()).toBeCloseTo(initial);
      expect(painted()).toBe(false);
      expect(integrity()).toBe(1);
      expect(total()).toBe(0);
      expect(c.data.xp).toBe(beforeXp);
      expect(report).not.toHaveBeenCalled();
    };
    const now = Date.now() + 100000 * (['accepted', 'rejected', 'uncertain'].indexOf(outcome) + 1);
    vi.spyOn(Date, 'now').mockReturnValue(now);
    expect(collector.canInteract(hit)).toBe(true);
    before();
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const result = collector.onInteract(hit, undefined, report);
    await Promise.race([
      held.wait,
      result.then(() => {
        throw Error('No shovel commit');
      }),
    ]);
    before();
    release.signal();
    await result;
    if (outcome === 'accepted') {
      expect(height()).toBeCloseTo(initial - 0.38);
      expect(painted()).toBe(true);
      expect(integrity()).toBeLessThan(1);
      expect(total()).toBe(1);
      expect(c.data.xp).toBe(beforeXp + 1);
      expect(report).toHaveBeenCalledOnce();
      expect(warning).not.toHaveBeenCalled();
    } else {
      before();
      expect(warning).toHaveBeenCalledWith(
        'Regolith collection requires save recovery:',
        expect.any(Error)
      );
      expect(gameSaves().unavailable).toBe(outcome === 'uncertain');
    }
  }
);

it.each(['accepted', 'uncertain'])(
  'publishes the active Terr-C tool result only on receipt (%s)',
  async (outcome) => {
    await place(site('mine', 'excavator_01'), site('power', 'solar_array_01', 16, -22));
    const p = useProductionStore();
    expect(
      await p.transact(({ production: s }) => {
        unitFor(s, 'mine').progress = 4;
        return '';
      })
    ).toBe(true);
    const held = gate(),
      release = gate();
    intercept = async (send) => {
      const response = await send();
      held.signal();
      await release.wait;
      if (outcome === 'uncertain') throw Error('Lost reply');
      return response;
    };
    const operate = vi.fn(() => ({ status: 'Tool saved', credited: true }));
    const ground = {
      engineOrigin: { x: 0, z: 0 },
      ground: { sample: () => 3, obstacles: [] },
      operate,
    };
    operator.value = {
      id: 'mine',
      tool: 'bucket',
      shot: { tool: 'bucket', heading: 0, reach: 4, pitch: 0 },
    };
    const result = withSharedMutation((owner) => p.tick(() => ground, undefined, owner));
    await held.wait;
    expect(operate).toHaveBeenCalledOnce();
    expect(operator.value.result).toBeUndefined();
    release.signal();
    if (outcome === 'accepted') {
      await result;
      expect(operator.value.result?.credited).toBe(true);
    } else {
      await expect(result).rejects.toThrow();
      expect(operator.value.result).toBeUndefined();
      expect(gameSaves().unavailable).toBe(true);
    }
  }
);

it('declines dismantling after an admitted peer fills the depot and still checkpoints', async () => {
  await place(site('depot', 'storage_depot_01', 14));
  const held = gate(),
    release = gate(),
    recovery = useRecoveryStore();
  const deposit = peer.withRoomCommand(async (owner) => {
    const db = peer.database(inventorySchema, owner);
    const saved = await db.get('player-inventories', 'terraform-production-v1');
    unitFor(saved, 'depot').stock.iron = 1;
    await db.put('player-inventories', saved, 'terraform-production-v1', 'production');
    held.signal();
    await release.wait;
  });
  await held.wait;
  expect(recovery.blocked('depot', 'salvage')).toBe('');
  const removal = recovery.dismantle('depot');
  expect(recovery.busy).toBe(true);
  release.signal();
  await deposit;
  expect(await removal).toBe(false);
  expect(recovery.message).toContain('Empty the stock');
  const p = useProductionStore().data;
  expect(p.units.depot.stock.iron).toBe(1);
  expect(p.recovery?.['building:depot']).toBeUndefined();
  expect(useBuildingStore().sitesById.has('depot')).toBe(true);
  expect(useInventoryStore().items).toEqual([]);
  await checkpoint(() => undefined);
});

for (const command of ['water', 'dismantle', 'pricing', 'trade'] as const)
  it.each(['accepted', 'rejected', 'uncertain'])(
    'holds ' + command + ' effects through admission and receipt (%s)',
    async (outcome) => {
      await place(
        site('tank', TANK, 14),
        site('home', 'habitat_dome_01', -14),
        site('pad', 'landing_pad_01', 0, 16),
        { ...site('depot', 'storage_depot_01', 20), paidMaterials: { Iron: 2 } }
      );
      const p = useProductionStore(),
        b = useBuildingStore(),
        r = useRecoveryStore(),
        c = useColonyStore(),
        u = useUtilityStore();
      expect(
        await c.edit((d) => {
          d.stored.tank = 3;
        })
      ).toBe(true);
      const held = gate(),
        release = gate();
      intercept = async (send) => {
        const response = outcome === 'rejected' ? await refuse() : await send();
        held.signal();
        await release.wait;
        if (outcome === 'uncertain') throw Error('Lost reply');
        return response;
      };
      const actions = {
        water: () => u.transfer('tank', 'bottle', 1),
        trade: () => p.configureTrade('pad', 'silicon', 'depot', 'depot', false),
        dismantle: () => r.dismantle('depot'),
        pricing: () => b.setFurniturePricing('home', 'components'),
      };
      const action = actions[command]().catch(() => false);
      const busy = () =>
        ({ water: u.busy, trade: p.busy, dismantle: r.busy, pricing: b.isPlacementPending })[
          command
        ];
      const check = (ok = false) => {
        expect(c.data.stored.tank).toBe(ok && command === 'water' ? 2 : 3);
        expect(useInventoryStore().getItemById('water')?.quantity ?? 0).toBe(
          ok && command === 'water' ? 1 : 0
        );
        expect(b.sitesById.has('depot')).toBe(!(ok && command === 'dismantle'));
        expect(b.sitesById.get('home')?.fabPricing).toBe(
          ok && command === 'pricing' ? 'components' : undefined
        );
        expect(!!p.data.trades?.pad).toBe(ok && command === 'trade');
        if (!ok)
          expect([p.message, r.message, u.message].join(' ')).not.toMatch(
            /Dismantled|Paid trade saved|Received/
          );
      };
      expect(busy()).toBe(true);
      await held.wait;
      expect(busy()).toBe(true);
      check();
      release.signal();
      expect(await action).toBe(outcome === 'accepted');
      expect(busy()).toBe(false);
      check(outcome === 'accepted');
      expect(gameSaves().unavailable).toBe(outcome === 'uncertain');
      if (outcome === 'uncertain') await expect(flushSaves()).rejects.toThrow();
    }
  );

it('pins a paid preview through admission and receipt and rechecks its quote', async () => {
  await grant(9);
  const b = begin(),
    held = gate(),
    release = gate();
  intercept = async (send) => {
    const reply = await send();
    held.signal();
    await release.wait;
    return reply;
  };
  const pose = new Vector3(4, 0, 3),
    quote = { ...flat, regolithNeeded: 1 };
  const request = b.confirmPlacement(pose, turn, quote);
  const switchTool = () => {
    expect(b.isPlacementPending).toBe(true);
    b.cancelPlacement();
    b.selectBlueprintToBuild('storage_depot_01');
    expect(b.selectedBlueprintId).toBe('replicator_01');
  };
  switchTool();
  pose.x = 100;
  quote.regolithNeeded = 4;
  await held.wait;
  switchTool();
  expect(total()).toBe(9);
  release.signal();
  expect(await request).toBe(true);
  expect(b.placedBuildings[0]).toMatchObject({
    blueprintId: 'replicator_01',
    position: { x: 4, z: 3 },
  });
  expect(total()).toBe(5);
  expect(b.isPlacementPending).toBe(false);
  begin();
  expect(await b.confirmPlacement(position, turn, { ...flat, revalidate: () => false })).toBe(
    false
  );
  expect(b.placementError).toContain('Review');
  expect(total()).toBe(5);
  expect(b.placedBuildings).toHaveLength(1);
});

it('exports clean shared feedback read-only, merges unrelated samples and fences replaced measurements', async () => {
  const play = usePlaytestStore(),
    key = 'terraform-playtest-v1';
  expect(await play.start()).toBe(true);
  const peerEdit = (edit: (row: PlaytestRecord) => void) =>
    peer.withRoomCommand(async (owner) => {
      const db = peer.database(inventorySchema, owner);
      const row = await db.readJSON<PlaytestRecord>(key, 'playtest');
      if (!row) throw Error('Missing fixture record');
      edit(row);
      await db.saveJSON(key, row, 'playtest');
    });
  await peerEdit((row) => {
    row.feedback = 'Peer text';
  });
  const clicked = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => undefined);
  const create = vi.fn(() => 'blob:fixture');
  let finishRevocation!: () => void;
  const revoked = new Promise<void>((resolve) => {
    finishRevocation = resolve;
  });
  const revoke = vi.fn(() => finishRevocation());
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = create;
      static revokeObjectURL = revoke;
    }
  );
  let commits = 0;
  intercept = (send) => {
    commits++;
    return send();
  };
  await play.download();
  expect(clicked).toHaveBeenCalledTimes(1);
  // Download cleanup is intentionally delayed by one second. Finish that
  // browser callback before afterEach restores this test's URL implementation.
  await revoked;
  expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:fixture');
  expect(commits).toBe(0);
  expect(play.record?.feedback).toBe('Peer text');
  play.editFeedback('My draft');
  await peerEdit((row) => {
    row.foregroundSeconds = 12;
  });
  expect(await play.persist()).toBe(true);
  expect(play.record).toMatchObject({ feedback: 'My draft', foregroundSeconds: 12 });
  play.editFeedback('Unsent');
  await peerEdit((row) => {
    row.feedback = 'Competing';
  });
  expect(await play.persist()).toBe(false);
  expect(play.conflict).toBe('Competing');
  expect(play.record?.feedback).toBe('Unsent');
  if (!play.record) throw Error('Missing measurement.');
  const old = play.record.id;
  await peerEdit((row) => {
    row.id = 'replacement';
    row.foregroundSeconds = 0;
    row.feedback = 'Fresh';
  });
  const pending = play.tick(2, true);
  play.tick(4, true);
  await pending;
  await play.drainSamples();
  expect(play.priorDraft).toEqual({ id: old, feedback: 'Unsent' });
  expect(play.record).toMatchObject({ id: 'replacement', foregroundSeconds: 0, feedback: 'Fresh' });
  intercept = refuse;
  expect(await play.start()).toBe(false);
  expect(play.record?.id).toBe('replacement');
  intercept = pass;
  await play.tick(1, true);
  await enter();
  expect(usePlaytestStore().record).toMatchObject({
    id: 'replacement',
    foregroundSeconds: 1,
    feedback: 'Fresh',
  });
});

async function holdFirstFeedback() {
  const play = usePlaytestStore();
  expect(await play.start()).toBe(true);
  const held = gate(),
    release = gate();
  let commits = 0;
  intercept = async (send) => {
    const response = await send();
    if (++commits === 1) {
      held.signal();
      await release.wait;
    }
    return response;
  };
  play.editFeedback('first');
  const first = play.persist();
  await held.wait;
  return { play, first, release: release.signal, commits: () => commits };
}

it.each(['second', '', 'first'])(
  'confirms successive room feedback %j before export and rejoin',
  async (text) => {
    const { play, first, release, commits } = await holdFirstFeedback();
    const clicked = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    const create = vi.fn<(blob: Blob) => string>().mockReturnValue('blob:feedback');
    let finishRevocation!: () => void;
    const revoked = new Promise<void>((resolve) => {
      finishRevocation = resolve;
    });
    const revoke = vi.fn(() => finishRevocation());
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = create;
        static revokeObjectURL = revoke;
      }
    );
    const earlyExport = text === 'second' ? play.download() : undefined;
    play.editFeedback(text);
    const second = play.persist();
    const repeated = play.persist();
    const exporting = earlyExport ?? play.download();
    const early = await Promise.race([
      second,
      repeated,
      new Promise<void>((resolve) => setTimeout(resolve, 0)),
    ]);
    release();
    expect(early).toBeUndefined();
    expect(await Promise.all([first, second, repeated])).toEqual([true, true, true]);
    await exporting;
    expect(clicked).toHaveBeenCalledTimes(1);
    await revoked;
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:feedback');
    expect(commits()).toBe(text === 'first' ? 1 : 2);
    expect(play.record?.feedback).toBe(text);
    expect(play.feedbackBase).toBe(text);
    expect(play.conflict).toBeNull();
    expect(play.storageMessage).toBe('');
    const reader = new FileReader();
    const contents = new Promise<string>((resolve) => {
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(create.mock.calls[0][0]);
    });
    expect(JSON.parse(await contents).feedback).toBe(text);
    await enter();
    expect(usePlaytestStore().record?.feedback).toBe(text);
  }
);

it('preserves an unblurred clear across room feedback hydration', async () => {
  const { play, first, release } = await holdFirstFeedback();
  play.editFeedback('');
  release();
  expect(await first).toBe(true);
  expect(play.record?.feedback).toBe('');
  expect(play.feedbackBase).toBe('first');
  expect(play.conflict).toBeNull();
  expect(await play.persist()).toBe(true);
  await enter();
  expect(usePlaytestStore().record?.feedback).toBe('');
});

it.each(['peer', 'replacement'])(
  'fences queued feedback from an intervening %s',
  async (change) => {
    const { play, first, release } = await holdFirstFeedback();
    if (!play.record) throw Error('Missing measurement.');
    const old = play.record.id;
    play.editFeedback('');
    const second = play.persist();
    // Separate browser, independent of the local IndexedDB lock. SQL committed
    // first before the held response, so this change precedes the second save.
    const other = await RoomNetwork.join({ code });
    const { fence, revision } = await other.begin(0, 'action');
    const id = change === 'peer' ? old : 'replacement';
    const patch = toPatch(
      {
        db: inventorySchema.name,
        store: 'game-json',
        key: 'terraform-playtest-v1',
        value: JSON.stringify({ ...play.record, id, feedback: 'Competing' }),
      },
      other.identity.playerId,
      gameValidators
    );
    await other.commit(fence, revision, [patch]);
    release();
    expect(await Promise.all([first, second])).toEqual([true, false]);
    if (change === 'peer') {
      expect(play.conflict).toBe('Competing');
      expect(play.record?.feedback).toBe('');
      expect(await play.persist()).toBe(false);
    } else {
      expect(play.priorDraft).toEqual({ id: old, feedback: '' });
      expect(play.record).toMatchObject({ id, feedback: 'Competing' });
    }
    await enter();
    expect(usePlaytestStore().record).toMatchObject({ id, feedback: 'Competing' });
  }
);
