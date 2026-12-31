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

it('restores the same planetary ship anchor and arrival receipt after reload', () => {
  const ship = useStarshipStore();
  expect(ship.saveAnchor({ x: 3744, y: 123.25, z: 3744 })).toBe(true);
  expect(ship.markArrivalSeen()).toBe(true);
  setActivePinia(createPinia());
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
])('ignores unsupported or corrupt saves: %s', (value) => {
  localStorage.setItem(STARSHIP_STORAGE_KEY, value);
  expect(useStarshipStore().anchor).toBeNull();
});

it('keeps the existing anchor and arrival receipt when persistence fails', () => {
  const ship = useStarshipStore();
  ship.saveAnchor({ x: 3744, y: 14, z: 3744 });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('disk full');
  });
  expect(ship.saveAnchor({ x: 4000, y: 50, z: 4000 })).toBe(false);
  expect(ship.anchor).toEqual({ x: 3744, y: 14, z: 3744 });
  expect(ship.markArrivalSeen()).toBe(false);
  expect(ship.arrivalSeen).toBe(false);
  expect(ship.error).toMatch(/could not be saved/);
  setActivePinia(createPinia());
  expect(useStarshipStore().anchor).toEqual({ x: 3744, y: 14, z: 3744 });
});

it('rejects a nonfinite landing without overwriting a valid saved ship', () => {
  const ship = useStarshipStore();
  ship.saveAnchor({ x: 3744, y: 14, z: 3744 });
  expect(ship.saveAnchor({ x: Infinity, y: 0, z: 0 })).toBe(false);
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

it('migrates a landed version-one ship with a single 30% reserve', () => {
  localStorage.setItem(
    STARSHIP_STORAGE_KEY,
    JSON.stringify({ version: 1, anchor: { x: 3744, y: 20, z: 3744 }, arrivalSeen: true })
  );
  const ship = useStarshipStore();
  expect(ship.fuel).toBe(0.3);
  expect(ship.burn(0.025)).toBe(true);
  setActivePinia(createPinia());
  expect(useStarshipStore().fuel).toBeCloseTo(0.275);
});

it('persists empty propellant without replenishing it on reload or arrival skip receipt', () => {
  const ship = useStarshipStore();
  ship.setFuel(0);
  ship.markArrivalSeen();
  expect(ship.burn(0.01)).toBe(false);
  setActivePinia(createPinia());
  expect(useStarshipStore().fuel).toBe(0);
});

it('keeps a paid pending refuel receipt and its exact target over reload', () => {
  const ship = useStarshipStore();
  ship.setFuel(0.21);
  ship.saveRefuel({ id: 'paid-refuel-1', target: 0.31, applied: false });
  setActivePinia(createPinia());
  const restored = useStarshipStore();
  expect(restored.refuelPending).toEqual({ id: 'paid-refuel-1', target: 0.31, applied: false });
  expect(restored.fuel).toBe(0.21);
  restored.saveRefuel({ ...restored.refuelPending!, applied: true }, 0.31);
  setActivePinia(createPinia());
  expect(useStarshipStore().fuel).toBe(0.31);
  expect(useStarshipStore().refuelPending?.applied).toBe(true);
});

async function runtimeShip(existingId?: string) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  WorldManager.initialize(new Vector3(3744, 0, 3744));
  vi.stubGlobal('scene', scene);
  vi.stubGlobal('terrainManager', {
    sampleHeightAtEngine: () => ({ y: 20, chunkId: '29_29' }),
    updateChunks: vi.fn(),
  });
  vi.stubGlobal('game', { teleportToVirtualPosition: vi.fn(async () => true) });
  const player = usePlayerStore();
  player.setPlayerId(existingId ?? 'runtime-' + crypto.randomUUID());
  player.addPlayer(player.selfPlayerId!, Color3.White());
  const foot = MeshBuilder.CreateBox('playerFoot_' + player.selfPlayerId, {}, scene);
  foot.position.set(0, 20.94, 0);
  const pack = useInventoryStore();
  await pack.initializeInventory(player.selfPlayerId!);
  const handle = startPersonalStarship(scene);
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
    setActivePinia(createPinia());
    expect(useStarshipStore().fuel).toBeCloseTo(0.4);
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
    r.state.setFuel(0);
    expect(await r.handle.summon()).toBe(false);
    expect(r.state.busy).toBe(false);
    expect(await r.handle.travel({ x: 3800, z: 3800 })).toBe(false);
    expect(r.state.fuel).toBe(0);
    expect(r.handle.pilot()).toBe(true);
    expect(r.state.piloting).toBe(true);
    expect(r.handle.exit()).toBe(true);
    expect(r.state.piloting).toBe(false);
  } finally {
    r.dispose();
  }
});

it('lifts under thrust, coasts with engines off, then lands ballistically at empty fuel without a grant', async () => {
  const r = await runtimeShip();
  try {
    vi.spyOn(r.engine, 'getDeltaTime').mockReturnValue(1000 / 60);
    expect(r.handle.pilot()).toBe(true);
    r.handle.setThrottle(1);
    for (let i = 0; i < 90; i++) r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    expect(r.state.altitude).toBeGreaterThan(8);
    expect(r.state.landed).toBe(false);
    expect(r.handle.exit()).toBe(false);
    const burn = r.state.fuel;
    expect(burn).toBeLessThan(0.3);
    const vy = r.state.flight!.velocity.y;
    r.handle.setThrottle(0);
    for (let i = 0; i < 60; i++) r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    expect(r.state.flight!.velocity.y).toBeLessThan(vy);
    expect(r.state.fuel).toBeCloseTo(burn);
    r.state.setFuel(0);
    for (let i = 0; i < 1200 && !r.state.landed; i++)
      r.scene.onBeforeRenderObservable.notifyObservers(r.scene);
    expect(r.state.landed).toBe(true);
    expect(r.state.fuel).toBe(0);
    expect(r.handle.exit()).toBe(true);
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
    expect(r.handle.exit()).toBe(true);
  } finally {
    r.dispose();
  }
});
it('recovers a paid refuel after interruption without paying twice or adding fuel twice', async () => {
  const r = await runtimeShip();
  const id = r.player.selfPlayerId!;
  await r.pack.addItem(id, createCraftedItem('methane', 1));
  await r.pack.addItem(id, createCraftedItem('oxygen', 4));
  const original = r.state.saveRefuel.bind(r.state);
  const interrupted = vi
    .spyOn(r.state, 'saveRefuel')
    .mockImplementation((pending, fuel) => (pending?.applied ? false : original(pending, fuel)));
  expect(await r.handle.refuel()).toBe(false);
  expect(r.state.fuel).toBe(0.3);
  expect(r.state.refuelPending?.target).toBeCloseTo(0.4);
  expect(
    r.pack.items
      .filter((i) => i.id === 'methane' || i.id === 'oxygen')
      .reduce((n, i) => n + i.quantity, 0)
  ).toBe(0);
  interrupted.mockRestore();
  // Normal game startup recovers construction before the ship service runs.
  // That pass must leave the dedicated propellant receipt for the ship journal.
  await r.pack.withExclusiveProductionAccess(id, (commit) =>
    useMaterialStore().recoverConstructionInside(id, async () => false, commit)
  );
  expect(
    r.pack.items
      .filter((i) => i.id === 'methane' || i.id === 'oxygen')
      .reduce((n, i) => n + i.quantity, 0)
  ).toBe(0);
  expect((await r.pack.readConstructionPayments())[r.state.refuelPending!.id]).toBeDefined();
  r.dispose();
  setActivePinia(createPinia());
  const restored = await runtimeShip(id);
  try {
    await vi.waitFor(() => expect(restored.state.busy).toBe(false));
    expect(restored.state.fuel).toBeCloseTo(0.4);
    expect(restored.state.refuelPending).toBeNull();
    expect(
      restored.pack.items
        .filter((i) => i.id === 'methane' || i.id === 'oxygen')
        .reduce((n, i) => n + i.quantity, 0)
    ).toBe(0);
    expect(await restored.handle.refuel()).toBe(false);
    expect(restored.state.fuel).toBeCloseTo(0.4);
  } finally {
    restored.dispose();
  }
});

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

it('scopes robot control blocking to watching an autonomous ship and restores it on completion', async () => {
  const r = await runtimeShip();
  const app = useAppStore();
  try {
    const flight = r.handle.summon();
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
    navigation.setWaypoint({ x: 3804, z: 3744 });
    expect(r.state.error).toBe('');
    r.state.error = 'Need propellant.';
    navigation.setWaypoint({ x: 3805, z: 3744 });
    expect(r.state.error).toBe('Need propellant.');
    r.handle.dispose();
    r.state.error = missing;
    navigation.setWaypoint({ x: 3806, z: 3744 });
    expect(r.state.error).toBe(missing);
  } finally {
    r.dispose();
  }
});
