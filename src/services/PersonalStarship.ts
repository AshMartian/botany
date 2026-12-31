import {
  Color3,
  Ray,
  Quaternion,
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
import { useProductionStore } from '@/stores/productionStore';
import { gameSaves } from './GameSaves';
import { clampPoint } from '@/models/navigation/AtlasCoordinates';
import { consumeItems } from '@/models/machines/MaterialAccess';
import { watch } from 'vue';
import { boardingPath, canEnterStairs } from '@/models/starship/BoardingPath';
import { useMachineStore } from '@/stores/machineStore';
import { useGuidanceStore } from '@/stores/guidanceStore';
import type { MapPoint } from '@/models/navigation/AtlasCoordinates';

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
// At most 0.4 s of full thrust can be prepaid and unconsumed.
export const MAX_THRUST_CREDIT = 0.0012;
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
  const coastWarning = 'Thrust unavailable. Coast to touchdown, then retry Full.';
  function reserveThrust() {
    if (reserving || thrustFailed || credit > MAX_THRUST_CREDIT / 3 || state.fuel <= credit) return;
    const gap = MAX_THRUST_CREDIT - credit;
    let debit = 0;
    reserving = state
      .write(
        (ship) => {
          if (ship.refuelPending || !ship.anchor || ship.fuel <= 0) return false;
          debit = Math.min(gap, ship.fuel);
          ship.fuel -= debit;
          ship.airborne = true;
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
      if (!cost && !at && !state.airborne && !credit) return true;
      const ok = await state.write((ship) => {
        const available = ship.fuel + credit;
        if (ship.refuelPending || !Number.isFinite(cost) || cost < 0 || available + 1e-8 < cost)
          return false;
        ship.fuel = Math.max(0, Math.min(1, available - cost));
        ship.airborne = airborne;
        if (at) ship.anchor = { ...clampPoint(at), y: at.y };
      }, current);
      if (!current()) return false;
      if (!ok) {
        // A lost settlement reply can mean this credit is already refunded.
        thrustFailed = true;
        return false;
      }
      credit = 0;
      unconfirmedLanding = undefined;
      thrustFailed = false;
      return true;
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
            state.status = state.fuel <= 0 ? 'Emergency touchdown' : 'Touchdown';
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
      if (state.busy || landingSave || unconfirmedLanding) return;
      const dt = Math.min(0.05, scene.getEngine().getDeltaTime() / 1000);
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
          Math.hypot(approach.x - state.flight.position.x, approach.z - state.flight.position.z) < 6
        )
          autoDescending = true;
        if (!autoDescending) approach.y += 30;
        command = rocketAutopilot(state.flight, approach);
      }
      if (thrustFailed) command.throttle = 0;
      else if ((command.throttle ?? state.flight.throttle) > 0) reserveThrust();
      const step = stepRocketFlight({ ...state.flight, fuel: credit }, command, dt);
      const burned = credit - step.fuel;
      credit = step.fuel;
      state.fuel = Math.max(credit, state.fuel - burned);
      step.fuel = state.fuel;
      state.flight = step;
      const f = state.flight;
      let floor = window.terrainManager?.sampleHeightAtEngine(f.position.x, f.position.z)?.y;
      // Keep manual flight on loaded terrain; an unavailable edge holds horizontal
      // motion while its neighbouring chunk streams, rather than falling through it.
      if (floor === undefined) {
        f.position.x = ship.root.position.x;
        f.position.z = ship.root.position.z;
        f.velocity.x = 0;
        f.velocity.z = 0;
        floor = window.terrainManager?.sampleHeightAtEngine(f.position.x, f.position.z)?.y;
      }
      let ground = floor ?? state.anchor?.y ?? 0;
      if (state.landed && state.anchor) {
        const support = position(state.anchor);
        if (Math.hypot(f.position.x - support.x, f.position.z - support.z) < 1)
          ground = Math.max(ground, support.y - 0.03);
      }
      state.altitude = Math.max(0, f.position.y - ground);
      const autoContact = !!(
        state.mode === 'autopilot' &&
        autoTarget &&
        Math.hypot(f.position.x - autoTarget.x, f.position.z - autoTarget.z) < 5 &&
        Math.abs(f.position.y - autoTarget.y) < 0.25 &&
        Math.hypot(f.velocity.x, f.velocity.y, f.velocity.z) < 1
      );
      if (autoContact || (f.position.y <= ground + 0.03 && f.velocity.y <= 0)) {
        f.position.y = ground + 0.03;
        f.velocity = { x: 0, y: 0, z: 0 };
        if (!state.landed) {
          f.throttle = 0;
          f.pitch = 0;
          f.roll = 0;
          f.angularVelocity = { x: 0, y: 0, z: 0 };
          const at = autoContact
            ? autoTarget
            : landing(new Vector3(f.position.x, ground, f.position.z));
          if (at) {
            f.position = { x: at.x, y: at.y, z: at.z };
          }
          touchdown(new Vector3(f.position.x, f.position.y, f.position.z));
          if (state.mode === 'autopilot') {
            state.mode = 'manual';
            autoTarget = null;
            state.landingTarget = null;
          }
        }
      } else {
        state.landed = false;
        state.status = state.fuel <= 0 ? 'Ballistic · fuel empty' : 'Manual flight';
      }
      ship.root.position.set(f.position.x, f.position.y, f.position.z);
      const direction = rocketThrustDirection(f);
      const attitude = Quaternion.Identity();
      Quaternion.FromUnitVectorsToRef(
        Vector3.Up(),
        new Vector3(direction.x, direction.y, direction.z),
        attitude
      );
      ship.root.rotationQuaternion = attitude.multiply(
        Quaternion.RotationAxis(Vector3.Up(), f.roll)
      );
      ship.root.setEnabled(true);
      ship.setLanding(state.landed ? 1 : 0);
      ship.setHatch(state.landed ? 1 : 0);
      thrust(burned > 0 ? f.throttle : 0);
      if (player) {
        player.position.copyFrom(
          ship.root.position.add(state.landed ? new Vector3(0, 2.99, 1.1) : new Vector3(0, 2.8, 0))
        );
        window.terrainManager?.updateChunks(player.position);
      }
      stairs.setDeployed(state.landed);
      flightCamera?.setEnabled(!app.mapOpen);
      flightCamera?.update(ship.root.position, f.yaw, dt);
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
        if (pending || ship.fuel >= 1 - 1e-8) throw Error('Propellant tank is full.');
        for (const [id, amount] of [
          ['methane', 1],
          ['oxygen', 4],
        ] as const)
          if (draft.items.reduce((n, i) => n + (i.id === id ? i.quantity : 0), 0) < amount)
            throw Error(id === 'methane' ? 'Missing Methane.' : 'Missing Oxygen.');
        draft.items = consumeItems(draft.items, { methane: 1, oxygen: 4 });
        ship.fuel = Math.min(1, ship.fuel + 0.1);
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
          ? WorldManager.toGlobal(
              new Vector3(state.flight.position.x, state.flight.position.y, state.flight.position.z)
            )
          : (state.anchor ?? WorldManager.toGlobal(foot()?.position ?? Vector3.Zero()));
      if (state.piloting && state.flight) {
        const local = WorldManager.toEngine(new Vector3(point.x, 0, point.z));
        if (
          Math.hypot(local.x - state.flight.position.x, local.z - state.flight.position.z) < 400 &&
          window.terrainManager?.sampleHeightAtEngine(local.x, local.z)
        )
          return 0.012;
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
      pilotPrior = scene.activeCamera;
      flightCamera = createPioneerFlightCamera(scene, { mode: state.cameraMode });
      pilotCamera = flightCamera.camera;
      flightCamera.update(p, state.flight.yaw, 1);
      scene.activeCamera = pilotCamera;
      thrustFailed = false;
      state.piloting = true;
      state.cameraAvailable = true;
      state.mode = 'manual';
      state.error = '';
      app.cinematicActive = true;
      app.setMapOpen(false);
      avatar()?.setEnabled(false);
      document.exitPointerLock?.();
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
        if (!canPower(0.012)) return false;
        const supported = landing(local);
        if (!supported) {
          state.error = 'Choose open, level terrain for autopilot landing.';
          return false;
        }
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
    async land() {
      if (!current() || !state.piloting || !state.flight || state.busy) return false;
      if (state.landed) return false;
      const here = new Vector3(
        state.flight.position.x,
        state.flight.position.y,
        state.flight.position.z
      );
      const at = landing(here);
      if (!at) {
        state.error = 'No clear footprint below. Steer over open, level ground.';
        return false;
      }
      // Autoland uses a fixed reserved landing burn, charged once before animation.
      if (!canPower(0.012) || !(await settleFlight(0.012, at)) || !current()) return false;
      endPilot(false);
      state.landingTarget = WorldManager.toGlobal(at);
      return withFlight(async (camera) => {
        await descend(at, camera, true);
        return true;
      });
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
        phase('Pioneer departure', 'Terra A aboard · suborbital surface hop');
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
      ship.dispose();
      services.delete(scene);
    },
  };
  services.set(scene, handle);
  handle.ready = (async () => {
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
          }, current))
        )
          throw Error('Could not recover the interrupted flight.');
        if (current())
          state.error = 'Flight interrupted on reload. Returning to the last supported landing.';
      }
    } finally {
      if (current()) {
        state.busy = false;
        park();
        // PlayerSpawner restores horizontal addresses on native ground. Restore
        // raised stair support once at startup, never during ordinary walking.
        const actor = foot();
        if (actor && state.anchor) {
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
