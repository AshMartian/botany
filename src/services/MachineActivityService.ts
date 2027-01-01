import { mineWorldPoint } from './MineNavigation';
import { TerrCTrackMotion } from '@/models/building/TerrCTracks';
import { Mesh } from '@babylonjs/core';
import { TerrCToolMotion, TERR_C_TRAVEL_CONTACT } from './TerrCToolMotion';
import { TerrCHopperView } from './TerrCHopperView';
import { workArmVisible, workArmOwnsRig } from './WorkArm';
import { solarAnimator } from './SolarAnimation';
import { climateAt } from '@/models/MarsClimate';
import { worldPosition } from '@/models/machines/Spatial';
import { terrCWorkSite } from '@/models/machines/TerrCLocal';
import WorldManager from '@/models/terrain/WorldManager';
import { Quaternion } from '@babylonjs/core';
import { quarryAtWorkface } from './QuarryView';
import { quarryWorkKey, quarryWorkStrokes, type QuarryStroke } from '@/models/terrain/QuarryPlan';
import { BackhoeSoilView } from './BackhoeSoilView';
import { backhoeMotion, type ScoopContact } from '@/models/terrain/BackhoeMotion';
import { productionAnimator } from './ProductionAnimation';
import { productionPower } from '@/models/machines/TransferFlow';
import { useColonyStore } from '@/stores/colonyStore';
import { updateOreRig } from '@/models/building/OreRig';
import { Vector3 } from '@babylonjs/core';
import { getBackhoeRig, poseBackhoeContact } from '@/models/building/BackhoeRig';
import {
  BACKHOE_CYCLE_SECONDS,
  BACKHOE_STROKES,
  backhoeStroke,
  backhoeWorkKey,
  backhoeHeading,
} from '@/models/terrain/BackhoeWorkPlan';
import { activeOreFrame, orePointToEngine } from '@/models/terrain/OreCoordinates';
import { excavationSitePoint } from './ExcavationRoots';
import { toRaw } from 'vue';
import { operator } from '@/models/machines/ToolControl';
import type { Scene } from '@babylonjs/core';
import { pilotedExcavator } from '@/models/machines/ExcavatorDrive';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';
import { useAppStore } from '@/stores/appStore';
import {
  advanceMechanismPhase,
  excavatorWorkEligible,
  machineActivity,
  processorWorkEligible,
} from './MachineActivity';

const started = new WeakSet<Scene>();
/** Presentation only. Animation cannot collect, consume, repair or persist resources. */
export function startMachineActivity(scene: Scene) {
  if (started.has(scene)) return;
  started.add(scene);
  const production = useProductionStore(),
    buildings = useBuildingStore(),
    machines = useMachineStore();
  const animator = productionAnimator(scene);
  const solar = solarAnimator();
  const solarWeather = new Map<
    string,
    { clock: number; x: number; z: number; reading: ReturnType<typeof climateAt> }
  >();
  const colony = useColonyStore();
  const pumpCredits = new Map<string, { credit: number; age: number }>();
  const localPoses = new Set<string>();
  const oreCursors = new Map<string, number | undefined>();
  const clocks = new Map<
    string,
    { progress: number; elapsed: number; key: string; rigId: number }
  >();
  const soils = new Map<string, BackhoeSoilView>();
  const tools = new Map<string, TerrCToolMotion>();
  const hoppers = new Map<string, TerrCHopperView>();
  const tracks = new Map<string, TerrCTrackMotion>();
  const quarryCache = new Map<
    string,
    { key: string; progress: number; at: number; strokes: QuarryStroke[] | undefined }
  >();
  const observer = scene.onBeforeRenderObservable.add(() => {
    if (scene.isDisposed || document.hidden || useAppStore().mapOpen) return;
    const data = toRaw(production.data);
    const live = new Set<string>();
    const power = productionPower(
      machines.disabledBuildingIds,
      machines.powerGridStats.efficiency,
      machines.powerDispatch
    );
    const routes = machines.irrigation;
    for (let site of toRaw(buildings.placedBuildings)) {
      if (site.blueprintId === 'solar_array_01') {
        live.add(site.id);
        const root = scene.getTransformNodeByName('placed_' + site.id + '_root');
        if (root && !root.isDisposed()) {
          const point = site.globalPosition ?? worldPosition(site, WorldManager.getSpatialOrigin());
          let sampled = solarWeather.get(site.id);
          if (
            !sampled ||
            sampled.clock !== colony.data.clock ||
            sampled.x !== point.x ||
            sampled.z !== point.z
          ) {
            sampled = {
              clock: colony.data.clock,
              x: point.x,
              z: point.z,
              reading: climateAt(point, false),
            };
            solarWeather.set(site.id, sampled);
          }
          solar.update(
            root,
            point,
            WorldManager.terrainChart,
            sampled.reading,
            machines.isMachineEnabled(site.id),
            colony.data.clock,
            scene.getEngine().getDeltaTime() / 1000
          );
        }
        continue;
      }

      if (['replicator_01', 'refinery_01', 'water_extractor_01'].includes(site.blueprintId)) {
        live.add(site.id);
        const unit = data.units[site.id];
        const pump = site.blueprintId === 'water_extractor_01';
        const credit = unit?.waterExtractionCredit ?? 0;
        const previousCredit = pumpCredits.get(site.id);
        const sample = {
          credit,
          age:
            previousCredit && previousCredit.credit === credit
              ? previousCredit.age +
                Math.max(0, Math.min(0.1, scene.getEngine().getDeltaTime() / 1000))
              : previousCredit
                ? 0
                : Infinity,
        };
        if (pump) pumpCredits.set(site.id, sample);
        // Direct refinery supply accumulates powered throughput between litre deliveries.
        const drawing = (routes.get(site.id)?.drawn ?? 0) > 1e-9 || sample.age < 1.05;
        const enabled =
          machines.isMachineEnabled(site.id) &&
          data.recovery?.['building:' + site.id]?.phase !== 'reserved';
        const activity = machineActivity({
          enabled,
          powerFraction: power(site),
          canWork: production.ready && (pump ? drawing : processorWorkEligible(unit, colony.level)),
        });
        animator.update(site, unit, activity, scene.getEngine().getDeltaTime() / 1000);
        continue;
      }
      if (site.blueprintId !== 'excavator_01') continue;
      live.add(site.id);
      const drive = scene.getTransformNodeByName(`placed_${site.id}_auger_drive`);
      if (!drive || drive.isDisposed()) continue;
      const unit = data.units[site.id];
      const homeSite = site;
      if ((unit?.terrC || localPoses.has(site.id)) && pilotedExcavator.value !== site.id) {
        if (unit?.terrC) localPoses.add(site.id);
        else localPoses.delete(site.id);
        site = terrCWorkSite(site, unit, WorldManager.getSpatialOrigin());
        const root = scene.getTransformNodeByName(`placed_${site.id}_root`);
        if (root) {
          const t =
            unit?.terrC?.phase === 'working' && unit.mine?.advance === undefined
              ? 1
              : 1 - Math.exp(-8 * Math.min(0.1, scene.getEngine().getDeltaTime() / 1000));
          root.position.x += (site.position.x - root.position.x) * t;
          root.position.y += (site.position.y - root.position.y) * t;
          root.position.z += (site.position.z - root.position.z) * t;
          const q = site.rotation;
          const target = new Quaternion(q.x, q.y, q.z, q.w);
          const current = root.rotationQuaternion ?? Quaternion.FromEulerVector(root.rotation);
          const angle = 2 * Math.acos(Math.min(1, Math.abs(Quaternion.Dot(current, target))));
          root.rotationQuaternion = Quaternion.Slerp(
            current,
            target,
            Math.min(
              1,
              (1.5 * Math.min(0.1, scene.getEngine().getDeltaTime() / 1000)) /
                Math.max(0.001, angle)
            )
          );
          root.computeWorldMatrix(true);
        }
      }
      const previousCursor = oreCursors.get(site.id),
        cursor = unit?.oreCursor;
      const oreCursorAdvanced =
        previousCursor !== undefined && cursor !== undefined && cursor > previousCursor;
      oreCursors.set(site.id, cursor);
      const activity = machineActivity({
        enabled:
          !unit?.borer &&
          (!unit?.mine || (unit.mine.enabled && unit.mine.advance === undefined)) &&
          (!unit?.terrC || unit.terrC.phase === 'working') &&
          operator.value?.id !== site.id &&
          pilotedExcavator.value !== site.id &&
          machines.isMachineEnabled(site.id),
        powerFraction:
          unit?.mine?.workRate ??
          machines.powerDispatch?.siteEfficiency?.get(site.id) ??
          machines.powerGridStats.efficiency,
        condition: unit?.mine ? undefined : unit?.condition,
        canWork: production.ready && excavatorWorkEligible(site, data, oreCursorAdvanced),
      });
      const attachment = scene.getTransformNodeByName(`placed_${site.id}_backhoe`);
      const rig = attachment && getBackhoeRig(attachment);
      // The TBM service cradle replaces both surface attachments at the dock.
      // Keep the saved work order so recovering the kit restores the correct tool.
      const boring =
        !unit?.borer &&
        (operator.value?.id === site.id
          ? (operator.value.tool ?? (unit?.oreDepositId ? 'vein' : 'bucket')) !== 'bucket'
          : !!unit?.oreDepositId || unit?.excavationPlan?.mode === 'tunnel');
      const root = scene.getTransformNodeByName(`placed_${site.id}_root`);
      const mechanismPower = machineActivity({
        enabled: true,
        powerFraction:
          unit?.mine?.workRate ??
          machines.powerDispatch?.siteEfficiency?.get(site.id) ??
          machines.powerGridStats.efficiency,
        condition: unit?.mine ? undefined : unit?.condition,
        canWork: true,
      }).rate;
      const manual =
        operator.value?.id === site.id && (!unit?.terrC || unit.terrC.phase === 'working');
      const actorOwns =
        operator.value?.id === site.id && workArmVisible[site.id] && workArmOwnsRig[site.id];
      const travel =
        pilotedExcavator.value === site.id ||
        (!!unit?.terrC && unit.terrC.phase !== 'working') ||
        unit?.mine?.advance !== undefined ||
        manual;
      let toolReady = false;
      if (root) {
        const crawler = scene.getTransformNodeByName(`placed_${site.id}_crawler`),
          belt = scene.getMeshByName(`placed_${site.id}_track_belts`);
        let track = tracks.get(site.id);
        if ((!track || track.crawler !== crawler) && crawler && belt instanceof Mesh)
          tracks.set(site.id, (track = new TerrCTrackMotion(crawler, belt)));
        track?.update();
        let hopper = hoppers.get(site.id);
        if (!hopper || hopper.root !== root) {
          hopper?.dispose();
          hoppers.set(site.id, (hopper = new TerrCHopperView(root)));
        }
        const hq = homeSite.rotation;
        hopper.setHomeReceiver(
          new Vector3(homeSite.position.x, homeSite.position.y, homeSite.position.z),
          new Quaternion(hq.x, hq.y, hq.z, hq.w)
        );
        if (unit?.quarryPlan && unit.mine?.lift && (unit.terrC?.route?.unload ?? 0) > 0) {
          const distance = unit.terrC!.route!.unload;
          const a = mineWorldPoint(unit.quarryPlan, distance),
            b = mineWorldPoint(unit.quarryPlan, distance + 0.1);
          const point = WorldManager.toEngine(new Vector3(a.x, a.y, a.z));
          const next = WorldManager.toEngine(new Vector3(b.x, b.y, b.z));
          const delta = next.subtract(point);
          hopper.setLandingReceiver(
            point,
            Quaternion.FromEulerAngles(
              -Math.atan2(delta.y, Math.hypot(delta.x, delta.z)),
              Math.atan2(delta.x, delta.z),
              0
            )
          );
        }
        hopper.update(
          unit,
          scene.getEngine().getDeltaTime() / 1000,
          machines.isMachineEnabled(site.id) && mechanismPower > 0
        );
      }
      if (rig) {
        let tool = tools.get(site.id);
        if (!tool || tool.rig !== rig)
          tools.set(
            site.id,
            (tool = new TerrCToolMotion(
              rig,
              drive,
              boring ? 'drill' : 'bucket',
              colony.data.clock,
              travel && !unit?.terrC?.stowRemaining
            ))
          );
        if (unit?.excavationScoop)
          tool.acceptReceipt(
            unit.excavationScoop.key + ':' + unit.excavationScoop.ordinal,
            unit.excavationScoop.volume
          );
        if (actorOwns) tool.synchronize(colony.data.clock);
        toolReady =
          !actorOwns &&
          tool.update(
            boring ? 'drill' : 'bucket',
            travel,
            machines.isMachineEnabled(site.id),
            mechanismPower,
            colony.data.clock,
            scene.getEngine().getDeltaTime() / 1000
          );
        if (tool.motion) soils.get(site.id)?.update(tool.motion, tool.receiptVolume);
        if (!machines.isMachineEnabled(site.id) || mechanismPower <= 0) soils.get(site.id)?.pause();
        const hidden = !!unit?.borer || (manual && workArmVisible[site.id] === true);
        if (!actorOwns) rig.bucket.setEnabled(true);
        if (actorOwns) {
          rig.root.setEnabled(true);
          drive.setEnabled(false);
        } else if (hidden) {
          rig.root.setEnabled(false);
          drive.setEnabled(false);
        }
        rig.root.metadata = {
          ...rig.root.metadata,
          mechanismActivity: activity.state,
          mechanismRate: activity.rate,
        };
        if ((!unit?.excavationScoop && !tool.motion) || tool.active === 'drill' || hidden)
          soils.get(site.id)?.clear();
        if (
          !boring &&
          (toolReady || tool.stage === 'deploying') &&
          unit &&
          operator.value?.id !== site.id &&
          pilotedExcavator.value !== site.id
        ) {
          const source = excavationSitePoint(site),
            quarry = unit.quarryPlan && quarryAtWorkface(unit.quarryPlan, source),
            key = quarry
              ? quarryWorkKey(quarry, source)
              : backhoeWorkKey(
                  site.id,
                  source,
                  activeOreFrame(),
                  backhoeHeading(site.rotation, unit.excavationPlan)
                ),
            index = quarry
              ? (data.excavation?.autoOrdinal[key] ?? 0)
              : Math.min(BACKHOE_STROKES - 1, data.excavation?.autoOrdinal[key] ?? 0);
          let quarryProbe: QuarryStroke | undefined;
          if (quarry) {
            let cached = quarryCache.get(site.id);
            if (
              !cached ||
              cached.key !== key ||
              cached.progress !== unit.progress ||
              (!cached.strokes && performance.now() - cached.at > 1000)
            ) {
              const strokes = quarryWorkStrokes(quarry, source, (p) => {
                const e = orePointToEngine({ x: p.x, y: 0, z: p.z });
                return window.terrainManager?.sampleHeightAtEngine(e.x, e.z)?.y;
              });
              cached = { key, progress: unit.progress, at: performance.now(), strokes };
              quarryCache.set(site.id, cached);
            }
            quarryProbe = cached.strokes?.[Math.min(index, (cached.strokes?.length ?? 1) - 1)];
          }
          const probe = quarry
            ? quarryProbe
            : backhoeStroke(
                source,
                backhoeHeading(site.rotation, unit.excavationPlan),
                index,
                source.y
              );
          const savedScoop = unit.excavationScoop?.key === key ? unit.excavationScoop : undefined;
          if (!savedScoop) soils.get(site.id)?.clear();
          if (probe || savedScoop) {
            const point = orePointToEngine((probe ?? savedScoop!).center),
              top = window.terrainManager?.sampleHeightAtEngine(point.x, point.z)?.y;
            const stroke =
              top === undefined
                ? undefined
                : quarry
                  ? quarryProbe
                  : backhoeStroke(
                      source,
                      backhoeHeading(site.rotation, unit.excavationPlan),
                      index,
                      top
                    );
            const targetStroke = stroke?.reachable ? stroke : savedScoop;
            if (
              targetStroke &&
              (activity.rate > 0 || clocks.get(site.id)?.rigId !== rig.root.uniqueId)
            ) {
              let clock = clocks.get(site.id);
              if (
                !clock ||
                clock.progress !== unit.progress ||
                clock.key !== key ||
                clock.rigId !== rig.root.uniqueId
              ) {
                clock = {
                  progress: unit.progress,
                  elapsed: 0,
                  key,
                  rigId: rig.root.uniqueId,
                };
                clocks.set(site.id, clock);
              }
              clock.elapsed = Math.min(
                1,
                clock.elapsed +
                  Math.min(0.1, scene.getEngine().getDeltaTime() / 1000) * activity.rate
              );
              const phase = Math.min(
                0.999,
                (unit.progress + clock.elapsed) / BACKHOE_CYCLE_SECONDS
              );
              const parent = rig.root.parent as import('@babylonjs/core').TransformNode;
              parent.computeWorldMatrix(true);
              const inverse = parent.getWorldMatrix().clone().invert();
              const contacts = (cut: {
                center: { x: number; y: number; z: number };
                axis: { x: number; y: number; z: number };
                radius: number;
                floorY?: number;
                drag?: { x: number; y: number; z: number };
              }): ScoopContact => {
                const point = (direction: number) =>
                  Vector3.TransformCoordinates(
                    orePointToEngine({
                      x: cut.center.x + direction * (cut.drag ?? cut.axis).x,
                      y: cut.floorY ?? cut.center.y - cut.radius,
                      z: cut.center.z + direction * (cut.drag ?? cut.axis).z,
                    }),
                    inverse
                  );
                return { start: point(1), end: point(-1) };
              };
              const scoop = savedScoop;
              const motion = backhoeMotion(
                phase,
                contacts(targetStroke),
                scoop ? contacts(scoop) : undefined
              );
              poseBackhoeContact(
                rig,
                tool.stage === 'deploying'
                  ? Vector3.Lerp(
                      TERR_C_TRAVEL_CONTACT,
                      new Vector3(motion.contact.x, motion.contact.y, motion.contact.z),
                      tool.deployment
                    )
                  : new Vector3(motion.contact.x, motion.contact.y, motion.contact.z),
                tool.stage === 'deploying' ? 1 + (motion.curl - 1) * tool.deployment : motion.curl
              );
              if (['return', 'lower', 'cut'].includes(motion.stage)) tool.receiptPending = false;
              if (scoop) {
                let soil = soils.get(site.id);
                if (!soil || soil.rig !== rig) {
                  soil?.dispose();
                  soils.set(site.id, (soil = new BackhoeSoilView(rig)));
                }
                soil.update(motion, scoop.volume, contacts(scoop));
              } else soils.get(site.id)?.update(motion, 0);
              if (activity.rate <= 0) soils.get(site.id)?.pause();
              rig.root.metadata = {
                ...rig.root.metadata,
                mechanismActivity: activity.state,
                mechanismPhase: phase,
                stroke: index,
                bucketStage: motion.stage,
                bucketLoad: scoop ? motion.load : 0,
              };
            }
          }
        }
      }
      const dt = Math.min(0.1, scene.getEngine().getDeltaTime() / 1000);
      const deposit = unit?.oreDepositId ? data.ore?.deposits[unit.oreDepositId] : undefined;
      if (toolReady) updateOreRig(drive, site, unit, deposit, dt * activity.rate);
      const spinning = !unit?.drill || unit.drill.phase === 'boring';
      drive.rotation.y = advanceMechanismPhase(
        drive.rotation.y,
        spinning && toolReady ? activity.rate : 0,
        dt
      );
      drive.metadata = {
        ...drive.metadata,
        mechanismActivity: activity.state,
        mechanismRate: activity.rate,
        mechanismPhase: drive.rotation.y,
      };
    }
    animator.retain(live);
    for (const id of solarWeather.keys()) if (!live.has(id)) solarWeather.delete(id);
    for (const id of pumpCredits.keys()) if (!live.has(id)) pumpCredits.delete(id);
    for (const id of oreCursors.keys())
      if (!live.has(id)) {
        oreCursors.delete(id);
        localPoses.delete(id);
        quarryCache.delete(id);
        clocks.delete(id);
        soils.get(id)?.dispose();
        soils.delete(id);
        tools.delete(id);
        tracks.delete(id);
        hoppers.get(id)?.dispose();
        hoppers.delete(id);
      }
  });
  const stop = () => {
    if (observer) scene.onBeforeRenderObservable.remove(observer);
    started.delete(scene);
    animator.dispose();
    solar.dispose();
    solarWeather.clear();
    pumpCredits.clear();
    oreCursors.clear();
    clocks.clear();
    for (const soil of soils.values()) soil.dispose();
    soils.clear();
    tools.clear();
    tracks.clear();
    for (const hopper of hoppers.values()) hopper.dispose();
    hoppers.clear();
    quarryCache.clear();
  };
  scene.onDisposeObservable.addOnce(stop);
  return stop;
}
