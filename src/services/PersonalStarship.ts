import {
  Color3,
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
import { watch } from 'vue';
import type { MapPoint } from '@/models/navigation/AtlasCoordinates';

export interface PersonalStarship {
  arrive(signal?: AbortSignal): Promise<void>;
  summon(): Promise<boolean>;
  arriveAt(point: MapPoint, signal?: AbortSignal): Promise<boolean>;
  pilot(): boolean;
  setAutopilot(enabled?: boolean, destination?: MapPoint): Promise<boolean>;
  land(): Promise<boolean>;
  cycleCamera(): void;
  setThrottle(value: number): void;
  setInput(value: Partial<Pick<RocketFlightInput, 'pitch' | 'yaw' | 'roll'>>): void;
  setSas(value: boolean): void;
  exit(): boolean;
  watch(enabled?: boolean): void;
  refuel(): Promise<boolean>;
  quote(point?: MapPoint): number;
  travel(point: MapPoint): Promise<boolean>;
  skip(): void;
  dispose(): void;
}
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
  let disposed = false;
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
  let saveElapsed = 0;
  let autoTarget: Vector3 | null = null;
  let autoDescending = false;
  const keys = new Set<string>();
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
      mesh.metadata = { ...mesh.metadata, pioneerCameraObstacle: true };
    if (mesh !== hullCollider && mesh !== stairs.mesh) registerObjectShadow(mesh, true);
  }

  function foot() {
    return scene.getMeshByName('playerFoot_' + usePlayerStore().selfPlayerId);
  }
  function avatar() {
    return scene.getMeshByName('characterRoot_' + usePlayerStore().selfPlayerId);
  }
  function position(anchor: StarshipAnchor) {
    return WorldManager.toEngine(new Vector3(anchor.x, anchor.y, anchor.z));
  }
  function landing(at = foot()?.position) {
    if (!at) return null;
    const buildings = useBuildingStore().placedBuildings.map((b) => ({
      x: b.position.x,
      z: b.position.z,
      radius: BuildRegistry.getById(b.blueprintId)?.footprintRadius ?? 5,
    }));
    return findStarshipLanding(
      at,
      (x, z) => window.terrainManager?.sampleHeightAtEngine(x, z)?.y ?? null,
      buildings,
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
    return state.saveAnchor({ x: global.x, y: global.y, z: global.z });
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
  if (!state.anchor) {
    const target = landing();
    if (target) saveLanding(target);
    else
      state.error =
        'No clear landing site nearby. Move onto open, level ground and summon the ship.';
  }
  park();
  const sync = scene.onBeforeRenderObservable.add(() => {
    if (disposed) return;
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
    if (state.landingTarget) {
      marker.setEnabled(true);
      marker.position.copyFrom(position(state.landingTarget));
      marker.position.y += 0.12;
    } else marker.setEnabled(false);
    if (state.piloting && state.flight && pilotCamera) {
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
      state.flight = stepRocketFlight({ ...state.flight, fuel: state.fuel }, command, dt);
      state.fuel = state.flight.fuel;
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
          saveLanding(new Vector3(f.position.x, f.position.y, f.position.z));
          state.saveFlight(false);
          state.status = state.fuel <= 0 ? 'Emergency touchdown' : 'Touchdown';
          if (state.mode === 'autopilot') {
            state.mode = 'manual';
            autoTarget = null;
            state.landingTarget = null;
          }
        }
        state.landed = true;
      } else {
        state.landed = false;
        if (!state.airborne) state.saveFlight(true);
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
      thrust(state.fuel > 0 ? f.throttle : 0);
      if (player) {
        player.position.copyFrom(ship.root.position.add(new Vector3(0, 2.8, 0)));
        window.terrainManager?.updateChunks(player.position);
      }
      stairs.setDeployed(state.landed);
      flightCamera?.setEnabled(!app.mapOpen);
      flightCamera?.update(ship.root.position, f.yaw, dt);
      saveElapsed += dt;
      if (saveElapsed > 0.4) {
        saveElapsed = 0;
        if (!state.write()) {
          f.throttle = 0;
          state.error = 'Fuel save failed. Thrust cut; land before continuing.';
        }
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
    if (disposed || animation?.signal.aborted) {
      if (!disposed) draw(1);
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
        if (!disposed) draw(1);
        resolve();
      };
      pending.add(finish);
      signal?.addEventListener('abort', finish, { once: true });
      draw(0);
      observer = scene.onBeforeRenderObservable.add(() => {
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
    interactiveCamera = true
  ): Promise<boolean> {
    if (disposed || state.busy) return false;
    state.busy = true;
    state.error = '';
    ship.root.rotationQuaternion = null;
    const wasCinematic = state.cinematic;
    const wasActive = app.cinematicActive;
    if (takeCamera) {
      window.miniMap?.hide();
      state.cinematic = true;
      app.cinematicActive = true;
    }
    cinematicHeading = 0;
    flying = true;
    stairs.setDeployed(false);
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
      return await run(camera);
    } catch (error) {
      state.error = error instanceof Error ? error.message : 'Ship flight failed. Try again.';
      return false;
    } finally {
      signal?.removeEventListener('abort', abort);
      animation?.abort();
      animation = null;
      if (!disposed) park();
      if (takeCamera) avatar()?.setEnabled(true);
      const player = usePlayerStore();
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
      if (!disposed && (takeCamera || state.watching)) scene.activeCamera = priorCamera;
      activeCamera = null;
      state.watching = false;
      state.landingTarget = null;
      managedShots.delete(camera);
      if (manager) manager.dispose();
      else camera.dispose();
      directedManager = null;
      state.cameraAvailable = false;
      flying = false;
      state.busy = false;
      state.status = state.error ? 'Flight interrupted' : 'Parked';
      state.landed = true;
      state.saveFlight(false);
      state.cinematic = wasCinematic;
      if (takeCamera && !wasCinematic && !state.piloting) window.miniMap?.show();
      app.cinematicActive = wasActive;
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
    thrust(0);
    stairs.setDeployed(true);
    stairs.conformGround((x, z) => window.terrainManager?.sampleHeightAtEngine(x, z)?.y ?? null);
    phase(
      'Touchdown',
      disembark ? 'Pioneer-1 · Terra A deployment' : 'Pioneer-1 · rendezvous complete'
    );
    await animate(1.3, (t) => ship.setHatch(t));
    if (!disembark || !player) return;
    const start = target.add(new Vector3(0, 1.9 + 0.94, 1.4));
    const exitSample = window.terrainManager?.sampleHeightAtEngine(target.x, target.z + 9);
    const end = new Vector3(target.x, (exitSample?.y ?? target.y) + 0.94, target.z + 9);
    player.position.copyFrom(start);
    player.rotation.y = 0;
    const body = scene.getMeshByName('characterBody_' + usePlayerStore().selfPlayerId);
    function faceExit() {
      if (body) {
        scene.stopAnimation(body);
        body.rotationQuaternion = null;
        body.rotation.y = 0;
      }
    }
    faceExit();
    avatar()?.setEnabled(true);
    const players = usePlayerStore();
    if (players.selfPlayerId) {
      players.setForward(players.selfPlayerId, {
        front: true,
        back: false,
        left: false,
        right: false,
        isMoving: true,
        sprint: false,
      });
      players.setIsFlying(players.selfPlayerId, false);
      players.setSpeed(players.selfPlayerId, 1.25);
      players.setSpeedType(players.selfPlayerId, 'Walk');
    }
    const tip = target.add(new Vector3(0, 0.07 + 0.94, 4.79));
    await animate(2.7, (t) => {
      faceExit();
      player.position.copyFrom(Vector3.Lerp(start, tip, t));
      frame(camera, target);
      if (!managedShots.has(camera))
        camera.setTarget(Vector3.Lerp(target.add(new Vector3(0, 3.5, 0)), tip, t * 0.4));
    });
    await animate(2.5, (t) => {
      faceExit();
      player.position.copyFrom(Vector3.Lerp(tip, end, t));
      frame(camera, target);
      if (!managedShots.has(camera))
        camera.setTarget(Vector3.Lerp(target.add(new Vector3(0, 3.5, 0)), end, 0.4 + t * 0.3));
    });
    window.game?.savePosition?.();
    phase('Terra A online', 'Establish the first human foothold.');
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
    state.write();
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
    if (disembark && state.anchor) {
      const at = position(state.anchor);
      const player = foot();
      if (player) {
        const y = window.terrainManager?.sampleHeightAtEngine(at.x, at.z + 9)?.y ?? at.y;
        player.position.set(at.x, y + 0.94, at.z + 9);
      }
      avatar()?.setEnabled(true);
      window.game?.savePosition?.();
    }
    return true;
  }
  function flightKey(e: KeyboardEvent) {
    if (!state.piloting) {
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
  async function settleRefuel(): Promise<boolean> {
    const pending = state.refuelPending;
    if (!pending) return true;
    const pack = useInventoryStore();
    const id = usePlayerStore().selfPlayerId;
    if (!id) {
      state.error = 'Player inventory is not ready.';
      return false;
    }
    return pack.withExclusiveProductionAccess(id, async (commit) => {
      const receipts = await pack.readConstructionPayments();
      if (receipts[pending.id]) {
        if (!pending.applied && !state.saveRefuel({ ...pending, applied: true }, pending.target))
          return false;
        const cleared = await commit((draft) => {
          delete draft.constructionPayments![pending.id];
          return '';
        });
        if (!cleared.success) {
          state.error = cleared.message;
          return false;
        }
        if (cleared.production) useProductionStore().data = cleared.production;
      }
      return state.saveRefuel(null);
    });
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
          new Vector3(point.x, 0, point.z)
        );
        if (!transferred) {
          state.error = 'Landing terrain unavailable. Choose another site.';
          return false;
        }
        const at = landing();
        if (!at) {
          state.error = 'No supported landing footprint here. Choose open, level terrain.';
          return false;
        }
        if (!saveLanding(at)) return false;
        app.setWorldLoading(wasLoading);
        await handle.arrive(signal);
        return !state.error;
      } finally {
        app.setWorldLoading(wasLoading);
        if (!disposed && state.error) avatar()?.setEnabled(true);
      }
    },
    pilot() {
      if (disposed || state.busy || state.piloting || !state.landed || !state.nearby) {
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
      if (state.flight && Number.isFinite(value))
        state.flight.throttle = Math.max(0, Math.min(1, value));
    },
    setInput(value) {
      input = { ...input, ...value };
    },
    setSas(value) {
      state.sas = value;
    },
    exit() {
      return endPilot(true);
    },
    watch(enabled = !state.watching) {
      if (!activeCamera || state.piloting) return;
      if (enabled && !state.watching) watchPriorActive = app.cinematicActive;
      app.cinematicActive = enabled ? true : watchPriorActive;
      state.watching = enabled;
      state.cameraAvailable = enabled && !!directedManager;
      directedManager?.setEnabled(enabled);
      if (enabled) scene.activeCamera = activeCamera;
      else if (watchPrior) scene.activeCamera = watchPrior;
    },
    async setAutopilot(enabled = true, destination?: MapPoint) {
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
      if (!success) {
        state.mode = 'manual';
        autoTarget = null;
        state.landingTarget = null;
      }
      return success;
    },
    async land() {
      if (!state.piloting || !state.flight || state.busy) return false;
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
      if (!canPower(0.012) || !state.burn(0.012)) return false;
      endPilot(false);
      state.landingTarget = WorldManager.toGlobal(at);
      return withFlight(async (camera) => {
        if (!saveLanding(at)) return false;
        await descend(at, camera, true);
        return true;
      });
    },
    async refuel() {
      if (disposed || state.busy || state.piloting || !state.landed || !state.nearby) {
        state.error = 'Refuel beside the landed ship.';
        return false;
      }
      state.busy = true;
      state.error = '';
      state.status = 'Refueling';
      try {
        if (state.refuelPending) return await settleRefuel();
        if (state.fuel >= 1 - 1e-8) {
          state.error = 'Propellant tank is full.';
          return false;
        }
        const pack = useInventoryStore(),
          id = usePlayerStore().selfPlayerId;
        if (!id) {
          state.error = 'Player inventory is not ready.';
          return false;
        }
        const receipt = {
          id: 'starship-refuel-' + crypto.randomUUID(),
          target: Math.min(1, state.fuel + 0.1),
          applied: false,
        };
        if (!state.saveRefuel(receipt)) return false;
        const result = await pack.withExclusiveProductionAccess(id, async (commit) =>
          commit((draft) => {
            for (const [item, amount] of [
              ['methane', 1],
              ['oxygen', 4],
            ] as const) {
              if (
                draft.items.filter((i) => i.id === item).reduce((n, i) => n + i.quantity, 0) <
                amount
              )
                throw Error(`Missing ${item === 'methane' ? 'Methane' : 'Oxygen'}.`);
            }
            const personal = [];
            for (const [item, amount] of [
              ['methane', 1],
              ['oxygen', 4],
            ] as const) {
              let remaining = amount;
              for (const stack of draft.items) {
                if (stack.id !== item || remaining <= 0) continue;
                const take = Math.min(remaining, stack.quantity);
                personal.push({ ...stack, quantity: take, position: { ...stack.position } });
                stack.quantity -= take;
                remaining -= take;
              }
            }
            draft.items = draft.items.filter((i) => i.quantity > 0);
            draft.constructionPayments![receipt.id] = {
              id: receipt.id,
              buildingId: receipt.id,
              playerId: id,
              personal,
              storage: [],
            };
            return '';
          })
        );
        if (!result.success) {
          state.saveRefuel(null);
          state.error = result.message;
          return false;
        }
        if (result.production) useProductionStore().data = result.production;
        return await settleRefuel();
      } finally {
        state.busy = false;
      }
    },

    async arrive(signal) {
      await withFlight(
        async (camera) => {
          const target = state.anchor ? position(state.anchor) : landing();
          if (!target)
            throw new Error(
              'No clear landing site nearby. Move onto open, level ground and summon the ship.'
            );
          if (!state.anchor && !saveLanding(target)) return false;
          await descend(target, camera, true);
          return true;
        },
        signal,
        true,
        false
      );
    },
    async summon() {
      if (state.busy || disposed || state.piloting) return false;
      const target = landing();
      if (!target) {
        state.error = 'No clear landing site nearby. Move onto open, level ground and try again.';
        return false;
      }
      const cost = handle.quote(WorldManager.toGlobal(target));
      if (!canPower(cost)) return false;
      if (!state.burn(cost)) return false;
      state.landingTarget = WorldManager.toGlobal(target);
      state.landed = false;
      return withFlight(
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
          if (!saveLanding(target)) return false;
          phase('Pioneer inbound', 'Autonomous rendezvous · landing beside Terra A');
          await descend(target, camera, false);
          return true;
        },
        undefined,
        false
      );
    },
    async travel(point) {
      if (state.busy || disposed) return false;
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
      if (!canPower(cost) || !state.burn(cost)) return false;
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
        phase('Surface transfer', 'Loading destination terrain');
        let transferred = false;
        try {
          transferred = await window.game!.teleportToVirtualPosition(
            new Vector3(point.x, 0, point.z)
          );
        } catch {
          state.error = 'Destination terrain could not be loaded. Try another waypoint.';
        }
        if (disposed) return false;
        const target = transferred ? landing() : null;
        if (!target || !saveLanding(target)) {
          const reason =
            state.error ||
            (transferred
              ? 'Destination has no clear landing footprint. Choose open, level terrain.'
              : 'Destination terrain could not be loaded. Try another waypoint.');
          let returned = false;
          try {
            returned = await window.game!.teleportToVirtualPosition(original);
          } catch {
            /* Keep the recovery message below. */
          }
          if (originalAnchor) state.anchor = originalAnchor;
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
      disposed = true;
      animation?.abort();
      for (const finish of pending) finish();
      scene.onBeforeRenderObservable.remove(sync);
      endPilot(false);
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
  if (state.refuelPending) {
    state.busy = true;
    void settleRefuel().finally(() => {
      state.busy = false;
    });
  }
  if (state.airborne && state.anchor) {
    state.busy = true;
    state.error =
      'Flight interrupted on reload. Returning to the last supported landing with the same propellant.';
    void window.game
      ?.teleportToVirtualPosition(new Vector3(state.anchor.x, 0, state.anchor.z))
      .finally(() => {
        state.saveFlight(false);
        state.busy = false;
        park();
      });
  }
  scene.onDisposeObservable.addOnce(() => handle.dispose());
  return handle;
}
