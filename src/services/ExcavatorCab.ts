import { TERR_C_RADIUS, terrCWorkSite } from '@/models/machines/TerrCLocal';
import { mineManualTrail } from './MineNavigation';
import { QUARRY_WORK_CLEARANCE } from '@/models/terrain/QuarryPlan';
import {
  Color4,
  FreeCamera,
  ParticleSystem,
  Quaternion,
  Ray,
  Vector3,
  type Scene,
} from '@babylonjs/core';
import { toRaw } from 'vue';
import { rotationYaw } from '@/models/building/FoundationFootprint';
import {
  compassHeading,
  deploymentIssue,
  driveIssue,
  driveTracks,
  pilotedExcavator,
  type TrackInput,
  type TrackMotion,
} from '@/models/machines/ExcavatorDrive';
import { groundDeposit } from '@/models/machines/Production';
import { quarryTerrainChecks } from '@/models/machines/QuarrySurvey';
import { conditionFactor } from '@/models/machines/ServiceJobs';
import { localPosition, worldPosition } from '@/models/machines/Spatial';
import { activeOreFrame } from '@/models/terrain/OreCoordinates';
import WorldManager from '@/models/terrain/WorldManager';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useNavigationStore } from '@/stores/navigationStore';
import { useProductionStore } from '@/stores/productionStore';
import { sceneGroundNavigation } from './RoverService';

function trackDust(scene: Scene) {
  const texture = scene.textures.find((t) => t.name.endsWith('smoke.png'));
  if (!texture) return;
  const dust = new ParticleSystem('Terr-C tracks', 64, scene);
  dust.particleTexture = texture;
  dust.blendMode = ParticleSystem.BLENDMODE_STANDARD;
  dust.color1 = new Color4(0.76, 0.54, 0.37, 0.38);
  dust.color2 = new Color4(0.55, 0.36, 0.21, 0.28);
  dust.colorDead = new Color4(0.57, 0.31, 0.21, 0);
  dust.minEmitBox = new Vector3(-0.18, 0.08, -0.2);
  dust.maxEmitBox = new Vector3(0.18, 0.15, 0.2);
  dust.minSize = 0.12;
  dust.maxSize = 0.5;
  dust.minLifeTime = 0.24;
  dust.maxLifeTime = 0.58;
  dust.direction1 = new Vector3(-0.48, 0.55, -0.48);
  dust.direction2 = new Vector3(0.48, 1.3, 0.48);
  dust.gravity = new Vector3(0, -1.62, 0);
  dust.updateSpeed = 0.016;
  dust.emitRate = 0;
  dust.start();
  return dust;
}

export function driveLock(site?: PlacedBuildingData) {
  const production = useProductionStore(),
    machine = useMachineStore();
  if (!production.ready || !site) return 'Waiting for the Terr-C save.';
  if (activeOreFrame() !== 'raster') return 'Drive Terr-C on the main surface map.';
  if (!machine.isMachineEnabled(site.id)) return 'Enable Terr-C to power the tracks.';
  if (machine.powerGridStats.efficiency <= 0) return 'Restore grid power to drive.';
  if (production.data.units[site.id]?.condition === 0) return 'Repair Terr-C before driving.';
  return driveIssue(site, production.data);
}

export interface CabReading {
  speed: number;
  heading: number;
  distance: number;
  homeDistance: number;
  regolith: number;
  warning: string;
  issue: string;
  waypoint?: { angle: number; distance: number };
}

/** Mount a temporary chase camera on the actual rig. The existing root and
 * collision meshes stay intact. No new structure or mesh clone is created. */
export function enterExcavator(
  scene: Scene,
  site: PlacedBuildingData,
  input: TrackInput,
  read: (reading: CabReading) => void
) {
  const id = site.id,
    root = scene.getTransformNodeByName('placed_' + id + '_root');
  const lock = driveLock(site);
  if (lock) throw new Error(lock);
  if (pilotedExcavator.value || !root || !root.isEnabled())
    throw new Error('Wait for Terr-C to load.');
  const buildings = useBuildingStore(),
    production = useProductionStore(),
    navigation = useNavigationStore(),
    machines = useMachineStore();
  const original = structuredClone(toRaw(site));
  const origin = WorldManager.getGlobalPlayerPosition();
  const home = worldPosition(original, origin);
  const working = terrCWorkSite(original, production.data.units[id], origin);
  const start = worldPosition(working, origin);
  const prior = production.data.units[id]?.terrC;
  // Slice on a reactive array retains reactive point proxies. Materialize the
  // small coordinate records before cloning or persisting a resumed route.
  const prefix =
    prior?.route && production.data.units[id]?.quarryPlan
      ? mineManualTrail(toRaw(production.data.units[id].quarryPlan!), prior.route.position)
      : prior
        ? prior.trail.slice(
            0,
            prior.phase === 'working'
              ? prior.trail.length
              : prior.phase === 'outbound'
                ? prior.cursor
                : prior.cursor + 1
          )
        : [home];
  const trail = prefix.map((p) => ({ x: p.x, y: p.y, z: p.z }));
  if (Math.hypot(start.x - trail.at(-1)!.x, start.z - trail.at(-1)!.z) > 0.01)
    trail.push({ ...start });
  const plannedQuarry =
    !!production.data.units[id]?.quarryPlan &&
    production.data.units[id]?.excavationPlan?.mode !== 'tunnel';
  let floorReference = start.y;
  const groundAt = (sites: readonly PlacedBuildingData[]) => {
    const nav = sceneGroundNavigation(
      scene,
      true,
      plannedQuarry ? () => floorReference : undefined
    );
    nav.ground.obstacles = nav.ground.obstacles.filter((o) => o.id !== id);
    const ground = quarryTerrainChecks(
      toRaw(sites).filter((s) => s.id !== id),
      toRaw(production.data),
      nav
    );
    if (plannedQuarry) {
      const clear = ground.clearInfrastructure;
      ground.clearInfrastructure = (p, radius) => {
        if (!clear(p, radius)) return false;
        const floor = ground.drive.sample(p);
        if (floor === null) return false;
        const e = WorldManager.toEngine(new Vector3(p.x, floor + 0.15, p.z));
        const roof = new Ray(e, Vector3.Up(), QUARRY_WORK_CLEARANCE);
        return !scene.pickWithRay(roof, (m) => !!m.metadata?.volumetricTerrain)?.hit;
      };
    }
    return ground;
  };
  let ground = groundAt(buildings.placedBuildings);
  if (ground.drive.sample(start) === null) throw new Error('Move closer to load this terrain.');
  const motion: TrackMotion = {
    position: start,
    pitch: root.rotationQuaternion?.toEulerAngles().x ?? 0,
    roll: root.rotationQuaternion?.toEulerAngles().z ?? 0,
    heading: rotationYaw(working.rotation),
    speed: 0,
    blocked: '',
  };
  const previous = scene.activeCamera;
  const camera = new FreeCamera('excavator-cab', Vector3.Zero(), scene);
  camera.minZ = 0.12;
  camera.maxZ = previous?.maxZ ?? 2000;
  camera.fov = 0.88;
  const dust = [trackDust(scene), trackDust(scene)];
  const auger = scene.getTransformNodeByName('placed_' + id + '_auger_drive');
  const rest = auger?.position.y ?? 0;
  if (auger) auger.position.y = rest + 0.28;
  scene.activeCamera = camera;
  pilotedExcavator.value = id;
  let survey = false,
    refresh = 0.15,
    saving = false,
    closed = false;
  let deployBlock: string | undefined;
  let yaw = motion.heading;
  function obstacle() {
    if (
      closed ||
      root?.isDisposed() ||
      scene.activeCamera !== camera ||
      !WorldManager.getGlobalPlayerPosition().equals(origin) ||
      !buildings.placedBuildings.some((s) => s.id === id)
    )
      return 'Site changed · cancel and re-open the rig';
    return driveLock(site);
  }
  function update(seconds: number) {
    if (!root || closed || scene.isDisposed || saving) return;
    const issue = obstacle();
    refresh -= seconds;
    const resample = refresh <= 0;
    if (resample) {
      ground = groundAt(buildings.placedBuildings);
      refresh = 0.15;
    }
    const power = issue
      ? 0
      : machines.powerGridStats.efficiency * conditionFactor(production.data.units[id]?.condition);
    const oldHeading = motion.heading;
    const previousPosition = motion.position;
    floorReference = motion.position.y;
    const attachment = scene.getTransformNodeByName('placed_' + id + '_backhoe');
    const stowing = attachment?.metadata?.toolStage !== 'travel';
    if (stowing) motion.speed = 0;
    driveTracks(motion, input, seconds, ground, stowing ? 0 : power);
    if (stowing && !issue) motion.blocked = 'Stowing attachment before travel';
    if (Math.hypot(motion.position.x - home.x, motion.position.z - home.z) > TERR_C_RADIUS) {
      motion.position = previousPosition;
      motion.speed = 0;
      motion.blocked = '64 m home radius · reverse or turn';
    }
    const last = trail.at(-1)!;
    if (
      Math.hypot(
        motion.position.x - last.x,
        motion.position.y - last.y,
        motion.position.z - last.z
      ) >= 0.7 &&
      trail.length < 510
    )
      trail.push({ ...motion.position });
    if (trail.length >= 510) {
      motion.position = previousPosition;
      motion.speed = 0;
      motion.blocked = 'Local track limit · return home before extending this route';
    }
    if (!issue) {
      const { x, y, z } = localPosition(motion.position, origin);
      root.position.set(x, y, z);
      root.rotationQuaternion = Quaternion.FromEulerAngles(
        motion.pitch,
        motion.heading,
        motion.roll
      );
      root.computeWorldMatrix(true);
      const pivot = seconds > 0 ? (motion.heading - oldHeading) / seconds : 0;
      dust.forEach((trail, i) => {
        if (!trail) return;
        const side = i ? 1 : -1,
          speed = motion.speed - side * pivot * 0.9;
        trail.emitter = Vector3.TransformCoordinates(
          new Vector3(0.9 * side, 0.05, -Math.sign(speed)),
          root.getWorldMatrix()
        );
        trail.emitRate = Math.abs(speed) * 11;
      });
      yaw += (motion.heading - yaw) * (1 - Math.exp(-10 * seconds));
      // Pull back on phones to leave the full stopping area above the thumb controls.
      const portrait = innerHeight > innerWidth,
        shoulder = survey || portrait ? 0 : 1.45;
      const native = window.terrainManager?.sampleHeightAtEngine(x, z)?.y ?? y;
      const below = plannedQuarry && y < native - 0.75;
      const back = below ? (survey ? 5.8 : 6.8) : survey ? 5 : portrait ? 10.8 : 7.6;
      const cx = x - Math.sin(yaw) * back + Math.cos(yaw) * shoulder,
        cz = z - Math.cos(yaw) * back - Math.sin(yaw) * shoulder;
      const floor = window.terrainManager?.sampleHeightAtEngine(cx, cz)?.y ?? y;
      camera.position.set(
        cx,
        below
          ? y + (survey ? 6.4 : 4.8)
          : Math.max(y + (survey ? 15 : portrait ? 7.4 : 5.4), floor + 1.2),
        cz
      );
      const ahead = below ? 4 : portrait ? -0.5 : 1.15;
      camera.setTarget(new Vector3(x + Math.sin(yaw) * ahead, y + 0.9, z + Math.cos(yaw) * ahead));
    }
    // Nine raycasts can hit dense cut geometry. Refresh idle support checks
    // alongside the obstacle snapshot and always repeat on the save path.
    if (
      !motion.speed &&
      (resample || previousPosition !== motion.position || deployBlock === undefined)
    )
      deployBlock = deploymentIssue(motion.position, ground, toRaw(production.data), plannedQuarry);
    if (motion.speed) deployBlock = undefined;
    const distance = Math.hypot(start.x - motion.position.x, start.z - motion.position.z);
    const mark = navigation.waypoint;
    const dx = mark ? mark.x - motion.position.x : 0,
      dz = mark ? mark.z - motion.position.z : 0;
    const deposit = groundDeposit(
      { ...original, globalPosition: motion.position },
      production.data.groundSpent,
      production.data.groundCapacity
    );
    read({
      distance,
      homeDistance: Math.hypot(home.x - motion.position.x, home.z - motion.position.z),
      speed: motion.speed,
      regolith: deposit.left,
      heading: compassHeading(motion.heading),
      warning: motion.blocked,
      waypoint: mark
        ? { distance: Math.hypot(dx, dz), angle: Math.atan2(dx, dz) - motion.heading }
        : undefined,
      issue:
        issue || (motion.speed ? 'Release the throttle or brake to park' : (deployBlock ?? '')),
    });
  }
  update(0);
  const frame = scene.onBeforeRenderObservable.add(() =>
    update(scene.getEngine().getDeltaTime() / 1000)
  );

  function close() {
    if (closed) return;
    closed = true;
    frame.remove();
    for (const trail of dust) trail?.dispose(false);
    if (auger && !auger.isDisposed()) auger.position.y = rest;
    if (root && !root.isDisposed()) {
      const restSite = terrCWorkSite(site, production.data.units[id], origin);
      const { x, y, z } = restSite.position,
        q = restSite.rotation;
      root.position.set(x, y, z);
      root.rotationQuaternion = new Quaternion(q.x, q.y, q.z, q.w);
      root.computeWorldMatrix(true);
      for (const mesh of root.getChildMeshes()) mesh.computeWorldMatrix(true);
    }
    if (scene.activeCamera === camera)
      scene.activeCamera = previous?.isDisposed() ? null : previous;
    camera.dispose();
    pilotedExcavator.value = null;
  }

  async function deploy() {
    if (motion.speed || saving || closed) throw new Error('Stop before deploying.');
    const q = Quaternion.FromEulerAngles(motion.pitch, motion.heading, motion.roll);
    const target = {
      position: localPosition(motion.position, origin),
      globalPosition: { ...motion.position },
      rotation: { x: q.x, y: q.y, z: q.z, w: q.w },
    };
    saving = true;
    production.pending++;
    try {
      const ready = await production.transact(({ production: current }) => {
        const reason =
          driveIssue(original, current) ||
          obstacle() ||
          deploymentIssue(
            target.globalPosition,
            groundAt(buildings.placedBuildings),
            current,
            plannedQuarry
          );
        if (reason) throw new Error(reason);
        const unit = current.units[id];
        if (!unit) throw new Error('Terr-C save unavailable.');
        if (unit.mine) unit.mine.enabled = false;
        if (
          Math.hypot(motion.position.x - home.x, motion.position.z - home.z) >
          TERR_C_RADIUS + 0.01
        )
          throw new Error('Keep Terr-C within 64 m of home.');
        const path = [...trail, { ...motion.position }];
        unit.terrC = {
          position: { ...motion.position },
          work: { ...motion.position },
          trail: path,
          cursor: path.length - 1,
          yaw: motion.heading,
          pitch: motion.pitch,
          roll: motion.roll,
          phase: 'working',
        };
        unit.progress = 0;
        // The previous cut geometry and reserve debits remain authoritative.
        // A new working dock needs a fresh access plan, not an old path cursor.
        delete unit.drill;
        unit.oreCursor = 0;
        delete unit.oreCursors;
        unit.status = 'Work position saved · home unchanged';
        return 'Terr-C work position saved. Loads return to its home dock.';
      }, true);
      if (!ready) throw new Error(production.message);
      close();
    } finally {
      production.pending--;
      saving = false;
    }
  }
  return {
    close,
    deploy,
    changed: () =>
      Math.hypot(motion.position.x - start.x, motion.position.z - start.z) > 0.01 ||
      Math.abs(motion.heading - rotationYaw(working.rotation)) > 0.01,
    toggleView: () => (survey = !survey),
  };
}
