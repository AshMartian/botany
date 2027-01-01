import { failRecord, freshStorage } from '../persistence/gameStorage';
import { gameSaves, setGameSaveClient, inventorySchema } from '@/services/GameSaves';
import { hydrateRecords } from '@/services/GameRecords';
import { createTestGameClient, TestSavePort } from '../persistence/testTransport';
import { MAX_THRUST_CREDIT } from '@/services/PersonalStarship';
import { newShip } from '@/models/starship/ShipState';
import { useNavigationStore } from '@/stores/navigationStore';
import { useAppStore } from '@/stores/appStore';
import 'fake-indexeddb/auto';
import { NullEngine, Scene, MeshBuilder, TransformNode, Vector3, Color3 } from '@babylonjs/core';
import WorldManager from '@/models/terrain/WorldManager';
import { usePlayerStore } from '@/stores/playerStore';
import { useMaterialStore } from '@/stores/materialStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { createCraftedItem } from '@/models/building/CraftingRecipe';
import { startPersonalStarship } from '@/services/PersonalStarship';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useStarshipStore, STARSHIP_STORAGE_KEY } from '@/stores/starshipStore';
import { findStarshipLanding } from '@/services/PersonalStarship';

freshStorage();
async function reload() {
  setGameSaveClient(createTestGameClient());
  await hydrateRecords();
  setActivePinia(createPinia());
}
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
vi.mock('@/models/starship/StarshipModel', () => ({
  createStarship: (scene: Scene) => ({
    root: new TransformNode('test-starship', scene),
    setLanding: vi.fn(),
    setHatch: vi.fn(),
    setThrust: vi.fn(),
    dispose: vi.fn(),
  }),
}));

it('restores the same planetary ship anchor and arrival receipt after reload', async () => {
  const ship = useStarshipStore();
  expect(await ship.saveAnchor({ x: 3744, y: 123.25, z: 3744 })).toBe(true);
  expect(await ship.markArrivalSeen()).toBe(true);
  await reload();
  const restored = useStarshipStore();
  expect(restored.anchor).toEqual({ x: 3744, y: 123.25, z: 3744 });
  expect(restored.arrivalSeen).toBe(true);
  expect(restored.busy).toBe(false);
  expect(restored.cinematic).toBe(false);
});

it.each([
  '{',
  'null',
  JSON.stringify({ version: 1, anchor: { x: 4, z: 5, y: 'bad' } }),
  JSON.stringify({ version: 3, anchor: { x: 4, y: 3, z: 5 }, arrivalSeen: true }),
])('refuses unsupported or corrupt saves: %s', async (value) => {
  localStorage.setItem(STARSHIP_STORAGE_KEY, value);
  await expect(hydrateRecords()).rejects.toThrow();
  expect(localStorage.getItem(STARSHIP_STORAGE_KEY)).toBe(value);
});

it('keeps the existing anchor and arrival receipt when persistence fails', async () => {
  const ship = useStarshipStore();
  await ship.saveAnchor({ x: 3744, y: 14, z: 3744 });
  failRecord(STARSHIP_STORAGE_KEY);
  expect(await ship.saveAnchor({ x: 4000, y: 50, z: 4000 })).toBe(false);
  expect(ship.anchor).toEqual({ x: 3744, y: 14, z: 3744 });
  failRecord(STARSHIP_STORAGE_KEY);
  expect(await ship.markArrivalSeen()).toBe(false);
  expect(ship.arrivalSeen).toBe(false);
  expect(ship.error).toMatch(/could not be saved/);
  await reload();
  expect(useStarshipStore().anchor).toEqual({ x: 3744, y: 14, z: 3744 });
});

it('rejects a nonfinite landing without overwriting a valid saved ship', async () => {
  const ship = useStarshipStore();
  await ship.saveAnchor({ x: 3744, y: 14, z: 3744 });
  expect(await ship.saveAnchor({ x: Infinity, y: 0, z: 0 })).toBe(false);
  expect(ship.anchor?.x).toBe(3744);
});

it('finds a flat nearby footprint with room for its stair and excludes buildings', () => {
  const land = findStarshipLanding({ x: 0, z: 0 }, () => 20, [{ x: 14, z: 0, radius: 8 }]);
  expect(land).not.toBeNull();
  expect(Math.hypot(land!.x - 14, land!.z)).toBeGreaterThanOrEqual(15);
  expect(land!.y).toBe(20.03);
});

it('rejects unloaded terrain, steep support and flooded footprints', () => {
  expect(findStarshipLanding({ x: 0, z: 0 }, () => null, [])).toBeNull();
  expect(findStarshipLanding({ x: 0, z: 0 }, (x) => x * 2, [])).toBeNull();
  expect(
    findStarshipLanding(
      { x: 0, z: 0 },
      () => 20,
      [],
      () => true
    )
  ).toBeNull();
});

it('requires terrain support beneath the robot exit as well as the landing feet', () => {
  let seenExit = false;
  findStarshipLanding(
    { x: 0, z: 0 },
    (x, z) => {
      if (x === 14 && z === 6) seenExit = true;
      return 20;
    },
    []
  );
  expect(seenExit).toBe(true);
});

it('migrates a landed version-one ship with a single 30% reserve', async () => {
  localStorage.setItem(
    STARSHIP_STORAGE_KEY,
    JSON.stringify({ version: 1, anchor: { x: 3744, y: 20, z: 3744 }, arrivalSeen: true })
  );
  await hydrateRecords();
  const ship = useStarshipStore();
  expect(ship.fuel).toBe(0.3);
  expect(await ship.burn(0.025)).toBe(true);
  await reload();
  expect(useStarshipStore().fuel).toBeCloseTo(0.275);
});

it('persists empty propellant without replenishing it on reload or arrival skip receipt', async () => {
  const ship = useStarshipStore();
  await ship.burn(ship.fuel);
  await ship.markArrivalSeen();
  expect(await ship.burn(0.01)).toBe(false);
  await reload();
  expect(useStarshipStore().fuel).toBe(0);
});

it('imports the v2 reserve once and refuses malformed authoritative balances', async () => {
  const { revision, ...record } = newShip();
  const legacy = JSON.stringify({ ...record, fuel: 0.21 });
  localStorage.setItem(STARSHIP_STORAGE_KEY, legacy);
  await hydrateRecords();
  expect(await useStarshipStore().burn(0.02)).toBe(true);
  await reload();
  expect(useStarshipStore().fuel).toBeCloseTo(0.19);
  expect(localStorage.getItem(STARSHIP_STORAGE_KEY)).toBe(legacy);
  await gameSaves()
    .database(inventorySchema)
    .saveJSON(STARSHIP_STORAGE_KEY, { ...newShip(), fuel: 1.01 });
  await expect(reload()).rejects.toThrow();
});

async function runtimeShip(existingId?: string, initial?: Vector3) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  WorldManager.initialize(new Vector3(3744, 0, 3744));
  vi.stubGlobal('scene', scene);
  vi.stubGlobal('terrainManager', {
    sampleHeightAtEngine: () => ({ y: 20, chunkId: '29_29' }),
    updateChunks: vi.fn(),
  });
  vi.stubGlobal('game', {
    teleportToVirtualPosition: vi.fn(async () => true),
    savePosition: vi.fn(async () => undefined),
  });
  const player = usePlayerStore();
  player.setPlayerId(existingId ?? 'runtime-' + crypto.randomUUID());
  player.addPlayer(player.selfPlayerId!, Color3.White());
  const foot = MeshBuilder.CreateBox('playerFoot_' + player.selfPlayerId, {}, scene);
  foot.position.copyFrom(initial ?? new Vector3(0, 20.94, 0));
  const pack = useInventoryStore();
  await pack.initializeInventory(player.selfPlayerId!);
  const handle = startPersonalStarship(scene);
  await handle.ready;
  scene.onBeforeRenderObservable.notifyObservers(scene);
  return {
    handle,
    pack,
    player,
    scene,
    engine,
    state: useStarshipStore(),
    dispose() {
      handle.dispose();
      scene.dispose();
      engine.dispose();
    },
  };
}
async function finishExit(r: Awaited<ReturnType<typeof runtimeShip>>) {
  const action = r.handle.exit();
  let done = false;
  void action.finally(() => {
    done = true;
  });
  for (let i = 0; i < 200 && !done; i++) {
    if (r.state.disembarking) r.handle.skip();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return action;
}
it('atomically charges methane and oxygen once for a refuel and retains it on reload', async () => {
  const r = await runtimeShip();
  try {
    await r.pack.addItem(r.player.selfPlayerId!, createCraftedItem('methane', 1));
    await r.pack.addItem(r.player.selfPlayerId!, createCraftedItem('oxygen', 4));
    const first = r.handle.refuel(),
      second = r.handle.refuel();
    expect(await second).toBe(false);
    expect(await first).toBe(true);
    expect(r.state.fuel).toBeCloseTo(0.4);
    expect(
      r.pack.items
        .filter((i) => i.id === 'methane' || i.id === 'oxygen')
        .reduce((n, i) => n + i.quantity, 0)
    ).toBe(0);
    expect(r.state.refuelPending).toBeNull();
    await reload();
    expect(useStarshipStore().fuel).toBeCloseTo(0.4);
  } finally {
    r.dispose();
  }
});
it('fills exactly after seven paid batches and retains the rejected eighth payment after reload', async () => {
  const r = await runtimeShip();
  try {
    await r.pack.addItem(r.player.selfPlayerId!, createCraftedItem('methane', 8));
    await r.pack.addItem(r.player.selfPlayerId!, createCraftedItem('oxygen', 32));
    for (let batch = 0; batch < 7; batch++) expect(await r.handle.refuel()).toBe(true);
    expect(r.state.fuel).toBe(1);
    const count = (id: string) =>
      r.pack.items.filter((item) => item.id === id).reduce((sum, item) => sum + item.quantity, 0);
    expect(count('methane')).toBe(1);
    expect(count('oxygen')).toBe(4);
    expect(await r.handle.refuel()).toBe(false);
    expect(r.state.error).toBe('Propellant tank is full.');
    expect(count('methane')).toBe(1);
    expect(count('oxygen')).toBe(4);
    await reload();
    expect(useStarshipStore().fuel).toBe(1);
    const pack = useInventoryStore();
    await pack.initializeInventory(r.player.selfPlayerId!);
    const retained = (id: string) =>
      pack.items.filter((item) => item.id === id).reduce((sum, item) => sum + item.quantity, 0);
    expect(retained('methane')).toBe(1);
    expect(retained('oxygen')).toBe(4);
  } finally {
    r.dispose();
  }
});
it('does not debit either ingredient or add fuel if the complete refuel is unfunded', async () => {
  const r = await runtimeShip();
  try {
    await r.pack.addItem(r.player.selfPlayerId!, createCraftedItem('methane', 1));
    await r.pack.addItem(r.player.selfPlayerId!, createCraftedItem('oxygen', 3));
    expect(await r.handle.refuel()).toBe(false);
    expect(r.state.fuel).toBe(0.3);
    expect(r.pack.items.filter((i) => i.id === 'methane').reduce((n, i) => n + i.quantity, 0)).toBe(
      1
    );
    expect(r.pack.items.filter((i) => i.id === 'oxygen').reduce((n, i) => n + i.quantity, 0)).toBe(
      3
    );
    expect(r.state.error).toMatch(/Missing Oxygen/);
  } finally {
    r.dispose();
  }
});
it('rejects powered summon and travel with empty fuel while allowing landed boarding and exit', async () => {
  const r = await runtimeShip();
  try {
    await r.state.burn(r.state.fuel);
    expect(await r.handle.summon()).toBe(false);
    expect(r.state.busy).toBe(false);
    expect(await r.handle.travel({ x: 3800, z: 3800 })).toBe(false);
    expect(r.state.fuel).toBe(0);
    expect(r.handle.pilot()).toBe(true);
    expect(r.state.piloting).toBe(true);
    expect(await finishExit(r)).toBe(true);
    expect(r.state.piloting).toBe(false);
  } finally {
    r.dispose();
  }
});

it('lifts under thrust, coasts with engines off, then records an empty-fuel crash', async () => {
  const r = await runtimeShip();
  try {
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(1000 / 60);
    expect(r.handle.pilot()).toBe(true);
    r.handle.setThrottle(1);
    r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    for (let i = 0; i < 90; i++) {
      await gameSaves().flush();
      const balance = await gameSaves().database(inventorySchema).readJSON(STARSHIP_STORAGE_KEY);
      expect(r.state.fuel - balance.fuel).toBeLessThanOrEqual(MAX_THRUST_CREDIT + 1e-12);
      expect(r.state.fuel - balance.fuel).toBeGreaterThanOrEqual(-1e-12);
      r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    }
    expect(r.state.altitude).toBeGreaterThan(8);
    expect(r.state.landed).toBe(false);
    expect(await finishExit(r)).toBe(false);
    const burn = r.state.fuel;
    expect(burn).toBeLessThan(0.3);
    const vy = r.state.flight!.velocity.y;
    r.handle.setThrottle(0);
    for (let i = 0; i < 60; i++) r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    expect(r.state.flight!.velocity.y).toBeLessThan(vy);
    expect(r.state.fuel).toBeCloseTo(burn);
    await r.handle.checkpoint();
    const saved = await gameSaves().database(inventorySchema).readJSON(STARSHIP_STORAGE_KEY);
    expect(saved.fuel).toBeCloseTo(burn, 12);
    await r.state.burn(r.state.fuel);
    for (let i = 0; i < 3600 && !r.state.landed; i++) {
      r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
      await gameSaves().flush();
    }
    expect(r.state.landed).toBe(true);
    expect(r.state.replacementPending).toBe(true);
    expect(r.state.pendingCrash).toMatch(/^pioneer-crash-/);
    expect(r.state.fuel).toBe(0.3);
    expect(r.state.airborne).toBe(false);
  } finally {
    r.dispose();
  }
});

it('flies local autopilot to its actual support marker and settles without endless hover', async () => {
  const r = await runtimeShip();
  try {
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(1000 / 60);
    r.handle.pilot();
    expect(await r.handle.setAutopilot(true, { x: 3804, z: 3744 })).toBe(true);
    const target = {
      x: r.state.landingTarget!.x,
      y: r.state.landingTarget!.y,
      z: r.state.landingTarget!.z,
    };
    let airborne = false;
    for (let i = 0; i < 7200; i++) {
      r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
      await gameSaves().flush();
      airborne ||= !r.state.landed;
      if (airborne && r.state.landed) break;
    }
    expect(airborne).toBe(true);
    expect(
      r.state.landed,
      JSON.stringify({
        flight: r.state.flight,
        target,
        mode: r.state.mode,
        altitude: r.state.altitude,
      })
    ).toBe(true);
    expect(Math.hypot(r.state.anchor!.x - target.x, r.state.anchor!.z - target.z)).toBeLessThan(2);
    expect(r.state.fuel).toBeGreaterThan(0);
    expect(r.state.fuel).toBeLessThan(0.3);
    expect(await finishExit(r)).toBe(true);
  } finally {
    r.dispose();
  }
});
it.each([false, true])(
  'settles an interrupted legacy refuel exactly once (applied %s)',
  async (applied) => {
    const r = await runtimeShip();
    const id = r.player.selfPlayerId!;
    const key = 'starship-refuel-interrupted';
    await r.pack.addItem(id, createCraftedItem('methane', 1));
    await r.pack.addItem(id, createCraftedItem('oxygen', 4));
    await r.pack.withExclusiveProductionAccess(id, (commit) =>
      commit((draft) => {
        draft.constructionPayments![key] = {
          id: key,
          buildingId: key,
          playerId: id,
          personal: draft.items,
          storage: [],
        };
        draft.items = [];
        return '';
      })
    );
    await r.pack.withExclusiveProductionAccess(id, (commit) =>
      useMaterialStore().recoverConstructionInside(id, async () => false, commit)
    );
    expect((await r.pack.readConstructionPayments())[key]).toBeDefined();
    const anchor = { ...r.state.anchor! };
    r.dispose();
    localStorage.setItem(
      STARSHIP_STORAGE_KEY,
      JSON.stringify({
        version: 2,
        anchor,
        fuel: applied ? 0.4 : 0.3,
        airborne: false,
        arrivalSeen: true,
        refuelPending: { id: key, target: 0.4, applied },
      })
    );
    // Simulate a pre-worker installation, where the receipt already exists in IDB.
    await gameSaves().database(inventorySchema).deleteJSON(STARSHIP_STORAGE_KEY);
    await reload();
    const restored = await runtimeShip(id);
    try {
      expect(restored.state.fuel).toBeCloseTo(0.4);
      expect(restored.state.refuelPending).toBeNull();
      expect((await restored.pack.readConstructionPayments())[key]).toBeUndefined();
      expect(restored.pack.items).toEqual([]);
      expect(await restored.handle.refuel()).toBe(false);
      await reload();
      expect(useStarshipStore().fuel).toBeCloseTo(0.4);
    } finally {
      restored.dispose();
    }
  }
);

it('restores loading controls after a rejected first landing so another site can be selected', async () => {
  const r = await runtimeShip();
  try {
    window.game!.teleportToVirtualPosition = vi.fn().mockResolvedValue(false);
    expect(await r.handle.arriveAt({ x: 4000, z: 4000 })).toBe(false);
    expect(useAppStore().isWorldLoading).toBe(false);
    expect(r.state.error).toContain('Choose another site');
    expect(r.state.fuel).toBe(0.3);
    expect(r.state.arrivalSeen).toBe(false);
  } finally {
    r.dispose();
  }
});

function loseShipAcknowledgement() {
  let pending = false,
    dropped = false;
  const put = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value,
    key
  ) {
    if (!dropped && this.name === 'game-json' && key === STARSHIP_STORAGE_KEY) pending = true;
    return put.call(this, value, key);
  });
  const respond = TestSavePort.prototype.respond;
  vi.spyOn(TestSavePort.prototype, 'respond').mockImplementation(function (
    this: TestSavePort,
    frame
  ) {
    if (
      pending &&
      frame.kind === 'output' &&
      frame.chunk.tokens.some((t) => t[0] === 'value' && t[2] === 'committed')
    ) {
      dropped = true;
      pending = false;
      throw Error('lost ship commit reply');
    }
    respond.call(this, frame);
  });
}

it.each(['quota', 'lost-ack'])(
  'keeps the gas debit and fuel credit inseparable on %s',
  async (failure) => {
    const r = await runtimeShip();
    const id = r.player.selfPlayerId!;
    await r.pack.addItem(id, createCraftedItem('methane', 1));
    await r.pack.addItem(id, createCraftedItem('oxygen', 4));
    if (failure === 'quota') failRecord(STARSHIP_STORAGE_KEY);
    else loseShipAcknowledgement();
    expect(await r.handle.refuel()).toBe(false);
    expect(r.state.fuel).toBe(0.3);
    expect(r.pack.items).toHaveLength(2);
    r.dispose();
    await reload();
    const resumed = await runtimeShip(id);
    try {
      expect(resumed.pack.items).toHaveLength(failure === 'quota' ? 2 : 0);
      expect(resumed.state.fuel).toBeCloseTo(failure === 'quota' ? 0.3 : 0.4);
      expect(await resumed.handle.refuel()).toBe(failure === 'quota');
      expect(resumed.state.fuel).toBeCloseTo(0.4);
    } finally {
      resumed.dispose();
    }
  }
);

it.each(['reserve', 'refund', 'close'])(
  'bounds interrupted pilot credit across a lost %s and reload',
  async (phase) => {
    const r = await runtimeShip();
    const id = r.player.selfPlayerId!;
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(20);
    expect(r.handle.pilot()).toBe(true);
    if (phase === 'reserve') loseShipAcknowledgement();
    r.handle.setThrottle(1);
    for (let i = 0; i < 100; i++) r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    expect(r.state.landed).toBe(true);
    expect(r.state.fuel).toBe(0.3);
    if (phase === 'reserve') {
      await expect(gameSaves().flush()).rejects.toThrow();
      await vi.waitFor(() => expect(r.state.error).toContain('Reload'));
      r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
      expect(r.state.landed).toBe(true);
    } else {
      await gameSaves().flush();
      expect(r.state.airborne).toBe(true);
      if (phase === 'refund') {
        loseShipAcknowledgement();
        expect(await finishExit(r)).toBe(false);
        r.handle.setThrottle(1);
        r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
        expect(r.state.landed).toBe(true);
        expect(r.state.fuel).toBe(0.3);
        expect(await finishExit(r)).toBe(false);
      }
    }
    r.dispose();
    await reload();
    const restored = await runtimeShip(id);
    try {
      expect(restored.state.fuel).toBeCloseTo(
        phase === 'refund' ? 0.3 : 0.3 - MAX_THRUST_CREDIT,
        12
      );
      expect(restored.state.airborne).toBe(false);
    } finally {
      restored.dispose();
    }
  }
);

it('prevents stale pilots from refunding reserve after another owner recovers the landing', async () => {
  const r = await runtimeShip();
  try {
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(20);
    r.handle.pilot();
    r.handle.setThrottle(1);
    r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    await gameSaves().flush();
    const latest = useStarshipStore(createPinia());
    expect(latest.airborne).toBe(true);
    expect(await latest.saveAnchor(latest.anchor!)).toBe(true);
    expect(await finishExit(r)).toBe(false);
    expect(await finishExit(r)).toBe(false);
    expect(r.state.error).toMatch(/Reload/);
    const saved = await gameSaves().database(inventorySchema).readJSON(STARSHIP_STORAGE_KEY);
    expect(saved.fuel).toBeCloseTo(0.3 - MAX_THRUST_CREDIT, 12);
  } finally {
    r.dispose();
  }
});

it('faces the visible robot toward its outbound stair path and leaves it clear of the hatch', async () => {
  const r = await runtimeShip();
  try {
    const body = MeshBuilder.CreateBox('characterBody_' + r.player.selfPlayerId, {}, r.scene);
    body.rotation.y = Math.PI;
    const arrival = r.handle.arrive();
    r.handle.skip();
    await arrival;
    expect(body.rotation.y).toBeCloseTo(0);
    const foot = r.scene.getMeshByName('playerFoot_' + r.player.selfPlayerId)!;
    const ship = r.scene.getTransformNodeByName('test-starship')!;
    expect(foot.position.z - ship.position.z).toBeCloseTo(9);
    expect(r.player.selfPlayer!.move.forward.isMoving).toBe(false);
  } finally {
    r.dispose();
  }
});

it('does not publish a delayed anchor or restore camera controls into a replacement game', async () => {
  const r = await runtimeShip();
  try {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const blocked = gameSaves()
      .database(inventorySchema)
      .transaction(() => gate);
    const arrival = r.handle.arriveAt({ x: 3900, z: 3900 });
    await Promise.resolve();
    r.handle.dispose();
    const app = useAppStore();
    app.setWorldLoading(true, 'new game');
    app.setMapOpen(true);
    const anchor = { x: 4123, y: 20, z: 3900 };
    r.state.anchor = anchor;
    release();
    await blocked;
    expect(await arrival).toBe(false);
    expect(r.state.anchor).toEqual(anchor);
    expect(app.mapOpen).toBe(true);
    expect(app.isWorldLoading).toBe(true);
  } finally {
    r.dispose();
  }
});

it('scopes robot control blocking to watching an autonomous ship and restores it on completion', async () => {
  const r = await runtimeShip();
  const app = useAppStore();
  try {
    const flight = r.handle.summon();
    await vi.waitFor(() => expect(r.state.landingTarget).not.toBeNull());
    expect(app.cinematicActive).toBe(false);
    r.handle.watch(true);
    expect(app.cinematicActive).toBe(true);
    expect(r.state.cameraAvailable).toBe(true);
    r.handle.watch(false);
    expect(app.cinematicActive).toBe(false);
    r.handle.watch(true);
    r.handle.skip();
    await flight;
    expect(app.cinematicActive).toBe(false);
    expect(r.state.cameraAvailable).toBe(false);
    expect(r.state.watching).toBe(false);
  } finally {
    r.dispose();
  }
});

it('clears only the missing-waypoint blocker as soon as an atlas waypoint is chosen', async () => {
  const r = await runtimeShip();
  const navigation = useNavigationStore();
  const missing = 'Set a waypoint in the atlas before engaging autopilot.';
  try {
    expect(await r.handle.setAutopilot(true)).toBe(false);
    expect(r.state.error).toBe(missing);
    await navigation.setWaypoint({ x: 3804, z: 3744 });
    expect(r.state.error).toBe('');
    r.state.error = 'Need propellant.';
    await navigation.setWaypoint({ x: 3805, z: 3744 });
    expect(r.state.error).toBe('Need propellant.');
    r.handle.dispose();
    r.state.error = missing;
    await navigation.setWaypoint({ x: 3806, z: 3744 });
    expect(r.state.error).toBe(missing);
  } finally {
    r.dispose();
  }
});

it('checks actual boarding range at refuel commit and accepts a later in-range attempt', async () => {
  const r = await runtimeShip();
  try {
    const id = r.player.selfPlayerId!;
    await r.pack.addItem(id, createCraftedItem('methane', 1));
    await r.pack.addItem(id, createCraftedItem('oxygen', 4));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const blocker = gameSaves().withCommand('inventory', () => gate);
    const pending = r.handle.refuel();
    const actor = r.scene.getMeshByName('playerFoot_' + id)!;
    actor.position.x = 90;
    release();
    await blocker;
    expect(await pending).toBe(false);
    expect(r.state.fuel).toBe(0.3);
    expect(r.pack.items).toHaveLength(2);
    actor.position.x = 0;
    expect(await r.handle.refuel()).toBe(true);
    expect(r.state.fuel).toBeCloseTo(0.4);
  } finally {
    r.dispose();
  }
});

it.each([true, false])(
  'holds checkpoint between summon debit and landing (quota=%s)',
  async (quota) => {
    const r = await runtimeShip();
    try {
      const { checkpoint } = await import('@/services/MissionCheckpoint');
      const flight = r.handle.summon();
      await vi.waitFor(() => expect(r.state.landingTarget).not.toBeNull());
      if (quota) failRecord(STARSHIP_STORAGE_KEY);
      let done = false;
      const update = checkpoint(() => r.handle.checkpoint())
        .then(
          () => true,
          () => false
        )
        .finally(() => {
          done = true;
        });
      await gameSaves().database(inventorySchema).readJSON(STARSHIP_STORAGE_KEY);
      expect(done).toBe(false);
      r.handle.skip();
      expect(await flight).toBe(!quota);
      expect(await update).toBe(!quota);
    } finally {
      r.dispose();
    }
  }
);

it.each(['ground', 'air', 'settlement'])(
  'reports actionable reserve failure during %s and never spends unconfirmed credit',
  async (phase) => {
    const ground = phase === 'ground';
    const r = await runtimeShip();
    try {
      vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(30);
      const step = () => r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
      expect(r.handle.pilot()).toBe(true);
      r.handle.setThrottle(1);
      if (!ground) {
        step();
        await gameSaves().flush();
        await vi.waitFor(() => {
          step();
          expect(r.state.landed).toBe(false);
        });
      }
      const reserveFailure = failRecord(STARSHIP_STORAGE_KEY);
      for (let i = 0; i < 12; i++) step();
      await expect(gameSaves().flush()).rejects.toThrow();
      await vi.waitFor(() =>
        expect(r.state.error).toContain(ground ? 'exit and reboard' : 'Coast to touchdown')
      );
      reserveFailure.mockRestore();
      if (phase === 'settlement') failRecord(STARSHIP_STORAGE_KEY);
      const fuel = r.state.fuel;
      r.handle.setThrottle(1);
      step();
      expect(r.state.fuel).toEqual(fuel);
      // Exercise the original reserve/settlement path with a controlled
      // touchdown; an unbraked fall is now a separate destructive crash.
      if (!ground && r.state.flight) {
        r.state.flight.position.y = 20.04;
        r.state.flight.velocity = { x: 0, y: -1, z: 0 };
        r.state.flight.pitch = 0;
        r.state.flight.roll = 0;
      }
      for (let i = 0; i < 300 && !r.state.landed; i++) {
        step();
        if (r.state.busy)
          await gameSaves()
            .flush()
            .catch(() => undefined);
      }
      await vi.waitFor(() => expect(r.state.landed).toBe(true));
      expect(r.state.fuel).toBeCloseTo(fuel, 12);
      if (phase === 'settlement') {
        expect(r.state.error).toContain('Landing checkpoint could not be saved');
        r.handle.setThrottle(1);
        step();
        expect(r.state.landed).toBe(true);
        expect(r.state.fuel).toBeCloseTo(fuel, 12);
        return;
      }
      if (ground) {
        expect(r.state.error).toContain('exit and reboard');
        expect(await finishExit(r)).toBe(true);
        step();
        expect(r.handle.pilot()).toBe(true);
      } else {
        expect(r.state.error).toBe('');
        expect(r.state.piloting).toBe(true);
      }
      r.handle.setThrottle(1);
      step();
      await gameSaves()
        .flush()
        .catch(() => undefined);
      await vi.waitFor(() => {
        step();
        expect(r.state.landed).toBe(false);
      });
    } finally {
      r.dispose();
    }
  }
);

async function driveWalk(
  r: Awaited<ReturnType<typeof runtimeShip>>,
  action: Promise<boolean>,
  samples?: Vector3[]
) {
  vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(50);
  let done = false;
  void action.finally(() => {
    done = true;
  });
  for (let i = 0; i < 1500 && !done; i++) {
    r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    samples?.push(r.scene.getMeshByName('playerFoot_' + r.player.selfPlayerId)!.position.clone());
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return action;
}
function atShip(r: Awaited<ReturnType<typeof runtimeShip>>, x: number, y: number, z: number) {
  const root = r.scene.getTransformNodeByName('test-starship')!;
  r.scene
    .getMeshByName('playerFoot_' + r.player.selfPlayerId)!
    .position.copyFrom(root.position.add(new Vector3(x, y, z)));
  r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
}
it('walks in through the front stairs and visibly walks out without an automatic reboarding loop', async () => {
  const r = await runtimeShip();
  try {
    atShip(r, 0, 0.94, 9);
    expect(r.handle.canBoard()).toBe(true);
    const fuel = r.state.fuel;
    const entry = r.handle.board();
    expect(r.state.boarding).toBe(true);
    expect(r.state.cinematic).toBe(false);
    expect(r.scene.getMeshByName('pioneer-walkable-stair')!.isEnabled()).toBe(true);
    expect(await driveWalk(r, entry)).toBe(true);
    expect(r.state.piloting).toBe(true);
    const exit = r.handle.exit();
    const samples: Vector3[] = [];
    expect(await driveWalk(r, exit, samples)).toBe(true);
    expect(samples.length).toBeGreaterThan(40);
    expect(samples.some((p) => p.z > 3 && p.z < 5)).toBe(true);
    for (let i = 1; i < samples.length; i++)
      expect(Vector3.Distance(samples[i - 1], samples[i])).toBeLessThan(0.15);
    const root = r.scene.getTransformNodeByName('test-starship')!,
      foot = r.scene.getMeshByName('playerFoot_' + r.player.selfPlayerId)!;
    expect(foot.position.z - root.position.z).toBeCloseTo(9);
    expect(r.state.piloting).toBe(false);
    expect(r.state.fuel).toBe(fuel);
    for (let i = 0; i < 5; i++) r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    expect(r.state.piloting).toBe(false);
  } finally {
    r.dispose();
  }
});
it('requires a supported centered inward hatch crossing and ignores side, below-hull and backing away', async () => {
  const r = await runtimeShip();
  try {
    r.player.setForward(r.player.selfPlayerId!, {
      front: true,
      back: false,
      left: false,
      right: false,
      isMoving: true,
      sprint: false,
    });
    atShip(r, 2, 2.99, 1.3);
    expect(r.state.boarding).toBe(false);
    atShip(r, 0, 0.94, 1.3);
    expect(r.state.boarding).toBe(false);
    atShip(r, 0, 2.38, 2.4);
    atShip(r, 0, 2.45, 2.8);
    expect(r.state.boarding).toBe(false);
    atShip(r, 0, 2.9, 1.6);
    atShip(r, 0, 2.99, 1.4);
    expect(r.state.boarding).toBe(true);
    r.handle.cancelBoarding();
    await vi.waitFor(() => expect(r.state.boarding).toBe(false));
    expect(r.state.piloting).toBe(false);
    expect(useAppStore().cinematicActive).toBe(false);
  } finally {
    r.dispose();
  }
});
it('keeps the robot outside the cockpit and restores controls after a rejected boarding checkpoint', async () => {
  const r = await runtimeShip();
  try {
    atShip(r, 0, 0.94, 9);
    vi.spyOn(window.game!, 'savePosition' as any).mockRejectedValue(
      new Error('Position could not be saved.')
    );
    expect(await driveWalk(r, r.handle.board())).toBe(false);
    expect(r.state.piloting).toBe(false);
    expect(r.state.boarding).toBe(false);
    expect(useAppStore().cinematicActive).toBe(false);
  } finally {
    r.dispose();
  }
});

it('restores walking controls and cancels stale boarding work when the scene is disposed', async () => {
  const r = await runtimeShip();
  try {
    atShip(r, 0, 0.94, 9);
    const entry = r.handle.board();
    expect(useAppStore().cinematicActive).toBe(true);
    r.scene.dispose();
    expect(await entry).toBe(false);
    expect(useAppStore().cinematicActive).toBe(false);
    expect(r.state.boarding).toBe(false);
    expect(r.state.piloting).toBe(false);
  } finally {
    r.dispose();
  }
});

it('restores raised hatch support after a boarded checkpoint reload without auto-boarding', async () => {
  let r = await runtimeShip();
  const id = r.player.selfPlayerId!;
  atShip(r, 0, 0.94, 9);
  expect(await driveWalk(r, r.handle.board())).toBe(true);
  const at = r.scene.getTransformNodeByName('test-starship')!.position.clone();
  const fuel = r.state.fuel;
  r.dispose();
  await reload();
  r = await runtimeShip(id, at.add(new Vector3(0, 2, 1.1)));
  try {
    const actor = r.scene.getMeshByName('playerFoot_' + id)!;
    expect(actor.position.z - at.z).toBeCloseTo(1.1);
    expect(actor.position.y - at.y).toBeCloseTo(2.99);
    expect(r.state.piloting).toBe(false);
    expect(r.state.boarding).toBe(false);
    expect(r.state.fuel).toBe(fuel);
  } finally {
    r.dispose();
  }
});
it('recovers a grounded cabin checkpoint to a supported exit only at startup and leaves outside spawns alone', async () => {
  let r = await runtimeShip();
  const id = r.player.selfPlayerId!,
    at = r.scene.getTransformNodeByName('test-starship')!.position.clone(),
    fuel = r.state.fuel;
  r.dispose();
  await reload();
  r = await runtimeShip(id, at.add(new Vector3(0, 2.8, 0)));
  expect(r.scene.getMeshByName('playerFoot_' + id)!.position.z - at.z).toBeCloseTo(9);
  expect(r.state.fuel).toBe(fuel);
  r.dispose();
  await reload();
  const outside = at.add(new Vector3(3, 2, 0));
  r = await runtimeShip(id, outside);
  try {
    expect(r.scene.getMeshByName('playerFoot_' + id)!.position.equals(outside)).toBe(true);
  } finally {
    r.dispose();
  }
});

it('honors Cancel while the boarding position save is awaiting acknowledgement', async () => {
  const r = await runtimeShip();
  let release!: () => void;
  try {
    atShip(r, 0, 0.94, 9);
    const save = vi.spyOn(window.game!, 'savePosition' as any).mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        })
    );
    const entry = r.handle.board(),
      driving = driveWalk(r, entry);
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(r.state.boarding).toBe(true);
    r.handle.cancelBoarding();
    release();
    expect(await driving).toBe(false);
    expect(r.state.piloting).toBe(false);
    expect(r.state.boarding).toBe(false);
    expect(r.state.busy).toBe(false);
    expect(useAppStore().cinematicActive).toBe(false);
  } finally {
    release?.();
    r.dispose();
  }
});
it('rearms canceled boarding after a short outward retreat on the stairs', async () => {
  const r = await runtimeShip();
  try {
    atShip(r, 0, 2.055, 3);
    const entry = r.handle.board();
    r.handle.cancelBoarding();
    expect(await entry).toBe(false);
    r.player.setForward(r.player.selfPlayerId!, {
      front: true,
      back: false,
      left: false,
      right: false,
      isMoving: true,
      sprint: false,
    });
    atShip(r, 0, 1.78, 3.5);
    atShip(r, 0, 2.825, 1.6);
    atShip(r, 0, 2.935, 1.4);
    expect(r.state.boarding).toBe(true);
    r.handle.cancelBoarding();
    await vi.waitFor(() => expect(r.state.boarding).toBe(false));
    expect(r.state.piloting).toBe(false);
  } finally {
    r.dispose();
  }
});

it('keeps orbital momentum over unloaded fine terrain and durably resumes the same coasting state', async () => {
  let r = await runtimeShip();
  const id = r.player.selfPlayerId!;
  try {
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(100);
    expect(r.handle.pilot()).toBe(true);
    const e = r.state.flightEnvironment!;
    r.state.flight!.position.y += 8000;
    r.state.flight!.velocity = { x: 295, y: 0, z: 0 };
    r.state.landed = false;
    vi.stubGlobal('terrainManager', {
      sampleHeightAtEngine: () => undefined,
      updateChunks: vi.fn(),
    });
    const start = r.state.flight!.position.x;
    let integrated = 0;
    for (let i = 0; i < 80; i++) {
      if (!r.state.busy) integrated += 0.1;
      r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
      await gameSaves().flush();
    }
    expect(r.state.flight!.position.x - start).toBeGreaterThan(2000);
    expect(Math.hypot(r.state.flight!.velocity.x, r.state.flight!.velocity.y)).toBeGreaterThan(280);
    expect(r.state.flightElapsedSeconds).toBeCloseTo(integrated, 8);
    expect(r.state.fuel).toBeCloseTo(0.3, 12);
    await r.handle.checkpoint();
    const saved = await gameSaves().database(inventorySchema).readJSON(STARSHIP_STORAGE_KEY);
    expect(saved.flightSnapshot.environment.planet.id).toBe(e.planet.id);
    const before = JSON.parse(JSON.stringify(r.state.flight));
    r.dispose();
    await reload();
    r = await runtimeShip(id);
    expect(r.state.piloting).toBe(true);
    expect(r.state.landed).toBe(false);
    expect(r.state.flight!.position.y).toBeCloseTo(before.position.y, 2);
    expect(r.state.flight!.velocity.x).toBeCloseTo(before.velocity.x, 2);
    expect(r.state.flight!.velocity.y).toBeCloseTo(before.velocity.y, 2);
    expect(r.state.flight!.throttle).toBe(0);
    expect(r.state.mode).toBe('manual');
    expect(r.state.fuel).toBeCloseTo(0.3, 12);
  } finally {
    r.dispose();
  }
});

it('autolands from its real altitude using measured burns, without an upfront debit or descent reset', async () => {
  const r = await runtimeShip();
  try {
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(50);
    r.handle.pilot();
    r.state.flight!.position.y += 180;
    r.state.flight!.velocity.y = -5;
    r.state.landed = false;
    const y = r.state.flight!.position.y,
      fuel = r.state.fuel;
    expect(await r.handle.land()).toBe(true);
    expect(r.state.flight!.position.y).toBe(y);
    expect(r.state.fuel).toBe(fuel);
    expect(r.state.piloting).toBe(true);
    for (let i = 0; i < 2400 && !r.state.landed; i++) {
      r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
      await gameSaves().flush();
    }
    expect(r.state.landed, JSON.stringify({ f: r.state.flight, error: r.state.error })).toBe(true);
    expect(r.state.fuel).toBeLessThan(fuel);
    expect(r.state.fuel).toBeGreaterThanOrEqual(
      r.state.flightEnvironment!.vehicle.reserveFraction - 0.002
    );
    expect(r.state.airborne).toBe(false);
  } finally {
    r.dispose();
  }
});

it('rejects a local approach whose measured route budget cannot retain the reserve', async () => {
  const r = await runtimeShip();
  try {
    await r.state.burn(0.288);
    r.handle.pilot();
    const target = { x: 3838, z: 3744 },
      quote = r.handle.quote(target),
      fuel = r.state.fuel;
    expect(quote).toBeGreaterThan(0.1);
    expect(await r.handle.setAutopilot(true, target)).toBe(false);
    expect(r.state.mode).toBe('manual');
    expect(r.state.landed).toBe(true);
    expect(r.state.fuel).toBe(fuel);
    expect(r.state.error).toContain('propellant');
  } finally {
    r.dispose();
  }
});

it('executes an admitted launch with finite measured thrust and cancels guidance without granting fuel', async () => {
  const r = await runtimeShip();
  try {
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(50);
    r.handle.pilot();
    expect(await r.handle.executeManeuver('launch')).toBe(false);
    expect(r.state.fuel).toBe(0.3);
    // Prepared full-tank fixture; resource-funded acceptance is owned by QA.
    await r.state.write((s) => {
      s.fuel = 1;
    });
    r.state.flight!.fuel = 1;
    expect(await r.handle.executeManeuver('launch')).toBe(true);
    expect(r.state.flight!.position.y).toBeCloseTo(20.03, 4);
    expect(r.state.fuel).toBe(1);
    for (let i = 0; i < 120; i++) {
      r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
      await gameSaves().flush();
    }
    expect(r.state.altitude).toBeGreaterThan(30);
    expect(r.state.fuel).toBeLessThan(0.95);
    expect(r.state.maneuver).toBe('launch');
    await r.handle.setAutopilot(false);
    r.handle.setThrottle(0);
    const fuel = r.state.fuel;
    for (let i = 0; i < 10; i++) {
      r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
      await gameSaves().flush();
    }
    expect(r.state.maneuver).toBeNull();
    expect(r.state.mode).toBe('manual');
    expect(r.state.fuel).toBeCloseTo(fuel, 12);
  } finally {
    r.dispose();
  }
});

it('keeps the Game ground streamer out of the live inertial frame at the native polar-transition failure point', async () => {
  const { streamGroundPlayerTerrain, playerTerrainCheckpointPosition } = await import(
    '@/services/PlayerTerrainStreaming'
  );
  const { default: TerrainManager } = await import('@/models/terrain/TerrainManager');
  const r = await runtimeShip();
  try {
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(20);
    const teleport = vi.spyOn(window.game!, 'teleportToVirtualPosition').mockImplementation(() => {
      throw Error('Unexpected chart rebase during paid flight');
    });
    const actualUpdate = vi.fn(TerrainManager.prototype.updateChunks);
    const terrain = Object.assign(Object.create(TerrainManager.prototype), {
      initialized: true,
      _isTeleporting: false,
      lastUpdateTime: -Infinity,
      loadingLock: false,
      scene: r.scene,
      chunkSize: 128,
      loadedChunks: new Map(),
      maxConcurrentChunks: 50,
      lastPlayerChunkX: -999,
      lastPlayerChunkY: -999,
      unloadDistantChunks: vi.fn(),
      loadSurroundingChunks: vi.fn(),
      sampleHeightAtEngine: () => ({ y: 20, chunkId: '29_29' }),
      updateChunks: actualUpdate,
    });
    vi.stubGlobal('terrainManager', terrain);
    const origin = WorldManager.getGlobalPlayerPosition(),
      chart = WorldManager.terrainChart;
    expect(r.handle.pilot()).toBe(true);
    r.state.flight!.position = { x: 14, y: 7215.926, z: 4453.135 };
    r.state.flight!.velocity = { x: 0, y: 0, z: 249 };
    r.state.landed = false;
    // This is the same after-service callback registered by Game.init.
    r.scene.registerBeforeRender(() => streamGroundPlayerTerrain(r.scene));
    for (let i = 0; i < 10; i++) r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    expect(r.state.flight!.position.z).toBeGreaterThan(4490);
    expect(r.state.flightElapsedSeconds).toBeCloseTo(0.2, 8);
    expect(actualUpdate).not.toHaveBeenCalled();
    expect(teleport).not.toHaveBeenCalled();
    expect(WorldManager.getGlobalPlayerPosition().equals(origin)).toBe(true);
    expect(WorldManager.terrainChart).toBe(chart);
    const actor = r.scene.getMeshByName('playerFoot_' + r.player.selfPlayerId)!;
    expect(playerTerrainCheckpointPosition(actor.position)).toEqual(
      new Vector3(r.state.anchor!.x, r.state.anchor!.y, r.state.anchor!.z)
    );
    // The same real streamer still performs the ordinary ground chart transition.
    r.state.piloting = false;
    expect(() => streamGroundPlayerTerrain(r.scene)).toThrow('Unexpected chart rebase');
    expect(actualUpdate).toHaveBeenCalledOnce();
    expect(teleport).toHaveBeenCalledOnce();
  } finally {
    r.dispose();
  }
});

it('streams a piloted near patch without implicitly changing its polar chart', async () => {
  const { default: TerrainManager } = await import('@/models/terrain/TerrainManager');
  const r = await runtimeShip();
  try {
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(20);
    const teleport = vi.spyOn(window.game!, 'teleportToVirtualPosition').mockResolvedValue(false);
    const update = vi.fn(TerrainManager.prototype.updateChunks),
      unload = vi.fn();
    const terrain = Object.assign(Object.create(TerrainManager.prototype), {
      initialized: true,
      _isTeleporting: false,
      lastUpdateTime: -Infinity,
      loadingLock: false,
      scene: r.scene,
      chunkSize: 128,
      loadedChunks: new Map(),
      maxConcurrentChunks: 50,
      lastPlayerChunkX: -999,
      lastPlayerChunkY: -999,
      unloadDistantChunks: unload,
      loadSurroundingChunks: vi.fn(),
      sampleHeightAtEngine: () => ({ y: 20, chunkId: '29_29' }),
      updateChunks: update,
    });
    vi.stubGlobal('terrainManager', terrain);
    r.handle.pilot();
    // Prepared chart boundary fixture, kept inside its 450m tangent patch.
    r.state.flightEnvironment!.anchor = { x: 14, y: 20.03, z: 4453.135 };
    r.state.flight!.position = { x: 14, y: 40, z: 4453.135 };
    r.state.landed = false;
    r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    expect(update).toHaveBeenCalledWith(expect.any(Vector3), { fixedTangentFrame: true });
    expect(unload).toHaveBeenCalled();
    expect(teleport).not.toHaveBeenCalled();
    expect(WorldManager.terrainChart).toBe('raster');
  } finally {
    r.dispose();
  }
});

it('preserves the full aerodynamic body frame and physical spin through an actual distant terrain handover', async () => {
  const { flightAttitudeQuaternion, flightAngularVelocity } = await import(
    '@/models/starship/FlightAttitude'
  );
  const { planetVectorToGlobe } = await import('@/models/starship/PlanetFlight');
  const r = await runtimeShip();
  try {
    r.handle.pilot();
    Object.assign(r.state.flight!, {
      position: { x: 2000, y: 50, z: 1500 },
      velocity: { x: 0.12, y: -0.03, z: 0.07 },
      pitch: 0.8,
      yaw: 1.1,
      roll: 0.6,
      angularVelocity: { x: 0.12, y: -0.08, z: 0.17 },
    });
    r.state.landed = false;
    const before = { ...r.state.flight! },
      e = r.state.flightEnvironment!,
      geo = { ...r.state.flightGeographicAnchor! };
    const oldQ = flightAttitudeQuaternion(before);
    const globe = (p: { x: number; y: number; z: number }, a = geo, env = e) => {
      const q = planetVectorToGlobe(p, a, env.planet);
      return new Vector3(q.x, q.y, q.z);
    };
    const oldAxes = [Vector3.Up(), Vector3.Right(), Vector3.Forward()].map((axis) =>
      globe(axis.applyRotationQuaternion(oldQ))
    );
    const spin = globe(flightAngularVelocity(before)),
      velocity = globe(before.velocity);
    expect(await r.handle.land()).toBe(true);
    const f = r.state.flight!,
      q = flightAttitudeQuaternion(f),
      next = r.state.flightEnvironment!,
      anchor = r.state.flightGeographicAnchor!;
    for (const [index, axis] of [Vector3.Up(), Vector3.Right(), Vector3.Forward()].entries())
      expect(
        Vector3.Distance(globe(axis.applyRotationQuaternion(q), anchor, next), oldAxes[index])
      ).toBeLessThan(1e-8);
    expect(Vector3.Distance(globe(flightAngularVelocity(f), anchor, next), spin)).toBeLessThan(
      1e-8
    );
    expect(Vector3.Distance(globe(f.velocity, anchor, next), velocity)).toBeLessThan(1e-8);
    expect(f.fuel).toBe(before.fuel);
  } finally {
    r.dispose();
  }
});

it('atomically persists a stairs-side avatar recovery at empty-fuel touchdown before Exit or an explicit Game checkpoint', async () => {
  let r = await runtimeShip();
  const id = r.player.selfPlayerId!;
  try {
    await r.player.setPlayerGlobalPosition({ x: 3744 / 18432, z: 3744 / 9216 }, true);
    await r.state.burn(0.3);
    r.handle.pilot();
    const start = r.state.anchor!;
    r.state.flight!.position = { x: start.x - 3744, y: 20.04, z: start.z - 3744 + 215 };
    r.state.flight!.velocity = { x: 0, y: -1, z: 0 };
    r.state.landed = false;
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(20);
    r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    await vi.waitFor(() => expect(r.state.landed).toBe(true));
    const saved = await gameSaves().database(inventorySchema).readJSON(STARSHIP_STORAGE_KEY);
    const player = await gameSaves().database(inventorySchema).readJSON('playerGlobalPosition');
    expect(saved.anchor.z - start.z).toBeGreaterThan(210);
    expect(saved.fuel).toBe(0);
    expect(saved.airborne).toBe(false);
    expect(player.position.x * 18432 - saved.anchor.x).toBeCloseTo(0, 6);
    expect(player.position.z * 9216 - saved.anchor.z).toBeCloseTo(9, 6);
    expect(window.game!.savePosition).not.toHaveBeenCalled();
    const actor = r.scene.getMeshByName('playerFoot_' + id)!;
    expect(Math.abs(actor.position.z - (saved.anchor.z - 3744))).toBeLessThan(2);
    r.dispose();
    await reload();
    const restored = usePlayerStore().getPlayerGlobalPosition()!;
    r = await runtimeShip(
      id,
      new Vector3(restored.x * 18432 - 3744, 20.94, restored.z * 9216 - 3744)
    );
    const foot = r.scene.getMeshByName('playerFoot_' + id)!;
    expect(
      Math.hypot(
        foot.position.x - (r.state.anchor!.x - 3744),
        foot.position.z - (r.state.anchor!.z - 3744)
      )
    ).toBeLessThan(12);
    expect(r.state.piloting).toBe(false);
    expect(r.state.fuel).toBe(0);
  } finally {
    r.dispose();
  }
});

it('rolls back both the touchdown anchor and avatar recovery if their joint checkpoint cannot be saved', async () => {
  const r = await runtimeShip();
  try {
    const original = { ...r.state.anchor! };
    await r.player.setPlayerGlobalPosition({ x: 3744 / 18432, z: 3744 / 9216 }, true);
    await r.state.burn(0.3);
    r.handle.pilot();
    r.state.flight!.position = { x: original.x - 3744, y: 20.04, z: original.z - 3744 + 215 };
    r.state.flight!.velocity.y = -1;
    r.state.landed = false;
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(20);
    const fail = failRecord('playerGlobalPosition');
    r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    await vi.waitFor(() => expect(r.state.error).toContain('Landing checkpoint'));
    const saved = await gameSaves().database(inventorySchema).readJSON(STARSHIP_STORAGE_KEY),
      player = await gameSaves().database(inventorySchema).readJSON('playerGlobalPosition');
    expect(saved.anchor).toEqual(original);
    expect(saved.fuel).toBe(0);
    expect(player.position).toEqual({ x: 3744 / 18432, z: 3744 / 9216 });
    fail.mockRestore();
    expect(await finishExit(r)).toBe(true);
    const retried = await gameSaves().database(inventorySchema).readJSON('playerGlobalPosition');
    expect(retried.position.z * 9216).toBeGreaterThan(original.z + 210);
    expect(r.state.fuel).toBe(0);
  } finally {
    r.dispose();
  }
});

it('recovers the same touchdown and avatar checkpoint after a lost joint commit acknowledgement', async () => {
  let r = await runtimeShip();
  const id = r.player.selfPlayerId!;
  try {
    const original = { ...r.state.anchor! };
    await r.player.setPlayerGlobalPosition({ x: 3744 / 18432, z: 3744 / 9216 }, true);
    await r.state.burn(0.3);
    r.handle.pilot();
    r.state.flight!.position = { x: original.x - 3744, y: 20.04, z: original.z - 3744 + 215 };
    r.state.flight!.velocity.y = -1;
    r.state.landed = false;
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(20);
    loseShipAcknowledgement();
    r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    await vi.waitFor(() => expect(r.state.error).toContain('Reload'));
    expect(r.state.anchor).toEqual(original);
    r.dispose();
    await reload();
    const spawn = usePlayerStore().getPlayerGlobalPosition()!;
    r = await runtimeShip(id, new Vector3(spawn.x * 18432 - 3744, 20.94, spawn.z * 9216 - 3744));
    expect(r.state.anchor!.z - original.z).toBeGreaterThan(210);
    expect(spawn.z * 9216 - r.state.anchor!.z).toBeCloseTo(9, 5);
    expect(r.state.fuel).toBe(0);
    expect(r.state.airborne).toBe(false);
  } finally {
    r.dispose();
  }
});

it.each([50, 250])(
  'brakes the recorded orbital return before surveying a site and lands slowly at %ims frames',
  async (frameMs) => {
    const r = await runtimeShip();
    try {
      vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(frameMs);
      await r.state.write((s) => {
        s.fuel = 0.3881886870233177;
      });
      r.handle.pilot();
      // Recorded native return-02 below-4000 state; this is a prepared controller regression.
      Object.assign(r.state.flight!, {
        position: { x: 0, y: -43499.70660596919, z: 31084.495798063155 },
        velocity: { x: 0, y: -273.7192954809521, z: -148.80830274188756 },
        yaw: 0,
        pitch: 0.14532766419706095,
        roll: 0,
        fuel: 0.3881886870233177,
        throttle: 0,
        angularVelocity: { x: 0, y: 0, z: 0 },
      });
      r.state.flightEnvironment!.anchor = { x: 0, y: 273.02927258491513, z: 0 };
      r.state.flightGeographicAnchor = { x: 3758, z: 3744 };
      r.state.landed = false;
      const fuel = r.state.fuel,
        teleport = window.game!.teleportToVirtualPosition;
      expect(await r.handle.land()).toBe(true);
      expect(r.state.landingPhase).toBe('braking');
      expect(teleport).not.toHaveBeenCalled();
      expect(r.state.landingTarget).toBeNull();
      const phases = new Set<string>(),
        trace: any[] = [];
      for (let i = 0; i < 6000 && !r.state.landed; i++) {
        phases.add(r.state.landingPhase);
        if (i % 100 === 0)
          trace.push({
            t: r.state.flightElapsedSeconds,
            h: r.state.altitude,
            fuel: r.state.fuel,
            phase: r.state.landingPhase,
            vy: r.state.flight!.velocity.y,
            vx: r.state.flight!.velocity.x,
            vz: r.state.flight!.velocity.z,
            pitch: r.state.flight!.pitch,
          });
        r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
        await gameSaves().flush();
      }
      expect(
        r.state.landed,
        JSON.stringify({
          f: r.state.flight,
          phase: r.state.landingPhase,
          error: r.state.error,
          clock: r.state.flightElapsedSeconds,
        })
      ).toBe(true);
      expect(phases.has('braking')).toBe(true);
      expect(phases.has('descent')).toBe(true);
      expect(
        r.state.landingOutcome,
        JSON.stringify({
          contact: r.state.contactSpeed,
          f: r.state.flight,
          fuel: r.state.fuel,
          trace,
        })
      ).toBe('controlled');
      expect(r.state.contactSpeed).toBeLessThan(3);
      expect(r.state.fuel).toBeLessThan(fuel);
      expect(r.state.fuel).toBeLessThan(r.state.flightEnvironment!.vehicle.reserveFraction);
      expect(r.state.fuel).toBeGreaterThan(0);
      expect(r.state.altitude).toBe(0);
    } finally {
      r.dispose();
    }
  }
);

it('refuses the late native return without selecting a pad, spending fuel, or presenting a controlled landing', async () => {
  const r = await runtimeShip();
  try {
    await r.state.write((s) => {
      s.fuel = 0.3881886870233177;
    });
    r.handle.pilot();
    Object.assign(r.state.flight!, {
      position: { x: 0, y: -59915.947487364, z: -2552.457850176816 },
      velocity: { x: 0, y: 66.77837538402243, z: -282.79416240406107 },
      yaw: 0,
      pitch: 0.14532766419706095,
      roll: 0,
      fuel: 0.3881886870233177,
      throttle: 0,
    });
    r.state.flightEnvironment!.anchor = { x: 0, y: 273.02927258491513, z: 0 };
    r.state.landed = false;
    const fuel = r.state.fuel;
    expect(await r.handle.land()).toBe(false);
    expect(r.state.error).toContain('Too low');
    expect(r.state.mode).toBe('manual');
    expect(r.state.landingPhase).toBe('');
    expect(r.state.landingTarget).toBeNull();
    expect(r.state.landingOutcome).toBeNull();
    expect(r.state.fuel).toBe(fuel);
    expect(window.game!.teleportToVirtualPosition).not.toHaveBeenCalled();
  } finally {
    r.dispose();
  }
});

it('keeps manual control after cancelling a landing while its braked-site terrain handover awaits completion', async () => {
  const r = await runtimeShip();
  let release!: () => void;
  try {
    r.handle.pilot();
    r.state.flight!.position = { x: 2000, y: 50, z: 1500 };
    r.state.flight!.velocity = { x: 0, y: 0, z: 0 };
    r.state.landed = false;
    vi.spyOn(window.game!, 'teleportToVirtualPosition').mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          release = () => resolve(true);
        })
    );
    const command = r.handle.land();
    await vi.waitFor(() => expect(r.state.landingPhase).toBe('loading'));
    await r.handle.setAutopilot(false);
    release();
    expect(await command).toBe(false);
    expect(r.state.mode).toBe('manual');
    expect(r.state.landingPhase).toBe('');
    expect(r.state.landingTarget).toBeNull();
    expect(r.state.piloting).toBe(true);
    expect(r.state.fuel).toBe(0.3);
  } finally {
    r.dispose();
  }
});

it('retains one valid Autoland command behind a pending periodic flight checkpoint instead of silently dropping the first click', async () => {
  const r = await runtimeShip();
  let release!: () => void;
  try {
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(250);
    r.handle.pilot();
    r.state.flight!.position.y += 180;
    r.state.landed = false;
    r.state.flightElapsedSeconds = 4.9;
    r.state.error =
      'Flight restored at the saved position and velocity. Engines and autopilot are off.';
    const write = r.state.write.bind(r.state),
      calls = vi.spyOn(r.state, 'write').mockImplementationOnce(
        (...args) =>
          new Promise<boolean>((resolve) => {
            release = () => {
              void write(...args).then(resolve);
            };
          })
      );
    r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    expect(r.state.busy).toBe(true);
    expect(calls).toHaveBeenCalledOnce();
    let result: boolean | undefined;
    const first = r.handle.land().then((value) => {
        result = value;
        return value;
      }),
      second = r.handle.land();
    await Promise.resolve();
    expect(result).toBeUndefined();
    release();
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(r.state.mode).toBe('autopilot');
    expect(r.state.landingPhase).toBe('braking');
    expect(r.state.error).toBe('');
    expect(calls).toHaveBeenCalledOnce();
  } finally {
    r.dispose();
  }
});

it.each(['cancel', 'replacement', 'save failure'] as const)(
  'does not engage a checkpoint-queued landing after %s',
  async (outcome) => {
    const r = await runtimeShip();
    let release!: () => void;
    try {
      vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(250);
      r.handle.pilot();
      r.state.flight!.position.y += 180;
      r.state.landed = false;
      r.state.flightElapsedSeconds = 4.9;
      const write = r.state.write.bind(r.state);
      vi.spyOn(r.state, 'write').mockImplementationOnce(
        (...args) =>
          new Promise<boolean>((resolve) => {
            release = () => {
              void write(...args).then(resolve);
            };
          })
      );
      r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
      expect(r.state.busy).toBe(true);
      const landing = r.handle.land();
      if (outcome === 'cancel') await r.handle.setAutopilot(false);
      if (outcome === 'replacement') vi.stubGlobal('game', { ...window.game });
      if (outcome === 'save failure') failRecord(STARSHIP_STORAGE_KEY);
      release();
      expect(await landing).toBe(false);
      expect(r.state.mode).toBe('manual');
      expect(r.state.landingPhase).toBe('');
      expect(r.state.landingTarget).toBeNull();
      expect(r.state.fuel).toBe(0.3);
      if (outcome === 'save failure') expect(r.state.error).toMatch(/could not be saved/);
    } finally {
      r.dispose();
    }
  }
);

it('explains an Autoland refusal during a different active ship command', async () => {
  const r = await runtimeShip();
  try {
    r.handle.pilot();
    r.state.flight!.position.y += 180;
    r.state.landed = false;
    r.state.busy = true;
    expect(await r.handle.land()).toBe(false);
    expect(r.state.error).toContain('completing another command');
    expect(r.state.mode).toBe('manual');
  } finally {
    r.state.busy = false;
    r.dispose();
  }
});

async function maneuverCheckpointFixture() {
  const r = await runtimeShip();
  vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(250);
  await r.state.write((s) => {
    s.fuel = 1;
  });
  r.handle.pilot();
  r.state.flight!.position.y += 8000;
  r.state.flight!.velocity.x = 200;
  r.state.flight!.pitch = Math.PI / 2;
  r.state.flight!.yaw = Math.PI / 2;
  r.state.landed = false;
  r.state.flightElapsedSeconds = 4.9;
  let release!: () => void;
  const write = r.state.write.bind(r.state),
    calls = vi.spyOn(r.state, 'write').mockImplementationOnce(
      (...args) =>
        new Promise<boolean>((resolve) => {
          release = () => {
            void write(...args).then(resolve);
          };
        })
    );
  r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
  expect(r.state.busy).toBe(true);
  return { r, release, calls };
}
it('retains and coalesces the selected Circularize command behind a periodic checkpoint without charging a duplicate burn', async () => {
  const { r, release, calls } = await maneuverCheckpointFixture();
  try {
    let result: boolean | undefined;
    const before = { ...r.state.flight!.velocity },
      fuel = r.state.fuel;
    const first = r.handle.executeManeuver('circularize').then((ok) => {
        result = ok;
        return ok;
      }),
      second = r.handle.executeManeuver('circularize');
    await Promise.resolve();
    expect(result).toBeUndefined();
    expect(await r.handle.executeManeuver('deorbit')).toBe(false);
    expect(r.state.error).toContain('Another maneuver is queued');
    release();
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(r.state.maneuver).toBe('circularize');
    expect(r.state.mode).toBe('autopilot');
    expect(r.state.fuel).toBe(fuel);
    expect(r.state.flight!.velocity).toEqual(before);
    expect(calls).toHaveBeenCalledOnce();
    expect(r.state.error).toBe('');
  } finally {
    r.dispose();
  }
});
it.each(['cancel', 'replacement', 'dispose', 'save failure', 'invalid state'] as const)(
  'does not start a queued orbital burn after %s',
  async (outcome) => {
    const { r, release } = await maneuverCheckpointFixture();
    try {
      const command = r.handle.executeManeuver('circularize');
      if (outcome === 'cancel') await r.handle.setAutopilot(false);
      if (outcome === 'replacement') vi.stubGlobal('game', { ...window.game });
      if (outcome === 'dispose') r.handle.dispose();
      if (outcome === 'save failure') failRecord(STARSHIP_STORAGE_KEY);
      if (outcome === 'invalid state') r.state.flight!.position.y = 100;
      release();
      expect(await command).toBe(false);
      expect(r.state.maneuver).toBeNull();
      expect(r.state.mode).toBe('manual');
      expect(r.state.fuel).toBe(1);
      if (outcome === 'save failure') expect(r.state.error).toMatch(/could not be saved/);
      if (outcome === 'invalid state') expect(r.state.error).toContain('Insufficient propellant');
    } finally {
      r.dispose();
    }
  }
);
it('explains a maneuver refusal while a different ship command owns the busy state', async () => {
  const r = await runtimeShip();
  try {
    r.handle.pilot();
    r.state.busy = true;
    expect(await r.handle.executeManeuver('launch')).toBe(false);
    expect(r.state.error).toContain('completing another command');
    expect(r.state.mode).toBe('manual');
  } finally {
    r.state.busy = false;
    r.dispose();
  }
});
