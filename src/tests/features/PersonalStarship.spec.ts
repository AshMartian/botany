import { failRecord, freshStorage } from '../persistence/gameStorage';
import { gameSaves, setGameSaveClient, inventorySchema, terrainSchema } from '@/services/GameSaves';
import { hydrateRecords } from '@/services/GameRecords';
import { createTestGameClient, TestSavePort } from '../persistence/testTransport';
import { MAX_THRUST_CREDIT } from '@/services/PersonalStarship';
import { newShip, type DurableShip } from '@/models/starship/ShipState';
import { flightAttitudeQuaternion } from '@/models/starship/FlightAttitude';
import { flightTelemetry } from '@/models/starship/FlightPlanning';
import { journey05Departure } from '../starship/journey05';
import { useNavigationStore } from '@/stores/navigationStore';
import { useAppStore } from '@/stores/appStore';
import 'fake-indexeddb/auto';
import { NullEngine, Scene, MeshBuilder, TransformNode, Vector3, Color3, FreeCamera } from '@babylonjs/core';
import { installAtmosphere } from '@/models/scene/Atmosphere';
import { sampleMars } from '@/models/MarsClimate';
import WorldManager from '@/models/terrain/WorldManager';
import { chartAt, frameHeadingDelta } from '@/models/terrain/PlanetTopology';
import { localPosition } from '@/models/machines/Spatial';
import { WRECKS_STORAGE_KEY } from '@/models/starship/WreckInventory';
import { PIONEER_WRECK_LOAD_ERROR } from '@/models/starship/WreckEvents';
import {
  dorsalHeading,
  nativeFlightFrame,
  nativeScenePosition,
  nativeToFlightPosition,
} from '@/models/starship/FlightNativeFrame';
import { flightPositionToScene } from '@/models/starship/FlightSceneFrame';
import {
  flightTerrainRadius,
  localPositionToPlanet,
  planetPositionToLocal,
  planetVectorToGlobe,
  planetVectorToAddress,
} from '@/models/starship/PlanetFlight';
import * as nativeFlight from '@/models/starship/FlightNativeFrame';
import { FLIGHT_CONTACT } from '@/models/starship/FlightContactStep';
import { PIONEER_LANDING } from '@/models/starship/LandingGuidance';
import { landingFeetOnPad, LANDING_PAD_SUPPORT } from '@/models/starship/LandingPads';
import { LANDING_CONTACT_LIMITS } from '@/models/starship/LandingContacts';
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
    setLandingContacts: vi.fn(),
    setHatch: vi.fn(),
    setThrust: vi.fn(),
    dispose: vi.fn(),
  }),
}));

// Controller tests isolate the shared height overview/GPU detail service. Native
// transaction and real globe rendering contracts have their own focused suites.
const overview = vi.hoisted(() => ({ height: 20 }));
vi.mock('@/services/PioneerPlanetScene', () => ({
  createPioneerPlanetScene: () => ({
    update: vi.fn(),
    restore: vi.fn(),
    dispose: vi.fn(),
    prepareOverview: vi.fn(async () => true),
    coarseHeightAt: () => overview.height,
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

function preparedRegion(address: { x: number; y?: number; z: number }) {
  const chart = chartAt(address);
  return {
    address: { x: address.x, y: address.y ?? 0, z: address.z },
    chart,
    heightAtOffset: vi.fn(() => 20),
    dispose: vi.fn(),
    commit: vi.fn(() => {
      const previousOrigin = WorldManager.getGlobalPlayerPosition(),
        previousChart = WorldManager.terrainChart;
      WorldManager.setGlobalPlayerPosition(
        new Vector3(address.x, address.y ?? 0, address.z),
        chart
      );
      return { previousOrigin, previousChart, origin: WorldManager.getGlobalPlayerPosition() };
    }),
  };
}
async function advanceUntil(
  r: Awaited<ReturnType<typeof runtimeShip>>,
  done: () => boolean,
  frames = 600
) {
  for (let i = 0; i < frames && !done(); i++) {
    r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    await gameSaves()
      .flush()
      .catch(() => undefined);
    await Promise.resolve();
  }
}
async function runtimeShip(
  existingId?: string,
  initial?: Vector3,
  units: 'legacy' | 'profile' = 'legacy'
) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  WorldManager.initialize(new Vector3(3744, 0, 3744));
  vi.stubGlobal('scene', scene);
  vi.stubGlobal('terrainManager', {
    sampleHeightAtEngine: () => ({ y: 20, chunkId: '29_29' }),
    updateChunks: vi.fn(),
    prepareFlightRegion: vi.fn(async (address: { x: number; y?: number; z: number }) =>
      preparedRegion(address)
    ),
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
  const pilot = handle.pilot.bind(handle);
  handle.pilot = () => {
    const accepted = pilot();
    // Old numerical return/finance fixtures explicitly retain their original
    // 1:1 launch datum. Profile-scale behavior is exercised separately below.
    if (accepted && units === 'legacy') {
      const state = useStarshipStore(),
        f = state.flight!,
        e = state.flightEnvironment!;
      const native = flightPositionToScene(f.position, e),
        anchor = flightPositionToScene(e.anchor!, e);
      f.position = { ...native };
      e.anchor = { ...anchor };
      e.metresPerSceneUnit = 1;
      e.frameRadius = e.planet.radius;
    }
    return accepted;
  };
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

it('keeps the walking player and pack in place through a remote impact and resumes its receipt once', async () => {
  let r = await runtimeShip(undefined, undefined, 'profile');
  const id = r.player.selfPlayerId!;
  try {
    await r.pack.addItem(id, createCraftedItem('methane', 2));
    const pack = JSON.parse(JSON.stringify(r.pack.items));
    const actor = r.scene.getMeshByName('playerFoot_' + id)!;
    const before = actor.position.clone();
    expect(await r.handle.summon(), r.state.error).toBe(true);
    await r.handle.setAutopilot(false);
    r.state.landed = false;
    r.state.flight!.position = nativeToFlightPosition(
      { x: 26, y: 20.1, z: 12 },
      r.state.flightEnvironment!,
      r.state.flightGeographicAnchor!
    );
    r.state.flight!.velocity = { x: 0, y: -8, z: 0 };
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(20);
    // The controller fixture has native height samples but no editable meshes.
    await advanceUntil(r, () => !!r.state.pendingCrash && !r.state.busy);
    expect(r.state.pendingCrash).toMatch(/^pioneer-crash-/);
    expect(r.state.landingOutcome).toBe('impact');
    expect(r.state.autonomousFlight).toBe(false);
    expect(r.state.flight).toBeNull();
    expect(r.state.landingPose).toBeNull();
    expect(r.state.flightSnapshot).toBeNull();
    expect(r.state.crewAboard).toBe(false);
    expect(await r.handle.summon()).toBe(false);
    expect(r.pack.items).toEqual(pack);
    expect(actor.position.equals(before)).toBe(true);
    expect(window.game!.teleportToVirtualPosition).not.toHaveBeenCalled();
    const wrecks = (await r.pack.loadWrecks(id)).wrecks;
    expect(wrecks).toHaveLength(1);
    expect(wrecks[0].items).toEqual([]);
    expect(wrecks[0].anchor.x).toBeCloseTo(3770, 3);
    expect(wrecks[0].anchor.z).toBeCloseTo(3756, 3);
    // Model an interruption after the terrain write but before acknowledging it.
    await gameSaves().database(terrainSchema).put('terrain-metadata', wrecks[0].id, 'last-pioneer-crash');
    r.dispose();
    await reload();
    r = await runtimeShip(id);
    expect(r.state.pendingCrash).toBeNull();
    expect(r.state.craterAchievement).toBe(true);
    expect(r.state.replacementPending).toBe(true);
    expect(window.game!.teleportToVirtualPosition).not.toHaveBeenCalled();
    expect(r.pack.items).toEqual(pack);
    expect((await r.pack.loadWrecks(id)).wrecks).toEqual(wrecks);
    expect(await r.state.markArrivalSeen()).toBe(true);
    expect(r.state.replacementPending).toBe(false);
  } finally {
    r.dispose();
  }
});

// Retain actual pre-response state on failure. A wreck receipt clears the
// flight and initializes replacement fuel before the final assertions run.
function observeTouchdown(r: Awaited<ReturnType<typeof runtimeShip>>) {
  const solve = nativeFlight.applyNativeFlightContact;
  const trace: unknown[] = [];
  let nextSample = 0;
  let firstTouch: unknown, impact: unknown;
  vi.spyOn(nativeFlight, 'applyNativeFlightContact').mockImplementation(
    (f, e, frame, contacts, options) => {
      const result = solve(f, e, frame, contacts, options);
      const t = r.state.flightElapsedSeconds;
      if (r.state.landed) return result;
      if (t >= nextSample) {
        nextSample = t + 0.5;
        trace.push({
          t,
          phase: r.state.landingPhase || r.state.maneuverPhase,
          p: frame.point,
          v: frame.toNative(f.velocity),
          pitch: f.pitch,
          yaw: f.yaw,
          roll: f.roll,
          throttle: f.throttle,
          fuel: f.fuel,
        });
        if (trace.length > 16) trace.shift();
      }
      if (result.touching && (!firstTouch || result.impact || !result.response?.stable)) {
        const event = {
          t,
          phase: r.state.landingPhase,
          mode: r.state.mode,
          source: { ...f },
          environment: e,
          geographicAnchor: r.state.flightGeographicAnchor,
          point: frame.point,
          address: frame.address,
          velocity: frame.toNative(f.velocity),
          target: r.state.commandedLandingTarget,
          contacts,
          impact: result.impact,
          response: result.response,
          spin: result.spin,
          settled: result.settled,
        };
        firstTouch ??= event;
        if (result.impact || !result.response?.stable) impact = event;
      }
      return result;
    }
  );
  return () =>
    JSON.stringify({
      outcome: r.state.landingOutcome,
      speed: r.state.contactSpeed,
      error: r.state.error,
      replacement: r.state.replacementPending,
      impact,
      firstTouch,
      trace,
    });
}

it('flies local autopilot to its actual support marker and settles without endless hover', async () => {
  const r = await runtimeShip();
  const diagnostic = observeTouchdown(r);
  try {
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(1000 / 60);
    r.handle.pilot();
    expect(await r.handle.setAutopilot(true, { x: 3804, z: 3744 })).toBe(true);
    const commanded = r.state.activeRoutePlan,
      quotedFuel = r.state.fuel;
    expect(await r.handle.setAutopilot(true, { x: 3804, z: 3744 })).toBe(true);
    expect(r.state.activeRoutePlan).toBe(commanded);
    expect(r.state.fuel).toBe(quotedFuel);
    const target = {
      x: r.state.landingTarget!.x,
      y: r.state.landingTarget!.y,
      z: r.state.landingTarget!.z,
    };
    expect([target.x, target.y, target.z].every(Number.isFinite)).toBe(true);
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
    expect(r.state.landingOutcome, diagnostic()).toBe('controlled');
    expect(r.state.contactSpeed).toBeLessThan(PIONEER_LANDING.controlledContactSpeed);
    expect(r.state.replacementPending).toBeFalsy();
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

it('clears the destroyed ship’s hard-contact display only after the replacement lands', async () => {
  const r = await runtimeShip();
  try {
    expect(await r.state.write((ship) => {
      ship.replacementPending = true;
      ship.arrivalSeen = false;
    })).toBe(true);
    r.state.landingOutcome = 'impact';
    r.state.contactSpeed = 12;
    vi.spyOn(window.terrainManager!, 'prepareFlightRegion').mockRejectedValueOnce(
      Error('native terrain unavailable')
    );
    const point = { x: 4000, z: 4000 };
    const skip = new AbortController();
    skip.abort();
    expect(await r.handle.arriveAt(point, undefined, skip.signal)).toBe(false);
    expect(r.state.landingOutcome).toBe('impact');
    expect(r.state.contactSpeed).toBe(12);
    expect(await r.handle.arriveAt(point, undefined, skip.signal)).toBe(true);
    expect(r.state.landingOutcome).toBeNull();
    expect(r.state.contactSpeed).toBeNull();
  } finally {
    r.dispose();
  }
});

it('restores loading controls after a rejected first landing so another site can be selected', async () => {
  const r = await runtimeShip();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    let renderingPausedDuringPrep: boolean | undefined;
    window.terrainManager!.prepareFlightRegion = vi.fn(async () => {
      renderingPausedDuringPrep = r.scene.metadata?.arrivalCinematic;
      throw Error('native terrain unavailable');
    });
    expect(await r.handle.arriveAt({ x: 4000, z: 4000 })).toBe(false);
    expect(renderingPausedDuringPrep).toBe(true);
    expect(r.scene.metadata?.arrivalCinematic).toBeUndefined();
    expect(warn).toHaveBeenCalled();
    expect(useAppStore().isWorldLoading).toBe(false);
    expect(r.state.error).toContain('Choose another site');
    expect(window.game!.teleportToVirtualPosition).not.toHaveBeenCalled();
    expect(r.state.fuel).toBe(0.3);
    expect(r.state.arrivalSeen).toBe(false);
  } finally {
    warn.mockRestore();
    r.dispose();
  }
});

it.each(['before preparation', 'during preparation'])('keeps terrain preparation live when arrival is skipped %s', async (when) => {
  const r = await runtimeShip();
  try {
    const lifecycle = new AbortController(), skip = new AbortController();
    const region = preparedRegion({ x: 4000, z: 4000 });
    let complete!: (value: typeof region) => void;
    let terrainSignal: AbortSignal | undefined;
    const preparation = vi.spyOn(window.terrainManager!, 'prepareFlightRegion').mockImplementationOnce((_point, signal) => {
      terrainSignal = signal;
      return new Promise(resolve => { complete = resolve; });
    });
    if (when === 'before preparation') skip.abort();
    const arriving = r.handle.arriveAt({ x: 4000, z: 4000 }, lifecycle.signal, skip.signal);
    expect(r.scene.metadata?.arrivalCinematic).toBe(true);
    if (when === 'during preparation') skip.abort();
    expect(preparation).toHaveBeenCalledOnce();
    expect(terrainSignal?.aborted).toBe(false);
    complete(region);
    expect(await arriving).toBe(true);
    expect(r.scene.metadata?.arrivalCinematic).toBeUndefined();
    expect(region.commit).toHaveBeenCalledOnce();
    expect(r.state.anchor?.x).toBeCloseTo(4000, 1);
    expect(r.state.busy).toBe(false);
    expect(useAppStore().isWorldLoading).toBe(false);
    expect(window.game!.teleportToVirtualPosition).not.toHaveBeenCalled();
  } finally {
    r.dispose();
  }
});

it('cancels initial terrain preparation with the lifecycle signal without committing a site', async () => {
  const r = await runtimeShip();
  try {
    const lifecycle = new AbortController();
    const anchor = r.state.anchor && { ...r.state.anchor };
    const region = preparedRegion({ x: 4000, z: 4000 });
    let complete!: (value: typeof region) => void;
    vi.spyOn(window.terrainManager!, 'prepareFlightRegion').mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    const arriving = r.handle.arriveAt({ x: 4000, z: 4000 }, lifecycle.signal);
    lifecycle.abort();
    complete(region);
    expect(await arriving).toBe(false);
    expect(region.commit).not.toHaveBeenCalled();
    expect(region.dispose).toHaveBeenCalledOnce();
    expect(r.state.anchor).toEqual(anchor);
    expect(useAppStore().isWorldLoading).toBe(false);
  } finally {
    r.dispose();
  }
});

function expectedStairRecovery(
  anchor: { x: number; y: number; z: number },
  pose: { pitch: number; yaw: number; roll: number }
) {
  const offset = new Vector3(0, 0, 9).applyRotationQuaternion(flightAttitudeQuaternion(pose));
  return WorldManager.toGlobal(
    WorldManager.toEngine(new Vector3(anchor.x, anchor.y, anchor.z)).add(offset)
  );
}
function loseShipAcknowledgement(select: (ship: DurableShip) => boolean = () => true) {
  let pending = false,
    dropped = false;
  let selected: DurableShip | undefined;
  const put = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value,
    key
  ) {
    if (!dropped && this.name === 'game-json' && key === STARSHIP_STORAGE_KEY) {
      const ship = (typeof value === 'string' ? JSON.parse(value) : value) as DurableShip;
      if (select(ship)) {
        pending = true;
        selected = ship;
      }
    }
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
  return { dropped: () => dropped, selected: () => selected };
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
      vi.spyOn(restored.engine, 'getDeltaTime').mockReturnValue(20);
      await advanceUntil(restored, () => !restored.state.airborne, 120);
      expect(restored.state.airborne).toBe(false);
      expect(window.game!.teleportToVirtualPosition).not.toHaveBeenCalled();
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

it('scopes robot control blocking to watching a physical autonomous ship and restores it after actual landing', async () => {
  const r = await runtimeShip(),
    app = useAppStore();
  try {
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(100);
    expect(
      await r.handle.summon(),
      JSON.stringify({ error: r.state.error, plan: r.state.routePlan })
    ).toBe(true);
    expect(app.cinematicActive).toBe(false);
    r.handle.watch(true);
    expect(app.cinematicActive).toBe(true);
    expect(r.state.cameraAvailable).toBe(true);
    r.handle.watch(false);
    expect(app.cinematicActive).toBe(false);
    r.handle.watch(true);
    await advanceUntil(r, () => !r.state.flight, 4000);
    expect(
      r.state.flight,
      JSON.stringify({ phase: r.state.landingPhase, error: r.state.error, flight: r.state.flight })
    ).toBeNull();
    expect(app.cinematicActive).toBe(false);
    expect(r.state.cameraAvailable).toBe(false);
    expect(r.state.watching).toBe(false);
    expect(window.game!.teleportToVirtualPosition).not.toHaveBeenCalled();
  } finally {
    r.dispose();
  }
});

it('clears only the missing-waypoint blocker as soon as an atlas waypoint is chosen', async () => {
  const r = await runtimeShip();
  const navigation = useNavigationStore();
  const missing = 'Set a waypoint in the atlas before engaging autopilot.';
  try {
    r.handle.pilot();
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

it('retires a rejected route only when a different waypoint is saved successfully', async () => {
  const r = await runtimeShip();
  const navigation = useNavigationStore();
  const far = { x: 3744, z: 8000 };
  const near = { x: 3804, z: 3744 };
  try {
    r.handle.pilot();
    await navigation.setWaypoint(far);
    await vi.waitFor(() => expect(r.state.routePlan?.requestedWaypoint).toEqual(far));
    expect(await r.handle.setAutopilot(true)).toBe(false);
    expect(r.state.routePlan?.abortReason).toBe('insufficient-fuel');
    const rejection = r.state.error;
    expect(rejection).toContain('Insufficient fuel for waypoint');
    await navigation.setWaypoint(far, 'Same location');
    expect(r.state.error).toBe(rejection);
    const failure = failRecord('terraform-navigation-v1');
    expect(await navigation.setWaypoint(near)).toBe(false);
    failure.mockRestore();
    expect(navigation.waypoint).toEqual(far);
    expect(r.state.error).toBe(rejection);
    expect(await navigation.setWaypoint(near)).toBe(true);
    expect(r.state.error).toBe('');
    await vi.waitFor(() => expect(r.state.routePlan?.requestedWaypoint).toEqual(near));
    expect(r.state.routePlan?.feasible).toBe(true);
    expect(r.state.mode).toBe('manual');
    expect(await r.handle.setAutopilot(true, far)).toBe(false);
    r.state.error = 'Landing checkpoint unavailable.';
    await navigation.setWaypoint({ x: 3805, z: 3744 });
    expect(r.state.error).toBe('Landing checkpoint unavailable.');
  } finally {
    r.dispose();
  }
});

// Hold the real terrain await inside the controller. Deferring a wrapper
// around previewLanding would skip the generation and cancellation race.
function holdLandingTerrain(point: { x: number; z: number }) {
  const manager = window.terrainManager!;
  vi.spyOn(manager, 'sampleHeightAtEngine').mockReturnValue(null);
  const region = preparedRegion(point);
  let finish!: (region: ReturnType<typeof preparedRegion>) => void;
  const deferred = new Promise<typeof region>((resolve) => { finish = resolve; });
  const prepare = vi.spyOn(manager, 'prepareFlightRegion').mockReturnValueOnce(deferred);
  return { prepare, region, release: () => finish(region) };
}

it('shares a saved waypoint redirect with Fly and retains the prior course after a rejected survey', async () => {
  const r = await runtimeShip();
  const navigation = useNavigationStore();
  try {
    r.handle.pilot();
    expect(await r.handle.setAutopilot(true, { x: 3804, z: 3744 })).toBe(true);
    const destination = { x: 3805, z: 3744 };
    const { prepare: survey, release } = holdLandingTerrain(destination);
    await navigation.setWaypoint(destination);
    const explicit = r.handle.setAutopilot(true, destination);
    await vi.waitFor(() => expect(survey).toHaveBeenCalledOnce());
    expect(r.state.routeCommandPending).toEqual(destination);
    expect(r.state.busy).toBe(false);
    expect(r.state.activeRoutePlan?.requestedWaypoint).toEqual({ x: 3804, z: 3744 });
    const third = { x: 3810, z: 3744 };
    const browse = r.handle.previewLandingDraft(third, new AbortController().signal);
    await Promise.resolve();
    expect(survey.mock.calls[0][1]?.aborted).toBe(false);
    expect(survey).toHaveBeenCalledOnce();
    release();
    expect(await explicit).toBe(true);
    expect((await browse)?.routePlan.requestedWaypoint).toEqual(third);
    expect(r.state.routeCommandPending).toBeNull();
    expect(r.state.activeRoutePlan?.requestedWaypoint).toEqual(destination);
    expect(r.state.routePlan?.requestedWaypoint).toEqual(destination);
    const commanded = r.state.activeRoutePlan;
    const fuel = r.state.fuel;
    survey.mockClear();
    await navigation.setWaypoint(destination);
    expect(survey).not.toHaveBeenCalled();
    failRecord('terraform-navigation-v1');
    expect(await navigation.setWaypoint({ x: 3806, z: 3744 })).toBe(false);
    expect(survey).not.toHaveBeenCalled();
    expect(r.state.activeRoutePlan).toBe(commanded);
    survey.mockRejectedValueOnce(Error('terrain unavailable'));
    expect(await r.handle.setAutopilot(true, { x: 3807, z: 3744 })).toBe(false);
    expect(r.state.routeCommandPending).toBeNull();
    expect(r.state.activeRoutePlan).toBe(commanded);
    expect(r.state.error).toContain('Previous course retained');
    expect(r.state.fuel).toBe(fuel);
  } finally {
    r.dispose();
  }
});

it('names terrain when the overview blocks a redirect and retains the accepted course', async () => {
  const r = await runtimeShip();
  try {
    r.handle.pilot();
    expect(await r.handle.setAutopilot(true, { x: 3804, z: 3744 })).toBe(true);
    const course = r.state.activeRoutePlan;
    const target = r.state.commandedLandingTarget;
    const fuel = r.state.fuel;
    // The same supported departure now intersects a raised overview sample.
    overview.height = 100;
    expect(await r.handle.setAutopilot(true, { x: 3805, z: 3744 })).toBe(false);
    expect(r.state.routePlan?.abortReason).toBe('surface-intersection');
    expect(r.state.error).toMatch(/Waypoint.*terrain.*Climb.*Previous course retained/);
    expect(r.state.error).not.toMatch(/fuel|reserve/i);
    expect(r.state.activeRoutePlan).toBe(course);
    expect(r.state.commandedLandingTarget).toBe(target);
    expect(r.state.fuel).toBe(fuel);
  } finally {
    overview.height = 20;
    r.dispose();
  }
});

it('opening and closing the atlas during Fly cannot cancel the flight survey', async () => {
  const r = await runtimeShip();
  const destination = { x: 3804, z: 3744 };
  try {
    r.handle.pilot();
    const { prepare, release } = holdLandingTerrain(destination);
    const source = new Vector3(destination.x, 20, destination.z);
    const flight = r.handle.setAutopilot(true, source);
    source.x += 100; // The command owns a snapshot even if the source moves.
    await vi.waitFor(() => expect(prepare).toHaveBeenCalledOnce());
    const map = new AbortController();
    const draft = r.handle.previewLandingDraft(destination, map.signal);
    map.abort();
    // Closing the map resolves its own wait before terrain preparation ends.
    expect(await draft).toBeNull();
    expect(prepare.mock.calls[0][1]?.aborted).toBe(false);
    expect(r.state.routeCommandPending).toEqual(destination);
    release();
    expect(await flight).toBe(true);
    expect(prepare).toHaveBeenCalledOnce();
    expect(r.state.activeRoutePlan?.requestedWaypoint).toEqual(destination);
    expect(r.state.routeCommandPending).toBeNull();
  } finally {
    r.dispose();
  }
});

it.each(['Autoland', 'launch'] as const)(
  'retires a pending route when %s takes control before terrain arrives',
  async (action) => {
    const r = await runtimeShip();
    try {
      r.handle.pilot();
      if (action === 'Autoland') {
        r.state.flight!.position.y += 180;
        r.state.flight!.velocity.y = -5;
        r.state.landed = false;
      } else {
        // Prepared full tank for the launch admission check.
        await r.state.write((s) => {
          s.fuel = 1;
        });
        r.state.flight!.fuel = 1;
      }
      const destination = { x: 3804, z: 3744 };
      const { prepare, region, release } = holdLandingTerrain(destination);
      const flight = r.handle.setAutopilot(true, destination);
      await vi.waitFor(() => expect(prepare).toHaveBeenCalledOnce());
      expect(r.state.routeCommandPending).toEqual(destination);
      const accepted =
        action === 'Autoland' ? await r.handle.land() : await r.handle.executeManeuver('launch');
      expect(accepted).toBe(true);
      const pending = r.state.routeCommandPending;
      const aborted = prepare.mock.calls[0][1]?.aborted;
      const plan = r.state.routePlan;
      release();
      expect(await flight).toBe(false);
      await vi.waitFor(() => expect(region.dispose).toHaveBeenCalledOnce());
      expect(r.state.landingTarget).toBeNull();
      expect(r.state.routePlan).toBe(plan);
      expect(r.state.activeRoutePlan).toBeNull();
      expect(pending).toBeNull();
      expect(aborted).toBe(true);
      expect(r.state.mode).toBe('autopilot');
      if (action === 'Autoland') expect(r.state.landingPhase).toBe('braking');
      else expect(r.state.maneuver).toBe('launch');
    } finally {
      r.dispose();
    }
  }
);

it.each(['manual', 'new target'] as const)(
  'rejects a late command survey after %s without canceling a newer course',
  async (action) => {
    const r = await runtimeShip();
    try {
      r.handle.pilot();
      expect(await r.handle.setAutopilot(true, { x: 3804, z: 3744 })).toBe(true);
      const destination = { x: 3805, z: 3744 };
      const next = { x: 3806, z: 3744 };
      const { prepare, region, release } = holdLandingTerrain(destination);
      const first = r.handle.setAutopilot(true, destination);
      await vi.waitFor(() => expect(prepare).toHaveBeenCalledOnce());
      const replacement = r.handle.setAutopilot(action !== 'manual', next);
      expect(prepare.mock.calls[0][1]?.aborted).toBe(true);
      expect(r.state.routeCommandPending).toEqual(action === 'manual' ? null : next);
      expect(await first).toBe(false);
      expect(await replacement).toBe(true);
      release();
      await vi.waitFor(() => expect(region.dispose).toHaveBeenCalledOnce());
      expect(r.state.mode).toBe(action === 'manual' ? 'manual' : 'autopilot');
      expect(r.state.activeRoutePlan?.requestedWaypoint).toEqual(
        action === 'manual' ? undefined : next
      );
      expect(r.state.error).toBe('');
      expect(r.state.routeCommandPending).toBeNull();
    } finally {
      r.dispose();
    }
  }
);

it('keeps the saved pin, HUD quote and world target through draft success, failure and late cancellation', async () => {
  const r = await runtimeShip();
  try {
    r.handle.pilot();
    const navigation = useNavigationStore();
    const saved = { x: 3804, z: 3744 };
    const other = { x: 3810, z: 3744 };
    await navigation.setWaypoint(saved);
    await vi.waitFor(() => expect(r.state.routePlan?.requestedWaypoint).toEqual(saved));
    const quote = r.handle.quote(saved);
    expect(quote).toBeLessThan(1);
    const route = r.state.routePlan;
    const target = r.state.landingTarget;
    const fuel = r.state.fuel;
    const intact = () => {
      expect(navigation.waypoint).toEqual(saved);
      expect(r.state.routePlan).toBe(route);
      expect(r.state.landingTarget).toBe(target);
      expect(r.handle.quote(saved)).toBe(quote);
      expect(r.state.fuel).toBe(fuel);
      expect(r.state.mode).toBe('manual');
    };
    const map = new AbortController();
    const draft = await r.handle.previewLandingDraft(other, map.signal);
    expect(draft?.routePlan.requestedWaypoint).toEqual(other);
    intact();
    failRecord('terraform-navigation-v1');
    expect(await navigation.setWaypoint(other)).toBe(false);
    intact();
    const { prepare, region, release } = holdLandingTerrain(other);
    const late = r.handle.previewLandingDraft(other, map.signal);
    await vi.waitFor(() => expect(prepare).toHaveBeenCalledOnce());
    map.abort();
    release();
    await expect(late).resolves.toBeNull();
    await vi.waitFor(() => expect(region.dispose).toHaveBeenCalledOnce());
    intact();
    prepare.mockRejectedValueOnce(Error('terrain unavailable'));
    await expect(
      r.handle.previewLandingDraft(other, new AbortController().signal)
    ).rejects.toThrow('terrain unavailable');
    intact();
  } finally {
    r.dispose();
  }
});

it('keeps an unattended summon when the walking robot saves a waypoint', async () => {
  const r = await runtimeShip();
  try {
    expect(await r.handle.summon()).toBe(true);
    const commanded = r.state.activeRoutePlan;
    const redirect = vi.spyOn(r.handle, 'setAutopilot');
    await useNavigationStore().setWaypoint({ x: 3804, z: 3744 });
    expect(redirect).not.toHaveBeenCalled();
    expect(r.state.activeRoutePlan).toBe(commanded);
    expect(r.state.piloting).toBe(false);
  } finally {
    r.dispose();
  }
});

it('cancels the pending first route with T while leaving steering and R available', async () => {
  const r = await runtimeShip();
  const destination = { x: 3804, z: 3744 };
  try {
    r.handle.pilot();
    await useNavigationStore().setWaypoint(destination);
    await vi.waitFor(() => expect(r.state.routePlan?.requestedWaypoint).toEqual(destination));
    const { prepare, release, region } = holdLandingTerrain(destination);
    const first = r.handle.setAutopilot(true);
    await vi.waitFor(() => expect(prepare).toHaveBeenCalledOnce());
    const press = (code: string, repeat = false) => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code, repeat }));
      window.dispatchEvent(new KeyboardEvent('keyup', { code }));
    };
    expect(r.state.mode).toBe('manual');
    const sas = r.state.sas;
    press('KeyR');
    expect(r.state.sas).toBe(!sas);
    press('KeyT', true);
    useAppStore().setMapOpen(true);
    press('KeyT');
    expect(r.state.routeCommandPending).toEqual(destination);
    useAppStore().setMapOpen(false);
    press('KeyT');
    expect(prepare.mock.calls[0][1]?.aborted).toBe(true);
    expect(r.state.routeCommandPending).toBeNull();
    release();
    expect(await first).toBe(false);
    await vi.waitFor(() => expect(region.dispose).toHaveBeenCalledOnce());
    expect(r.state.mode).toBe('manual');
    expect(r.state.activeRoutePlan).toBeNull();
    expect(prepare).toHaveBeenCalledOnce();
  } finally {
    r.dispose();
  }
});

it('toggles SAS with R once per press and ignores it inside the atlas', async () => {
  const r = await runtimeShip();
  try {
    r.handle.pilot();
    const initial = r.state.sas;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR' }));
    expect(r.state.sas).toBe(!initial);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR', repeat: true }));
    expect(r.state.sas).toBe(!initial);
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyR' }));
    useAppStore().setMapOpen(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR' }));
    expect(r.state.sas).toBe(!initial);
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

it('accepts autonomous flight without prepaying a distance or moving the walking player', async () => {
  const r = await runtimeShip();
  try {
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(100);
    const actor = r.scene.getMeshByName('playerFoot_' + r.player.selfPlayerId)!;
    const before = actor.position.clone(),
      anchor = { ...r.state.anchor! },
      fuel = r.state.fuel;
    expect(
      await r.handle.summon(),
      JSON.stringify({ error: r.state.error, plan: r.state.routePlan })
    ).toBe(true);
    expect(r.state.anchor).toEqual(anchor);
    expect(r.state.fuel).toBe(fuel);
    expect(r.state.flight).not.toBeNull();
    const departure = { ...r.state.flight!.position };
    await advanceUntil(r, () => r.state.flightElapsedSeconds > 1, 80);
    expect(r.state.flightElapsedSeconds).toBeGreaterThan(1);
    expect(r.state.flight!.position).not.toEqual(departure);
    expect(actor.position.equals(before)).toBe(true);
    expect(window.game!.teleportToVirtualPosition).not.toHaveBeenCalled();
  } finally {
    r.dispose();
  }
});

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
    const beforeEnvironment = JSON.parse(JSON.stringify(r.state.flightEnvironment));
    const beforeAnchor = { ...r.state.flightGeographicAnchor! };
    const beforePlanet = planetVectorToGlobe(
      localPositionToPlanet(before.position, beforeEnvironment),
      beforeAnchor,
      beforeEnvironment.planet
    );
    const beforeVelocity = planetVectorToGlobe(
      before.velocity,
      beforeAnchor,
      beforeEnvironment.planet
    );
    r.dispose();
    await reload();
    r = await runtimeShip(id);
    expect(r.state.piloting).toBe(true);
    expect(r.state.landed).toBe(false);
    const resumedPlanet = planetVectorToGlobe(
      localPositionToPlanet(r.state.flight!.position, r.state.flightEnvironment!),
      r.state.flightGeographicAnchor!,
      r.state.flightEnvironment!.planet
    );
    expect(
      Vector3.Distance(
        new Vector3(beforePlanet.x, beforePlanet.y, beforePlanet.z),
        new Vector3(resumedPlanet.x, resumedPlanet.y, resumedPlanet.z)
      )
    ).toBeLessThan(0.1);
    expect(window.game!.teleportToVirtualPosition).not.toHaveBeenCalled();
    const resumedVelocity = planetVectorToGlobe(
      r.state.flight!.velocity,
      r.state.flightGeographicAnchor!,
      r.state.flightEnvironment!.planet
    );
    expect(
      Vector3.Distance(
        new Vector3(beforeVelocity.x, beforeVelocity.y, beforeVelocity.z),
        new Vector3(resumedVelocity.x, resumedVelocity.y, resumedVelocity.z)
      )
    ).toBeLessThan(0.1);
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
    expect(r.state.error).toMatch(/propellant|reserve/);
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
    expect(r.state.maneuverPhase).toBe('Ascent');
    const redirect = vi.spyOn(r.handle, 'setAutopilot');
    await useNavigationStore().setWaypoint({ x: 3804, z: 3744 });
    expect(redirect).not.toHaveBeenCalled();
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

it('launches from the east-facing Journey 04 site and coasts in orbit above the atmosphere', async () => {
  const anchor = { x: 816, z: 6304, y: 286.60112246036533 };
  const r = await runtimeShip(undefined, new Vector3(16, anchor.y + 0.94, 0), 'profile');
  try {
    // Prepared full tank and level supports at the recorded parked height and attitude.
    WorldManager.initialize(new Vector3(800, 0, 6304));
    vi.spyOn(window.terrainManager!, 'sampleHeightAtEngine').mockReturnValue({
      y: anchor.y - LANDING_CONTACT_LIMITS.hullClearance,
      chunkId: '6_49',
    });
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(100);
    await r.state.write((ship) => {
      ship.anchor = anchor;
      ship.fuel = 1;
      ship.landingPose = {
        chart: 'raster',
        yaw: Math.PI / 2,
        pitch: 0,
        roll: 0,
        outcome: 'controlled',
      };
    });
    r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    expect(r.handle.pilot(), r.state.error).toBe(true);
    await advanceUntil(r, () => r.state.flightElapsedSeconds >= 7, 100);
    expect(r.state.landed).toBe(true);
    expect(r.state.flight!.yaw).toBeCloseTo(Math.PI / 2, 6);
    expect(r.state.flightEnvironment!.frameRadius).toBeCloseTo(32930.9374376044, 6);
    expect(await r.handle.executeManeuver('launch'), r.state.error).toBe(true);
    const launch = r.state.flightElapsedSeconds;
    await advanceUntil(r, () => r.state.flightElapsedSeconds >= launch + 3, 60);
    expect(r.state.landed).toBe(false);
    expect(r.state.maneuverPhase).toBe('Ascent');
    expect(r.state.altitude).toBeGreaterThan(30);
    expect(r.state.fuel).toBeLessThan(1);
    await advanceUntil(r, () => !r.state.maneuver, 1800);
    expect(r.state.maneuver, r.state.error).toBeNull();
    expect(r.state.error).toBe('');
    expect(r.state.piloting).toBe(true);
    expect(r.state.landingOutcome).toBeNull();
    expect(r.state.replacementPending).toBeFalsy();
    expect(r.state.flight!.throttle).toBe(0);
    const env = r.state.flightEnvironment!;
    const t = flightTelemetry(r.state.flight!, env);
    expect(t.vacuum.bound).toBe(true);
    expect(t.vacuum.periapsisAltitude).toBeGreaterThan(env.planet.atmosphere.top);
    expect(r.state.fuel).toBeGreaterThan(t.landingReserve.fuelFraction);
    expect(window.game!.teleportToVirtualPosition).not.toHaveBeenCalled();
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
    expect(
      await r.handle.land(),
      JSON.stringify({ error: r.state.error, phase: r.state.landingPhase })
    ).toBe(true);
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

// Set the hull 0.4 physical metres above its supports on a new native patch.
// Keeping the launch tangent's Y hundreds of units south would leave the ship
// dozens of metres up after the inertial rebase, causing a real ballistic crash.
function stageEmptyFuelApproach(r: Awaited<ReturnType<typeof runtimeShip>>) {
  const e = r.state.flightEnvironment!;
  const angle = (260 * Math.PI) / e.planet.addressHeight;
  const radius = flightTerrainRadius(e, 20 + LANDING_CONTACT_LIMITS.hullClearance) + 0.4;
  const up = { x: 0, y: Math.cos(angle), z: Math.sin(angle) };
  Object.assign(r.state.flight!, {
    position: planetPositionToLocal({ x: 0, y: radius * up.y, z: radius * up.z }, e),
    velocity: { x: 0, y: -0.4 * up.y, z: -0.4 * up.z },
    pitch: angle,
    yaw: 0,
    roll: 0,
  });
  r.state.landed = false;
  vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(20);
}

it('atomically persists a stairs-side avatar recovery at empty-fuel touchdown before Exit or an explicit Game checkpoint', async () => {
  let r = await runtimeShip(undefined, undefined, 'profile');
  const id = r.player.selfPlayerId!;
  try {
    await r.player.setPlayerGlobalPosition({ x: 3744 / 18432, z: 3744 / 9216 }, true);
    await r.state.burn(0.3);
    r.handle.pilot();
    const start = r.state.anchor!;
    stageEmptyFuelApproach(r);
    await advanceUntil(r, () => r.state.landed, 1200);
    expect(r.state.landed).toBe(true);
    expect(r.state.landingOutcome).toBe('controlled');
    expect(r.state.contactSpeed).toBeLessThan(LANDING_CONTACT_LIMITS.maxTouchdownSpeed);
    expect(WorldManager.getSpatialOrigin().z).toBeCloseTo(start.z + 260, 2);
    const saved = await gameSaves().database(inventorySchema).readJSON(STARSHIP_STORAGE_KEY);
    const player = await gameSaves().database(inventorySchema).readJSON('playerGlobalPosition');
    expect(saved.anchor.z - start.z).toBeGreaterThan(180);
    const actual = planetVectorToAddress(
      localPositionToPlanet(r.state.flight!.position, r.state.flightEnvironment!),
      r.state.flightGeographicAnchor!,
      r.state.flightEnvironment!.planet
    );
    expect(Math.hypot(saved.anchor.x - actual.x, saved.anchor.z - actual.z)).toBeLessThan(2);
    expect(saved.fuel).toBe(0);
    expect(saved.airborne).toBe(false);
    expect(saved.landingPose.outcome).toBe('controlled');
    expect(saved.replacementPending).toBe(false);
    const expected = expectedStairRecovery(saved.anchor, saved.landingPose);
    expect(player.position.x * 18432).toBeCloseTo(expected.x, 6);
    expect(player.position.z * 9216).toBeCloseTo(expected.z, 6);
    const exitDistance = Math.hypot(
      player.position.x * 18432 - saved.anchor.x,
      player.position.z * 9216 - saved.anchor.z
    );
    expect(exitDistance).toBeGreaterThan(8);
    expect(exitDistance).toBeLessThan(12);
    expect(window.game!.savePosition).not.toHaveBeenCalled();
    const actor = r.scene.getMeshByName('playerFoot_' + id)!;
    expect(
      Math.abs(
        actor.position.z -
          WorldManager.toEngine(new Vector3(saved.anchor.x, saved.anchor.y, saved.anchor.z)).z
      )
    ).toBeLessThan(2);
    r.dispose();
    await reload();
    const restored = usePlayerStore().getPlayerGlobalPosition()!;
    r = await runtimeShip(
      id,
      new Vector3(restored.x * 18432 - 3744, 20.94, restored.z * 9216 - 3744),
      'profile'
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

it.each(['direct Exit', 'checkpoint then Exit', 'unloaded stairs then checkpoint and Exit'])(
  'rolls back both the touchdown anchor and avatar recovery and retries through %s',
  async (retry) => {
    const r = await runtimeShip(undefined, undefined, 'profile');
    try {
      const original = { ...r.state.anchor! };
      await r.player.setPlayerGlobalPosition({ x: 3744 / 18432, z: 3744 / 9216 }, true);
      await r.state.burn(0.3);
      r.handle.pilot();
      stageEmptyFuelApproach(r);
      const fail = failRecord('playerGlobalPosition');
      await advanceUntil(
        r,
        () => r.state.landed && r.state.error.includes('Landing checkpoint'),
        1200
      );
      expect(r.state.error).toContain('Landing checkpoint');
      expect(r.state.error).toContain('retry Exit');
      expect(r.state.landingCheckpointPending).toBe(true);
      const db = gameSaves().database(inventorySchema);
      const saved = await db.readJSON(STARSHIP_STORAGE_KEY);
      const player = await db.readJSON('playerGlobalPosition');
      expect(saved.anchor).toEqual(original);
      expect(saved.fuel).toBe(0);
      expect(player.position).toEqual({ x: 3744 / 18432, z: 3744 / 9216 });
      fail.mockRestore();

      if (retry.startsWith('unloaded')) {
        const ground = vi
          .spyOn(window.terrainManager!, 'sampleHeightAtEngine')
          .mockReturnValue(null);
        expect(await r.handle.exit()).toBe(false);
        expect(r.state.error).toContain('Touchdown recovery needs');
        expect(r.state.landingCheckpointPending).toBe(true);
        expect(await db.readJSON(STARSHIP_STORAGE_KEY)).toEqual(saved);
        expect(await db.readJSON('playerGlobalPosition')).toEqual(player);
        ground.mockRestore();
      }
      if (retry !== 'direct Exit') {
        await r.handle.checkpoint();
        expect(r.state.piloting).toBe(true);
        expect(r.state.landingCheckpointPending).toBe(false);
        expect(r.state.error).toBe('');
      }
      expect(await finishExit(r)).toBe(true);
      expect(r.state.piloting).toBe(false);
      expect(r.state.landingCheckpointPending).toBe(false);
      expect(r.state.error).toBe('');
      const committed = await db.readJSON(STARSHIP_STORAGE_KEY);
      const retried = await db.readJSON('playerGlobalPosition');
      expect(committed.anchor).toEqual(r.state.anchor);
      expect(committed.anchor.z).toBeGreaterThan(original.z + 180);
      expect(committed.airborne).toBe(false);
      expect(committed.flightSnapshot).toBeNull();
      expect(committed.landingPose.outcome).toBe('controlled');
      const expected = expectedStairRecovery(committed.anchor, committed.landingPose);
      expect(retried.position.x * 18432).toBeCloseTo(expected.x, 6);
      expect(retried.position.z * 9216).toBeCloseTo(expected.z, 6);
      expect(retried.position.z * 9216).toBeGreaterThan(original.z + 180);
      expect(committed.fuel).toBe(0);
      expect(r.state.fuel).toBe(0);
    } finally {
      r.dispose();
    }
  }
);

it('recovers the same touchdown and avatar checkpoint after a lost joint commit acknowledgement', async () => {
  let r = await runtimeShip(undefined, undefined, 'profile');
  const id = r.player.selfPlayerId!;
  try {
    const original = { ...r.state.anchor! };
    await r.player.setPlayerGlobalPosition({ x: 3744 / 18432, z: 3744 / 9216 }, true);
    await r.state.burn(0.3);
    r.handle.pilot();
    stageEmptyFuelApproach(r);
    const acknowledgement = loseShipAcknowledgement(
      (ship) =>
        !ship.airborne &&
        !!ship.anchor &&
        Math.hypot(ship.anchor.x - original.x, ship.anchor.z - original.z) > 180
    );
    await advanceUntil(r, () => r.state.error.includes('Reload'), 1200);
    expect(r.state.error).toContain('Reload');
    expect(acknowledgement.dropped()).toBe(true);
    const committed = acknowledgement.selected()!;
    expect(committed.airborne).toBe(false);
    expect(committed.flightSnapshot).toBeNull();
    expect(committed.landingPose).not.toBeNull();
    const expected = expectedStairRecovery(committed.anchor!, committed.landingPose!);
    expect(r.state.anchor).toEqual(original);
    r.dispose();
    await reload();
    const spawn = usePlayerStore().getPlayerGlobalPosition()!;
    r = await runtimeShip(
      id,
      new Vector3(spawn.x * 18432 - 3744, 20.94, spawn.z * 9216 - 3744),
      'profile'
    );
    expect(r.state.anchor!.z - original.z).toBeGreaterThan(180);
    expect(r.state.anchor).toEqual(committed.anchor);
    expect(spawn.x * 18432).toBeCloseTo(expected.x, 5);
    expect(spawn.z * 9216).toBeCloseTo(expected.z, 5);
    expect(
      Math.hypot(spawn.x * 18432 - r.state.anchor!.x, spawn.z * 9216 - r.state.anchor!.z)
    ).toBeGreaterThan(8);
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

it('keeps manual flight and a newer landing command after cancelling an unresolved terrain preparation', async () => {
  const r = await runtimeShip();
  let release!: (region: ReturnType<typeof preparedRegion>) => void;
  const stale = preparedRegion({ x: 4000, z: 4000 });
  try {
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(100);
    r.handle.pilot();
    Object.assign(r.state.flight!, {
      position: { x: 2000, y: 100, z: 0 },
      velocity: { x: 0, y: 0, z: 0 },
    });
    r.state.landed = false;
    const manager = window.terrainManager!;
    vi.spyOn(manager, 'prepareFlightRegion').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        })
    );
    const first = r.handle.land();
    await vi.waitFor(() => expect(r.state.landingPhase).toBe('loading'));
    await r.handle.setAutopilot(false);
    expect(await first).toBe(false);
    r.handle.setInput({ yaw: 1 });
    const elapsed = r.state.flightElapsedSeconds,
      yaw = r.state.flight!.yaw;
    for (let i = 0; i < 10; i++) r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    expect(r.state.flightElapsedSeconds).toBeGreaterThan(elapsed + 0.8);
    expect(r.state.flight!.yaw).not.toBe(yaw);
    r.handle.setInput({ yaw: 0 });
    // A second ordinary command owns the current generation before old native IO finishes.
    expect(await r.handle.land()).toBe(true);
    const currentPhase = r.state.landingPhase;
    release(stale);
    await Promise.resolve();
    await Promise.resolve();
    expect(stale.commit).not.toHaveBeenCalled();
    expect(stale.dispose).toHaveBeenCalled();
    expect(r.state.mode).toBe('autopilot');
    expect(r.state.landingPhase).toBe(currentPhase);
    expect(window.game!.teleportToVirtualPosition).not.toHaveBeenCalled();
  } finally {
    release?.(stale);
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

it('keeps the Journey 02 orbit and destination when a foot crosses an unloaded chunk', async () => {
  const r = await runtimeShip(undefined, undefined, 'profile');
  try {
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(50);
    // Pre-command sample at 104.4416 s in the recorded tangent frame, in SI units.
    await r.state.write((s) => {
      s.fuel = 0.43706314314951095;
    });
    r.handle.pilot();
    const e = r.state.flightEnvironment!;
    const ground = 277.8709546891956;
    const frame = { x: 769.1840063862219, z: 6878.352293992776 };
    e.anchor = { x: 0, y: ground * e.metresPerSceneUnit!, z: 0 };
    e.frameRadius = e.planet.radius + e.anchor.y;
    r.state.flightGeographicAnchor = frame;
    WorldManager.initialize(new Vector3(frame.x, 0, frame.z));
    Object.assign(r.state.flight!, {
      position: { x: -85.36427700379318, y: 7183.943944204926, z: 1242.1083225900638 },
      velocity: { x: -20.478098102879322, y: -8.174597625832055, z: 297.9702631730866 },
      pitch: 2.723669169007082,
      yaw: -0.06861741317910033,
      roll: -0.011129101111224655,
      angularVelocity: { x: 0, y: 0, z: 0 },
      throttle: 0,
    });
    r.state.landed = false;
    const destination = { x: 10183, z: 5719 };
    const terrain = holdLandingTerrain(destination);
    terrain.region.heightAtOffset.mockReturnValue(273.4205765366554);
    terrain.release();
    expect(await r.handle.setAutopilot(true, destination), r.state.error).toBe(true);
    const course = r.state.activeRoutePlan;
    const commanded = r.state.commandedLandingTarget;
    expect(course?.orbital).toBe(true);
    expect(course?.deorbitSeconds).toBeGreaterThan(90);
    const fuel = r.state.fuel;
    terrain.prepare.mockClear();
    let missing = 0;
    vi.mocked(window.terrainManager!.sampleHeightAtEngine).mockImplementation((x, z) => {
      const p = nativeScenePosition(r.state.flight!.position, e, frame);
      if (r.state.flightElapsedSeconds > 1.2 && Math.hypot(x - p.x, z - p.z) > 0.2) {
        missing++;
        return null;
      }
      return { y: ground, chunkId: '5_54' };
    });
    await advanceUntil(r, () => r.state.flightElapsedSeconds >= 2, 60);
    expect(missing).toBeGreaterThan(0);
    expect(r.state.altitude).toBeGreaterThan(4000);
    expect(r.state.routeElapsedSeconds).toBeCloseTo(2, 6);
    expect(r.state.mode).toBe('autopilot');
    expect(r.state.status).toContain('coast');
    expect(r.state.landingPhase).toBe('');
    expect(r.state.landingTargetStatus).toBe('Supported ground');
    expect(r.state.activeRoutePlan).toBe(course);
    expect(r.state.commandedLandingTarget).toEqual(commanded);
    expect(r.state.flightGeographicAnchor).toEqual(frame);
    expect(r.state.fuel).toBe(fuel);
    expect(terrain.prepare).not.toHaveBeenCalled();
    expect(window.game!.teleportToVirtualPosition).not.toHaveBeenCalled();
  } finally {
    r.dispose();
  }
});

it('flies Journey 05 from orbit through native rebases to the accepted site on the original budget', async () => {
  const r = await runtimeShip(undefined, undefined, 'profile');
  const previous = overview.height;
  try {
    const { geo, anchor, frameRadius, waypoint, target, flight } = journey05Departure();
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(100);
    await r.state.write((ship) => {
      ship.fuel = flight.fuel;
    });
    expect(r.handle.pilot()).toBe(true);
    WorldManager.initialize(new Vector3(800, 0, 6304));
    const e = r.state.flightEnvironment!;
    Object.assign(e, { anchor, frameRadius });
    Object.assign(r.state.flight!, flight);
    r.state.flightGeographicAnchor = geo;
    r.state.landed = false;
    r.state.flightElapsedSeconds = 93.1695;
    const started = r.state.flightElapsedSeconds;

    // Prepared terrain at the two recorded elevations. A depression under
    // the pin requires the real survey to select its neighbour 8 units east.
    const site = target.y - LANDING_CONTACT_LIMITS.hullClearance;
    const plateau = 2685.5673067488406 / e.metresPerSceneUnit!;
    const height = (x: number, z: number) => {
      if (x < 6200) return plateau;
      return Math.hypot(x - waypoint.x, z - waypoint.z) < 1 ? site - 3 : site;
    };
    const terrain = window.terrainManager!;
    vi.spyOn(terrain, 'sampleHeightAtEngine').mockImplementation((x, z) => {
      if (Math.hypot(x, z) > 240) return null;
      const at = WorldManager.toGlobal(new Vector3(x, 0, z));
      return { y: height(at.x, at.z), chunkId: 'journey-05' };
    });
    vi.spyOn(terrain, 'prepareFlightRegion').mockImplementation(async (at) => ({
      ...preparedRegion(at),
      heightAtOffset: (x: number, z: number) => height(at.x + x, at.z + z),
    }));
    overview.height = site;
    expect(await r.handle.setAutopilot(true, waypoint), r.state.error).toBe(true);
    const accepted = r.state.activeRoutePlan!;
    expect(accepted.orbital).toBe(true);
    expect(accepted.entry).not.toBeNull();
    expect(r.state.commandedLandingTarget).toEqual(target);
    // The overview stub is a single scalar. Use the observed coarse plateau
    // for the descent until the native patch takes over.
    overview.height = (4132.460649098946 - 1486.535147584451) / e.metresPerSceneUnit!;
    await advanceUntil(r, () => r.state.flightGeographicAnchor?.x !== geo.x, 2400);
    const course = r.state.activeRoutePlan!;
    expect(r.state.flightGeographicAnchor?.x).not.toBe(geo.x);
    expect(course, r.state.error).not.toBeNull();
    expect(r.state.activeRouteGeographicAnchor).toEqual(r.state.flightGeographicAnchor);
    expect(r.state.activeRouteEnvironment).toEqual(r.state.flightEnvironment);
    expect(r.state.routeElapsedSeconds).toBeGreaterThan(180);
    expect(r.state.routeElapsedSeconds).toBeCloseTo(r.state.flightElapsedSeconds - started, 7);
    expect(course.requestedWaypoint).toEqual(waypoint);
    expect(course.burns).toEqual(accepted.burns);
    expect(course.options).toEqual(accepted.options);
    expect(course.fuelRequired).toBe(accepted.fuelRequired);
    expect(course.landingReserve).toBe(accepted.landingReserve);
    expect(course.fuelAfter).toBe(accepted.fuelAfter);
    expect(course.deorbitSeconds).toBe(accepted.deorbitSeconds);
    expect(course.captureSeconds).toBe(accepted.captureSeconds);
    expect(r.state.commandedLandingTarget).toEqual(target);
    await advanceUntil(r, () => r.state.landed || r.state.landingPhase === 'braking', 1500);
    expect(
      r.state.landed,
      JSON.stringify({
        phase: r.state.landingPhase,
        status: r.state.status,
        time: r.state.routeElapsedSeconds,
        error: r.state.error,
        flight: r.state.flight,
      })
    ).toBe(true);
    expect(r.state.landingOutcome).toBe('controlled');
    expect(r.state.contactSpeed).toBeLessThan(PIONEER_LANDING.controlledContactSpeed);
    expect(Math.hypot(r.state.anchor!.x - target.x, r.state.anchor!.z - target.z)).toBeLessThan(1);
    expect(r.state.fuel).toBeLessThan(flight.fuel);
    expect(r.state.fuel).toBeGreaterThan(0);
    expect(window.game!.teleportToVirtualPosition).not.toHaveBeenCalled();
  } finally {
    overview.height = previous;
    r.dispose();
  }
}, 15_000);

it('preserves a commanded descent over partial support through a real terrain rebase', async () => {
  const r = await runtimeShip(undefined, undefined, 'profile');
  try {
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(20);
    r.handle.pilot();
    const e = r.state.flightEnvironment!;
    const frame = r.state.flightGeographicAnchor!;
    const destination = { x: frame.x, z: frame.z + 120 };
    const angle = (120 * Math.PI) / e.planet.addressHeight;
    const radius = flightTerrainRadius(e, 20.16) + 80;
    const up = { x: 0, y: Math.cos(angle), z: Math.sin(angle) };
    Object.assign(r.state.flight!, {
      position: planetPositionToLocal({ x: 0, y: radius * up.y, z: radius * up.z }, e),
      velocity: { x: 0, y: -3 * up.y, z: -3 * up.z },
      pitch: angle,
      yaw: 0,
      roll: 0,
    });
    r.state.landed = false;
    expect(await r.handle.setAutopilot(true, destination), r.state.error).toBe(true);
    const commanded = r.state.commandedLandingTarget;
    const terrain = holdLandingTerrain(destination);
    const p = nativeScenePosition(r.state.flight!.position, e, frame);
    vi.mocked(window.terrainManager!.sampleHeightAtEngine).mockImplementation((x, z) =>
      Math.hypot(x - p.x, z - p.z) < 0.2 ? { y: 20, chunkId: '29_30' } : null
    );
    r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    expect(terrain.prepare).toHaveBeenCalledOnce();
    expect(r.state.landingPhase).toBe('');
    const inertial = () => {
      const env = r.state.flightEnvironment!;
      const ship = r.state.flight!;
      return [localPositionToPlanet(ship.position, env), ship.velocity].map((v) => {
        const q = planetVectorToGlobe(v, r.state.flightGeographicAnchor!, env.planet);
        return new Vector3(q.x, q.y, q.z);
      });
    };
    const before = inertial();
    const elapsed = r.state.routeElapsedSeconds;
    expect(elapsed).toBeGreaterThan(0);
    terrain.release();
    await vi.waitFor(() => expect(terrain.region.commit).toHaveBeenCalledOnce());
    inertial().forEach((v, i) => expect(Vector3.Distance(v, before[i])).toBeLessThan(1e-7));
    expect(r.state.activeRoutePlan?.requestedWaypoint).toEqual(destination);
    expect(r.state.commandedLandingTarget).toEqual(commanded);
    expect(r.state.routeElapsedSeconds).toBe(elapsed);
    r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    expect(r.state.routeElapsedSeconds).toBeCloseTo(elapsed + 0.02, 6);
    expect(r.state.error).toBe('');
  } finally {
    r.dispose();
  }
});

it.each(['centre', 'footprint'] as const)(
  'brakes for missing %s support near ground and keeps flying during a genuine diversion',
  async (missing) => {
    const r = await runtimeShip();
    try {
      vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(20);
      r.handle.pilot();
      const navigation = useNavigationStore();
      const pin = { x: 3804, z: 3744 };
      await navigation.setWaypoint(pin);
      await vi.waitFor(() => expect(r.state.routePlan?.requestedWaypoint).toEqual(pin));
      expect(await r.handle.setAutopilot(true)).toBe(true);
      const target = r.state.commandedLandingTarget;
      expect(target).not.toBeNull();
      const terrain = holdLandingTerrain(r.state.flightGeographicAnchor!);
      const { x, z } = r.state.flight!.position;
      if (missing === 'footprint')
        vi.mocked(window.terrainManager!.sampleHeightAtEngine).mockImplementation((px, pz) =>
          Math.hypot(px - x, pz - z) < 0.2 ? { y: 20, chunkId: '29_29' } : null
        );
      r.state.flight!.position.y += 4;
      r.state.landed = false;
      r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
      expect(r.state.landingPhase).toBe('braking');
      expect(r.state.error).toMatch(/Waypoint flight interrupted.*nearby landing site/);
      expect(r.state.activeRoutePlan).toBeNull();
      expect(r.state.activeRouteEnvironment).toBeNull();
      expect(r.state.activeRouteGeographicAnchor).toBeNull();
      expect(r.state.commandedLandingTarget).toBeNull();
      expect(r.state.landingTarget).toBeNull();
      expect(r.state.landingTargetKind).toBeNull();
      expect(r.state.routeElapsedSeconds).toBe(0);
      const elapsed = r.state.flightElapsedSeconds;
      await advanceUntil(r, () => r.state.flightElapsedSeconds >= elapsed + 0.06, 5);
      expect(r.state.flightElapsedSeconds).toBeGreaterThan(elapsed);
      expect(r.state.mode).toBe('autopilot');
      expect(r.state.landingPhase).toBe('braking');
      expect(r.state.landed).toBe(false);
      expect(terrain.prepare).toHaveBeenCalledOnce();
      vi.mocked(window.terrainManager!.sampleHeightAtEngine).mockReturnValue({
        y: 20,
        chunkId: '29_29',
      });
      terrain.release();
      await vi.waitFor(() => expect(terrain.region.commit).toHaveBeenCalledOnce());
      await advanceUntil(r, () => r.state.landingPhase === 'descent', 100);
      expect(r.state.landingPhase).toBe('descent');
      r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
      expect(r.state.maneuverPhase).toContain('Final approach');
      expect(r.state.commandedLandingTarget).not.toBeNull();
      expect(r.state.commandedLandingTarget).not.toEqual(target);
      expect(r.state.landingTargetKind).toBe('terrain');
      expect(r.state.activeRoutePlan).toBeNull();
      expect(r.state.error).toContain('Waypoint flight interrupted');
      expect(navigation.waypoint).toEqual(pin);
      expect(window.game!.teleportToVirtualPosition).not.toHaveBeenCalled();
    } finally {
      r.dispose();
    }
  }
);

it.each(['centre', 'footprint'] as const)(
  'keeps controls and camera ticking when %s terrain support is missing',
  async (missing) => {
    const r = await runtimeShip(undefined, undefined, 'profile');
    try {
      vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(50);
      r.handle.pilot();
      const e = r.state.flightEnvironment!,
        k = e.metresPerSceneUnit!;
      expect(k).toBeGreaterThan(10);
      const start = nativeScenePosition(
        r.state.flight!.position,
        e,
        r.state.flightGeographicAnchor!
      );
      r.state.flight!.position.y += 0.4 * k;
      r.state.flight!.velocity.y = -1;
      r.state.landed = false;
      const manager = window.terrainManager!;
      vi.spyOn(manager, 'sampleHeightAtEngine').mockImplementation((x, z) =>
        missing === 'footprint' && Math.hypot(x - start.x, z - start.z) < 0.2
          ? { y: 20, chunkId: '29_29' }
          : null
      );
      vi.spyOn(manager, 'prepareFlightRegion').mockRejectedValue(
        new Error('native surface offline')
      );
      r.handle.setInput({ yaw: 0.5 });
      const yaw = r.state.flight!.yaw,
        clock = r.state.flightElapsedSeconds;
      const camera = r.state.cameraMode;
      r.handle.cycleCamera();
      expect(r.state.cameraMode).not.toBe(camera);
      await advanceUntil(r, () => r.state.flightElapsedSeconds > clock + 3, 100);
      expect(r.state.flightElapsedSeconds).toBeGreaterThan(clock + 3);
      expect(r.state.flight!.yaw).not.toBe(yaw);
      expect(r.state.flight!.position.y / k).toBeGreaterThanOrEqual(19.95);
      expect(r.state.piloting).toBe(true);
      expect(r.state.landed).toBe(false);
      expect(window.game!.teleportToVirtualPosition).not.toHaveBeenCalled();
      await r.handle.setAutopilot(false);
      const next = r.state.flightElapsedSeconds;
      r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
      expect(r.state.flightElapsedSeconds).toBeGreaterThan(next);
    } finally {
      r.dispose();
    }
  }
);

it('starts a distant destination flight continuously and aborts at its actual position without a distance debit', async () => {
  const r = await runtimeShip(undefined, undefined, 'profile');
  try {
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(50);
    await r.state.write((ship) => {
      ship.fuel = 1;
    });
    r.handle.pilot();
    const anchor = { ...r.state.anchor! },
      position = { ...r.state.flight!.position },
      fuel = r.state.fuel;
    const destination = { x: anchor.x + 450, z: anchor.z };
    expect(
      await r.handle.setAutopilot(true, destination),
      JSON.stringify({ error: r.state.error, plan: r.state.routePlan })
    ).toBe(true);
    expect(r.state.flight!.position).toEqual(position);
    expect(r.state.fuel).toBe(fuel);
    expect(r.state.anchor).toEqual(anchor);
    expect(r.state.piloting).toBe(true);
    expect(r.state.mode).toBe('autopilot');
    await advanceUntil(r, () => r.state.flightElapsedSeconds > 6, 200);
    const before = JSON.parse(JSON.stringify(r.state.flight));
    expect(
      Vector3.Distance(
        new Vector3(position.x, position.y, position.z),
        new Vector3(before.position.x, before.position.y, before.position.z)
      )
    ).toBeGreaterThan(10);
    expect(r.state.fuel).toBeLessThan(fuel);
    await r.handle.setAutopilot(false);
    expect(r.state.flight!.position).toEqual(before.position);
    expect(r.state.flight!.velocity).toEqual(before.velocity);
    expect(r.state.anchor).toEqual(anchor);
    expect(r.state.piloting).toBe(true);
    expect(window.game!.teleportToVirtualPosition).not.toHaveBeenCalled();
  } finally {
    r.dispose();
  }
});

it.each([
  { site: 'local', waypoint: { x: 3789, z: 3744 }, wreckX: 3789 },
  // These geographic longitudes are only 0.14 native units apart on the north cap.
  { site: 'staged polar', waypoint: { x: 1, z: 200 }, wreckX: 18431 },
])('diverts from a salvaged wreck on a free $site pad without moving the waypoint', async ({
  site,
  waypoint,
  wreckX,
}) => {
  const { useBuildingStore } = await import('@/stores/buildingStore');
  const owner = 'wreck-landing-pilot';
  const anchor = { ...waypoint, x: wreckX, y: 20 };
  await gameSaves().database(inventorySchema).saveJSON(
    WRECKS_STORAGE_KEY,
    { version: 1, wrecks: [{ id: 'old-wreck', owner, anchor, speed: 18, items: [] }] },
    'pioneerWrecks'
  );
  const r = await runtimeShip(owner);
  try {
    const origin = WorldManager.getSpatialOrigin();
    const globalPosition = { ...waypoint, y: 20 };
    useBuildingStore().placedBuildings.push({
      id: 'otherwise-free-pad',
      blueprintId: 'landing_pad_01',
      globalPosition,
      position: localPosition(globalPosition, origin),
      rotation: { x: 0, y: 0, z: 0, w: 1 },
    } as never);
    if (site === 'staged polar') {
      expect(r.scene.getTransformNodeByName('pioneer-wreck-old-wreck')).toBeNull();
      vi.spyOn(window.terrainManager!, 'sampleHeightAtEngine').mockReturnValue(null);
    }
    expect(await r.handle.previewLanding(waypoint)).toBe(true);
    expect(r.state.routePlan?.requestedWaypoint).toEqual(waypoint);
    expect(r.state.landingTargetKind).toBe('terrain');
    const target = localPosition(r.state.landingTarget!, { ...waypoint, chart: chartAt(waypoint) });
    expect(Math.hypot(target.x, target.z)).toBeCloseTo(8, 5);
    expect(target.y).toBeCloseTo(20.16);
    expect(window.terrainManager!.prepareFlightRegion).toHaveBeenCalledTimes(
      site === 'staged polar' ? 1 : 0
    );
    expect(WorldManager.getSpatialOrigin()).toEqual(origin);
  } finally {
    r.dispose();
  }
});

it('does not certify an apparently flat site while the wreck index is unavailable', async () => {
  vi.spyOn(useInventoryStore(), 'loadWrecks').mockRejectedValueOnce(Error('offline'));
  const r = await runtimeShip();
  try {
    expect(await r.handle.previewLanding({ x: 3789, z: 3744 })).toBe(false);
    expect(r.state.landingTarget).toBeNull();
    expect(r.state.landingTargetStatus).toBe(PIONEER_WRECK_LOAD_ERROR);
  } finally {
    r.dispose();
  }
});

it('retains pad deck support and landed pose through route cleanup and reboarding after reload', async () => {
  const { useBuildingStore } = await import('@/stores/buildingStore');
  let r = await runtimeShip(undefined, undefined, 'profile');
  const diagnostic = observeTouchdown(r);
  const id = r.player.selfPlayerId!;
  try {
    const pad = {
      id: 'pioneer-test-free-pad',
      blueprintId: 'landing_pad_01',
      position: { x: 45, y: 20, z: 0 },
      globalPosition: { x: 3789, y: 20, z: 3744 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
    };
    useBuildingStore().placedBuildings.push(pad as never);
    await r.state.write((ship) => {
      ship.fuel = 1;
    });
    r.handle.pilot();
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(50);
    expect(await r.handle.setAutopilot(true, { x: 3790, z: 3744 }), r.state.error).toBe(true);
    expect(r.state.landingTargetKind).toBe('pad');
    expect(r.state.landingTarget?.x).toBeCloseTo(3789, 5);
    expect(r.state.landingTarget?.z).toBeCloseTo(3744, 5);
    let lifted = false;
    await advanceUntil(
      r,
      () => {
        lifted ||= !r.state.landed;
        return lifted && r.state.landed;
      },
      5000
    );
    expect(lifted).toBe(true);
    expect(r.state.landed, JSON.stringify({ f: r.state.flight, error: r.state.error })).toBe(true);
    expect(r.state.landingOutcome, diagnostic()).toBe('controlled');
    expect(r.state.contactSpeed).toBeLessThan(PIONEER_LANDING.controlledContactSpeed);
    expect(r.state.replacementPending).toBeFalsy();
    const deck = 20.3;
    for (let i = 0; i < 30; i++) r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    expect(
      nativeScenePosition(
        r.state.flight!.position,
        r.state.flightEnvironment!,
        r.state.flightGeographicAnchor!
      ).y
    ).toBeGreaterThan(deck + 0.1);
    const pose = { ...r.state.landingPose! };
    expect(pose.padId).toBe(pad.id);
    expect(pose.outcome).toBe('controlled');
    const heading = dorsalHeading(flightAttitudeQuaternion(pose));
    const landed = localPosition(r.state.anchor!, WorldManager.getSpatialOrigin());
    expect(landingFeetOnPad(landed, pad.position, heading)).toBe(true);
    const savedAnchor = { ...r.state.anchor! };
    r.dispose();
    await reload();
    r = await runtimeShip(
      id,
      new Vector3(savedAnchor.x - 3744, 20.94, savedAnchor.z - 3744),
      'profile'
    );
    useBuildingStore().placedBuildings.push(pad as never);
    expect(r.state.landingPose).toEqual(pose);
    r.handle.pilot();
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(50);
    for (let i = 0; i < 30; i++) r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    expect(
      nativeScenePosition(
        r.state.flight!.position,
        r.state.flightEnvironment!,
        r.state.flightGeographicAnchor!
      ).y
    ).toBeGreaterThan(deck + 0.1);
    expect(r.state.landed).toBe(true);
    // Prepared manual contact beside the pad: every foot is outside its usable
    // deck. Retained route metadata must not create an infinite deck plane.
    await r.handle.setAutopilot(false);
    r.handle.setThrottle(0);
    const actualPad = useBuildingStore().placedBuildings.find((site) => site.id === pad.id)!;
    r.state.flight!.position = nativeToFlightPosition(
      { x: actualPad.position.x + 6.5, y: 20.18, z: actualPad.position.z },
      r.state.flightEnvironment!,
      r.state.flightGeographicAnchor!
    );
    r.state.flight!.velocity = { x: 0, y: -0.1, z: 0 };
    r.state.landed = false;
    await advanceUntil(r, () => r.state.landed, 300);
    expect(r.state.landed).toBe(true);
    const beside = nativeScenePosition(
      r.state.flight!.position,
      r.state.flightEnvironment!,
      r.state.flightGeographicAnchor!
    );
    expect(beside.y).toBeCloseTo(20.16, 2);
    expect(beside.x - actualPad.position.x).toBeGreaterThan(6);
    expect(r.state.landingPose?.padId).toBeUndefined();
    expect(window.game!.teleportToVirtualPosition).not.toHaveBeenCalled();
  } finally {
    r.dispose();
  }
});

it.each([false, true])(
  'retries an autonomous touchdown save through Summon without relaunching (newer alert %s)',
  async (newerAlert) => {
    const r = await runtimeShip(undefined, undefined, 'profile');
    try {
      vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(100);
      const actor = r.scene.getMeshByName('playerFoot_' + r.player.selfPlayerId)!,
        beforePlayer = actor.position.clone();
      const original = { ...r.state.anchor! };
      let failedLanding = false;
      const put = IDBObjectStore.prototype.put;
      vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
        this: IDBObjectStore,
        value,
        key
      ) {
        if (!failedLanding && this.name === 'game-json' && key === STARSHIP_STORAGE_KEY) {
          const saved = (typeof value === 'string' ? JSON.parse(value) : value) as DurableShip;
          if (
            !saved.airborne &&
            saved.anchor &&
            Math.hypot(saved.anchor.x - original.x, saved.anchor.z - original.z) > 1
          ) {
            failedLanding = true;
            throw new DOMException('Full', 'QuotaExceededError');
          }
        }
        return put.call(this, value, key);
      });
      expect(await r.handle.summon(), r.state.error).toBe(true);
      r.handle.watch(true);
      await advanceUntil(
        r,
        () => failedLanding && r.state.error.includes('Landing checkpoint') && !r.state.busy,
        4000
      );
      expect(failedLanding).toBe(true);
      expect(r.state.error).toContain('Retry landing save');
      expect(r.state.error).not.toContain('Exit');
      expect(r.state.watching).toBe(true);
      expect(r.state.autonomousFlight).toBe(true);
      expect(r.state.landingCheckpointPending).toBe(true);
      expect(r.state.flight).not.toBeNull();
      expect(r.state.anchor).toEqual(original);
      const db = gameSaves().database(inventorySchema);
      expect((await db.readJSON(STARSHIP_STORAGE_KEY)).anchor).toEqual(original);
      expect(actor.position.equals(beforePlayer)).toBe(true);
      const root = r.scene.getTransformNodeByName('test-starship')!,
        touchdown = root.position.clone(),
        fuel = r.state.fuel;
      const launch = vi.spyOn(r.handle, 'setAutopilot');
      const alert = newerAlert ? 'Waypoint could not be saved.' : '';
      if (newerAlert) r.state.error = alert;
      expect(await r.handle.summon(), r.state.error).toBe(true);
      expect(launch).not.toHaveBeenCalled();
      expect(r.state.error).toBe(alert);
      expect(r.state.watching).toBe(false);
      expect(r.state.autonomousFlight).toBe(false);
      expect(r.state.flight).toBeNull();
      expect(r.state.landingCheckpointPending).toBe(false);
      expect(Vector3.Distance(root.position, touchdown)).toBeLessThan(0.01);
      expect(actor.position.equals(beforePlayer)).toBe(true);
      expect(r.state.fuel).toBeCloseTo(fuel, 10);
      const saved = await db.readJSON(STARSHIP_STORAGE_KEY);
      expect(saved.anchor).toEqual(r.state.anchor);
      expect(saved.airborne).toBe(false);
      expect(saved.flightSnapshot).toBeNull();
      expect(saved.fuel).toBeCloseTo(fuel, 10);
      expect(
        Math.hypot(r.state.anchor!.x - original.x, r.state.anchor!.z - original.z)
      ).toBeGreaterThan(1);
      expect(window.game!.teleportToVirtualPosition).not.toHaveBeenCalled();
    } finally {
      r.dispose();
    }
  }
);

it('hands Journey 03 to native polar descent once and spends the protected reserve on touchdown', async () => {
  const r = await runtimeShip(undefined, undefined, 'profile');
  const previousHeight = overview.height;
  try {
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(50);
    const fuel = 0.1185504249668261;
    await r.state.write((s) => {
      s.fuel = fuel;
    });
    r.handle.pilot();
    const geo = { x: 2816.1268249047644, z: 208.18249333858944 };
    const target = { x: 3791, z: 152 };
    WorldManager.initialize(new Vector3(geo.x, 0, geo.z));
    r.state.flightGeographicAnchor = geo;
    const e = r.state.flightEnvironment!;
    e.anchor = { x: 0, y: 2405.8629025835567, z: 0 };
    e.frameRadius = 32405.862902583554;
    // Prepared first final-approach sample. Keep the target elevation while
    // isolating the native coupling from slope selection and streaming.
    overview.height = 242.4635398275944 - LANDING_CONTACT_LIMITS.hullClearance;
    vi.spyOn(window.terrainManager!, 'sampleHeightAtEngine').mockReturnValue({
      y: overview.height,
      chunkId: 'cap-aeqd-v1:north:1_0',
    });
    Object.assign(r.state.flight!, {
      position: { x: 538.581436669, y: 2503.230448538, z: -700.662843949 },
      velocity: { x: 1.633768685, y: -0.89151066, z: -2.101090213 },
      yaw: -0.66348452988046,
      pitch: 0.09502952953803694,
      roll: 0.000005037758225504101,
      angularVelocity: {
        x: -0.009045477415013067,
        y: -0.0010208465995987393,
        z: -9.57913885149813e-7,
      },
      fuel,
      throttle: 0,
    });
    r.state.landed = false;
    const origin = WorldManager.getSpatialOrigin();
    expect(await r.handle.setAutopilot(true, target), r.state.error).toBe(true);
    const accepted = r.state.activeRoutePlan;
    expect(accepted?.travelSeconds).toBe(0);
    r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    expect(r.state.landingPhase).toBe('descent');
    expect(r.state.flightGeographicAnchor!.x).toBeCloseTo(target.x, 6);
    expect(r.state.flightGeographicAnchor!.z).toBeCloseTo(target.z, 6);
    const descent = r.state.flightEnvironment;
    expect(descent).not.toBe(e);
    await advanceUntil(r, () => r.state.flightElapsedSeconds > 2, 80);
    expect(r.state.flightEnvironment).toBe(descent);
    expect(r.state.activeRoutePlan).toBe(accepted);
    expect(r.state.landingPhase).toBe('descent');
    await advanceUntil(r, () => r.state.landed || r.state.mode === 'manual', 1200);
    await gameSaves().flush();
    await vi.waitFor(() => expect(r.state.landed, r.state.error).toBe(true));
    expect(r.state.landingOutcome).toBe('controlled');
    expect(r.state.contactSpeed).toBeLessThan(3);
    expect(r.state.fuel).toBeLessThan(fuel);
    expect(r.state.fuel).toBeGreaterThan(0);
    const at = localPosition(r.state.anchor!, origin);
    const wanted = localPosition({ ...target, y: 242.4635398275944 }, origin);
    expect(Math.hypot(at.x - wanted.x, at.z - wanted.z)).toBeLessThan(1);
    expect(WorldManager.getSpatialOrigin()).toEqual(origin);
    expect(window.game!.teleportToVirtualPosition).not.toHaveBeenCalled();
  } finally {
    overview.height = previousHeight;
    r.dispose();
  }
});

it('keeps Uncrewed 01 airborne over the tangent intersection and saves a supported pad without moving the robot', async () => {
  const { useBuildingStore } = await import('@/stores/buildingStore');
  const r = await runtimeShip(undefined, undefined, 'profile');
  const previousHeight = overview.height;
  try {
    const actor = r.scene.getMeshByName('playerFoot_' + r.player.selfPlayerId)!;
    const before = actor.position.clone(),
      origin = WorldManager.getSpatialOrigin();
    const pad = {
      id: 'uncrewed-01-pad',
      blueprintId: 'landing_pad_01',
      position: { x: 78, y: 275.1243228912354, z: 0 },
      globalPosition: { x: 3822, y: 275.1243228912354, z: 3744 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
    };
    useBuildingStore().placedBuildings.push(pad as never);
    overview.height = 273;
    await r.state.write((s) => {
      s.fuel = 0.56;
      s.anchor = { x: 3758, z: 3744, y: 273.02927258491513 };
    });
    vi.spyOn(window.terrainManager!, 'sampleHeightAtEngine').mockImplementation((x) => ({
      y: x > 50 ? pad.position.y : 273,
      chunkId: '29_29',
    }));
    expect(await r.handle.summon(), r.state.error).toBe(true);
    expect(r.state.landingTargetKind).toBe('pad');
    r.handle.watch(true);
    // Prepared recorded approach before the old tangent-frame collision.
    const fuel = 0.42627745815499274;
    await r.state.write((s) => {
      s.fuel = fuel;
    });
    Object.assign(r.state.flight!, {
      position: { x: 869.219606524, y: 2822.930405835, z: -2.181579489 },
      velocity: { x: -3.022633435, y: -2.764050143, z: -0.181793272 },
      fuel,
      yaw: -1.5507091351388,
      pitch: 0.25041250541806503,
      roll: 0,
      throttle: 0.22869073590695388,
      angularVelocity: { x: -0.18285067083273107, y: 0.026083687973962835, z: 0 },
    });
    r.state.landed = false;
    r.state.flightElapsedSeconds = 25.332599999994077;
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(20);
    r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    expect(r.state.landingOutcome).toBeNull();
    expect(r.state.mode).toBe('autopilot');
    const body = r.scene.getTransformNodeByName('test-starship')!;
    expect(body.position.x).toBeCloseTo(81.16, 1);
    expect(body.position.y).toBeGreaterThan(277);
    await advanceUntil(r, () => r.state.landed || !!r.state.pendingCrash, 2200);
    expect(r.state.landed, r.state.error).toBe(true);
    expect(r.state.landingPose?.outcome).toBe('controlled');
    expect(r.state.landingPose?.padId).toBe(pad.id);
    const landed = localPosition(r.state.anchor!, origin);
    const heading = dorsalHeading(flightAttitudeQuaternion(r.state.landingPose!));
    expect(landingFeetOnPad(landed, pad.position, heading)).toBe(true);
    const supportY =
      pad.position.y + LANDING_PAD_SUPPORT.deckHeight + LANDING_CONTACT_LIMITS.hullClearance;
    expect(landed.y).toBeGreaterThanOrEqual(supportY);
    expect(landed.y).toBeLessThanOrEqual(supportY + FLIGHT_CONTACT.contactTolerance);
    expect(r.state.fuel).toBeLessThan(fuel);
    expect(actor.position.equals(before)).toBe(true);
    expect(WorldManager.getSpatialOrigin()).toEqual(origin);
    expect(window.game!.teleportToVirtualPosition).not.toHaveBeenCalled();
    const saved = { ...r.state.anchor! };
    r.dispose();
    await reload();
    expect(useStarshipStore().anchor).toEqual(saved);
    expect(useStarshipStore().landingPose?.padId).toBe(pad.id);
  } finally {
    overview.height = previousHeight;
    r.dispose();
  }
});

it.each([
  { newerAlert: false, action: 'Exit' },
  { newerAlert: false, action: 'Full' },
  { newerAlert: true, action: 'Exit' },
])('confirms a reserve diversion then $action without losing a newer alert ($newerAlert)', async ({ newerAlert, action }) => {
  const r = await runtimeShip(undefined, undefined, 'profile');
  try {
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(50);
    r.handle.pilot();
    const pin = { x: 3804, z: 3744 },
      navigation = useNavigationStore();
    await navigation.setWaypoint(pin);
    await vi.waitFor(() => expect(r.state.routePlan?.requestedWaypoint).toEqual(pin));
    expect(await r.handle.setAutopilot(true, pin), r.state.error).toBe(true);
    // Prepared in-flight fuel shortfall. The initial plan was admitted strictly.
    await r.state.write((s) => {
      s.fuel = 0.11;
    });
    const f = r.state.flight!;
    f.position.y += 90;
    f.velocity.y = -1;
    f.fuel = r.state.fuel;
    r.state.landed = false;
    r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    expect(r.state.error).toMatch(/Low fuel.*nearby landing site/);
    expect(r.state.mode).toBe('autopilot');
    expect(r.state.landingPhase).toBe('braking');
    expect(r.state.flight!.throttle).toBeGreaterThan(0);
    expect(r.state.activeRoutePlan).toBeNull();
    expect(r.state.activeRouteEnvironment).toBeNull();
    expect(r.state.activeRouteGeographicAnchor).toBeNull();
    expect(r.state.commandedLandingTarget).toBeNull();
    expect(navigation.waypoint).toEqual(pin);
    expect(r.state.fuel).toBeLessThanOrEqual(0.11);
    await gameSaves().flush();
    await advanceUntil(r, () => r.state.landingPhase === 'descent' || r.state.landed, 2000);
    expect(r.state.landed).toBe(false);
    expect(r.state.landingPhase).toBe('descent');
    const alert = 'Waypoint could not be saved.';
    if (newerAlert) r.state.error = alert;
    await advanceUntil(r, () => r.state.landed && !r.state.busy, 4000);
    expect(r.state.landed, r.state.error).toBe(true);
    expect(r.state.landingOutcome).toBe('controlled');
    expect(r.state.contactSpeed).toBeLessThan(PIONEER_LANDING.controlledContactSpeed);
    expect(r.state.error).toBe(newerAlert ? alert : 'Landed after a diversion. Check Atlas to replan.');
    expect(navigation.waypoint).toEqual(pin);
    if (action === 'Exit') {
      expect(await finishExit(r)).toBe(true);
      expect(r.state.error).toBe(newerAlert ? alert : '');
      if (!newerAlert) expect(r.state.status).not.toBe('Flight interrupted');
    } else {
      r.handle.setThrottle(1);
      await advanceUntil(r, () => !r.state.landed, 500);
      expect(r.state.landed).toBe(false);
      expect(r.state.error).toBe('');
      expect(r.state.replacementPending).toBeFalsy();
    }
  } finally {
    r.dispose();
  }
}, 15_000);

it('retires a stale piloted observer without changing the replacement scene or shared flight', async () => {
  const old = await runtimeShip(undefined, undefined, 'profile');
  let replacement: Awaited<ReturnType<typeof runtimeShip>> | undefined;
  try {
    installAtmosphere(old.scene, (p) => sampleMars(p, 0, 3744));
    expect(old.handle.pilot(), old.state.error).toBe(true);
    const oldCamera = old.scene.activeCamera;
    expect(old.scene.metadata.skyProjection).toBeDefined();
    replacement = await runtimeShip(old.player.selfPlayerId!, undefined, 'profile');
    expect(replacement.state.$state).toBe(old.state.$state);
    installAtmosphere(replacement.scene, (p) => sampleMars(p, 500, 3744));
    expect(replacement.handle.pilot(), replacement.state.error).toBe(true);
    const camera = replacement.scene.activeCamera;
    const observer = replacement.scene.metadata.skyProjection;
    const flight = replacement.state.flight;
    expect(observer).toBeDefined();
    old.handle.dispose();
    expect(old.scene.activeCamera).toBe(oldCamera);
    expect(old.scene.metadata.skyProjection).toBeUndefined();
    expect(replacement.scene.activeCamera).toBe(camera);
    expect(replacement.scene.metadata.skyProjection).toBe(observer);
    expect(replacement.state.piloting).toBe(true);
    expect(replacement.state.flight).toBe(flight);
  } finally {
    replacement?.dispose();
    old.dispose();
  }
});

it('returns sky observation to the walking camera when disposing Watch', async () => {
  const r = await runtimeShip(undefined, undefined, 'profile');
  try {
    const walking = new FreeCamera('walk', new Vector3(0, 22, 0), r.scene);
    r.scene.activeCamera = walking;
    installAtmosphere(r.scene, (p) => sampleMars(p, 0, 3744));
    expect(await r.handle.summon(), r.state.error).toBe(true);
    r.handle.watch(true);
    expect(r.scene.metadata.skyProjection).toBeDefined();
    r.handle.dispose();
    expect(r.scene.activeCamera).toBe(walking);
    expect(r.scene.metadata.skyProjection).toBeUndefined();
  } finally {
    r.dispose();
  }
});

it('keeps private polar Watch on the globe and saves the touchdown pose in the support chart', async () => {
  const r = await runtimeShip(undefined, undefined, 'profile');
  try {
    const walking = new FreeCamera('walk', new Vector3(0, 22, 0), r.scene);
    r.scene.activeCamera = walking;
    installAtmosphere(r.scene, (p) => sampleMars(p, 0, 3744));
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(20);
    const actor = r.scene.getMeshByName('playerFoot_' + r.player.selfPlayerId)!;
    const before = actor.position.clone(), origin = WorldManager.getSpatialOrigin();
    expect(await r.handle.summon(), r.state.error).toBe(true);
    await r.handle.setAutopilot(false);
    r.handle.watch(true);
    expect(r.scene.metadata.skyProjection).toBeDefined();
    const cap = { x: 4608, z: 208, chart: 'north' as const };
    const terrain = holdLandingTerrain(cap);
    // Prepared remote coast. The site is on the north cap and the walking
    // robot's active surface is still raster, with no visible ship terrain.
    r.state.landed = false;
    r.state.flight!.position = nativeToFlightPosition(
      { x: 0, y: 21, z: 0 }, r.state.flightEnvironment!, r.state.flightGeographicAnchor!, cap
    );
    r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    terrain.release();
    await vi.waitFor(() => expect(r.state.flightGeographicAnchor!.z).toBeCloseTo(cap.z, 6));
    const e = r.state.flightEnvironment!, geo = r.state.flightGeographicAnchor!;
    Object.assign(r.state.flight!, {
      position: nativeToFlightPosition({ x: 0, y: 20.22, z: 8 }, e, geo, cap),
      velocity: { x: 0, y: -0.1, z: 0 },
      pitch: 0, yaw: 0, roll: 0,
      angularVelocity: { x: 0, y: 0, z: 0 },
    });
    r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    const body = r.scene.getTransformNodeByName('test-starship')!;
    const raw = flightPositionToScene(r.state.flight!.position, e);
    const visible = nativeScenePosition(r.state.flight!.position, e, geo);
    expect(Math.abs(raw.x - visible.x)).toBeGreaterThan(40);
    expect(body.position.x).toBeCloseTo(raw.x, 6);
    const frame = nativeFlightFrame(r.state.flight!.position, e, geo);
    const up = new Vector3(frame.radial.x, frame.radial.y, frame.radial.z).normalize();
    const projected = up.applyRotationQuaternion(r.scene.metadata.skyProjection.sceneToSky);
    expect(Vector3.Distance(projected, Vector3.Up())).toBeLessThan(1e-6);
    r.handle.watch(false);
    expect(r.scene.activeCamera).toBe(walking);
    expect(r.scene.metadata.skyProjection).toBeUndefined();
    const local = sampleMars(WorldManager.toGlobal(walking.position), 0, 3744);
    expect(r.scene.metadata.toSun.y).toBeCloseTo(local.up, 6);
    r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    expect(body.position.x).toBeCloseTo(nativeScenePosition(r.state.flight!.position, e, geo).x, 6);
    await advanceUntil(r, () => r.state.landed, 180);
    expect(r.state.landingPose?.outcome).toBe('controlled');
    expect(r.state.landingPose!.chart).toBe('north');
    const saved = flightAttitudeQuaternion(r.state.landingPose!);
    expect(dorsalHeading(saved)).toBeCloseTo(Math.PI / 2, 2);
    expect(terrain.region.commit).not.toHaveBeenCalled();
    expect(terrain.region.dispose).toHaveBeenCalledOnce();
    expect(actor.position.equals(before)).toBe(true);
    expect(WorldManager.getSpatialOrigin()).toEqual(origin);
    expect(window.game!.teleportToVirtualPosition).not.toHaveBeenCalled();
  } finally {
    r.dispose();
  }
});

it('retains the actual support chart through a raster hop into the north cap, reload and Summon', async () => {
  let r = await runtimeShip(undefined, undefined, 'profile');
  const id = r.player.selfPlayerId!;
  const launch = new Vector3(4608, 0, 1290);
  try {
    WorldManager.initialize(launch);
    // Prepared balance for both legs of this orientation regression.
    await r.state.write((ship) => {
      ship.anchor = { x: launch.x, y: 20.16, z: launch.z };
      ship.fuel = 1;
    });
    r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    expect(r.handle.pilot(), r.state.error).toBe(true);
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(50);
    const target = { x: 4608, z: 1278 };
    expect(await r.handle.setAutopilot(true, target), r.state.error).toBe(true);
    let lifted = false;
    await advanceUntil(
      r,
      () => {
        lifted ||= !r.state.landed;
        return lifted && r.state.landed;
      },
      2000
    );
    expect(lifted).toBe(true);
    expect(r.state.landed, r.state.error).toBe(true);
    const anchor = { ...r.state.anchor! },
      pose = { ...r.state.landingPose! };
    expect(pose.outcome).toBe('controlled');
    expect(Math.abs(anchor.z - target.z)).toBeLessThan(1);
    expect(chartAt(anchor)).toBe('north');
    expect(WorldManager.terrainChart).toBe('raster');
    expect(pose.chart).toBe('raster');
    const saved = flightAttitudeQuaternion(pose);
    const expected = flightAttitudeQuaternion({
      ...pose,
      yaw: pose.yaw + frameHeadingDelta('raster', 'north', anchor),
    });

    // A fresh spawn selects the cap chart. The parked and piloted hulls must
    // still point the same way relative to the physical landing site.
    r.dispose();
    await reload();
    r = await runtimeShip(id, undefined, 'profile');
    WorldManager.initialize(new Vector3(anchor.x, 0, anchor.z));
    r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    expect(r.state.landingPose).toEqual(pose);
    const body = r.scene.getTransformNodeByName('test-starship')!;
    const parked = body.rotationQuaternion!.clone();
    expect(r.handle.pilot(), r.state.error).toBe(true);
    const flown = flightAttitudeQuaternion(r.state.flight!);
    for (const axis of [Vector3.Up(), Vector3.Forward()]) {
      expect(
        Vector3.Distance(
          axis.applyRotationQuaternion(parked),
          axis.applyRotationQuaternion(expected)
        )
      ).toBeLessThan(1e-6);
      expect(
        Vector3.Distance(axis.applyRotationQuaternion(flown), axis.applyRotationQuaternion(saved))
      ).toBeLessThan(1e-6);
    }

    r.dispose();
    await reload();
    r = await runtimeShip(id, undefined, 'profile');
    WorldManager.initialize(launch);
    r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    expect(await r.handle.summon(), r.state.error).toBe(true);
    const f = r.state.flight!;
    const frame = nativeFlightFrame(
      f.position,
      r.state.flightEnvironment!,
      r.state.flightGeographicAnchor!
    );
    for (const axis of [Vector3.Up(), Vector3.Forward()]) {
      const local = frame.toNative(axis.applyRotationQuaternion(flightAttitudeQuaternion(f)));
      expect(
        Vector3.Distance(
          new Vector3(local.x, local.y, local.z),
          axis.applyRotationQuaternion(saved)
        )
      ).toBeLessThan(1e-6);
    }
    expect(window.game!.teleportToVirtualPosition).not.toHaveBeenCalled();
  } finally {
    r.dispose();
  }
});
