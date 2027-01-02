import {
  applyNativeFlightContact,
  dorsalHeading,
  flightNativeWeight,
  flightSceneMarker,
  flightScenePose,
  geographicPlanetPoint,
  nativeFlightFrame,
  nativeScenePosition,
  nativeToFlightPosition,
  reframeFlight,
} from '@/models/starship/FlightNativeFrame';
import {
  Color3,
  Quaternion,
  Ray,
  FreeCamera,
  MeshBuilder,
  Mesh,
  VertexData,
  StandardMaterial,
  Vector3,
  type Scene,
  type Observer,
} from '@babylonjs/core';
import { createPioneerStairs } from '@/models/starship/PioneerStairs';
import { createPioneerLandingDust } from '@/models/starship/PioneerLandingDust';
import { createPioneerFlightCamera } from '@/services/PioneerFlightCamera';
import { setSkyObserver } from '@/models/scene/Atmosphere';
import { createStarship } from '@/models/starship/StarshipModel';
import WorldManager from '@/models/terrain/WorldManager';
import BuildingSpawnService from './BuildingSpawnService';
import { rotationYaw } from '@/models/building/FoundationFootprint';
import { useColonyStore } from '@/stores/colonyStore';
import { worldPosition, localPosition } from '@/models/machines/Spatial';
import { intersectsExcavationSupport } from '@/models/terrain/ExcavationSupport';
import {
  chartAt,
  frameHeadingDelta,
  projectTerrain,
  unprojectTerrain,
} from '@/models/terrain/PlanetTopology';
import { preparePioneerFlightTerrain, type PreparedFlightTerrain } from './PioneerFlightTerrain';
import {
  canBrakeForRouteReserve,
  createFlightRoute,
  reframeFlightRoute,
  routeStartsInApproach,
  flightRouteGuidance,
  type FlightRoutePlan,
} from '@/models/starship/FlightRoutes';
import { flightRouteBlocker, flightRoutePhaseLabel } from '@/models/starship/FlightRouteFeedback';
import { resolveLandingSite, type LandingCandidate } from '@/models/starship/LandingSites';
import {
  assessLandingContacts,
  type LandingContactAssessment,
} from '@/models/starship/LandingContacts';
import {
  landingPadOccupied,
  landingFeetOnPad,
  pioneerLandingReservations,
} from '@/models/starship/LandingPads';
import {
  flightMetresPerSceneUnit,
  flightPositionFromScene,
} from '@/models/starship/FlightSceneFrame';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { registerObjectShadow } from '@/models/scene/ObjectShadows';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useAppStore } from '@/stores/appStore';
import { useStarshipStore, type StarshipAnchor } from '@/stores/starshipStore';
import {
  stepRocketFlight,
  rocketAutopilot,
  type RocketFlightInput,
  type RocketFlightState,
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
  PIONEER_SURFACE_FLIGHT as SURFACE,
  fullThrottleMassFlow,
} from '@/models/starship/PlanetFlightConfig';
import {
  flightTerrainRadius,
  localPositionToPlanet,
  planetPositionToLocal,
  planetVectorToAddress,
  add,
  dot,
  length,
  scale,
  unit,
  type FlightEnvironment,
} from '@/models/starship/PlanetFlight';
import {
  flightTelemetry,
  maneuverPlan,
  maneuverGuidance,
  maneuverComplete,
  landingReserve,
  type ManeuverPlan,
} from '@/models/starship/FlightPlanning';
import {
  INITIAL_SHIP_PROPELLANT_FRACTION,
  isPropellantFull,
  type DurableShip,
  type FlightSnapshot,
} from '@/models/starship/ShipState';
import { createPioneerPlanetScene } from './PioneerPlanetScene';
import { flightAttitudeQuaternion, reframeFlightAttitude } from '@/models/starship/FlightAttitude';
import {
  landingAssessment,
  landingBraked,
  landingBrakeCommand,
  landingDescentCommand,
  PIONEER_LANDING,
} from '@/models/starship/LandingGuidance';

/** A survey result owns its launch frame. The atlas may discard it without
 * changing the saved waypoint, world marker, HUD quote or current course. */
export interface LandingPreview {
  routePlan: FlightRoutePlan;
  routeEnvironment: FlightEnvironment;
  routeGeographicAnchor: MapPoint;
  landingTarget: StarshipAnchor;
  landingTargetKind: 'pad' | 'terrain';
  landingTargetSlope: number;
  landingTargetStatus: string;
}

export interface PersonalStarship {
  arrive(signal?: AbortSignal): Promise<void>;
  summon(): Promise<boolean>;
  arriveAt(point: MapPoint, signal?: AbortSignal, skipAnimation?: AbortSignal): Promise<boolean>;
  pilot(): boolean;
  previewLanding(point: MapPoint): Promise<boolean>;
  previewLandingDraft(point: MapPoint, signal: AbortSignal): Promise<LandingPreview | null>;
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
  let autonomous = false;
  let activeRoute: FlightRoutePlan | null = null;
  let activeLanding: StarshipAnchor | null = null;
  let selectedContact: LandingContactAssessment | null = null;
  let selectedPadId: string | undefined;
  let selectedPadDeck: number | null = null;
  let parkedPadRevision = '';
  let targetYaw = 0;
  let nextLandingValidation = 0;
  let nextPadLease = 0;
  let routeStartedSeconds = 0;
  const padOwner = playerId ?? 'local_player';
  const padReservations = pioneerLandingReservations;
  let surveyAbort: AbortController | null = null;
  let surfaceAbort: AbortController | null = null;
  let autonomousTerrain: PreparedFlightTerrain | null = null;
  let previewGeneration = 0;
  let previewRequest = 0;
  let contactSettledSeconds = 0;
  const contactSpin = new Vector3();
  let animation: AbortController | null = null;
  const pending = new Set<() => void>();
  let pilotCamera: FreeCamera | null = null;
  let flightCamera: ReturnType<typeof createPioneerFlightCamera> | null = null;
  const stairs = createPioneerStairs(scene, ship.root);
  const dust = createPioneerLandingDust(scene);
  const planetScene = createPioneerPlanetScene(scene);
  let dustThrust = 0;
  let gearDeployment = 1;
  let contactDrillSeconds = 0;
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
  let chaseHeading: number | undefined;
  const managedShots = new Map<FreeCamera, ReturnType<typeof createPioneerFlightCamera>>();
  let input = { pitch: 0, yaw: 0, roll: 0 };
  let credit = 0;
  let reserving: Promise<boolean> | undefined;
  let thrustFailed = false;
  let impactUnconfirmed = false;
  let landingSave: Promise<boolean> | undefined;
  let unconfirmedLanding: Vector3 | undefined;
  let autoTarget: Vector3 | null = null;
  let autoDescending = false;
  let activeManeuver: ManeuverPlan | null = null;
  let surfaceLoading = false;
  let lastSnapshotSeconds = 0;
  let periodicSave: Promise<boolean> | undefined;
  let pendingLand: Promise<boolean> | undefined;
  let pendingAutopilot: { point: MapPoint; promise: Promise<boolean> } | undefined;
  let pendingManeuver:
    | { kind: 'launch' | 'circularize' | 'deorbit'; promise: Promise<boolean> }
    | undefined;
  let nextSurfaceAttempt = 0;
  let surfaceBlocked = false;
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
  const markerMaterial = new StandardMaterial('Pioneer landing target green', scene);
  markerMaterial.diffuseColor = Color3.FromHexString('#67dd9d');
  markerMaterial.emissiveColor = Color3.FromHexString('#2a9c61');
  marker.material = markerMaterial;
  markerMaterial.disableLighting = true;
  markerMaterial.backFaceCulling = false;
  const markerIcon = new Mesh('Pioneer green shuttle landing hologram', scene),
    iconData = new VertexData();
  const silhouette = [
    [0, 0.7],
    [0.18, 0],
    [0.6, -0.3],
    [0.2, -0.2],
    [0.16, -0.5],
    [-0.16, -0.5],
    [-0.18, 0],
    [-0.6, -0.3],
    [-0.2, -0.2],
  ];
  iconData.positions = silhouette.flatMap(([x, z]) => [x * 4, 0, -z * 4]);
  iconData.indices = [0, 1, 6, 1, 2, 3, 1, 3, 4, 1, 4, 5, 1, 5, 6, 6, 5, 8, 6, 8, 7];
  iconData.normals = [];
  VertexData.ComputeNormals(iconData.positions, iconData.indices, iconData.normals);
  iconData.applyToMesh(markerIcon);
  markerIcon.parent = marker;
  markerIcon.position.y = 0.08;
  markerIcon.material = markerMaterial;
  markerIcon.isPickable = false;
  markerIcon.metadata = { landingTarget: true, symbol: 'shuttle' };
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
    if (mesh !== hullCollider && mesh !== stairs.mesh && !mesh.metadata?.exhaust)
      registerObjectShadow(mesh, true);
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
  // The 9-unit hull is laid sideways from x − 4. Even the eighth displaced
  // crate fits inside 1.5 + 1.2 + sqrt(7) + hypot(0.55, 0.4) < 6.1 units.
  function wreckObstacles(origin = WorldManager.getSpatialOrigin()) {
    return wreckView.landingAnchors()?.map((anchor) => {
      const { x, z } = localPosition(anchor, origin);
      // Anonymous solids are never exempted by the selected pad's id.
      return { x, z, radius: 6.1 };
    });
  }
  function landing(at = foot()?.position) {
    const wrecks = wreckObstacles();
    if (!at || !wrecks) return null;
    const occupied = buildings.placedBuildings.map((b) => ({
      x: b.position.x,
      z: b.position.z,
      radius: BuildRegistry.getById(b.blueprintId)?.footprintRadius ?? 5,
    }));
    return findStarshipLanding(
      at,
      (x, z) => window.terrainManager?.sampleHeightAtEngine(x, z)?.y ?? null,
      [...occupied, ...wrecks],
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
  function saveLanding(target: Vector3, pose?: DurableShip['landingPose']) {
    const global = WorldManager.toGlobal(target);
    return state.saveAnchor({ x: global.x, y: global.y, z: global.z }, current, pose);
  }
  // Saved attitudes belong to their touchdown chart. During a short flight,
  // terrain hysteresis can retain raster even inside the nominal polar cap.
  // Legacy poses without that metadata retain their visible-chart convention.
  function parkedAttitude() {
    const pose = state.landingPose;
    if (!pose?.chart || !state.anchor) return pose;
    return {
      ...pose,
      yaw: pose.yaw + frameHeadingDelta(pose.chart, WorldManager.terrainChart, state.anchor),
    };
  }
  function park() {
    if (!state.anchor || (state.replacementPending && !state.landingPose)) {
      ship.root.setEnabled(false);
      return;
    }
    ship.root.setEnabled(true);
    parkedPadRevision = padSupportRevision();
    ship.root.position.copyFrom(position(state.anchor));
    const pose = parkedAttitude();
    ship.root.rotationQuaternion = pose ? flightAttitudeQuaternion(pose) : null;
    if (!pose) ship.root.rotation.setAll(0);
    selectedPadId = state.landingPose?.padId;
    const pad =
      selectedPadId &&
      buildings.placedBuildings.find(
        (b) => b.id === selectedPadId && b.blueprintId === 'landing_pad_01'
      );
    const padPosition = pad
      ? localPosition(
          worldPosition(pad, WorldManager.getSpatialOrigin()),
          WorldManager.getSpatialOrigin()
        )
      : null;
    const heading = ship.root.rotationQuaternion ? dorsalHeading(ship.root.rotationQuaternion) : 0;
    const fitsPad = padPosition && landingFeetOnPad(ship.root.position, padPosition, heading);
    selectedPadDeck = fitsPad ? padPosition.y + 0.3 : null;
    if (!fitsPad) selectedPadId = undefined;
    if (pad && padPosition && fitsPad)
      padReservations.acquire(
        { id: pad.id, ...padPosition, available: true },
        padOwner,
        Date.now()
      );
    const p = ship.root.position;
    selectedContact = assessLandingContacts({
      x: p.x,
      z: p.z,
      yaw: heading,
      height: (x, z) => flightHeight(x, z),
      ...(selectedPadDeck !== null ? { deckY: selectedPadDeck } : {}),
    });
    ship.setLandingContacts(selectedContact.legs.length === 3 ? selectedContact : null);
    stairs.conformGround((x, z) => flightHeight(x, z));
    ship.setLanding(1);
    ship.setHatch(1);
    stairs.setDeployed(true);
    thrust(0);
  }
  function setAutonomous(value: boolean) {
    autonomous = value;
    if (current()) state.autonomousFlight = value;
  }
  function newEnvironment(at = ship.root.position): FlightEnvironment {
    const planet = structuredClone(DEFAULT_FLIGHT_PROFILE.planet),
      k = flightMetresPerSceneUnit(planet);
    return {
      planet,
      vehicle: structuredClone(DEFAULT_FLIGHT_PROFILE.vehicle),
      metresPerSceneUnit: k,
      anchor: { x: at.x * k, y: at.y * k, z: at.z * k },
      frameRadius: planet.radius + at.y * k,
    };
  }
  function environment(): FlightEnvironment {
    return state.flightEnvironment ?? newEnvironment();
  }
  // A remote autonomous survey owns a private sampler. Its offsets must never
  // be passed to the robot's visible terrain or committed to WorldManager.
  function supportOrigin() {
    if (!autonomousTerrain) return WorldManager.getSpatialOrigin();
    const { address, chart } = autonomousTerrain;
    return { x: address.x, z: address.z, chart };
  }
  function flightHeight(x: number, z: number): number | null {
    if (autonomousTerrain) return autonomousTerrain.heightAtOffset(x, z);
    return window.terrainManager?.sampleHeightAtEngine(x, z)?.y ?? null;
  }
  function surfaceAt(f: RocketFlightState, e: FlightEnvironment) {
    const frame = nativeFlightFrame(f.position, e, state.flightGeographicAnchor!, supportOrigin());
    const { point } = frame;
    const floor =
      frame.patchDistance < SURFACE.fineRadiusScene ? flightHeight(point.x, point.z) : null;
    return { frame, floor, height: floor ?? planetScene.coarseHeightAt(frame.address) };
  }
  function launchAttitude() {
    const site = WorldManager.toGlobal(ship.root.position);
    const theta = frameHeadingDelta('raster', WorldManager.terrainChart, site);
    const pose = parkedAttitude();
    return {
      yaw: (pose?.yaw ?? ship.root.rotation.y) - theta,
      pitch: pose?.pitch ?? 0,
      roll: pose?.roll ?? 0,
    };
  }
  function landingPose(f: RocketFlightState) {
    // Persist the heading in the landing site's chart. The walking robot
    // can be on another chart when an uncrewed landing is saved.
    const origin = supportOrigin();
    const frame = nativeFlightFrame(f.position, environment(), state.flightGeographicAnchor!, origin);
    const { pitch, yaw, roll } = reframeFlightAttitude(f, frame.toNative);
    return { pitch, yaw, roll, chart: origin.chart };
  }
  function actualPadSupport(p: { x: number; z: number }, yaw: number) {
    const pad =
      selectedPadId &&
      buildings.placedBuildings.find(
        (b) => b.id === selectedPadId && b.blueprintId === 'landing_pad_01'
      );
    const at = pad
      ? localPosition(worldPosition(pad, WorldManager.getSpatialOrigin()), supportOrigin())
      : null;
    return pad &&
      at &&
      landingFeetOnPad(p, at, yaw) &&
      selectedPadDeck !== null &&
      Math.abs(at.y + 0.3 - selectedPadDeck) < 0.01
      ? pad
      : null;
  }
  function padSupportRevision() {
    const id = state.landingPose?.padId;
    const pad = id && buildings.placedBuildings.find((b) => b.id === id);
    const p = pad ? worldPosition(pad, WorldManager.getSpatialOrigin()) : null;
    const origin = WorldManager.getSpatialOrigin();
    return `${id ?? ''}:${p?.x}:${p?.y}:${p?.z}:${origin.x}:${origin.z}:${origin.chart}`;
  }
  function waterMeshes() {
    return scene.meshes.filter((m) =>
      /water.*(?:surface|pool)|(?:surface|pool).*water|_pool$/i.test(m.name)
    );
  }
  function waterAt(
    x: number,
    z: number,
    y: number,
    origin = WorldManager.getSpatialOrigin(),
    water = waterMeshes()
  ) {
    if (!water.length) return false;
    const p = localPosition(
      worldPosition({ position: { x, y, z } }, origin),
      WorldManager.getSpatialOrigin()
    );
    return water.some((m) => {
      if (!m.isEnabled() || !m.isVisible) return false;
      const b = m.getBoundingInfo().boundingBox;
      return (
        p.x >= b.minimumWorld.x &&
        p.x <= b.maximumWorld.x &&
        p.z >= b.minimumWorld.z &&
        p.z <= b.maximumWorld.z &&
        b.maximumWorld.y > y
      );
    });
  }
  // Per-frame pylon contacts need bearing support only. Project wrecks once
  // per landing survey, never for each physics step.
  function landingSupport(origin = WorldManager.getSpatialOrigin()) {
    return (p: { x: number; y: number; z: number }, radius: number, depth: number) => {
      const base = projectTerrain(origin, origin.chart),
        x = base.x + p.x,
        z = base.z + p.z;
      return !intersectsExcavationSupport(
        production.data.excavation,
        [
          {
            x: origin.chart === 'raster' ? ((x % 18432) + 18432) % 18432 : x,
            z,
            radius,
            top: p.y,
            bottom: p.y - depth,
          },
        ],
        origin.chart
      );
    };
  }
  function landingRequest(
    point: MapPoint,
    height: (x: number, z: number) => number | null,
    origin = WorldManager.getSpatialOrigin()
  ) {
    const colony = useColonyStore();
    const wrecks = wreckObstacles(origin);
    if (!wrecks) return null;
    // One survey includes many stair and foot probes. Reuse the candidate
    // list within it while still reading live visibility and world bounds.
    const water = waterMeshes();
    const sites = buildings.placedBuildings.map((b) => ({
      b,
      p: localPosition(worldPosition(b, WorldManager.getSpatialOrigin()), origin),
    }));
    return {
      waypoint: localPosition({ x: point.x, z: point.z, y: 0 }, origin),
      height,
      obstacles: [
        ...sites.map(({ b, p }) => ({
          id: b.id,
          x: p.x,
          z: p.z,
          radius: BuildRegistry.getById(b.blueprintId)?.footprintRadius ?? 5,
        })),
        ...wrecks,
      ],
      pads: sites
        .filter(({ b }) => b.blueprintId === 'landing_pad_01')
        .map(({ b, p }) => ({
          id: b.id,
          x: p.x,
          y: p.y + 0.3,
          z: p.z,
          yaw: rotationYaw(b.rotation),
          available: !landingPadOccupied({
            flight: colony.data.flights[b.id],
            trade: production.data.trades?.[b.id],
            incoming:
              (colony.data.aidState === 'reserved' && colony.data.aidPadId === b.id) ||
              Object.values(production.data.trades ?? {}).some(
                (order) =>
                  order.shipment?.padId === b.id &&
                  (!!order.escrow || order.phase === 'flying' || order.phase === 'landed')
              ),
          }),
        })),
      reservations: padReservations,
      owner: padOwner,
      now: Date.now(),
      submerged: (x: number, z: number, y: number) => waterAt(x, z, y, origin, water),
      support: landingSupport(origin),
    };
  }
  async function surveySite(point: MapPoint, signal?: AbortSignal) {
    const manager = window.terrainManager;
    if (!manager) throw Error('Landing terrain is not available yet.');
    const local = WorldManager.toEngine(new Vector3(point.x, 0, point.z));
    if (manager.sampleHeightAtEngine(local.x, local.z)) {
      const request = landingRequest(point, (x, z) => manager.sampleHeightAtEngine(x, z)?.y ?? null);
      if (!request) throw Error(PIONEER_WRECK_LOAD_ERROR);
      const candidate = resolveLandingSite(request).selected;
      return (
        candidate && {
          candidate,
          point: WorldManager.toGlobal(
            new Vector3(candidate.position.x, candidate.position.y, candidate.position.z)
          ),
        }
      );
    }
    const region = await preparePioneerFlightTerrain(manager, point, {
      signal,
      timeoutMs: SURFACE.terrainTimeoutMs,
    });
    try {
      if (signal?.aborted) return null;
      const request = landingRequest(point, (x, z) => region.heightAtOffset(x, z), {
        x: point.x,
        z: point.z,
        chart: region.chart,
      });
      if (!request) throw Error(PIONEER_WRECK_LOAD_ERROR);
      const candidate = resolveLandingSite(request).selected;
      if (!candidate) return null;
      const base = projectTerrain(point, region.chart),
        global = unprojectTerrain(
          { x: base.x + candidate.position.x, z: base.z + candidate.position.z },
          region.chart
        );
      return { candidate, point: new Vector3(global.x, candidate.position.y, global.z) };
    } finally {
      region.dispose();
    }
  }
  function landingInfo(candidate: LandingCandidate, point: StarshipAnchor) {
    return {
      landingTarget: { x: point.x, y: point.y, z: point.z },
      landingTargetKind: candidate.padId ? 'pad' : 'terrain',
      landingTargetSlope: candidate.contacts.slopeDegrees,
      landingTargetStatus: candidate.padId ? 'Free landing pad' : 'Supported ground',
    } as const;
  }
  function publishLanding(candidate: LandingCandidate, point: StarshipAnchor) {
    Object.assign(state, landingInfo(candidate, point));
  }
  function abortAutopilot(reason: string) {
    clearManeuver();
    surfaceAbort?.abort();
    surfaceBlocked = false;
    state.mode = 'manual';
    if (state.flight) state.flight.throttle = 0;
    autoTarget = null;
    state.status = 'Autopilot aborted · coasting';
    state.error = reason;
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
  /** Prepare native collision without moving an avatar or pausing physics.
   * Commit uses the CURRENT state, so an async load never rewinds a moving ship. */
  async function prepareSurface(point?: MapPoint): Promise<boolean> {
    if (surfaceLoading || !state.flight || !state.flightGeographicAnchor) return false;
    const controller = new AbortController();
    surfaceAbort = controller;
    surfaceLoading = true;
    nextSurfaceAttempt = state.flightElapsedSeconds + SURFACE.retrySeconds;
    const generation = landingGeneration;
    const e0 = environment(),
      address =
        point ??
        planetVectorToAddress(
          localPositionToPlanet(state.flight.position, e0),
          state.flightGeographicAnchor,
          e0.planet
        );
    try {
      const manager = window.terrainManager;
      if (!manager) return false;
      const region = await preparePioneerFlightTerrain(manager, address, {
        signal: controller.signal,
        timeoutMs: SURFACE.terrainTimeoutMs,
      });
      try {
        if (
          !current() ||
          controller.signal.aborted ||
          generation !== landingGeneration ||
          state.busy ||
          landingSave ||
          !state.flight ||
          !state.flightGeographicAnchor
        )
          return false;
        const f = state.flight,
          e = environment(),
          oldGeo = { ...state.flightGeographicAnchor };
        const actual = planetVectorToAddress(
          localPositionToPlanet(f.position, e),
          oldGeo,
          e.planet
        );
        const delta = localPosition({ ...actual, y: 0 }, { ...address, chart: region.chart });
        if (Math.hypot(delta.x, delta.z) > SURFACE.stagingRelevanceScene) return false;
        const ground = region.heightAtOffset(0, 0);
        if (ground === null) throw Error('Fine landing terrain is unavailable.');
        const sceneAnchor = autonomous
          ? WorldManager.toEngine(new Vector3(address.x, ground, address.z))
          : new Vector3(0, ground, 0);
        const frame = reframeFlight(f, e, oldGeo, address, sceneAnchor);
        const { state: reframed, environment: next, rotate } = frame;
        const dorsal = rotate({ x: Math.sin(targetYaw), y: 0, z: Math.cos(targetYaw) });
        // Synchronous commit: render sees terrain, buildings, vessel and camera together.
        if (autonomous) {
          autonomousTerrain?.dispose();
          autonomousTerrain = region;
        } else {
          const committed = region.commit();
          BuildingSpawnService.rebaseBuildings(committed.previousOrigin, committed.previousChart);
        }
        Object.assign(f, reframed);
        const spin = reframed.contactAngularVelocity;
        contactSpin.copyFromFloats(spin.x, spin.y, spin.z);
        targetYaw = Math.atan2(dorsal.x, dorsal.z);
        selectedContact = null;
        ship.setLandingContacts(null);
        state.flightEnvironment = next;
        state.flightGeographicAnchor = clampPoint(address);
        surfaceBlocked = false;
        if (activeRoute) {
          // Terrain moved the tangent origin during the same flight. Keep
          // elapsed time so an ongoing orbital entry stays on its schedule.
          activeRoute = reframeFlightRoute(activeRoute, frame);
          publishActiveRoute(activeRoute);
        }
        if (activeLanding) {
          const at = planetPositionToLocal(
            activeRoute?.landingTarget ?? geographicPlanetPoint(activeLanding, next, address),
            next
          );
          autoTarget = new Vector3(at.x, at.y, at.z);
        }
        drawFlight(f, next, 0);
        if (state.piloting)
          foot()?.position.copyFrom(ship.root.position.add(new Vector3(0, 2.8, 0)));
        return true;
      } finally {
        if (region !== autonomousTerrain) region.dispose();
      }
    } catch (error) {
      if (current() && !controller.signal.aborted) {
        state.error = error instanceof Error ? error.message : 'Surface support could not load.';
        state.landingTargetStatus = 'Terrain unavailable · flight continues';
      }
      return false;
    } finally {
      if (surfaceAbort === controller) {
        surfaceLoading = false;
        surfaceAbort = null;
      }
    }
  }
  function publishActiveRoute(plan: FlightRoutePlan | null) {
    state.activeRoutePlan = plan;
    state.activeRouteEnvironment = plan ? JSON.parse(JSON.stringify(environment())) : null;
    state.activeRouteGeographicAnchor =
      plan && state.flightGeographicAnchor ? { ...state.flightGeographicAnchor } : null;
  }
  function resetFlightClock() {
    chaseHeading = undefined;
    state.flightElapsedSeconds = 0;
    lastSnapshotSeconds = 0;
    nextSurfaceAttempt = 0;
    nextLandingValidation = 0;
    contactSettledSeconds = 0;
    contactDrillSeconds = 0;
    contactSpin.setAll(0);
  }
  function clearManeuver({ keepSurfaceLoad = false } = {}) {
    // Superseded surveys must not publish a late target. A route accepting
    // its own survey has already released the controller in surveyLanding.
    if (pendingAutopilot && surveyAbort) cancelRouteSurvey();
    if (!keepSurfaceLoad) landingGeneration++;
    activeRoute = null;
    publishActiveRoute(null);
    state.routeElapsedSeconds = 0;
    activeLanding = null;
    state.commandedLandingTarget = null;
    autoDescending = false;
    state.landingPhase = '';
    activeManeuver = null;
    state.maneuver = null;
    state.maneuverPhase = '';
  }
  function divertToAutoland(lowFuel = false) {
    if (
      state.mode !== 'autopilot' ||
      state.landingPhase === 'braking' ||
      state.landingPhase === 'loading'
    )
      return;
    const diverted = !!state.activeRoutePlan;
    // Reuse the pending terrain request. Its commit must not restore the old target.
    clearManeuver({ keepSurfaceLoad: true });
    autoTarget = null;
    state.landingTarget = null;
    state.landingTargetKind = null;
    state.landingTargetSlope = null;
    state.landingPhase = 'braking';
    state.maneuverPhase = 'Retrograde braking · landing reserve in use';
    state.error = lowFuel
      ? lowFuelDiversionWarning
      : diverted
        ? terrainDiversionWarning
        : loadingSupportWarning;
  }
  function beginDescent(candidate: LandingCandidate) {
    const origin = supportOrigin();
    const target = worldPosition({ position: candidate.position }, origin);
    const f = state.flight!,
      geo = state.flightGeographicAnchor!;
    // Descent guidance assumes +Y at the selected site. Change only the
    // physical basis on acceptance. Revalidation of this site is idempotent.
    if (Math.hypot(geo.x - target.x, geo.z - target.z) > 1e-7) {
      const next = reframeFlight(f, environment(), geo, target, position(target));
      Object.assign(f, next.state);
      const spin = next.state.contactAngularVelocity;
      contactSpin.copyFromFloats(spin.x, spin.y, spin.z);
      state.flightEnvironment = next.environment;
      state.flightGeographicAnchor = { x: target.x, z: target.z };
    }
    const physical = nativeToFlightPosition(
      candidate.position,
      environment(),
      state.flightGeographicAnchor!,
      origin
    );
    autoTarget = new Vector3(physical.x, physical.y, physical.z);
    selectedPadId = candidate.padId;
    selectedPadDeck = candidate.padId ? candidate.position.y - 0.16 : null;
    targetYaw = candidate.yaw - frameHeadingDelta('raster', origin.chart, target);
    selectedContact = candidate.contacts;
    activeLanding = target;
    autoDescending = true;
    activeRoute = null;
    publishLanding(candidate, target);
    state.commandedLandingTarget = { x: target.x, y: target.y, z: target.z };
    state.landingPhase = 'descent';
    state.maneuverPhase = 'Final approach · landing reserve in use';
    return true;
  }
  function resolveFinalApproach(): boolean {
    if (!state.flight) return false;
    const origin = supportOrigin(),
      geo = state.flightGeographicAnchor!;
    const here = nativeScenePosition(state.flight.position, environment(), geo, origin),
      wanted = activeLanding ?? worldPosition({ position: here }, origin);
    const request = landingRequest(wanted, flightHeight, origin);
    if (!request) {
      abortAutopilot(PIONEER_WRECK_LOAD_ERROR);
      return false;
    }
    let candidate = resolveLandingSite(request).selected;
    if (!candidate) {
      abortAutopilot(
        'Landing area unavailable. Flight controls remain active; steer to open ground and retry Autoland.'
      );
      return false;
    }
    const targetDistance = Math.hypot(candidate.position.x - here.x, candidate.position.z - here.z);
    if (targetDistance > SURFACE.diversionRouteDistanceScene) {
      const proposed = worldPosition({ position: candidate.position }, origin);
      const route = createFlightRoute(state.flight, environment(), {
        requestedWaypoint: state.activeRoutePlan?.requestedWaypoint ?? wanted,
        landingTarget: geographicPlanetPoint(proposed, environment(), geo),
      });
      if (!routeStartsInApproach(route)) {
        if (route.feasible) {
          activeRoute = route;
          publishActiveRoute(activeRoute);
          state.routeElapsedSeconds = 0;
          routeStartedSeconds = state.flightElapsedSeconds;
          activeLanding = proposed;
          state.landingPhase = '';
          autoDescending = false;
          publishLanding(candidate, proposed);
          state.commandedLandingTarget = { x: proposed.x, y: proposed.y, z: proposed.z };
          return false;
        }
        candidate = resolveLandingSite({
          ...request,
          waypoint: { x: here.x, z: here.z },
          padRadius: 0,
          searchRadius: SURFACE.emergencySearchRadiusScene,
        }).selected;
        if (!candidate) {
          abortAutopilot(
            'No reachable safe diversion remains. Manual emergency thrust is available.'
          );
          return false;
        }
      }
    }
    if (candidate.padId) {
      const padId = candidate.padId;
      const pad = request.pads.find((p) => p.id === padId);
      if (!pad || !padReservations.acquire(pad, padOwner, Date.now())) {
        abortAutopilot('Landing pad became occupied. Choose another landing area.');
        return false;
      }
    }
    return beginDescent(candidate);
  }
  function poweredLandingCommand(): RocketFlightInput {
    return landingDescentCommand(state.flight!, environment(), autoTarget!, targetYaw);
  }
  async function chooseBrakedLandingSite() {
    if (!current() || !state.flight || state.landingPhase === 'loading') return false;
    const generation = landingGeneration;
    state.landingPhase = 'loading';
    state.maneuverPhase = 'Surveying the braked landing site';
    const e = environment(),
      f = state.flight;
    const frame = nativeFlightFrame(f.position, e, state.flightGeographicAnchor!, supportOrigin());
    if (
      (surfaceBlocked || frame.patchDistance > SURFACE.stagingRelevanceScene) &&
      !(await prepareSurface())
    ) {
      if (current() && generation === landingGeneration && state.mode === 'autopilot') {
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
    const origin = supportOrigin();
    const here = nativeScenePosition(
        state.flight.position,
        environment(),
        state.flightGeographicAnchor!,
        origin
      ),
      point = worldPosition({ position: here }, origin);
    const request = landingRequest(point, flightHeight, origin);
    if (!request) {
      abortAutopilot(PIONEER_WRECK_LOAD_ERROR);
      return false;
    }
    const candidate = resolveLandingSite(request).selected;
    if (!candidate) {
      abortAutopilot(
        'No supported landing area nearby. Steer toward open ground and retry Autoland.'
      );
      return false;
    }
    if (candidate.padId) {
      const pad = request.pads.find((p) => p.id === candidate.padId);
      if (!pad || !padReservations.acquire(pad, padOwner, Date.now())) {
        abortAutopilot('Landing pad became occupied. Retry Autoland for another site.');
        return false;
      }
    }
    return beginDescent(candidate);
  }
  const coastWarning = 'Thrust unavailable. Coast to touchdown, then retry Full.';
  const lowFuelDiversionWarning =
    'Low fuel interrupted waypoint flight. Braking for a nearby landing site.';
  const terrainDiversionWarning =
    'Waypoint flight interrupted. Diverting to a nearby landing site after losing terrain support.';
  const loadingSupportWarning =
    'Landing support unavailable. Braking while terrain loads. Manual controls remain active.';
  const divertedLandingReceipt = 'Landed after a diversion. Check Atlas to replan.';
  const landingSaveWarning = 'Landing checkpoint could not be saved. Free storage and retry Exit.';
  const uncrewedSaveWarning =
    'Landing checkpoint failed. Free up storage, then select Retry landing save.';
  const landingRecoveryWarning =
    'Touchdown recovery needs loaded, clear ground beside the stairs. Wait for terrain, then retry Exit.';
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
          ship.crewAboard = state.piloting;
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
      const offset = new Vector3(dx, 0, dz).applyRotationQuaternion(
        flightAttitudeQuaternion(
          state.flight
            ? landingPose(state.flight)
            : (parkedAttitude() ?? { pitch: 0, yaw: 0, roll: 0 })
        )
      );
      const x = at.x + offset.x,
        z = at.z + offset.z;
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
    if (!current() || state.busy || impactUnconfirmed || state.replacementPending) return false;
    state.busy = true;
    const landingPoint = target ?? unconfirmedLanding;
    const at = landingPoint && WorldManager.toGlobal(landingPoint);
    try {
      if (reserving) await reserving;
      if (!current()) return false;
      if (!cost && !at && !state.airborne && !credit && !airborne) return true;
      const recovery =
        landingPoint && !airborne && !autonomous ? recoveryBesideStairs(landingPoint) : null;
      if (landingPoint && !airborne && !autonomous && !recovery) {
        state.error = landingRecoveryWarning;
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
          ship.crewAboard = state.piloting;
          if (at && !airborne && state.flight)
            ship.landingPose = {
              ...landingPose(state.flight),
              outcome: state.landingOutcome ?? 'impact',
              ...(selectedPadId ? { padId: selectedPadId } : {}),
            };
          ship.flightSnapshot = airborne ? snapshot() : null;
          if (ship.flightSnapshot) ship.flightSnapshot.state.fuel = ship.fuel;
          if (at) ship.anchor = { ...clampPoint(at), y: at.y };
        },
        current,
        () => {
          if (!at) return 'Ship state could not be saved. Free storage and try again.';
          return autonomous ? uncrewedSaveWarning : landingSaveWarning;
        },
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
      // Exit and a game checkpoint can retry the joint write without passing
      // through touchdown(). Only its confirmed ground commit ends recovery.
      if (!airborne) {
        unconfirmedLanding = undefined;
        state.landingCheckpointPending = false;
        if (landingPoint) {
          if (state.error === lowFuelDiversionWarning || state.error === terrainDiversionWarning)
            state.error = divertedLandingReceipt;
          else if (
            state.error === coastWarning ||
            state.error === loadingSupportWarning ||
            state.error === landingRecoveryWarning ||
            state.error === (autonomous ? uncrewedSaveWarning : landingSaveWarning)
          )
            state.error = '';
          state.status = state.fuel <= 0 ? 'Emergency touchdown' : 'Controlled touchdown';
          state.altitude = 0;
        }
      }
      thrustFailed = false;
      return true;
    } finally {
      if (current()) state.busy = false;
    }
  }
  function endAutonomousFlight() {
    autonomousTerrain?.dispose();
    autonomousTerrain = null;
    setAutonomous(false);
    state.flight = null;
    state.flightEnvironment = null;
    state.flightGeographicAnchor = null;
    planetScene.restore();
    if (state.watching && watchPrior) scene.activeCamera = watchPrior;
    if (state.watching) app.cinematicActive = watchPriorActive;
    state.watching = false;
    state.cameraAvailable = false;
    if (pilotCamera) setSkyObserver(pilotCamera);
    flightCamera?.dispose();
    flightCamera = null;
    pilotCamera = null;
    activeCamera = null;
    directedManager = null;
  }
  // A remote impact (or a reload near the previous landing) may only have a
  // private collision sampler. Crater edits require real, committed native
  // meshes. Rebase the actor with the buildings without saving a new position.
  async function loadImpactRegion(address: MapPoint) {
    const terrain = window.terrainManager;
    if (!terrain) throw Error('Crash terrain is unavailable.');
    const region = await preparePioneerFlightTerrain(terrain, address, {
      timeoutMs: SURFACE.terrainTimeoutMs,
    });
    try {
      if (!current()) throw Error('Crash recovery interrupted.');
      const actor = foot();
      const previous = actor && WorldManager.toGlobal(actor.position);
      const committed = region.commit();
      BuildingSpawnService.rebaseBuildings(committed.previousOrigin, committed.previousChart);
      if (actor && previous) actor.position.copyFrom(WorldManager.toEngine(previous));
    } finally {
      region.dispose();
    }
  }
  /** The terrain receipt prevents replaying a crash after an interrupted save. */
  async function finishCrashTerrain(): Promise<boolean> {
    const id = state.pendingCrash;
    if (!id || !playerId || !current()) return !id;
    const wasLoading = app.isWorldLoading;
    let restoreOrigin: MapPoint | undefined;
    try {
      const wrecks = await inventory.loadWrecks(playerId);
      const wreck = wrecks.wrecks.find((item) => item.id === id);
      if (!wreck) throw Error('Crash wreck record is unavailable.');
      if (!current()) return false;
      const at = new Vector3(wreck.anchor.x, wreck.anchor.y, wreck.anchor.z);
      let local = WorldManager.toEngine(at);
      if (!window.terrainManager?.sampleHeightAtEngine(local.x, local.z)) {
        const previous = WorldManager.getSpatialOrigin();
        app.setWorldLoading(true, 'Recovering impact site');
        await loadImpactRegion(wreck.anchor);
        restoreOrigin = previous;
        local = WorldManager.toEngine(at);
      }
      let displaced = false;
      await withSharedMutation(async (room) => {
        const proof = await client
          .database(terrainSchema, room)
          .get<string>('terrain-metadata', 'last-pioneer-crash');
        if (!current()) throw Error('Crash recovery interrupted.');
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
    } finally {
      if (restoreOrigin && current()) {
        try {
          await loadImpactRegion(restoreOrigin);
        } catch {
          if (current()) state.error = 'Previous terrain could not be restored. Reload to resume.';
        }
      }
      if (current()) app.setWorldLoading(wasLoading);
    }
  }
  async function crashAt(at: Vector3, speed: number): Promise<void> {
    if (!current() || !playerId || state.busy) return;
    // Fence the impact before waiting for thrust credit. A lost save reply must
    // not resume physics, reissue the crash or turn it into a landing refund.
    impactUnconfirmed = true;
    const crewAboard = state.piloting;
    const global = WorldManager.toGlobal(at);
    const anchor = { ...clampPoint(global), y: global.y };
    clearManeuver();
    state.mode = 'manual';
    autoTarget = null;
    surfaceAbort?.abort();
    thrust(0);
    state.busy = true;
    state.status = 'Impact · recording wreck';
    try {
      if (reserving) await reserving;
      if (!current()) return;
      const id = `pioneer-crash-${crypto.randomUUID()}`;
      const result = await inventory.crashToWreck(
        playerId,
        { id, anchor, speed },
        state.revision,
        (saved) => {
          saved.anchor = anchor;
          saved.airborne = false;
          saved.crewAboard = false;
          saved.landingPose = null;
          saved.flightSnapshot = null;
          saved.refuelPending = null;
          saved.arrivalSeen = false;
          saved.replacementPending = true;
          saved.pendingCrash = id;
          saved.fuel = INITIAL_SHIP_PROPELLANT_FRACTION;
        },
        crewAboard
      );
      if (!current()) return;
      if (!result.success || !result.ship)
        throw Error(result.message || 'Crash could not be saved.');
      Object.assign(state, result.ship);
      impactUnconfirmed = false;
      credit = 0;
      selectedPadId = undefined;
      selectedPadDeck = null;
      selectedContact = null;
      padReservations.release(padOwner);
      ship.setLandingContacts(null);
      stairs.setDeployed(false);
      if (autonomous) endAutonomousFlight();
      else endPilot(false);
      state.landed = true;
      state.nearby = false;
      ship.root.setEnabled(false);
      await wreckView.refresh().catch(() => {
        if (current()) state.error = PIONEER_WRECK_LOAD_ERROR;
      });
      if (!current() || !(await finishCrashTerrain())) return;
      const { startArrivalSequence } = await import('./ArrivalSequence');
      if (!current()) return;
      state.busy = false;
      await startArrivalSequence(scene, handle, true);
    } catch (error) {
      if (current())
        state.error = `${error instanceof Error ? error.message : 'Crash save failed.'} Reload to retry.`;
    } finally {
      if (current()) state.busy = false;
    }
  }
  function touchdown(at: Vector3): Promise<boolean> {
    if (landingSave) return landingSave;
    state.landingCheckpointPending = true;
    unconfirmedLanding = at;
    landingSave = settleFlight(0, at)
      .then((ok) => {
        if (current()) {
          state.landed = true;
          if (ok && autonomous) endAutonomousFlight();
        }
        return ok;
      })
      .finally(() => {
        landingSave = undefined;
      });
    return landingSave;
  }
  function drawMarker(view?: {
    frame: ReturnType<typeof nativeFlightFrame>;
    weight: number;
    e: FlightEnvironment;
  }) {
    const target =
      state.mode === 'autopilot'
        ? (state.commandedLandingTarget ?? state.landingTarget)
        : state.landingTarget;
    marker.setEnabled(!!target);
    if (!target) return;
    const lift = 0.45 + Math.sin(state.flightElapsedSeconds * 2) * 0.06;
    if (view) {
      const pose = flightSceneMarker(
        target,
        view.e,
        state.flightGeographicAnchor!,
        view.frame,
        view.weight,
        lift
      );
      marker.position.copyFrom(pose.position);
      marker.rotationQuaternion ??= Quaternion.Identity();
      Quaternion.FromUnitVectorsToRef(
        Vector3.UpReadOnly,
        pose.up,
        marker.rotationQuaternion,
        1e-12
      );
    } else {
      marker.rotationQuaternion = null;
      marker.position.copyFrom(position(target));
      marker.position.y += lift;
    }
  }
  function drawFlight(f: RocketFlightState, e: FlightEnvironment, dt: number) {
    // Visible coordinates always belong to the robot's current chart, even
    // when contacts are being sampled against an uncommitted remote region.
    const geo = state.flightGeographicAnchor!;
    const frame = nativeFlightFrame(f.position, e, geo);
    const observing = state.piloting || state.watching;
    const ground =
      planetScene.coarseHeightAt(frame.address) ?? (e.anchor?.y ?? 0) / flightMetresPerSceneUnit(e);
    // A staged collision sampler has no visible meshes. Watch must retain the
    // curved surface until the robot's live terrain actually covers the ship.
    const globeOnly =
      autonomous &&
      state.watching &&
      !window.terrainManager?.sampleHeightAtEngine(frame.point.x, frame.point.z);
    const weight = globeOnly ? 0 : observing ? flightNativeWeight(frame, ground) : 1;
    const pose = flightScenePose(f, e, frame, weight, chaseHeading);
    chaseHeading = pose.heading;
    ship.root.position.copyFrom(pose.position);
    ship.root.rotationQuaternion = pose.rotation;
    ship.root.setEnabled(true);
    drawMarker(observing ? { frame, weight, e } : undefined);
    flightCamera?.update(pose.position, pose.heading, dt, pose);
    if (pilotCamera && observing) {
      if (scene.activeCamera === pilotCamera)
        setSkyObserver(pilotCamera, {
          address: frame.address,
          origin: geo,
          chart: frame.chart,
          sceneToSky: pose.sceneToSky,
        });
      planetScene.update(f, e, pilotCamera, geo, globeOnly);
    }
  }
  const sync = scene.onBeforeRenderObservable.add(() => {
    if (!current() || impactUnconfirmed) return;
    if (state.replacementPending && !flying) {
      marker.setEnabled(false);
      ship.root.setEnabled(false);
      state.nearby = false;
      return;
    }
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
    if (selectedPadId && state.landed && Date.now() >= nextPadLease) {
      nextPadLease = Date.now() + SURFACE.padLeaseRenewMs;
      const pad = buildings.placedBuildings.find((b) => b.id === selectedPadId);
      if (pad)
        padReservations.acquire(
          { id: pad.id, ...pad.position, available: true },
          padOwner,
          Date.now()
        );
    }
    state.nearby = !!(
      player &&
      state.anchor &&
      Vector3.Distance(player.position, position(state.anchor)) < 17
    );
    if (!walkingBlocked() && player && state.anchor) {
      const local = worldToShip(player.position),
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
    const simulating =
      (state.piloting || autonomous) && !state.busy && !landingSave && !unconfirmedLanding;
    if (!state.flight || !simulating) {
      if (state.flight && (state.piloting || state.watching))
        drawFlight(state.flight, environment(), 0);
      else drawMarker();
    }
    if ((state.piloting || autonomous) && state.flight) {
      if (state.busy || landingSave || unconfirmedLanding) return;
      if (
        state.mode === 'autopilot' &&
        state.landingPhase === 'braking' &&
        !surfaceLoading &&
        landingBraked(state.flight, environment())
      ) {
        drawFlight(state.flight, environment(), 0);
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
      if (
        state.mode === 'autopilot' &&
        state.landingPhase === 'descent' &&
        activeLanding &&
        state.flightElapsedSeconds >= nextLandingValidation
      ) {
        nextLandingValidation = state.flightElapsedSeconds + SURFACE.finalValidationSeconds;
        resolveFinalApproach();
      }
      if (state.mode === 'autopilot' && autoTarget && !activeRoute) {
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
      if (state.mode === 'autopilot' && activeRoute) {
        state.routeElapsedSeconds = state.flightElapsedSeconds - routeStartedSeconds;
        const guidance = flightRouteGuidance(
          state.flight,
          environment(),
          activeRoute,
          state.routeElapsedSeconds
        );
        state.maneuverPhase = `${flightRoutePhaseLabel(guidance.phase, activeRoute)} · ${(guidance.groundDistance / 1000).toFixed(1)} km to landing`;
        command = guidance.command;
        if (guidance.abortReason) {
          const e = environment(),
            { height } = surfaceAt(state.flight, e);
          if (
            !state.landed &&
            height !== null &&
            canBrakeForRouteReserve(state.flight, e, guidance, flightTerrainRadius(e, height))
          ) {
            // The braking branch below commands thrust on this very step.
            divertToAutoland(true);
          } else {
            abortAutopilot(
              'Flight plan no longer has sufficient reserve. Use Autoland for the nearest safe area or take manual control.'
            );
            command = { sas: true, throttle: 0 };
          }
        } else if (guidance.phase === 'approach') {
          const { frame, floor } = surfaceAt(state.flight, environment());
          const support = assessLandingContacts({
            x: frame.point.x,
            z: frame.point.z,
            height: flightHeight,
            yaw: dorsalHeading(flightAttitudeQuaternion(state.flight), frame),
          });
          if (floor === null || support.reason === 'unloaded') {
            state.landingTargetStatus = 'Landing feet awaiting fine terrain';
            divertToAutoland();
            command = landingBrakeCommand(state.flight, environment());
          } else if (resolveFinalApproach()) command = poweredLandingCommand();
          else command = { sas: true, throttle: 0 };
        }
      }
      if (
        state.mode === 'autopilot' &&
        (state.landingPhase === 'braking' || state.landingPhase === 'loading')
      ) {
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
            ? 'Ascent'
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
        { frame, floor, height } = surfaceAt(f, e);
      const { radial, point: p, patchDistance } = frame;
      const surfaceRadius =
        height === null
          ? flightTerrainRadius(e, (e.anchor?.y ?? 0) / flightMetresPerSceneUnit(e))
          : flightTerrainRadius(e, height);
      const clearance = length(radial) - surfaceRadius;
      state.altitude = Math.max(0, clearance);
      if (
        !state.landed &&
        clearance < SURFACE.prepareClearanceMetres &&
        patchDistance > SURFACE.rebaseDistanceScene &&
        !surfaceLoading &&
        state.flightElapsedSeconds >= nextSurfaceAttempt
      )
        void prepareSurface();
      // Unknown fine terrain is a recoverable flight condition, never a stopped loop.
      const nearSurface = clearance < SURFACE.missingSupportWarningMetres;
      surfaceBlocked = floor === null && nearSurface;
      if (surfaceBlocked) {
        state.landingTargetStatus = 'Fine support loading · flight continues';
        if (!surfaceLoading && state.flightElapsedSeconds >= nextSurfaceAttempt)
          void prepareSurface();
        divertToAutoland();
      }
      const up = unit(radial);
      const holdAbove = (radius: number) => {
        f.position = planetPositionToLocal(scale(up, radius), e);
        f.velocity = add(f.velocity, scale(up, -Math.min(0, dot(f.velocity, up))));
      };
      if (floor === null && clearance < 0) {
        holdAbove(surfaceRadius);
        if (state.mode === 'autopilot')
          abortAutopilot(
            'Coarse surface contact. Fine support is loading; steer or retry Autoland.'
          );
      }
      const heading =
        floor === null
          ? 0
          : dorsalHeading(flightAttitudeQuaternion(f), frame);
      const contacts =
        floor === null
          ? null
          : assessLandingContacts({
              x: p.x,
              z: p.z,
              yaw: heading,
              height: flightHeight,
              support: landingSupport(supportOrigin()),
              ...(actualPadSupport(p, heading) && selectedPadDeck !== null
                ? { deckY: selectedPadDeck }
                : {}),
            });
      const drillProgress = Math.min(1, contactDrillSeconds / SURFACE.drillSeconds);
      const bearingContacts = contacts
        ? {
            ...contacts,
            legs: contacts.legs.map((leg) => ({ ...leg, embed: leg.embed * drillProgress })),
          }
        : null;
      const contact = bearingContacts
        ? applyNativeFlightContact(f, e, frame, bearingContacts, {
            dt,
            spin: contactSpin,
            anchored: contactSettledSeconds > 0.25,
          })
        : null;
      if (contacts && contact?.complete && contact.touching) {
        if (state.contactSpeed === null) state.contactSpeed = length(f.velocity);
        if (
          contact.impact ||
          !contact.response?.stable ||
          state.contactSpeed > PIONEER_LANDING.controlledContactSpeed
        )
          state.landingOutcome = 'impact';
        else state.landingOutcome ??= 'controlled';
        if (!state.landed && state.landingOutcome === 'impact') {
          // The contact solver works in physical metres. Wreck anchors and the
          // crater sampler use the actual native contact, never the waypoint.
          const at = position({
            x: frame.address.x,
            y: floor ?? contacts.position.y,
            z: frame.address.z,
          });
          void crashAt(at, state.contactSpeed);
          return;
        }
        Object.assign(f, contact.state);
        contactSpin.copyFromFloats(contact.spin.x, contact.spin.y, contact.spin.z);
        selectedContact = contacts;
        contactDrillSeconds += dt;
        ship.setLandingContacts(contacts, drillProgress);
        contactSettledSeconds = contact.settled ? contactSettledSeconds + dt : 0;
        if (!state.landed && contactSettledSeconds > SURFACE.settledSeconds) {
          if (!actualPadSupport(p, heading)) {
            selectedPadId = undefined;
            selectedPadDeck = null;
          }
          f.throttle = 0;
          const landed = nativeScenePosition(f.position, e, state.flightGeographicAnchor!);
          touchdown(new Vector3(landed.x, landed.y, landed.z));
          clearManeuver();
          state.mode = 'manual';
          autoTarget = null;
        }
      } else {
        // A foot probe can miss a chunk boundary kilometres below an orbital coast.
        if (nearSurface && contacts && !contact?.complete) {
          surfaceBlocked = true;
          state.landingTargetStatus = 'Landing feet awaiting fine terrain';
          if (floor !== null && p.y < floor + 0.16 && dot(f.velocity, up) < 0)
            holdAbove(flightTerrainRadius(e, floor + 0.16));
          if (!surfaceLoading && state.flightElapsedSeconds >= nextSurfaceAttempt)
            void prepareSurface();
          divertToAutoland();
        }
        contactSettledSeconds = 0;
        contactDrillSeconds = 0;
        if (state.landed) {
          if (state.error === divertedLandingReceipt) state.error = '';
          state.contactSpeed = null;
          state.landingOutcome = null;
          selectedContact = null;
          selectedPadId = undefined;
          selectedPadDeck = null;
          padReservations.release(padOwner);
          ship.setLandingContacts(null);
        }
        state.landed = false;
        state.status =
          state.fuel <= 0
            ? 'Ballistic · fuel empty'
            : state.mode === 'autopilot'
              ? state.maneuverPhase || 'Powered approach'
              : 'Manual flight';
      }
      if (!contact?.touching && contactSpin.length() > 1e-7) {
        contactSpin.scaleInPlace(Math.exp(-(command.sas ? 5 : 0.12) * dt));
        const q = Quaternion.RotationAxis(contactSpin.normalizeToNew(), contactSpin.length() * dt);
        Object.assign(
          f,
          reframeFlightAttitude(f, (v) => new Vector3(v.x, v.y, v.z).applyRotationQuaternion(q))
        );
      }
      f.contactAngularVelocity = { x: contactSpin.x, y: contactSpin.y, z: contactSpin.z };
      drawFlight(f, e, dt);
      const deployTarget = state.landed
        ? 1
        : dot(f.velocity, up) < 0 || state.landingPhase === 'descent'
          ? Math.min(
              1,
              Math.max(
                0,
                (SURFACE.gearDeployClearanceMetres - clearance) /
                  (SURFACE.gearDeployClearanceMetres - SURFACE.gearFullClearanceMetres)
              )
            )
          : 0;
      gearDeployment += Math.max(
        -dt * SURFACE.gearSlewPerSecond,
        Math.min(dt * SURFACE.gearSlewPerSecond, deployTarget - gearDeployment)
      );
      ship.setLanding(gearDeployment);
      ship.setHatch(state.landed ? 1 : 0);
      thrust(burned > 0 ? f.throttle : 0);
      if (player && !autonomous) {
        player.position.copyFrom(
          ship.root.position.add(state.landed ? new Vector3(0, 2.99, 1.1) : new Vector3(0, 2.8, 0))
        );
        if (patchDistance < 180 && clearance < 1200)
          window.terrainManager?.updateChunks(player.position, { fixedTangentFrame: true });
      }
      stairs.setDeployed(state.landed);
      flightCamera?.setEnabled(!app.mapOpen && (state.piloting || state.watching));
      if (!state.landed && !reserving && state.flightElapsedSeconds - lastSnapshotSeconds >= 5) {
        lastSnapshotSeconds = state.flightElapsedSeconds;
        periodicSave = settleFlight(0, undefined, true).finally(() => {
          periodicSave = undefined;
        });
      }
      return;
    }
    if (flying || !state.anchor) return;
    if (parkedPadRevision !== padSupportRevision()) park();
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
    if (!state.disembarking) state.error = '';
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
    ship.root.rotationQuaternion = null;
    ship.root.rotation.y = parkedAttitude()?.yaw ?? ship.root.rotation.y;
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
  function shipToWorld(p: Vector3) {
    ship.root.computeWorldMatrix(true);
    return Vector3.TransformCoordinates(p, ship.root.getWorldMatrix());
  }
  function worldToShip(p: Vector3) {
    ship.root.computeWorldMatrix(true);
    return Vector3.TransformCoordinates(p, ship.root.getWorldMatrix().clone().invert());
  }
  function walkGround() {
    const localHeight = (z: number) => {
      const p = shipToWorld(new Vector3(0, 0, z));
      const y = window.terrainManager?.sampleHeightAtEngine(p.x, p.z)?.y;
      return y === undefined ? 0 : worldToShip(new Vector3(p.x, y, p.z)).y;
    };
    return { end: localHeight(6.8), exit: localHeight(9) };
  }
  function walkingBlocked() {
    return (
      !current() ||
      state.busy ||
      state.replacementPending ||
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
      path = boardingPath(worldToShip(player.position), g.end, g.exit, inbound);
    if (!inbound) player.position.copyFrom(shipToWorld(path[0]));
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
      const from = shipToWorld(path[i - 1]),
        to = shipToWorld(path[i]),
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
    if (pilotCamera) setSkyObserver(pilotCamera);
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
        'KeyR',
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
    if (code === 'KeyT') void handle.setAutopilot(!state.autopilotRequested);
    if (code === 'KeyR') handle.setSas(!state.sas);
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
  const navigation = useNavigationStore();
  let confirmedWaypoint = navigation.waypoint;
  let rejectedRoute: { point: MapPoint | null; message: string } | undefined;
  function rejectRoute(point: MapPoint | null, message: string) {
    rejectedRoute = { point, message };
    state.error = message;
    return false;
  }
  const onWaypoint = watch(
    [() => navigation.waypoint, () => navigation.pending.waypoint],
    ([point, saving]) => {
      if (saving || navigation.errors.waypoint) return;
      if (point?.x === confirmedWaypoint?.x && point?.z === confirmedWaypoint?.z) return;
      confirmedWaypoint = point && { ...point };
      if (point && Number.isFinite(point.x) && Number.isFinite(point.z) && current()) {
        if (
          rejectedRoute &&
          (point.x !== rejectedRoute.point?.x || point.z !== rejectedRoute.point?.z)
        ) {
          if (state.error === rejectedRoute.message) state.error = '';
          rejectedRoute = undefined;
        }
        if (
          state.piloting &&
          state.mode === 'autopilot' &&
          state.activeRoutePlan &&
          !state.maneuver &&
          !state.landingPhase
        )
          void handle.setAutopilot(true, point);
        else void handle.previewLanding(point);
      }
    },
    { flush: 'post' }
  );
  window.addEventListener('blur', resetFlightInput);
  window.addEventListener('keydown', flightKey, true);
  window.addEventListener('keyup', flightKey, true);

  function cancelRouteSurvey() {
    pendingAutopilot = undefined;
    state.routeCommandPending = null;
    previewGeneration++;
    surveyAbort?.abort();
  }
  // Cancel only this wait. Neither the shared globe overview nor a commanded
  // flight belongs to the map that just closed.
  async function waitForSurvey(task: Promise<unknown>, signal: AbortSignal) {
    let cancel!: () => void;
    const canceled = new Promise<void>((resolve) => {
      cancel = () => resolve();
      if (signal.aborted) cancel();
      else signal.addEventListener('abort', cancel, { once: true });
    });
    try {
      await Promise.race([task, canceled]);
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  }
  async function buildLandingPreview(
    point: MapPoint,
    signal: AbortSignal
  ): Promise<LandingPreview | null> {
    if (signal.aborted || !current() || ![point.x, point.z].every(Number.isFinite)) return null;
    await waitForSurvey(planetScene.prepareOverview(), signal);
    if (signal.aborted || !current()) return null;
    const resolved = await surveySite(point, signal);
    if (signal.aborted || !current()) return null;
    if (!resolved) throw Error('No supported landing area nearby. Choose another waypoint.');
    const e = environment(),
      source = state.flight ?? {
        position: flightPositionFromScene(ship.root.position, e),
        velocity: { x: 0, y: 0, z: 0 },
        ...launchAttitude(),
        fuel: state.fuel,
        throttle: 0,
      };
    const geo =
      state.flightGeographicAnchor ?? clampPoint(WorldManager.toGlobal(ship.root.position));
    const routePlan = createFlightRoute(source, e, {
      requestedWaypoint: clampPoint(point),
      landingTarget: geographicPlanetPoint(resolved.point, e, geo),
    });
    for (const sample of routePlan.prediction) {
      const r = localPositionToPlanet(sample.position, e),
        address = planetVectorToAddress(r, geo, e.planet),
        ground = planetScene.coarseHeightAt(address);
      if (ground !== null && length(r) < flightTerrainRadius(e, ground) - 1) {
        routePlan.feasible = false;
        routePlan.abortReason = 'surface-intersection';
        break;
      }
    }
    return {
      ...landingInfo(resolved.candidate, resolved.point),
      routePlan,
      routeGeographicAnchor: { ...geo },
      routeEnvironment: JSON.parse(JSON.stringify(e)),
    };
  }
  async function surveyLanding(point: MapPoint) {
    if (!current() || ![point.x, point.z].every(Number.isFinite)) return false;
    const generation = ++previewGeneration;
    surveyAbort?.abort();
    const controller = new AbortController();
    surveyAbort = controller;
    state.landingTargetStatus = 'Surveying safe landing ground…';
    try {
      const result = await buildLandingPreview(point, controller.signal);
      if (!result || !current() || generation !== previewGeneration) return false;
      Object.assign(state, result);
      return true;
    } catch (error) {
      if (current() && generation === previewGeneration) {
        state.landingTarget = null;
        state.routePlan = null;
        state.landingTargetStatus =
          error instanceof Error
            ? error.message
            : 'Landing survey failed. Choose another waypoint.';
      }
      return false;
    } finally {
      if (surveyAbort === controller) surveyAbort = null;
    }
  }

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
    async previewLandingDraft(point, signal) {
      // Browsing owns only the caller's signal. Prioritize the commanded
      // flight when both need remote terrain at the same time.
      try {
        while (pendingAutopilot && current() && !signal.aborted)
          await waitForSurvey(pendingAutopilot.promise, signal);
        return await buildLandingPreview(point, signal);
      } catch (error) {
        if (signal.aborted || !current()) return null;
        throw error;
      }
    },
    async previewLanding(point) {
      // A saved pin can refresh the world marker and HUD quote. A later pin,
      // cancellation or new flight invalidates an earlier queued refresh.
      const request = ++previewRequest;
      if (pendingAutopilot) {
        const generation = previewGeneration;
        await pendingAutopilot.promise;
        if (request !== previewRequest || generation !== previewGeneration) return false;
      }
      return surveyLanding(point);
    },
    quote(point) {
      if (unconfirmedLanding) return 0;
      if (!point && autonomous) {
        if (!activeRoute || !state.flight) return 2;
        const remaining = flightRouteGuidance(
          state.flight,
          environment(),
          activeRoute,
          state.flightElapsedSeconds - routeStartedSeconds
        );
        return remaining.abortReason
          ? 2
          : remaining.remainingFuel +
              remaining.reservedLandingFuel +
              activeRoute.options.fuelUncertainty;
      }
      const destination = point ?? WorldManager.toGlobal(foot()?.position ?? Vector3.Zero());
      let plan = state.routePlan;
      if (!point) {
        const request = landingRequest(destination, flightHeight);
        if (!request) return 2;
        const candidate = resolveLandingSite(request).selected;
        if (!candidate) return 2;
        const target = WorldManager.toGlobal(
          new Vector3(candidate.position.x, candidate.position.y, candidate.position.z)
        );
        const e = environment(),
          geo =
            state.flightGeographicAnchor ?? clampPoint(WorldManager.toGlobal(ship.root.position));
        const source = state.flight ?? {
          position: flightPositionFromScene(ship.root.position, e),
          velocity: { x: 0, y: 0, z: 0 },
          ...launchAttitude(),
          fuel: state.fuel,
          throttle: 0,
        };
        plan = createFlightRoute(source, e, {
          requestedWaypoint: clampPoint(destination),
          landingTarget: geographicPlanetPoint(target, e, geo),
        });
      }
      if (
        plan &&
        Math.abs(plan.requestedWaypoint.x - destination.x) < 0.01 &&
        Math.abs(plan.requestedWaypoint.z - destination.z) < 0.01
      )
        return plan.feasible
          ? plan.fuelRequired + plan.landingReserve + plan.options.fuelUncertainty
          : 2;
      return 2;
    },
    async arriveAt(point, signal, skipAnimation) {
      if (!current() || state.busy || state.pendingCrash || signal?.aborted) return false;
      if (state.arrivalSeen) {
        state.error = 'Arrival is complete. Use the ship flight controls.';
        return false;
      }
      const wasLoading = app.isWorldLoading;
      const wasCinematicScene = scene.metadata?.arrivalCinematic;
      const restoreSceneRender = () => {
        if (scene.metadata) scene.metadata.arrivalCinematic = wasCinematicScene;
      };
      state.error = '';
      phase('Preparing descent', 'Surveying the landing footprint');
      app.setWorldLoading(true, 'Preparing descent');
      // Preparing descent is an opaque overlay; pause background scene rendering
      // so WebGL/GPU work does not starve chunk preparation or shader compilation.
      scene.metadata = { ...scene.metadata, arrivalCinematic: true };
      avatar()?.setEnabled(false);
      try {
        const manager = window.terrainManager;
        if (!manager) {
          state.error = 'Landing terrain unavailable. Choose another site.';
          return false;
        }
        let at: Vector3 | null = null;
        let initialPose: DurableShip['landingPose'];
        try {
          const region = await preparePioneerFlightTerrain(manager, point, {
            signal,
            timeoutMs: SURFACE.terrainTimeoutMs,
          });
          try {
            if (!current() || signal?.aborted) return false;
            const origin = { x: point.x, z: point.z, chart: region.chart };
            const request = landingRequest(point, (x, z) => region.heightAtOffset(x, z), origin);
            if (!request) {
              state.error = PIONEER_WRECK_LOAD_ERROR;
              return false;
            }
            const candidate = resolveLandingSite(request).selected;
            if (!candidate) {
              state.error = 'No supported landing footprint here. Choose another site.';
              return false;
            }
            const committed = region.commit();
            BuildingSpawnService.rebaseBuildings(committed.previousOrigin, committed.previousChart);
            at = new Vector3(candidate.position.x, candidate.position.y, candidate.position.z);
            // Initial mission placement starts inside the hidden cabin.
            foot()?.position.copyFrom(at.add(new Vector3(0, 2.99, 1.1)));
            selectedContact = candidate.contacts;
            selectedPadId = candidate.padId;
            selectedPadDeck = candidate.padId ? candidate.position.y - 0.16 : null;
            initialPose = {
              chart: region.chart,
              pitch: 0,
              yaw: candidate.yaw,
              roll: 0,
              outcome: 'controlled',
              ...(candidate.padId ? { padId: candidate.padId } : {}),
            };
            ship.root.rotationQuaternion = flightAttitudeQuaternion(initialPose);
            publishLanding(candidate, WorldManager.toGlobal(at));
          } finally {
            region.dispose();
          }
        } catch (error) {
          console.warn('Arrival terrain preparation failed:', error);
          if (current()) state.error = 'Landing terrain unavailable. Choose another site.';
          return false;
        }
        if (!at) return false;
        if (!(await saveLanding(at, initialPose)) || !current() || signal?.aborted) return false;
        if (state.replacementPending) {
          state.contactSpeed = null;
          state.landingOutcome = null;
        }
        restoreSceneRender();
        app.setWorldLoading(wasLoading);
        // Skipping the movie must not cancel the required native terrain load.
        // Only the presentation phase consumes the separate skip signal.
        const presentation = new AbortController();
        const skip = () => presentation.abort();
        signal?.addEventListener('abort', skip, { once: true });
        skipAnimation?.addEventListener('abort', skip, { once: true });
        if (signal?.aborted || skipAnimation?.aborted) skip();
        try {
          await handle.arrive(presentation.signal);
        } finally {
          signal?.removeEventListener('abort', skip);
          skipAnimation?.removeEventListener('abort', skip);
        }
        return current() && !signal?.aborted && !state.error;
      } finally {
        if (current()) {
          restoreSceneRender();
          app.setWorldLoading(wasLoading);
        }
        if (current() && (state.error || signal?.aborted)) avatar()?.setEnabled(true);
      }
    },
    canBoard() {
      const p = foot();
      if (walkingBlocked() || !p) return false;
      const g = walkGround();
      return canEnterStairs(worldToShip(p.position), g.end, g.exit);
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
      if (!current() || state.replacementPending) return false;
      if (state.busy || state.piloting || !state.landed || !state.nearby) {
        state.error = 'Approach the landed ship to board.';
        return false;
      }
      if (state.refuelPending) {
        state.error = 'Finish the pending refuel before boarding.';
        return false;
      }
      park();
      const p = ship.root.position;
      const e = newEnvironment(p);
      state.flight = {
        position: flightPositionFromScene(p, e),
        velocity: { x: 0, y: 0, z: 0 },
        ...launchAttitude(),
        fuel: state.fuel,
        throttle: 0,
        angularVelocity: { x: 0, y: 0, z: 0 },
      };
      state.flightEnvironment = e;
      state.flightGeographicAnchor = clampPoint(WorldManager.toGlobal(p));
      resetFlightClock();
      attachPilotCamera();
      drawFlight(state.flight, e, 1);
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
      if (state.error === divertedLandingReceipt) state.error = '';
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
      if (enabled) {
        scene.activeCamera = activeCamera;
        if (autonomous && state.flight) drawFlight(state.flight, environment(), 0);
      } else {
        if (autonomous) planetScene.restore();
        if (watchPrior) scene.activeCamera = watchPrior;
        if (pilotCamera) setSkyObserver(pilotCamera);
      }
    },
    async setAutopilot(enabled = true, destination?: MapPoint) {
      if (!current()) return false;
      if (!enabled) {
        cancelRouteSurvey();
        abortAutopilot(unconfirmedLanding ? state.error : '');
        return true;
      }
      if ((!state.piloting && !autonomous) || !state.flight) {
        state.error = 'Board the ship before engaging autopilot.';
        return false;
      }
      const point = destination ?? useNavigationStore().waypoint;
      if (!point) return rejectRoute(null, 'Set a waypoint in the atlas before engaging autopilot.');
      if (pendingAutopilot) {
        if (
          Math.abs(pendingAutopilot.point.x - point.x) < 0.01 &&
          Math.abs(pendingAutopilot.point.z - point.z) < 0.01
        )
          return pendingAutopilot.promise;
        // A newer target cancels only the survey; the current course stays live.
        cancelRouteSurvey();
      }
      const commanded = state.activeRoutePlan?.requestedWaypoint;
      if (
        state.mode === 'autopilot' &&
        commanded &&
        Math.abs(commanded.x - point.x) < 0.01 &&
        Math.abs(commanded.z - point.z) < 0.01
      )
        return true;
      // Summon supplies a Babylon Vector3 whose coordinates are prototype getters.
      const destinationPoint = { x: point.x, z: point.z };
      const promise: Promise<boolean> = (async () => {
        const generation = landingGeneration;
        const surveyed = await surveyLanding(destinationPoint);
        if (
          !current() ||
          pendingAutopilot?.point !== destinationPoint ||
          generation !== landingGeneration ||
          !state.flight
        )
          return false;
        if (!surveyed) {
          if (state.mode === 'autopilot' && state.activeRoutePlan)
            return rejectRoute(
              destinationPoint,
              'Landing survey failed. Previous course retained. Choose another target.'
            );
          return false;
        }
        const plan = state.routePlan,
          target = state.landingTarget;
        if (!plan?.feasible || !target) {
          const retained = state.mode === 'autopilot' && state.activeRoutePlan;
          return rejectRoute(
            destinationPoint,
            flightRouteBlocker(plan?.abortReason) + (retained ? ' Previous course retained.' : '')
          );
        }
        clearManeuver();
        activeRoute = JSON.parse(JSON.stringify(plan));
        publishActiveRoute(activeRoute);
        activeLanding = { ...target };
        state.commandedLandingTarget = { ...target };
        routeStartedSeconds = state.flightElapsedSeconds;
        const at = planetPositionToLocal(
          geographicPlanetPoint(target, environment(), state.flightGeographicAnchor!),
          environment()
        );
        autoTarget = new Vector3(at.x, at.y, at.z);
        autoDescending = false;
        state.mode = 'autopilot';
        state.error = '';
        state.status = 'Following physical flight plan';
        return true;
      })().finally(() => {
        if (pendingAutopilot?.promise === promise) {
          pendingAutopilot = undefined;
          if (current()) state.routeCommandPending = null;
        }
      });
      pendingAutopilot = { point: destinationPoint, promise };
      state.routeCommandPending = { ...destinationPoint };
      return promise;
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
        const e = environment(),
          { height } = surfaceAt(state.flight, e);
        const assessment = landingAssessment(
          state.flight,
          e,
          height === null ? undefined : flightTerrainRadius(e, height)
        );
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
        if (!surfaceLoading && landingBraked(state.flight, environment()))
          return chooseBrakedLandingSite();
        return true;
      })().finally(() => {
        pendingLand = undefined;
      });
      return pendingLand;
    },
    async refuel() {
      if (!current() || state.replacementPending) return false;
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
      if (state.busy || !current() || state.piloting || !state.anchor || state.replacementPending)
        return false;
      if (unconfirmedLanding) return touchdown(unconfirmedLanding);
      const player = foot();
      if (!player) return false;
      if (autonomous) return handle.setAutopilot(true, WorldManager.toGlobal(player.position));
      const destination = WorldManager.toGlobal(player.position);
      // An uncrewed flight uses the player's current chart as its inertial basis;
      // it never moves the player or changes their surface origin.
      const e = newEnvironment(Vector3.Zero()),
        geo = WorldManager.getSpatialOrigin();
      const source = planetPositionToLocal(geographicPlanetPoint(state.anchor, e, geo), e);
      state.flightEnvironment = e;
      state.flightGeographicAnchor = { x: geo.x, z: geo.z };
      state.flight = {
        position: source,
        velocity: { x: 0, y: 0, z: 0 },
        ...reframeFlightAttitude(
          state.landingPose ?? { pitch: 0, yaw: 0, roll: 0 },
          nativeFlightFrame(source, e, geo, {
            x: state.anchor.x,
            z: state.anchor.z,
            chart: state.landingPose?.chart ?? chartAt(state.anchor),
          }).toFlight
        ),
        fuel: state.fuel,
        throttle: 0,
      };
      setAutonomous(true);
      resetFlightClock();
      state.landed = true;
      if (!(await handle.setAutopilot(true, destination))) {
        setAutonomous(false);
        state.flight = null;
        state.flightEnvironment = null;
        state.flightGeographicAnchor = null;
        return false;
      }
      flightCamera = createPioneerFlightCamera(scene, { mode: state.cameraMode });
      pilotCamera = flightCamera.camera;
      activeCamera = pilotCamera;
      watchPrior = scene.activeCamera;
      directedManager = flightCamera;
      state.status = 'Pioneer inbound · physical flight';
      return true;
    },
    async travel(point) {
      if (!current() || state.busy) return false;
      if (![point.x, point.z].every(Number.isFinite)) {
        state.error = 'Choose a destination on the map.';
        return false;
      }
      const navigation = useNavigationStore();
      if ((await navigation.setWaypoint(point)) === false || !current()) {
        if (current()) state.error = navigation.storageMessage || 'Waypoint could not be saved.';
        return false;
      }
      if (!state.piloting && !(await handle.board())) return false;
      return handle.setAutopilot(true, point);
    },
    skip() {
      animation?.abort();
    },
    dispose() {
      if (disposed) return;
      pendingAutopilot = undefined;
      surveyAbort?.abort();
      surfaceAbort?.abort();
      previewGeneration++;
      autonomousTerrain?.dispose();
      autonomousTerrain = null;
      padReservations.release(padOwner);
      if (owners.get(state.$state) === lifetime) {
        state.routeCommandPending = null;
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
        if (current()) {
          if (autonomous && state.watching && scene.activeCamera === pilotCamera) handle.watch(false);
          endPilot(false);
        } else if (pilotCamera) {
          setSkyObserver(pilotCamera);
          pilotCamera.dispose();
          pilotCamera = null;
        }
        owners.delete(state.$state);
      }
      disposed = true;
      // A replacement scene may already own the shared ship state. Retire
      // this scene's observer even if we can no longer end the pilot session.
      if (pilotCamera) setSkyObserver(pilotCamera);
      if (autonomous) {
        flightCamera?.dispose();
        flightCamera = null;
        pilotCamera = null;
        setAutonomous(false);
      }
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
    if (!current() || (state.pendingCrash && !(await finishCrashTerrain()))) return;
    if (state.replacementPending) {
      ship.root.setEnabled(false);
      return;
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
        else if (state.error !== PIONEER_WRECK_LOAD_ERROR)
          state.error =
            'No clear landing site nearby. Move onto open, level ground and summon the ship.';
      } else if (state.airborne && state.flightSnapshot) {
        const saved = JSON.parse(JSON.stringify(state.flightSnapshot)) as FlightSnapshot;
        const e = saved.environment,
          oldGeo = saved.geographicAnchor,
          geo = WorldManager.getSpatialOrigin();
        const { state: restored, environment: next } = reframeFlight(
          saved.state,
          e,
          oldGeo,
          geo,
          Vector3.ZeroReadOnly
        );
        saved.state = restored;
        const spin = restored.contactAngularVelocity;
        contactSpin.copyFromFloats(spin.x, spin.y, spin.z);
        saved.state.fuel = state.fuel;
        saved.state.throttle = 0;
        state.flight = saved.state;
        state.flightEnvironment = next;
        state.flightGeographicAnchor = { x: geo.x, z: geo.z };
        state.landed = false;
        state.altitude = Math.max(0, flightTelemetry(saved.state, next).altitude);
        ship.setLanding(0);
        ship.setHatch(0);
        stairs.setDeployed(false);
        if (state.crewAboard !== false) attachPilotCamera();
        else {
          setAutonomous(true);
          flightCamera = createPioneerFlightCamera(scene, { mode: state.cameraMode });
          pilotCamera = flightCamera.camera;
          activeCamera = pilotCamera;
          directedManager = flightCamera;
          watchPrior = scene.activeCamera;
        }
        drawFlight(saved.state, next, 1);
        state.status = 'Flight resumed · coasting';
        state.error = 'Saved position and velocity restored. Engines and autopilot are off.';
      } else if (state.airborne) {
        if (
          !(await state.write((ship) => {
            ship.airborne = false;
            ship.flightSnapshot = null;
          }, current))
        )
          throw Error('Could not recover the legacy ship record.');
        state.error =
          'This legacy flight has no saved trajectory. The ship remains at its last saved landing.';
      }
    } finally {
      if (current()) {
        state.busy = false;
        if (!state.piloting && !autonomous) park();
        // PlayerSpawner restores horizontal addresses on native ground. Restore
        // raised stair support once at startup, never during ordinary walking.
        const actor = foot();
        if (actor && state.anchor && !state.piloting && !autonomous) {
          const at = ship.root.position,
            local = worldToShip(actor.position);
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
              const exit = shipToWorld(new Vector3(x, 0, z)),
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
