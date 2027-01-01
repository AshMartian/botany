import {
  Color3,
  Ray,
  FreeCamera,
  MeshBuilder,
  StandardMaterial,
  Vector3,
  type Scene,
  type Observer,
} from '@babylonjs/core';
import { createPioneerStairs } from '@/models/starship/PioneerStairs';
import { createPioneerLandingDust } from '@/models/starship/PioneerLandingDust';
import { createPioneerFlightCamera } from '@/services/PioneerFlightCamera';
import { createStarship } from '@/models/starship/StarshipModel';
import WorldManager from '@/models/terrain/WorldManager';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { registerObjectShadow } from '@/models/scene/ObjectShadows';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useAppStore } from '@/stores/appStore';
import { useStarshipStore, type StarshipAnchor } from '@/stores/starshipStore';
import {
  stepRocketFlight,
  rocketThrustDirection,
  rocketAutopilot,
  type RocketFlightInput,
} from '@/models/starship/FlightDynamics';
import { useNavigationStore } from '@/stores/navigationStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useNotificationStore } from '@/stores/notificationStore';
import { useProductionStore } from '@/stores/productionStore';
import { gameSaves, terrainSchema } from './GameSaves';
import { withSharedMutation } from './shared/SharedActions';
import TerrainModificationManager from '@/models/terrain/TerrainModificationManager';
import { startPioneerWreckView } from './PioneerWreckView';
import { PIONEER_WRECK_LOAD_ERROR } from '@/models/starship/WreckEvents';
import { clampPoint } from '@/models/navigation/AtlasCoordinates';
import { consumeItems } from '@/models/machines/MaterialAccess';
import { watch } from 'vue';
import { boardingPath, canEnterStairs } from '@/models/starship/BoardingPath';
import { useMachineStore } from '@/stores/machineStore';
import { useGuidanceStore } from '@/stores/guidanceStore';
import type { MapPoint } from '@/models/navigation/AtlasCoordinates';
import {
  DEFAULT_FLIGHT_PROFILE,
  fullThrottleMassFlow,
  vehicleMass,
} from '@/models/starship/PlanetFlightConfig';
import {
  localPositionToPlanet,
  planetPositionToLocal,
  planetVectorToAddress,
  planetVectorToGlobe,
  dot,
  length,
  type FlightEnvironment,
} from '@/models/starship/PlanetFlight';
import {
  flightTelemetry,
  maneuverPlan,
  maneuverGuidance,
  maneuverComplete,
  landingReserve,
  planBurn,
  type ManeuverPlan,
} from '@/models/starship/FlightPlanning';
import { isPropellantFull, type FlightSnapshot } from '@/models/starship/ShipState';
import { createPioneerPlanetScene } from './PioneerPlanetScene';
import { flightAttitudeQuaternion, reframeFlightAttitude } from '@/models/starship/FlightAttitude';
import {
  landingAssessment,
  landingBraked,
  landingBrakeCommand,
  landingDescentCommand,
  PIONEER_LANDING,
} from '@/models/starship/LandingGuidance';

export interface PersonalStarship {
  arrive(signal?: AbortSignal): Promise<void>;
  summon(): Promise<boolean>;
  arriveAt(point: MapPoint, signal?: AbortSignal): Promise<boolean>;
  pilot(): boolean;
  board(): Promise<boolean>;
  canBoard(): boolean;
  cancelBoarding(): void;
  setAutopilot(enabled?: boolean, destination?: MapPoint): Promise<boolean>;
  land(): Promise<boolean>;
  executeManeuver(kind: 'launch' | 'circularize' | 'deorbit'): Promise<boolean>;
  cycleCamera(): void;
  setThrottle(value: number): void;
  setInput(value: Partial<Pick<RocketFlightInput, 'pitch' | 'yaw' | 'roll'>>): void;
  setSas(value: boolean): void;
  exit(): Promise<boolean>;
  ready: Promise<void>;
  current(): boolean;
  checkpoint(): Promise<void>;
  watch(enabled?: boolean): void;
  refuel(): Promise<boolean>;
  quote(point?: MapPoint): number;
  travel(point: MapPoint): Promise<boolean>;
  skip(): void;
  dispose(): void;
}
// Maximum confirmed, prepaid full-thrust time lost on a crash.
export const PREPAID_THRUST_SECONDS = 0.4;
export const MAX_THRUST_CREDIT =
  (fullThrottleMassFlow(DEFAULT_FLIGHT_PROFILE.vehicle) / DEFAULT_FLIGHT_PROFILE.vehicle.fuelMass) *
  PREPAID_THRUST_SECONDS;
const owners = new WeakMap<object, symbol>();
const services = new WeakMap<Scene, PersonalStarship>();
export function getPersonalStarship(scene: Scene = globalThis.scene): PersonalStarship | undefined {
  return scene && services.get(scene);
}
const smooth = (t: number) => t * t * (3 - 2 * t);

/** Find a supported landing footprint, including the robot's stair exit. Coordinates
 * stay on the current terrain chart until the final planetary anchor is saved. */
export function findStarshipLanding(
  position: { x: number; z: number },
  height: (x: number, z: number) => number | null,
  occupied: Array<{ x: number; z: number; radius: number }>,
  submerged: (x: number, z: number, y: number) => boolean = () => false
): Vector3 | null {
  for (const radius of [14, 22, 32, 44]) {
    for (let i = 0; i < 16; i++) {
      const angle = (i / 16) * Math.PI * 2;
      const x = position.x + Math.cos(angle) * radius;
      const z = position.z + Math.sin(angle) * radius;
      if (occupied.some((p) => Math.hypot(p.x - x, p.z - z) < p.radius + 10)) continue;
      const samples = [
        [0, 0],
        [-4, -3],
        [4, -3],
        [-4, 3],
        [4, 3],
        [0, 6],
        [0, 9],
      ].map(([dx, dz]) => height(x + dx, z + dz));
      if (samples.some((y) => y === null || !Number.isFinite(y))) continue;
      const ys = samples as number[];
      if (Math.max(...ys) - Math.min(...ys) > 0.85 || submerged(x, z, Math.min(...ys))) continue;
      return new Vector3(x, Math.max(...ys) + 0.03, z);
    }
  }
  return null;
}

export function startPersonalStarship(scene: Scene): PersonalStarship {
  services.get(scene)?.dispose();
  const ship = createStarship(scene);
  const state = useStarshipStore();
  const app = useAppStore();
  const players = usePlayerStore(),
    playerId = players.selfPlayerId;
  const buildings = useBuildingStore(),
    inventory = useInventoryStore(),
    production = useProductionStore();
  const client = gameSaves(),
    game = window.game;
  const wreckView = startPioneerWreckView(scene);
  const lifetime = Symbol();
  owners.set(state.$state, lifetime);
  state.$reset();
  let disposed = false;
  const current = () =>
    !disposed &&
    !scene.isDisposed &&
    owners.get(state.$state) === lifetime &&
    client === gameSaves() &&
    window.game === game &&
    players.selfPlayerId === playerId;
  let flying = false;
  let animation: AbortController | null = null;
  const pending = new Set<() => void>();
  let pilotCamera: FreeCamera | null = null;
  let flightCamera: ReturnType<typeof createPioneerFlightCamera> | null = null;
  const stairs = createPioneerStairs(scene, ship.root);
  const dust = createPioneerLandingDust(scene);
  const planetScene = createPioneerPlanetScene(scene);
  let dustThrust = 0;
  function thrust(amount: number) {
    dustThrust = amount;
    ship.setThrust(amount);
  }
  let pilotPrior: Scene['activeCamera'] = null;
  let activeCamera: FreeCamera | null = null;
  let watchPrior: Scene['activeCamera'] = null;
  let watchPriorActive = false;
  let directedManager: ReturnType<typeof createPioneerFlightCamera> | null = null;
  let cinematicHeading = 0;
  const managedShots = new Map<FreeCamera, ReturnType<typeof createPioneerFlightCamera>>();
  let input = { pitch: 0, yaw: 0, roll: 0 };
  let credit = 0;
  let reserving: Promise<boolean> | undefined;
  let thrustFailed = false;
  let landingSave: Promise<boolean> | undefined;
  let unconfirmedLanding: Vector3 | undefined;
  let autoTarget: Vector3 | null = null;
  let autoDescending = false;
  let activeManeuver: ManeuverPlan | null = null;
  let surfaceLoading = false;
  let lastSnapshotSeconds = 0;
  let periodicSave: Promise<boolean> | undefined;
  let pendingLand: Promise<boolean> | undefined;
  let pendingManeuver:
    | { kind: 'launch' | 'circularize' | 'deorbit'; promise: Promise<boolean> }
    | undefined;
  let nextSurfaceAttempt = 0;
  let surfaceBlocked = false;
  let fineFrameValid = true;
  let landingGeneration = 0;
  const keys = new Set<string>();
  let entryArmed = false,
    entryLock = false,
    boardingCancelled = false;
  let previousEntry: Vector3 | null = null;
  let entryUnlockZ = 7.5;
  const marker = MeshBuilder.CreateTorus(
    'Pioneer landing target',
    { diameter: 10, thickness: 0.07, tessellation: 48 },
    scene
  );
  const markerMaterial = new StandardMaterial('Pioneer landing target amber', scene);
  markerMaterial.diffuseColor = Color3.FromHexString('#f7bd66');
  markerMaterial.emissiveColor = Color3.FromHexString('#9c5a19');
  marker.material = markerMaterial;
  marker.isPickable = false;
  marker.setEnabled(false);
  const hullCollider = MeshBuilder.CreateBox(
    'personal-starship-hull-collider',
    { width: 2.55, height: 5.7, depth: 1.6 },
    scene
  );
  hullCollider.parent = ship.root;
  hullCollider.position.set(0, 4.35, -0.35);
  hullCollider.isVisible = false;
  hullCollider.isPickable = false;
  hullCollider.checkCollisions = true;
  ship.setLanding(1);
  ship.setHatch(1);
  for (const mesh of ship.root.getChildMeshes()) {
    // Walking clearance differs from the complete visible shell. Keep the
    // shoulder boom outside opaque panels, fins and doors without making
    // decorative geometry part of the player's physical collision hull.
    if (mesh.isVisible && mesh.material && mesh.material.alpha >= 1)
      mesh.metadata = { ...mesh.metadata, pioneerCameraObstacle: true, personalStarship: true };
    if (mesh !== hullCollider && mesh !== stairs.mesh) registerObjectShadow(mesh, true);
  }

  function foot() {
    return scene.getMeshByName('playerFoot_' + playerId);
  }
  function avatar() {
    return scene.getMeshByName('characterRoot_' + playerId);
  }
  function position(anchor: StarshipAnchor) {
    return WorldManager.toEngine(new Vector3(anchor.x, anchor.y, anchor.z));
  }
  function landing(at = foot()?.position) {
    if (!at) return null;
    const occupied = buildings.placedBuildings.map((b) => ({
      x: b.position.x,
      z: b.position.z,
      radius: BuildRegistry.getById(b.blueprintId)?.footprintRadius ?? 5,
    }));
    return findStarshipLanding(
      at,
      (x, z) => window.terrainManager?.sampleHeightAtEngine(x, z)?.y ?? null,
      occupied,
      (x, z, y) =>
        scene.meshes.some((m) => {
          if (
            !m.isEnabled() ||
            !m.isVisible ||
            !(
              /water.*(?:surface|pool)|(?:surface|pool).*water|_pool$/i.test(m.name) ||
              /water/i.test(m.material?.name ?? '')
            )
          )
            return false;
          const box = m.getBoundingInfo().boundingBox;
          return (
            x >= box.minimumWorld.x &&
            x <= box.maximumWorld.x &&
            z >= box.minimumWorld.z &&
            z <= box.maximumWorld.z &&
            box.maximumWorld.y > y
          );
        })
    );
  }
  function saveLanding(target: Vector3) {
    const global = WorldManager.toGlobal(target);
    return state.saveAnchor({ x: global.x, y: global.y, z: global.z }, current);
  }
  function park() {
    if (!state.anchor) {
      ship.root.setEnabled(false);
      return;
    }
    ship.root.setEnabled(true);
    ship.root.position.copyFrom(position(state.anchor));
    stairs.conformGround((x, z) => window.terrainManager?.sampleHeightAtEngine(x, z)?.y ?? null);
    ship.root.rotationQuaternion = null;
    ship.root.rotation.setAll(0);
    ship.setLanding(1);
    ship.setHatch(1);
    stairs.setDeployed(true);
    thrust(0);
  }
  function environment(): FlightEnvironment {
    return (
      state.flightEnvironment ?? {
        planet: structuredClone(DEFAULT_FLIGHT_PROFILE.planet),
        vehicle: structuredClone(DEFAULT_FLIGHT_PROFILE.vehicle),
        anchor: { x: ship.root.position.x, y: ship.root.position.y, z: ship.root.position.z },
      }
    );
  }
  function snapshot(): FlightSnapshot | null {
    if (!state.flight || !state.flightEnvironment || !state.flightGeographicAnchor) return null;
    // Copy Vue proxies to plain worker records; the durable ledger owns fuel.
    return JSON.parse(
      JSON.stringify({
        state: state.flight,
        environment: state.flightEnvironment,
        geographicAnchor: state.flightGeographicAnchor,
      })
    );
  }
  function attachPilotCamera() {
    pilotPrior = scene.activeCamera;
    flightCamera = createPioneerFlightCamera(scene, { mode: state.cameraMode });
    pilotCamera = flightCamera.camera;
    scene.activeCamera = pilotCamera;
    state.piloting = true;
    state.cameraAvailable = true;
    app.cinematicActive = true;
    app.setMapOpen(false);
    avatar()?.setEnabled(false);
    document.exitPointerLock?.();
  }
  /** Preserve inertial position, speed and attitude across a fine-terrain handover. */
  async function prepareSurface(): Promise<boolean> {
    if (surfaceLoading || !state.flight || !state.flightGeographicAnchor) return false;
    surfaceLoading = true;
    nextSurfaceAttempt = state.flightElapsedSeconds + 2;
    state.busy = true;
    const f = state.flight,
      e = environment(),
      oldGeo = { ...state.flightGeographicAnchor };
    const radial = localPositionToPlanet(f.position, e);
    const address = planetVectorToAddress(radial, oldGeo, e.planet);
    const globePosition = planetVectorToGlobe(radial, oldGeo, e.planet);
    const globeVelocity = planetVectorToGlobe(f.velocity, oldGeo, e.planet);
    const globeBasis = (v: { x: number; y: number; z: number }) =>
      planetVectorToGlobe(v, address, e.planet);
    const east = globeBasis({ x: 1, y: 0, z: 0 }),
      up = globeBasis({ x: 0, y: 1, z: 0 }),
      south = globeBasis({ x: 0, y: 0, z: 1 });
    const rotate = (v: { x: number; y: number; z: number }) => ({
      x: dot(v, east),
      y: dot(v, up),
      z: dot(v, south),
    });
    try {
      if (reserving) await reserving;
      if (!current()) return false;
      fineFrameValid = false;
      const loaded = await game?.teleportToVirtualPosition(
        new Vector3(address.x, 0, address.z),
        current
      );
      if (!current()) return false;
      if (!loaded) {
        state.error = 'Surface terrain unavailable. Flight is coasting; retry Land.';
        return false;
      }
      const centre = WorldManager.toEngine(new Vector3(address.x, 0, address.z));
      const ground = window.terrainManager?.sampleHeightAtEngine(centre.x, centre.z)?.y;
      if (ground === undefined) {
        state.error = 'Surface support is still loading. Retry Land.';
        return false;
      }
      centre.y = ground + 0.03;
      const next = { ...e, anchor: { x: centre.x, y: centre.y, z: centre.z } };
      const attitude = reframeFlightAttitude(f, (v) =>
        rotate(planetVectorToGlobe(v, oldGeo, e.planet))
      );
      f.position = planetPositionToLocal(rotate(globePosition), next);
      f.velocity = rotate(globeVelocity);
      Object.assign(f, attitude);
      surfaceBlocked = false;
      fineFrameValid = true;
      state.flightEnvironment = next;
      state.flightGeographicAnchor = clampPoint(address);
      if (autoTarget) {
        autoTarget = landing(centre);
        state.landingTarget = autoTarget && WorldManager.toGlobal(autoTarget);
      }
      ship.root.position.set(f.position.x, f.position.y, f.position.z);
      return true;
    } finally {
      surfaceLoading = false;
      if (current()) state.busy = false;
    }
  }
  function clearManeuver() {
    landingGeneration++;
    autoDescending = false;
    state.landingPhase = '';
    activeManeuver = null;
    state.maneuver = null;
    state.maneuverPhase = '';
  }
  function localFlightRequirement(target: Vector3) {
    if (!state.flight) return 1;
    const e = environment(),
      f = state.flight,
      t = flightTelemetry(f, e);
    const distance = Math.hypot(target.x - f.position.x, target.z - f.position.z);
    const transitSeconds = distance / 4 + 18 + Math.sqrt(Math.max(0, t.altitude) / t.gravity);
    const hoverFlow =
      (vehicleMass(f.fuel, e.vehicle) * t.gravity) /
      (e.vehicle.ispSeconds * 9.80665 * e.vehicle.fuelMass);
    const stopping =
      Math.hypot(t.speed, Math.sqrt(2 * t.gravity * Math.max(30, t.altitude))) +
      2 * Math.sqrt(distance * 2.2);
    return (
      e.vehicle.reserveFraction +
      hoverFlow * transitSeconds +
      planBurn(f, stopping, e, 0).fuelRequired
    );
  }
  function poweredLandingCommand(): RocketFlightInput {
    return landingDescentCommand(state.flight!, environment(), autoTarget!);
  }
  async function chooseBrakedLandingSite() {
    if (!current() || !state.flight || state.landingPhase === 'loading') return false;
    const generation = landingGeneration;
    state.landingPhase = 'loading';
    state.maneuverPhase = 'Surveying the braked landing site';
    const e = environment(),
      a = e.anchor!,
      f = state.flight;
    if (
      (surfaceBlocked ||
        !fineFrameValid ||
        Math.hypot(f.position.x - a.x, f.position.z - a.z) > 400) &&
      !(await prepareSurface())
    ) {
      if (current()) {
        state.mode = 'manual';
        state.landingPhase = '';
      }
      return false;
    }
    if (
      !current() ||
      !state.flight ||
      generation !== landingGeneration ||
      state.mode !== 'autopilot'
    )
      return false;
    const here = new Vector3(
        state.flight.position.x,
        state.flight.position.y,
        state.flight.position.z
      ),
      at = landing(here);
    if (!at) {
      state.error =
        'No clear footprint below the braked ship. Steer to open ground and retry Autoland.';
      state.mode = 'manual';
      state.landingPhase = '';
      return false;
    }
    autoTarget = at;
    autoDescending = true;
    state.landingTarget = WorldManager.toGlobal(at);
    state.landingPhase = 'descent';
    state.maneuverPhase = 'Descent · landing reserve in use';
    return true;
  }
  const coastWarning = 'Thrust unavailable. Coast to touchdown, then retry Full.';
  function reserveThrust() {
    if (
      reserving ||
      thrustFailed ||
      credit >
        ((fullThrottleMassFlow(environment().vehicle) / environment().vehicle.fuelMass) *
          PREPAID_THRUST_SECONDS) /
          3 ||
      state.fuel <= credit
    )
      return;
    const e = environment();
    const gap =
      (fullThrottleMassFlow(e.vehicle) / e.vehicle.fuelMass) * PREPAID_THRUST_SECONDS - credit;
    let debit = 0;
    reserving = state
      .write(
        (ship) => {
          if (ship.refuelPending || !ship.anchor || ship.fuel <= 0) return false;
          debit = Math.min(gap, ship.fuel);
          ship.fuel -= debit;
          ship.airborne = true;
          ship.flightSnapshot = snapshot();
          if (ship.flightSnapshot) ship.flightSnapshot.state.fuel = ship.fuel;
        },
        current,
        () => (state.landed ? 'Thrust unavailable. Free storage, exit and reboard.' : coastWarning)
      )
      .then((ok) => {
        if (!current()) return false;
        if (ok) {
          credit += debit;
          state.fuel += credit;
        } else {
          thrustFailed = true;
          if (state.flight) state.flight.throttle = 0;
        }
        return ok;
      })
      .finally(() => {
        reserving = undefined;
      });
  }
  function recoveryBesideStairs(at: Vector3): MapPoint | null {
    for (const [dx, dz] of [
      [0, 9],
      [2, 9],
      [-2, 9],
      [0, 11],
      [3, 11],
      [-3, 11],
      [5, 8],
      [-5, 8],
    ]) {
      const x = at.x + dx,
        z = at.z + dz;
      const heights = [
        [0, 0],
        [-0.45, 0],
        [0.45, 0],
        [0, -0.45],
        [0, 0.45],
      ].map(([sx, sz]) => window.terrainManager?.sampleHeightAtEngine(x + sx, z + sz)?.y);
      if (heights.some((y) => y === undefined || !Number.isFinite(y))) continue;
      if (Math.max(...(heights as number[])) - Math.min(...(heights as number[])) > 1) continue;
      if (
        buildings.placedBuildings.some(
          (b) =>
            Math.hypot(b.position.x - x, b.position.z - z) <
            (BuildRegistry.getById(b.blueprintId)?.footprintRadius ?? 5) + 1
        )
      )
        continue;
      return clampPoint(WorldManager.toGlobal(new Vector3(x, heights[0]!, z)));
    }
    return null;
  }
  // Freeze consumption before inspecting the outstanding reservation. Settle
  // the exact remainder, destination and any fixed burn in a single CAS.
  async function settleFlight(cost = 0, target?: Vector3, airborne = false) {
    if (!current() || state.busy) return false;
    state.busy = true;
    const landingPoint = target ?? unconfirmedLanding;
    const at = landingPoint && WorldManager.toGlobal(landingPoint);
    try {
      if (reserving) await reserving;
      if (!current()) return false;
      if (!cost && !at && !state.airborne && !credit && !airborne) return true;
      const recovery = landingPoint && !airborne ? recoveryBesideStairs(landingPoint) : null;
      if (landingPoint && !airborne && !recovery) {
        state.error =
          'Touchdown recovery needs loaded, clear ground beside the stairs. Wait for terrain, then retry Exit.';
        return false;
      }
      const normalized = recovery
        ? { x: recovery.x / WorldManager.WORLD_WIDTH, z: recovery.z / WorldManager.WORLD_HEIGHT }
        : undefined;
      const ok = await state.write(
        (ship) => {
          const available = ship.fuel + credit;
          if (ship.refuelPending || !Number.isFinite(cost) || cost < 0 || available + 1e-8 < cost)
            return false;
          ship.fuel = Math.max(0, Math.min(1, available - cost));
          ship.airborne = airborne;
          ship.flightSnapshot = airborne ? snapshot() : null;
          if (ship.flightSnapshot) ship.flightSnapshot.state.fuel = ship.fuel;
          if (at) ship.anchor = { ...clampPoint(at), y: at.y };
        },
        current,
        () =>
          at
            ? 'Landing checkpoint could not be saved. Free storage and retry Exit.'
            : 'Ship state could not be saved. Free storage and try again.',
        normalized
      );
      if (!current()) return false;
      if (!ok) {
        // A lost settlement reply can mean this credit is already refunded.
        thrustFailed = true;
        return false;
      }
      if (normalized) players.globalPosition = normalized;
      credit = 0;
      unconfirmedLanding = undefined;
      thrustFailed = false;
      return true;
    } finally {
      if (current()) state.busy = false;
    }
  }
  /** The terrain receipt prevents replaying a crash after an interrupted save. */
  async function finishCrashTerrain(): Promise<boolean> {
    const id = state.pendingCrash;
    if (!id || !playerId || !current()) return !id;
    try {
      const wrecks = await inventory.loadWrecks(playerId);
      const wreck = wrecks.wrecks.find((item) => item.id === id);
      if (!wreck) throw Error('Crash wreck record is unavailable.');
      const local = WorldManager.toEngine(
        new Vector3(wreck.anchor.x, wreck.anchor.y, wreck.anchor.z)
      );
      let displaced = false;
      await withSharedMutation(async (room) => {
        const proof = await client
          .database(terrainSchema, room)
          .get<string>('terrain-metadata', 'last-pioneer-crash');
        if (proof === id) return;
        const ground = window.terrainManager?.sampleHeightAtEngine(local.x, local.z);
        if (!ground) throw Error('Crash terrain is still loading.');
        const manager = TerrainModificationManager.getInstance();
        manager.setScene(scene);
        let plan = manager.quoteImpactCrater(
          ground.chunkId,
          { x: local.x, y: ground.y, z: local.z },
          wreck.speed
        );
        // Avoid undermining an existing foundation or opening. A crash into
        // protected ground leaves its crater on the nearest available ground.
        if (
          plan === 'foundation' ||
          plan === 'excavation' ||
          (typeof plan !== 'string' && !plan.changed)
        ) {
          for (const radius of [24, 48, 72, 96, 144, 192]) {
            if (typeof plan !== 'string' && plan.changed) break;
            for (let direction = 0; direction < 8; direction++) {
              const x = local.x + Math.cos((direction * Math.PI) / 4) * radius;
              const z = local.z + Math.sin((direction * Math.PI) / 4) * radius;
              const nearby = window.terrainManager?.sampleHeightAtEngine(x, z);
              if (!nearby) continue;
              const candidate = manager.quoteImpactCrater(
                nearby.chunkId,
                { x, y: nearby.y, z },
                wreck.speed
              );
              if (typeof candidate !== 'string' && candidate.changed) {
                plan = candidate;
                displaced = true;
                break;
              }
            }
          }
        }
        if (typeof plan === 'string' || !plan.changed)
          throw Error('Crater terrain is unavailable or protected.');
        const applied = await plan.apply(async (tx) => {
          await tx.objectStore('terrain-metadata').put(id, 'last-pioneer-crash');
        }, room);
        if (!applied) throw Error('Crash terrain changed before it could be saved.');
      });
      if (!current()) return false;
      const completed = await state.write(
        (saved) => {
          if (saved.pendingCrash !== id) return false;
          saved.pendingCrash = null;
          saved.craterAchievement = true;
        },
        current,
        () => 'Crater saved; reload to resume the replacement mission.'
      );
      if (completed && displaced)
        useNotificationStore().notify(
          'info',
          'Impact crater',
          'Crater formed nearby to protect existing structures.'
        );
      return completed;
    } catch (error) {
      if (current())
        state.error = `${error instanceof Error ? error.message : 'Crash recovery failed.'} Reload to retry.`;
      return false;
    }
  }
  async function crashAt(at: Vector3, speed: number): Promise<void> {
    if (!current() || !playerId || state.busy) return;
    surfaceBlocked = true;
    state.busy = true;
    state.status = 'Impact · recording wreck';
    try {
      if (reserving) await reserving;
      if (!current()) return;
      const global = WorldManager.toGlobal(at);
      const anchor = { ...clampPoint(global), y: global.y };
      const id = `pioneer-crash-${crypto.randomUUID()}`;
      const result = await inventory.crashToWreck(
        playerId,
        { id, anchor, speed },
        state.revision,
        (saved) => {
          saved.anchor = anchor;
          saved.airborne = false;
          saved.flightSnapshot = null;
          saved.refuelPending = null;
          saved.arrivalSeen = false;
          saved.replacementPending = true;
          saved.pendingCrash = id;
          saved.fuel = 0.3;
        }
      );
      if (!current()) return;
      if (!result.success || !result.ship)
        throw Error(result.message || 'Crash could not be saved.');
      Object.assign(state, result.ship);
      await wreckView.refresh().catch(() => {
        if (current()) state.error = PIONEER_WRECK_LOAD_ERROR;
      });
      credit = 0;
      endPilot(false);
      state.landed = true;
      ship.root.setEnabled(false);
      state.busy = false;
      if (!(await finishCrashTerrain())) return;
      if (!current()) return;
      surfaceBlocked = false;
      const { startArrivalSequence } = await import('./ArrivalSequence');
      await startArrivalSequence(scene, handle, true);
    } catch (error) {
      if (current())
        state.error = `${error instanceof Error ? error.message : 'Crash save failed.'} Reload to retry.`;
    } finally {
      if (current()) state.busy = false;
    }
  }
  function touchdown(at: Vector3) {
    unconfirmedLanding = at;
    landingSave = settleFlight(0, at)
      .then((ok) => {
        if (current()) {
          if (ok) {
            if (state.error === coastWarning) state.error = '';
            state.status =
              state.landingOutcome === 'impact'
                ? 'Impact · emergency touchdown'
                : state.fuel <= 0
                  ? 'Emergency touchdown'
                  : 'Controlled touchdown';
            if (state.flight && state.flightEnvironment) {
              const p = state.flight.position;
              state.flightEnvironment = {
                ...state.flightEnvironment,
                anchor: { x: p.x, y: p.y, z: p.z },
              };
              state.flightGeographicAnchor = clampPoint(
                WorldManager.toGlobal(new Vector3(p.x, p.y, p.z))
              );
              state.altitude = 0;
            }
          }
          state.landed = true;
        }
        return ok;
      })
      .finally(() => {
        landingSave = undefined;
      });
  }
  const sync = scene.onBeforeRenderObservable.add(() => {
    if (!current()) return;
    const dustGround = window.terrainManager?.sampleHeightAtEngine(
      ship.root.position.x,
      ship.root.position.z
    )?.y;
    dust.update(
      ship.root.position,
      dustGround ?? ship.root.position.y,
      dustGround === undefined ? 0 : dustThrust,
      Math.min(0.1, scene.getEngine().getDeltaTime() / 1000)
    );
    if (state.cinematic || state.piloting) window.miniMap?.hide();
    const player = foot();
    state.nearby = !!(
      player &&
      state.anchor &&
      Vector3.Distance(player.position, position(state.anchor)) < 17
    );
    if (!walkingBlocked() && player && state.anchor) {
      const local = player.position.subtract(ship.root.position),
        g = walkGround();
      if (entryLock && local.z > entryUnlockZ) entryLock = false;
      if (
        !entryLock &&
        local.z > 2.3 &&
        local.z < 7.2 &&
        Math.abs(local.x) < 0.6 &&
        canEnterStairs(local, g.end, g.exit)
      )
        entryArmed = true;
      if (
        entryArmed &&
        previousEntry &&
        local.z <= 1.45 &&
        local.z < previousEntry.z &&
        Math.abs(local.x) < 0.45 &&
        Math.abs(local.y - 0.94 - 2.05) < 0.3 &&
        players.selfPlayer?.move.forward.isMoving
      ) {
        entryArmed = false;
        void handle.board();
      }
      if (local.z > 8 || Math.abs(local.x) > 1.5) entryArmed = false;
      previousEntry = local;
    } else previousEntry = null;
    if (state.landingTarget) {
      marker.setEnabled(true);
      marker.position.copyFrom(position(state.landingTarget));
      marker.position.y += 0.12;
    } else marker.setEnabled(false);
    if (state.piloting && state.flight && pilotCamera) {
      if (state.busy || landingSave || unconfirmedLanding || surfaceBlocked) return;
      if (
        state.mode === 'autopilot' &&
        state.landingPhase === 'braking' &&
        landingBraked(state.flight, environment())
      ) {
        void chooseBrakedLandingSite();
        return;
      }
      const dt = Math.min(0.25, Math.max(0, scene.getEngine().getDeltaTime() / 1000));
      state.flightElapsedSeconds += dt;
      if (keys.has('ShiftLeft') || keys.has('ShiftRight'))
        state.flight.throttle = Math.min(1, state.flight.throttle + dt * 0.45);
      if (keys.has('ControlLeft') || keys.has('ControlRight'))
        state.flight.throttle = Math.max(0, state.flight.throttle - dt * 0.45);
      const controls = {
        pitch: input.pitch + (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0),
        yaw: input.yaw + (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0),
        roll: input.roll + (keys.has('KeyE') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0),
        sas: state.sas,
      };
      let command: RocketFlightInput = controls;
      if (state.mode === 'autopilot' && autoTarget) {
        const approach = autoTarget.clone();
        if (
          Math.hypot(approach.x - state.flight.position.x, approach.z - state.flight.position.z) < 2
        )
          autoDescending = true;
        if (!autoDescending) approach.y += 30;
        command = autoDescending
          ? poweredLandingCommand()
          : rocketAutopilot(state.flight, approach, environment());
      }
      if (state.mode === 'autopilot' && state.landingPhase === 'braking') {
        command = landingBrakeCommand(state.flight, environment());
        state.maneuverPhase = 'Retrograde braking · landing reserve in use';
      }
      if (state.mode === 'autopilot' && activeManeuver) {
        const e = environment(),
          f = state.flight,
          t = flightTelemetry(f, e);
        command = maneuverGuidance(f, e, activeManeuver);
        state.maneuverPhase =
          state.maneuver === 'launch' && t.altitude < activeManeuver.targetAltitude * 0.9
            ? 'Powered ascent'
            : state.maneuver === 'deorbit'
              ? 'Retrograde burn'
              : 'Matching orbital velocity';
        const complete = maneuverComplete(f, e, activeManeuver);
        if (complete) {
          f.throttle = 0;
          command.throttle = 0;
          state.mode = 'manual';
          clearManeuver();
          state.status = 'Maneuver complete · coasting';
        }
      }
      if (
        state.mode === 'autopilot' &&
        !state.landingPhase &&
        !autoDescending &&
        state.fuel <=
          (activeManeuver
            ? landingReserve(state.flight, environment()).fuelFraction
            : environment().vehicle.reserveFraction)
      ) {
        state.mode = 'manual';
        clearManeuver();
        autoTarget = null;
        state.landingTarget = null;
        state.flight.throttle = 0;
        command.throttle = 0;
        state.error =
          'Autopilot stopped at the propellant reserve. Manual thrust remains available.';
      }
      if (thrustFailed) command.throttle = 0;
      else if ((command.throttle ?? state.flight.throttle) > 0) reserveThrust();
      state.flight.fuel = state.fuel;
      const step = stepRocketFlight(state.flight, command, dt, {
        ...environment(),
        burnLimit: credit,
      });
      const burned = Math.max(0, state.flight.fuel - step.fuel);
      credit = Math.max(0, credit - burned);
      state.fuel = Math.max(0, state.fuel - burned);
      step.fuel = state.fuel;
      state.flight = step;
      const f = state.flight;
      const e = environment(),
        radial = localPositionToPlanet(f.position, e),
        radialAltitude = length(radial) - e.planet.radius;
      const a = e.anchor!,
        patchDistance = Math.hypot(f.position.x - a.x, f.position.z - a.z);
      // Fine chunks describe a tangent patch, never an infinite orbital plane.
      const floor =
        fineFrameValid && patchDistance < 600
          ? window.terrainManager?.sampleHeightAtEngine(f.position.x, f.position.z)?.y
          : undefined;
      let ground = floor ?? a.y;
      if (state.landed && state.anchor) ground = Math.max(ground, position(state.anchor).y - 0.03);
      state.altitude = Math.max(0, radialAltitude);
      if (
        !state.landed &&
        radialAltitude < 250 &&
        patchDistance > 450 &&
        !surfaceLoading &&
        state.flightElapsedSeconds >= nextSurfaceAttempt
      ) {
        void prepareSurface();
      }
      if (floor === undefined && radialAltitude <= 0) {
        surfaceBlocked = true;
        state.status = 'Surface contact awaiting terrain';
        state.error = 'Fine landing terrain is unavailable. Retry Land to load support.';
      }
      const autoContact = !!(
        state.mode === 'autopilot' &&
        autoTarget &&
        Math.hypot(f.position.x - autoTarget.x, f.position.z - autoTarget.z) < 5 &&
        Math.abs(f.position.y - autoTarget.y) < 0.25 &&
        Math.hypot(f.velocity.x, f.velocity.y, f.velocity.z) < 1
      );
      if (
        autoContact ||
        (floor !== undefined && f.position.y <= ground + 0.03 && f.velocity.y <= 0)
      ) {
        if (!state.landed) {
          state.contactSpeed = Math.hypot(f.velocity.x, f.velocity.y, f.velocity.z);
          const nose = Vector3.Up().applyRotationQuaternion(flightAttitudeQuaternion(f));
          state.landingOutcome =
            state.contactSpeed <= PIONEER_LANDING.controlledContactSpeed &&
            nose.y >= Math.cos(PIONEER_LANDING.controlledContactTilt)
              ? 'controlled'
              : 'impact';
          if (state.landingOutcome === 'impact') {
            void crashAt(new Vector3(f.position.x, ground, f.position.z), state.contactSpeed);
            return;
          }
        }
        f.position.y = ground + 0.03;
        f.velocity = { x: 0, y: 0, z: 0 };
        if (!state.landed) {
          f.throttle = 0;
          f.pitch = 0;
          f.roll = 0;
          f.angularVelocity = { x: 0, y: 0, z: 0 };
          const at = autoContact
            ? autoTarget
            : new Vector3(f.position.x, ground + 0.03, f.position.z);
          if (at) {
            f.position = { x: at.x, y: at.y, z: at.z };
          }
          touchdown(new Vector3(f.position.x, f.position.y, f.position.z));
          clearManeuver();
          state.landingPhase = '';
          if (state.mode === 'autopilot') {
            state.mode = 'manual';
            autoTarget = null;
            state.landingTarget = null;
          }
        }
      } else {
        if (state.landed) {
          state.contactSpeed = null;
          state.landingOutcome = null;
        }
        state.landed = false;
        state.status =
          state.fuel <= 0
            ? 'Ballistic · fuel empty'
            : state.mode === 'autopilot'
              ? state.maneuverPhase || 'Powered approach'
              : 'Manual flight';
      }
      ship.root.position.set(f.position.x, f.position.y, f.position.z);
      ship.root.rotationQuaternion = flightAttitudeQuaternion(f);
      ship.root.setEnabled(true);
      ship.setLanding(state.landed ? 1 : 0);
      ship.setHatch(state.landed ? 1 : 0);
      thrust(burned > 0 ? f.throttle : 0);
      if (player) {
        player.position.copyFrom(
          ship.root.position.add(state.landed ? new Vector3(0, 2.99, 1.1) : new Vector3(0, 2.8, 0))
        );
        if (patchDistance < 450 && radialAltitude < 1200)
          window.terrainManager?.updateChunks(player.position, { fixedTangentFrame: true });
      }
      stairs.setDeployed(state.landed);
      flightCamera?.setEnabled(!app.mapOpen);
      const direction = rocketThrustDirection(f);
      flightCamera?.update(ship.root.position, f.yaw, dt, {
        nose: new Vector3(direction.x, direction.y, direction.z),
        up: new Vector3(radial.x, radial.y, radial.z),
      });
      if (pilotCamera) planetScene.update(f, e, pilotCamera);
      if (!state.landed && !reserving && state.flightElapsedSeconds - lastSnapshotSeconds >= 5) {
        lastSnapshotSeconds = state.flightElapsedSeconds;
        periodicSave = settleFlight(0, undefined, true).finally(() => {
          periodicSave = undefined;
        });
      }
      return;
    }
    if (flying || !state.anchor) return;
    const p = position(state.anchor);
    ship.root.setEnabled(Math.hypot(p.x, p.z) < 1800);
    ship.root.position.copyFrom(p);
    stairs.conformGround((x, z) => window.terrainManager?.sampleHeightAtEngine(x, z)?.y ?? null);
  });

  function animate(seconds: number, draw: (t: number) => void): Promise<void> {
    if (!current() || animation?.signal.aborted) {
      if (current()) draw(1);
      return Promise.resolve();
    }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) seconds = 0.15;
    return new Promise((resolve) => {
      let elapsed = 0;
      let observer: Observer<Scene> | null = null;
      let done = false;
      const signal = animation?.signal;
      const finish = () => {
        if (done) return;
        done = true;
        if (observer) scene.onBeforeRenderObservable.remove(observer);
        signal?.removeEventListener('abort', finish);
        pending.delete(finish);
        if (current()) draw(1);
        resolve();
      };
      pending.add(finish);
      signal?.addEventListener('abort', finish, { once: true });
      draw(0);
      observer = scene.onBeforeRenderObservable.add(() => {
        if (!current()) return finish();
        elapsed += Math.min(0.1, Math.max(0, scene.getEngine().getDeltaTime() / 1000));
        draw(Math.min(1, elapsed / seconds));
        if (elapsed >= seconds) finish();
      });
    });
  }
  function phase(title: string, detail: string) {
    state.title = title;
    state.status = title;
    state.detail = detail;
  }
  async function withFlight(
    run: (camera: FreeCamera) => Promise<boolean>,
    signal?: AbortSignal,
    takeCamera = true,
    interactiveCamera = true,
    displayCaption = true
  ): Promise<boolean> {
    if (!current() || state.busy) return false;
    state.busy = true;
    state.error = '';
    ship.root.rotationQuaternion = null;
    const wasCinematic = state.cinematic;
    const wasActive = app.cinematicActive;
    if (takeCamera) {
      window.miniMap?.hide();
      state.cinematic = displayCaption;
      app.cinematicActive = true;
    }
    cinematicHeading = 0;
    flying = true;
    stairs.setDeployed(state.boarding || state.disembarking);
    const priorCamera = scene.activeCamera;
    const manager = interactiveCamera
      ? createPioneerFlightCamera(scene, { mode: state.cameraMode })
      : null;
    const camera =
      manager?.camera ??
      new FreeCamera(
        'personal-starship-camera',
        ship.root.position.add(new Vector3(16, 10, 22)),
        scene
      );
    if (manager) {
      managedShots.set(camera, manager);
      directedManager = manager;
      manager.setEnabled(takeCamera);
    }
    state.cameraAvailable = !!manager && takeCamera;
    camera.minZ = 0.1;
    camera.maxZ = 4000;
    camera.fov = 0.75;
    activeCamera = camera;
    watchPrior = priorCamera;
    if (takeCamera) scene.activeCamera = camera;
    animation = new AbortController();
    const abort = () => animation?.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    try {
      const success = await run(camera);
      return current() && success;
    } catch (error) {
      if (current())
        state.error = error instanceof Error ? error.message : 'Ship flight failed. Try again.';
      return false;
    } finally {
      signal?.removeEventListener('abort', abort);
      animation?.abort();
      animation = null;
      managedShots.delete(camera);
      if (manager) manager.dispose();
      else camera.dispose();
      directedManager = null;
      if (current()) {
        park();
        if (takeCamera) avatar()?.setEnabled(true);
        const player = players;
        if (takeCamera && player.selfPlayerId) {
          player.setForward(player.selfPlayerId, {
            left: false,
            right: false,
            front: false,
            back: false,
            isMoving: false,
            sprint: false,
          });
          player.setSpeed(player.selfPlayerId, 0);
          player.setSpeedType(player.selfPlayerId, 'Idle');
        }
        if (takeCamera || state.watching) scene.activeCamera = priorCamera;
        activeCamera = null;
        state.cameraAvailable = false;
        state.watching = false;
        state.landingTarget = null;
        flying = false;
        state.busy = false;
        state.status = state.error ? 'Flight interrupted' : 'Parked';
        state.landed = true;
        state.cinematic = wasCinematic;
        if (takeCamera && !wasCinematic && !state.piloting) window.miniMap?.show();
        app.cinematicActive = wasActive;
      }
    }
  }
  function frame(camera: FreeCamera, target: Vector3) {
    const manager = managedShots.get(camera);
    if (manager) {
      manager.setEnabled(!app.mapOpen && scene.activeCamera === camera);
      manager.update(target, cinematicHeading);
      return;
    }
    const focus = target.add(new Vector3(0, 3.5, 0));
    const eye = target.add(new Vector3(16, 12, 22));
    for (const t of [0.2, 0.4, 0.6, 0.8, 1]) {
      const at = Vector3.Lerp(focus, eye, t),
        floor = window.terrainManager?.sampleHeightAtEngine(at.x, at.z)?.y;
      if (floor !== undefined) eye.y = Math.max(eye.y, (floor + 3 - focus.y * (1 - t)) / t);
    }
    camera.position.copyFrom(eye);
    camera.setTarget(focus);
  }
  async function descend(target: Vector3, camera: FreeCamera, disembark: boolean) {
    ship.root.setEnabled(true);
    ship.setHatch(0);
    phase('Mars arrival', 'Retro burn · landing supports deployed');
    frame(camera, target);
    const player = foot();
    if (disembark) avatar()?.setEnabled(false);
    await animate(4, (t) => {
      ship.root.position.copyFrom(
        target.add(new Vector3((1 - smooth(t)) * 13, (1 - smooth(t)) * 55, 0))
      );
      frame(camera, ship.root.position);
      ship.root.rotation.z = (1 - t) * -0.2;
      ship.setLanding(1);
      thrust(0.5 + (1 - t) * 0.4);
    });
    if (!current()) return;
    thrust(0);
    stairs.setDeployed(true);
    stairs.conformGround((x, z) => window.terrainManager?.sampleHeightAtEngine(x, z)?.y ?? null);
    phase(
      'Touchdown',
      disembark ? 'Pioneer-1 · Terra A deployment' : 'Pioneer-1 · rendezvous complete'
    );
    await animate(1.3, (t) => ship.setHatch(t));
    if (!current() || !disembark || !player) return;
    await walkPath(target, camera, false);
    if (!current()) return;
    await game?.savePosition?.();
    if (!current()) return;
    phase('Terra A online', 'Establish the first human foothold.');
  }
  function walkGround() {
    const p = ship.root.position;
    return {
      end: (window.terrainManager?.sampleHeightAtEngine(p.x, p.z + 6.8)?.y ?? p.y) - p.y,
      exit: (window.terrainManager?.sampleHeightAtEngine(p.x, p.z + 9)?.y ?? p.y) - p.y,
    };
  }
  function walkingBlocked() {
    return (
      !current() ||
      state.busy ||
      state.piloting ||
      !state.landed ||
      app.cinematicActive ||
      app.isWorldLoading ||
      app.mapOpen ||
      app.menuOpen ||
      inventory.isOpen ||
      !!buildings.worldBuild ||
      buildings.isPlacing ||
      buildings.isBuildModeActive ||
      useMachineStore().isOpen ||
      useGuidanceStore().journalOpen
    );
  }
  async function walkPath(target: Vector3, camera: FreeCamera, inbound: boolean) {
    const player = foot();
    if (!player) return false;
    const g = walkGround(),
      path = boardingPath(player.position.subtract(target), g.end, g.exit, inbound);
    if (!inbound) player.position.copyFrom(target.add(path[0]));
    avatar()?.setEnabled(true);
    const body = scene.getMeshByName('characterBody_' + playerId);
    if (playerId) {
      players.setForward(playerId, {
        front: true,
        back: false,
        left: false,
        right: false,
        isMoving: true,
        sprint: false,
      });
      players.setIsFlying(playerId, false);
      players.setSpeed(playerId, 1.25);
      players.setSpeedType(playerId, 'Walk');
    }
    for (let i = 1; i < path.length; i++) {
      if (!current() || (inbound && boardingCancelled)) return false;
      const from = target.add(path[i - 1]),
        to = target.add(path[i]),
        length = Vector3.Distance(from, to);
      if (length < 0.001) continue;
      const yaw = Math.atan2(to.x - from.x, to.z - from.z);
      await animate(Math.max(0.12, length / 1.25), (t) => {
        if (inbound && boardingCancelled) return;
        player.position.copyFrom(Vector3.Lerp(from, to, t));
        player.rotation.y = yaw;
        if (body) {
          scene.stopAnimation(body);
          body.rotationQuaternion = null;
          body.rotation.y = yaw;
        }
        frame(camera, target);
      });
    }
    return current() && !(inbound && boardingCancelled);
  }
  function canPower(cost: number): boolean {
    if (state.refuelPending) {
      state.error = 'Finish the pending refuel before departure.';
      return false;
    }
    if (state.fuel + 1e-8 < cost || state.fuel <= 0) {
      state.error = `Need ${Number((cost * 100).toFixed(1))}% propellant. Refuel with methane and oxygen beside the landed ship.`;
      return false;
    }
    return true;
  }
  function endPilot(disembark = true): boolean {
    if (!state.piloting) return true;
    if (disembark && !state.landed) {
      state.error = 'Land before leaving the ship.';
      return false;
    }
    keys.clear();
    input = { pitch: 0, yaw: 0, roll: 0 };
    state.piloting = false;
    state.cameraAvailable = false;
    state.flight = null;
    state.flightEnvironment = null;
    state.flightGeographicAnchor = null;
    clearManeuver();
    state.landingPhase = '';
    planetScene.restore();
    app.cinematicActive = false;
    window.miniMap?.show();
    if (pilotPrior && !scene.isDisposed) scene.activeCamera = pilotPrior;
    flightCamera?.dispose();
    flightCamera = null;
    pilotCamera = null;
    if (disembark) avatar()?.setEnabled(true);
    return true;
  }
  function flightKey(e: KeyboardEvent) {
    if (!current()) return;
    if (!state.piloting) {
      if (state.boarding && e.type === 'keydown' && e.code === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        handle.cancelBoarding();
        return;
      }
      if (
        e.type === 'keydown' &&
        e.code === 'KeyC' &&
        !e.repeat &&
        !app.mapOpen &&
        !app.menuOpen &&
        !(
          e.target instanceof Element && e.target.closest('input,select,textarea,[contenteditable]')
        ) &&
        directedManager &&
        state.cameraAvailable
      ) {
        e.preventDefault();
        e.stopImmediatePropagation();
        handle.cycleCamera();
      }
      return;
    }
    const code = e.code;
    if (e.type === 'keyup') {
      keys.delete(code);
      return;
    }
    if (app.mapOpen && code !== 'KeyM') {
      keys.clear();
      return;
    }
    if (e.target instanceof Element && e.target.closest('input,select,textarea,[contenteditable]'))
      return;
    if (
      ![
        'KeyC',
        'KeyW',
        'KeyS',
        'KeyA',
        'KeyD',
        'KeyQ',
        'KeyE',
        'ShiftLeft',
        'ShiftRight',
        'ControlLeft',
        'ControlRight',
        'KeyX',
        'KeyZ',
        'KeyT',
        'KeyL',
        'KeyM',
        'Escape',
      ].includes(code)
    )
      return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.type === 'keyup') {
      keys.delete(code);
      return;
    }
    if (e.repeat) return;
    keys.add(code);
    if (code === 'KeyC') handle.cycleCamera();
    if (code === 'KeyX') handle.setThrottle(0);
    if (code === 'KeyZ') handle.setThrottle(1);
    if (code === 'KeyT') void handle.setAutopilot(state.mode !== 'autopilot');
    if (code === 'KeyL') void handle.land();
    if (code === 'KeyM') {
      keys.clear();
      app.setMapOpen(!app.mapOpen);
    }
    if (code === 'Escape' && state.landed) handle.exit();
  }
  async function refuel(recover: boolean): Promise<boolean> {
    if (!playerId || !current() || state.busy) return false;
    const revision = state.revision;
    state.busy = true;
    state.error = '';
    state.status = 'Refueling';
    try {
      const result = await inventory.refuelStarship(playerId, (draft, ship) => {
        if (!current() || ship.revision !== revision || ship.airborne)
          throw Error('Ship state changed. Reload before refueling.');
        const pending = ship.refuelPending;
        if (recover) {
          if (!pending) throw Error('Missing refuel receipt.');
          const receipt = draft.constructionPayments![pending.id];
          if (receipt) {
            // Legacy payment may already have applied its exact target.
            const count = (id: string) =>
              receipt.personal.reduce(
                (total, item) => total + (item.id === id ? item.quantity : 0),
                0
              );
            if (
              receipt.playerId !== playerId ||
              receipt.storage.length ||
              count('methane') !== 1 ||
              count('oxygen') !== 4 ||
              receipt.personal.some((item) => !['methane', 'oxygen'].includes(item.id))
            )
              throw Error('Invalid propellant payment. Reload the original player.');
            ship.fuel = pending.target;
            delete draft.constructionPayments![pending.id];
          }
          ship.refuelPending = null;
          return;
        }
        const actor = foot();
        if (
          !actor ||
          !ship.anchor ||
          !state.landed ||
          state.piloting ||
          !(Vector3.Distance(actor.position, position(ship.anchor)) < 17)
        )
          throw Error('Refuel beside the landed ship.');
        if (pending || isPropellantFull(ship.fuel)) throw Error('Propellant tank is full.');
        for (const [id, amount] of [
          ['methane', 1],
          ['oxygen', 4],
        ] as const)
          if (draft.items.reduce((n, i) => n + (i.id === id ? i.quantity : 0), 0) < amount)
            throw Error(id === 'methane' ? 'Missing Methane.' : 'Missing Oxygen.');
        draft.items = consumeItems(draft.items, { methane: 1, oxygen: 4 });
        const filled = Math.min(1, ship.fuel + 0.1);
        ship.fuel = isPropellantFull(filled) ? 1 : filled;
      });
      if (!current()) return false;
      if (!result.success || !result.ship || !result.production) {
        state.error = result.message;
        return false;
      }
      if (client.roomRevision === undefined) production.data = result.production;
      Object.assign(state, result.ship);
      return true;
    } catch {
      if (current()) state.error = 'Refuel could not be confirmed. Reload to recover.';
      return false;
    } finally {
      if (current()) state.busy = false;
    }
  }
  const resetFlightInput = () => {
    keys.clear();
    input = { pitch: 0, yaw: 0, roll: 0 };
  };
  const onMap = watch(
    () => app.mapOpen,
    () => resetFlightInput()
  );
  const onWaypoint = watch(
    () => useNavigationStore().waypoint,
    (point) => {
      if (
        point &&
        Number.isFinite(point.x) &&
        Number.isFinite(point.z) &&
        state.error === 'Set a waypoint in the atlas before engaging autopilot.'
      )
        state.error = '';
    },
    { flush: 'sync' }
  );
  window.addEventListener('blur', resetFlightInput);
  window.addEventListener('keydown', flightKey, true);
  window.addEventListener('keyup', flightKey, true);

  const handle: PersonalStarship = {
    current,
    ready: Promise.resolve(),
    async checkpoint() {
      if (!current() || !state.piloting) return;
      if (landingSave) await landingSave;
      if (periodicSave) await periodicSave;
      if (!current()) throw Error('Flight ended.');
      keys.clear();
      handle.setThrottle(0);
      await handle.setAutopilot(false);
      if (!(await settleFlight(0, undefined, !state.landed))) throw Error('Flight save failed.');
    },
    quote(point) {
      if (!point) {
        const target = landing();
        point = target
          ? WorldManager.toGlobal(target)
          : WorldManager.toGlobal(foot()?.position ?? Vector3.Zero());
      }
      const source =
        state.piloting && state.flight
          ? planetVectorToAddress(
              localPositionToPlanet(state.flight.position, environment()),
              state.flightGeographicAnchor!,
              environment().planet
            )
          : (state.anchor ?? WorldManager.toGlobal(foot()?.position ?? Vector3.Zero()));
      if (state.piloting && state.flight) {
        const local = WorldManager.toEngine(new Vector3(point.x, 0, point.z));
        if (
          Math.hypot(local.x - state.flight.position.x, local.z - state.flight.position.z) < 400 &&
          window.terrainManager?.sampleHeightAtEngine(local.x, local.z)
        )
          return localFlightRequirement(local);
      }
      const dx = point.x - source.x;
      const wrapped = Math.min(
        Math.abs(dx),
        Math.abs(dx + WorldManager.WORLD_WIDTH),
        Math.abs(dx - WorldManager.WORLD_WIDTH)
      );
      return Math.min(0.5, 0.025 + Math.hypot(wrapped, point.z - source.z) / 50000);
    },
    async arriveAt(point, signal) {
      if (!current() || state.busy) return false;
      if (state.arrivalSeen) {
        state.error = 'Arrival is complete. Use the ship flight controls.';
        return false;
      }
      const wasLoading = app.isWorldLoading;
      state.error = '';
      phase('Preparing descent', 'Surveying the landing footprint');
      app.setWorldLoading(true, 'Preparing descent');
      avatar()?.setEnabled(false);
      try {
        const transferred = await window.game?.teleportToVirtualPosition(
          new Vector3(point.x, 0, point.z),
          current
        );
        if (!current()) return false;
        if (!transferred) {
          state.error = 'Landing terrain unavailable. Choose another site.';
          return false;
        }
        const at = landing();
        if (!at) {
          state.error = 'No supported landing footprint here. Choose open, level terrain.';
          return false;
        }
        if (!(await saveLanding(at)) || !current()) return false;
        app.setWorldLoading(wasLoading);
        await handle.arrive(signal);
        return current() && !state.error;
      } finally {
        if (current()) app.setWorldLoading(wasLoading);
        if (current() && state.error) avatar()?.setEnabled(true);
      }
    },
    canBoard() {
      const p = foot();
      if (walkingBlocked() || !p) return false;
      const g = walkGround();
      return canEnterStairs(p.position.subtract(ship.root.position), g.end, g.exit);
    },
    async board() {
      if (!handle.canBoard()) {
        if (current()) state.error = 'Approach the front stairs to board.';
        return false;
      }
      if (state.refuelPending) {
        state.error = 'Finish the pending refuel before boarding.';
        return false;
      }
      state.boarding = true;
      boardingCancelled = false;
      entryArmed = false;
      try {
        const ok = await withFlight(
          async (camera) => {
            phase('Boarding Pioneer', 'Walking to the robot bay');
            if (!(await walkPath(ship.root.position.clone(), camera, true))) return false;
            await game?.savePosition?.();
            return current() && !boardingCancelled;
          },
          undefined,
          true,
          true,
          false
        );
        if (!current() || !ok || boardingCancelled) {
          entryLock = true;
          entryUnlockZ = boardingCancelled
            ? Math.max(
                2.3,
                (foot()?.position.z ?? ship.root.position.z) - ship.root.position.z + 0.35
              )
            : 7.5;
          return false;
        }
        return handle.pilot();
      } finally {
        if (current()) state.boarding = false;
      }
    },
    cancelBoarding() {
      if (state.boarding) {
        boardingCancelled = true;
        animation?.abort();
      }
    },
    pilot() {
      if (!current()) return false;
      if (state.busy || state.piloting || !state.landed || !state.nearby) {
        state.error = 'Approach the landed ship to board.';
        return false;
      }
      if (state.refuelPending) {
        state.error = 'Finish the pending refuel before boarding.';
        return false;
      }
      const p = ship.root.position;
      state.flight = {
        position: { x: p.x, y: p.y, z: p.z },
        velocity: { x: 0, y: 0, z: 0 },
        yaw: ship.root.rotation.y,
        pitch: 0,
        roll: 0,
        fuel: state.fuel,
        throttle: 0,
        angularVelocity: { x: 0, y: 0, z: 0 },
      };
      state.flightEnvironment = {
        planet: structuredClone(DEFAULT_FLIGHT_PROFILE.planet),
        vehicle: structuredClone(DEFAULT_FLIGHT_PROFILE.vehicle),
        anchor: { x: p.x, y: p.y, z: p.z },
      };
      state.flightGeographicAnchor = clampPoint(WorldManager.toGlobal(p));
      state.flightElapsedSeconds = 0;
      attachPilotCamera();
      flightCamera?.update(p, state.flight.yaw, 1);
      thrustFailed = false;
      state.mode = 'manual';
      state.error = '';
      return true;
    },
    cycleCamera() {
      const manager = flightCamera ?? directedManager;
      if (manager) state.cameraMode = manager.cycle();
    },
    setThrottle(value) {
      if (current() && state.flight && Number.isFinite(value))
        state.flight.throttle = Math.max(0, Math.min(1, value));
    },
    setInput(value) {
      input = { ...input, ...value };
    },
    setSas(value) {
      state.sas = value;
    },
    async exit() {
      if (!current() || !state.piloting) return false;
      if (landingSave && !(await landingSave)) return false;
      if (!current() || state.busy) return false;
      if (!state.landed) return endPilot(true);
      if (!(await settleFlight()) || !current()) return false;
      entryLock = true;
      entryUnlockZ = 7.5;
      entryArmed = false;
      previousEntry = null;
      if (!endPilot(false)) return false;
      state.disembarking = true;
      try {
        return await withFlight(
          async (camera) => {
            phase('Leaving Pioneer', 'Walking down the stairs');
            if (!(await walkPath(ship.root.position.clone(), camera, false))) return false;
            await game?.savePosition?.();
            return current();
          },
          undefined,
          true,
          true,
          false
        );
      } finally {
        if (current()) state.disembarking = false;
      }
    },
    watch(enabled = !state.watching) {
      if (!current() || !activeCamera || state.piloting) return;
      if (enabled && !state.watching) watchPriorActive = app.cinematicActive;
      app.cinematicActive = enabled ? true : watchPriorActive;
      state.watching = enabled;
      state.cameraAvailable = enabled && !!directedManager;
      directedManager?.setEnabled(enabled);
      if (enabled) scene.activeCamera = activeCamera;
      else if (watchPrior) scene.activeCamera = watchPrior;
    },
    async setAutopilot(enabled = true, destination?: MapPoint) {
      if (!current()) return false;
      if (!enabled) {
        clearManeuver();
        state.landingPhase = '';
        state.mode = 'manual';
        autoTarget = null;
        state.landingTarget = null;
        return true;
      }
      const point = destination ?? useNavigationStore().waypoint;
      if (!point) {
        state.error = 'Set a waypoint in the atlas before engaging autopilot.';
        state.mode = 'manual';
        autoTarget = null;
        state.landingTarget = null;
        return false;
      }
      if (state.error === 'Set a waypoint in the atlas before engaging autopilot.')
        state.error = '';
      const local = WorldManager.toEngine(new Vector3(point.x, 0, point.z));
      const ground = window.terrainManager?.sampleHeightAtEngine(local.x, local.z)?.y;
      if (
        state.piloting &&
        state.flight &&
        ground !== undefined &&
        Math.hypot(local.x - state.flight.position.x, local.z - state.flight.position.z) < 400
      ) {
        if (!canPower(localFlightRequirement(local))) return false;
        const supported = landing(local);
        if (!supported) {
          state.error = 'Choose open, level terrain for autopilot landing.';
          return false;
        }
        clearManeuver();
        autoTarget = supported;
        autoDescending = false;
        state.landingTarget = WorldManager.toGlobal(supported);
        state.mode = 'autopilot';
        return true;
      }
      state.mode = 'autopilot';
      const success = await handle.travel(point);
      if (current() && !success) {
        state.mode = 'manual';
        autoTarget = null;
        state.landingTarget = null;
      }
      return success;
    },
    async executeManeuver(kind) {
      if (!current()) return false;
      if (!['launch', 'circularize', 'deorbit'].includes(kind)) return false;
      if (pendingManeuver) {
        if (pendingManeuver.kind === kind) return pendingManeuver.promise;
        state.error =
          'Another maneuver is queued. Disengage autopilot before choosing a different maneuver.';
        return false;
      }
      if (!state.piloting || !state.flight) {
        state.error = 'Board the ship before engaging a maneuver.';
        return false;
      }
      const generation = landingGeneration,
        checkpoint = periodicSave;
      // Retain this selected command only behind the known periodic save, then
      // quote the actual post-checkpoint state. A cancelled or replaced pilot
      // must never start a delayed burn when an old save reply arrives.
      const promise = (async () => {
        if (checkpoint && !(await checkpoint)) return false;
        if (!current() || generation !== landingGeneration) return false;
        if (!state.piloting || !state.flight) return false;
        if (state.busy) {
          state.error = 'The ship is completing another command. Try the maneuver again shortly.';
          return false;
        }
        if (thrustFailed) {
          state.error ||= coastWarning;
          return false;
        }
        const e = environment(),
          plan = maneuverPlan(state.flight, e, kind === 'launch' ? 'orbit' : kind);
        if (!plan.feasible || !canPower(plan.fuelRequired + plan.reserveFraction)) {
          state.error =
            'Insufficient propellant for this ideal burn plus reserve. Refuel or choose a smaller maneuver.';
          return false;
        }
        if (kind !== 'launch' && state.landed) {
          state.error = 'Launch before engaging an orbital maneuver.';
          return false;
        }
        clearManeuver();
        activeManeuver = plan;
        autoTarget = null;
        state.landingTarget = null;
        state.maneuver = kind;
        state.maneuverPhase = 'Aligning for burn';
        state.mode = 'autopilot';
        state.error = '';
        return true;
      })().finally(() => {
        pendingManeuver = undefined;
      });
      pendingManeuver = { kind, promise };
      return promise;
    },
    async land() {
      if (!current()) return false;
      if (pendingLand) return pendingLand;
      if (!state.piloting || !state.flight) {
        state.error = 'Board the ship before engaging Autoland.';
        return false;
      }
      if (state.landed) {
        state.error = 'The ship is already landed.';
        return false;
      }
      const generation = landingGeneration,
        checkpoint = periodicSave;
      // A periodic checkpoint briefly freezes this same flight. Retain one
      // click behind that known transaction, rather than discarding it as busy.
      // Other commands are not safely queueable and receive an explicit refusal.
      pendingLand = (async () => {
        if (checkpoint && !(await checkpoint)) return false;
        if (!current() || generation !== landingGeneration) return false;
        if (!state.piloting || !state.flight || state.landed) return false;
        if (state.busy) {
          state.error = 'The ship is completing another command. Try Autoland again shortly.';
          return false;
        }
        if (thrustFailed) {
          state.error ||= coastWarning;
          return false;
        }
        if (state.mode === 'autopilot' && state.landingPhase) return true;
        const assessment = landingAssessment(state.flight, environment());
        if (!assessment.feasible) {
          state.error = assessment.reason ?? 'Autoland unavailable.';
          return false;
        }
        clearManeuver();
        autoTarget = null;
        autoDescending = false;
        state.landingTarget = null;
        state.landingPhase = 'braking';
        state.mode = 'autopilot';
        state.error = '';
        state.maneuverPhase = 'Retrograde braking · landing reserve in use';
        if (landingBraked(state.flight, environment())) return chooseBrakedLandingSite();
        return true;
      })().finally(() => {
        pendingLand = undefined;
      });
      return pendingLand;
    },
    async refuel() {
      if (!current()) return false;
      if (state.busy || state.piloting || !state.landed || !state.nearby) {
        state.error = 'Refuel beside the landed ship.';
        return false;
      }
      return refuel(!!state.refuelPending);
    },

    async arrive(signal) {
      await withFlight(
        async (camera) => {
          const target = state.anchor ? position(state.anchor) : landing();
          if (!target)
            throw new Error(
              'No clear landing site nearby. Move onto open, level ground and summon the ship.'
            );
          if (!state.anchor && !(await saveLanding(target))) return false;
          if (!current()) return false;
          await descend(target, camera, true);
          return true;
        },
        signal,
        true,
        false
      );
    },
    async summon() {
      if (state.busy || !current() || state.piloting) return false;
      const target = landing();
      if (!target) {
        state.error = 'No clear landing site nearby. Move onto open, level ground and try again.';
        return false;
      }
      const cost = handle.quote(WorldManager.toGlobal(target));
      if (!canPower(cost)) return false;
      const finish = client.trackAction();
      try {
        if (!(await settleFlight(cost)) || !current()) return false;
        state.landingTarget = WorldManager.toGlobal(target);
        state.landed = false;
        return await withFlight(
          async (camera) => {
            const departure = state.anchor ? position(state.anchor) : null;
            if (departure && Math.hypot(departure.x - target.x, departure.z - target.z) < 200) {
              phase('Pioneer rendezvous', 'Autonomous departure · hold clear of the landing zone');
              frame(camera, departure);
              await animate(0.8, (t) => {
                ship.setHatch(1 - t);
                ship.setLanding(1 - t);
              });
              await animate(2, (t) => {
                ship.root.position.copyFrom(departure.add(new Vector3(0, smooth(t) * 65, 0)));
                thrust(0.85);
                frame(camera, ship.root.position);
              });
            }
            // Persist before committing a new location. A full disk leaves the old ship in place.
            if (!current() || !(await saveLanding(target)) || !current()) return false;
            phase('Pioneer inbound', 'Autonomous rendezvous · landing beside Terra A');
            await descend(target, camera, false);
            return true;
          },
          undefined,
          false
        );
      } finally {
        finish();
      }
    },
    async travel(point) {
      if (state.busy || !current()) return false;
      if (!state.landed) {
        state.error =
          'Land before using the assisted surface transfer. Orbital maneuvers use live thrust.';
        return false;
      }
      if (!state.piloting && (!state.landed || !state.nearby)) {
        state.error = 'Board the landed ship before departure.';
        return false;
      }
      if (![point.x, point.z].every(Number.isFinite)) {
        state.error = 'Choose a destination on the map.';
        return false;
      }
      if (!window.game || !foot()) {
        state.error = 'The ship is waiting for terrain. Try again shortly.';
        return false;
      }
      const originalAnchor = state.anchor ? { ...state.anchor } : null;
      const launch = state.piloting ? ship.root.position.clone() : null;
      const original =
        launch && originalAnchor
          ? new Vector3(originalAnchor.x, originalAnchor.y, originalAnchor.z)
          : WorldManager.toGlobal(foot()!.position);
      const cost = handle.quote(point);
      if (!canPower(cost) || !(await settleFlight(cost)) || !current()) return false;
      if (state.piloting) endPilot(false);
      state.landed = false;
      return withFlight(async (camera) => {
        const departure = launch ?? (state.anchor ? position(state.anchor) : landing());
        if (!departure) throw new Error('Summon the ship onto open ground before departure.');
        ship.root.setEnabled(true);
        ship.root.position.copyFrom(departure);
        frame(camera, departure);
        phase('Pioneer departure', 'Terra A aboard · assisted surface transfer');
        avatar()?.setEnabled(false);
        await animate(1.1, (t) => {
          ship.setHatch(1 - t);
          ship.setLanding(1 - t);
        });
        await animate(2.5, (t) => {
          ship.root.position.copyFrom(departure.add(new Vector3(0, smooth(t) * 80, 0)));
          thrust(1);
          frame(camera, ship.root.position);
        });
        if (!current()) return false;
        phase('Surface transfer', 'Loading destination terrain');
        let transferred = false;
        try {
          transferred = await window.game!.teleportToVirtualPosition(
            new Vector3(point.x, 0, point.z),
            current
          );
        } catch {
          if (!current()) return false;
          state.error = 'Destination terrain could not be loaded. Try another waypoint.';
        }
        if (!current()) return false;
        const target = transferred ? landing() : null;
        if (!target || !(await saveLanding(target))) {
          if (!current()) return false;
          const reason =
            state.error ||
            (transferred
              ? 'Destination has no clear landing footprint. Choose open, level terrain.'
              : 'Destination terrain could not be loaded. Try another waypoint.');
          let returned = false;
          try {
            returned = await window.game!.teleportToVirtualPosition(original, current);
          } catch {
            /* Keep the recovery message below. */
          }
          if (!current()) return false;
          state.error = returned
            ? reason
            : `${reason} Return terrain could not load; reopen the atlas to recover.`;
          return false;
        }
        await descend(target, camera, true);
        return true;
      });
    },
    skip() {
      animation?.abort();
    },
    dispose() {
      if (disposed) return;
      if (owners.get(state.$state) === lifetime) {
        if (
          client === gameSaves() &&
          window.game === game &&
          players.selfPlayerId === playerId &&
          (state.boarding || state.disembarking)
        ) {
          state.boarding = false;
          state.disembarking = false;
          state.busy = false;
          state.cameraAvailable = false;
          app.cinematicActive = false;
          if (playerId) {
            players.setForward(playerId, {
              front: false,
              back: false,
              left: false,
              right: false,
              isMoving: false,
              sprint: false,
            });
            players.setSpeedType(playerId, 'Idle');
          }
          if (!scene.isDisposed) {
            avatar()?.setEnabled(true);
            if (watchPrior && scene.activeCamera === activeCamera) scene.activeCamera = watchPrior;
          }
        }
        if (current()) endPilot(false);
        else pilotCamera?.dispose();
        owners.delete(state.$state);
      }
      disposed = true;
      animation?.abort();
      for (const finish of pending) finish();
      scene.onBeforeRenderObservable.remove(sync);
      onMap();
      onWaypoint();
      window.removeEventListener('blur', resetFlightInput);
      window.removeEventListener('keydown', flightKey, true);
      window.removeEventListener('keyup', flightKey, true);
      marker.dispose();
      markerMaterial.dispose();
      stairs.dispose();
      dust.dispose();
      planetScene.dispose();
      wreckView.dispose();
      ship.dispose();
      services.delete(scene);
    },
  };
  services.set(scene, handle);
  handle.ready = (async () => {
    await wreckView.refresh().catch(() => {
      if (current()) state.error = PIONEER_WRECK_LOAD_ERROR;
    });
    if (state.pendingCrash) {
      const anchor = state.anchor;
      if (
        !anchor ||
        !(await game?.teleportToVirtualPosition(new Vector3(anchor.x, 0, anchor.z), current))
      ) {
        if (current()) state.error = 'Crash terrain could not load. Reload to retry.';
        return;
      }
      if (!(await finishCrashTerrain())) return;
    }
    if (state.refuelPending && !(await refuel(true))) {
      if (current()) park();
      return;
    }
    if (!current()) return;
    state.busy = true;
    try {
      if (!state.anchor) {
        const target = landing();
        if (target) await saveLanding(target);
        else
          state.error =
            'No clear landing site nearby. Move onto open, level ground and summon the ship.';
      } else if (
        state.airborne &&
        state.flightSnapshot &&
        (flightTelemetry(state.flightSnapshot.state, state.flightSnapshot.environment).altitude >
          0.3 ||
          length(state.flightSnapshot.state.velocity) > 1)
      ) {
        const saved = JSON.parse(JSON.stringify(state.flightSnapshot)) as FlightSnapshot;
        await game?.teleportToVirtualPosition(
          new Vector3(saved.geographicAnchor.x, 0, saved.geographicAnchor.z),
          current
        );
        if (!current()) return;
        fineFrameValid = true;
        const old = saved.environment.anchor!,
          at = WorldManager.toEngine(
            new Vector3(saved.geographicAnchor.x, old.y, saved.geographicAnchor.z)
          );
        saved.state.position = {
          x: saved.state.position.x + at.x - old.x,
          y: saved.state.position.y,
          z: saved.state.position.z + at.z - old.z,
        };
        saved.environment.anchor = { x: at.x, y: at.y, z: at.z };
        saved.state.fuel = state.fuel;
        saved.state.throttle = 0;
        state.flight = saved.state;
        state.flightEnvironment = saved.environment;
        state.flightGeographicAnchor = saved.geographicAnchor;
        state.landed = false;
        state.altitude = Math.max(0, flightTelemetry(saved.state, saved.environment).altitude);
        ship.root.position.set(
          saved.state.position.x,
          saved.state.position.y,
          saved.state.position.z
        );
        ship.root.setEnabled(true);
        ship.setLanding(0);
        ship.setHatch(0);
        stairs.setDeployed(false);
        attachPilotCamera();
        const resumedNose = rocketThrustDirection(saved.state);
        const resumedUp = localPositionToPlanet(saved.state.position, saved.environment);
        (flightCamera as ReturnType<typeof createPioneerFlightCamera> | null)?.update(
          ship.root.position,
          saved.state.yaw,
          1,
          {
            nose: new Vector3(resumedNose.x, resumedNose.y, resumedNose.z),
            up: new Vector3(resumedUp.x, resumedUp.y, resumedUp.z),
          }
        );
        if (pilotCamera) planetScene.update(saved.state, saved.environment, pilotCamera);
        state.status = 'Flight resumed · coasting';
        state.error =
          'Flight restored at the saved position and velocity. Engines and autopilot are off.';
      } else if (state.airborne) {
        const anchor = state.anchor;
        const returned = await game?.teleportToVirtualPosition(
          new Vector3(anchor.x, 0, anchor.z),
          current
        );
        if (!current()) return;
        if (
          !returned ||
          !(await state.write((ship) => {
            ship.airborne = false;
            ship.flightSnapshot = null;
          }, current))
        )
          throw Error('Could not recover the interrupted flight.');
        if (current())
          state.error = 'Flight interrupted on reload. Returning to the last supported landing.';
      }
    } finally {
      if (current()) {
        state.busy = false;
        if (!state.piloting) park();
        // PlayerSpawner restores horizontal addresses on native ground. Restore
        // raised stair support once at startup, never during ordinary walking.
        const actor = foot();
        if (actor && state.anchor && !state.piloting) {
          const at = ship.root.position,
            local = actor.position.subtract(at);
          const hit = new Ray(
            new Vector3(actor.position.x, at.y + 6, actor.position.z),
            Vector3.Down(),
            10
          ).intersectsMesh(stairs.mesh);
          if (
            Math.abs(local.x) < 0.6 &&
            local.z >= 0.4 &&
            local.z <= 6.8 &&
            hit.hit &&
            hit.pickedPoint &&
            actor.position.y < hit.pickedPoint.y + 0.93
          ) {
            actor.position.y = hit.pickedPoint.y + 0.94;
          } else if (Math.abs(local.x) < 1.2 && local.z >= -1.4 && local.z < 0.4 && local.y < 3.5) {
            for (const [x, z] of [
              [0, 9],
              [2, 9],
              [-2, 9],
              [0, 11],
            ]) {
              const exit = at.add(new Vector3(x, 0, z)),
                floor = window.terrainManager?.sampleHeightAtEngine(exit.x, exit.z);
              if (
                !floor ||
                buildings.placedBuildings.some(
                  (b) =>
                    Math.hypot(b.position.x - exit.x, b.position.z - exit.z) <
                    (BuildRegistry.getById(b.blueprintId)?.footprintRadius ?? 5) + 0.7
                )
              )
                continue;
              actor.position.set(exit.x, floor.y + 0.94, exit.z);
              break;
            }
          }
          entryArmed = false;
          previousEntry = null;
          avatar()?.setEnabled(true);
        }
      }
    }
  })();
  scene.onDisposeObservable.addOnce(() => handle.dispose());
  return handle;
}
