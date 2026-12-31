import { productionAnimator } from './ProductionAnimation';
import { productionPower } from '@/models/machines/TransferFlow';
import { useColonyStore } from '@/stores/colonyStore';
import { updateOreRig } from '@/models/building/OreRig';
import { Vector3 } from '@babylonjs/core';
import { getBackhoeRig, poseBackhoe, ensureAuger } from '@/models/building/BackhoeRig';
import {
  BACKHOE_CYCLE_SECONDS,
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
  const colony = useColonyStore();
  const pumpCredits = new Map<string, { credit: number; age: number }>();
  const oreCursors = new Map<string, number | undefined>();
  const clocks = new Map<
    string,
    { progress: number; elapsed: number; key: string; from: Vector3 }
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
    for (const site of toRaw(buildings.placedBuildings)) {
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
      const previousCursor = oreCursors.get(site.id),
        cursor = unit?.oreCursor;
      const oreCursorAdvanced =
        previousCursor !== undefined && cursor !== undefined && cursor > previousCursor;
      oreCursors.set(site.id, cursor);
      const activity = machineActivity({
        enabled: !unit?.borer && operator.value?.id !== site.id && pilotedExcavator.value !== site.id && machines.isMachineEnabled(site.id),
        powerFraction: machines.powerDispatch?.siteEfficiency?.get(site.id) ?? machines.powerGridStats.efficiency,
        condition: unit?.condition,
        canWork: production.ready && excavatorWorkEligible(site, data, oreCursorAdvanced),
      });
      const attachment = scene.getTransformNodeByName(`placed_${site.id}_backhoe`);
      const rig = attachment && getBackhoeRig(attachment);
      // The TBM service cradle replaces both surface attachments at the dock.
      // Keep the saved work order so recovering the kit restores the correct tool.
      const boring =
        !unit?.borer && (!!unit?.oreDepositId || unit?.excavationPlan?.mode === 'tunnel');
      if (boring) ensureAuger(drive);
      if (rig) {
        rig.root.setEnabled(!boring && !unit?.borer);
        rig.root.metadata = {
          ...rig.root.metadata,
          mechanismActivity: activity.state,
          mechanismRate: activity.rate,
        };
        drive.setEnabled(boring);
        if (!boring && activity.rate > 0 && unit) {
          const source = excavationSitePoint(site),
            key = backhoeWorkKey(
              site.id,
              source,
              activeOreFrame(),
              backhoeHeading(site.rotation, unit.excavationPlan)
            ),
            index = data.excavation?.autoOrdinal[key] ?? 0;
          const probe = backhoeStroke(
            source,
            backhoeHeading(site.rotation, unit.excavationPlan),
            index,
            source.y
          );
          if (probe) {
            const point = orePointToEngine(probe.center),
              top = window.terrainManager?.sampleHeightAtEngine(point.x, point.z)?.y;
            const stroke =
              top === undefined
                ? undefined
                : backhoeStroke(
                    source,
                    backhoeHeading(site.rotation, unit.excavationPlan),
                    index,
                    top
                  );
            if (stroke?.reachable) {
              let clock = clocks.get(site.id);
              if (!clock || clock.progress !== unit.progress || clock.key !== key) {
                const old = rig.root.metadata.target;
                clock = {
                  progress: unit.progress,
                  elapsed: 0,
                  key,
                  from: new Vector3(old.x, old.y, old.z),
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
              const lower = Math.min(1, Math.max(0, (phase - 0.2) / 0.2)),
                pull = Math.min(1, Math.max(0, (phase - 0.4) / 0.6));
              const target = orePointToEngine({
                x: stroke.center.x + stroke.axis.x * (1 - 2 * pull),
                y: stroke.center.y + (1 - lower) * 1.8,
                z: stroke.center.z + stroke.axis.z * (1 - 2 * pull),
              });
              const parent = rig.root.parent as import('@babylonjs/core').TransformNode;
              parent.computeWorldMatrix(true);
              let localTarget = Vector3.TransformCoordinates(
                target,
                parent.getWorldMatrix().clone().invert()
              );
              if (phase < 0.2) {
                const t = phase / 0.2,
                  eased = t * t * (3 - 2 * t);
                localTarget = Vector3.Lerp(clock.from, localTarget, eased);
                localTarget.y += Math.sin(Math.PI * t);
              }
              poseBackhoe(rig, localTarget, pull);
              rig.root.metadata = {
                ...rig.root.metadata,
                mechanismActivity: activity.state,
                mechanismPhase: phase,
                stroke: index,
              };
            }
          }
        }
      }
      const dt = Math.min(0.1, scene.getEngine().getDeltaTime() / 1000);
      const deposit = unit?.oreDepositId ? data.ore?.deposits[unit.oreDepositId] : undefined;
      updateOreRig(drive, site, unit, deposit, dt * activity.rate);
      const spinning = !unit?.drill || unit.drill.phase === 'boring';
      drive.rotation.y = advanceMechanismPhase(drive.rotation.y, spinning ? activity.rate : 0, dt);
      drive.metadata = {
        ...drive.metadata,
        mechanismActivity: activity.state,
        mechanismRate: activity.rate,
        mechanismPhase: drive.rotation.y,
      };
    }
    animator.retain(live);
    for (const id of pumpCredits.keys()) if (!live.has(id)) pumpCredits.delete(id);
    for (const id of oreCursors.keys())
      if (!live.has(id)) {
        oreCursors.delete(id);
        clocks.delete(id);
      }
  });
  const stop = () => {
    if (observer) scene.onBeforeRenderObservable.remove(observer);
    started.delete(scene);
    animator.dispose();
    pumpCredits.clear();
    oreCursors.clear();
    clocks.clear();
  };
  scene.onDisposeObservable.addOnce(stop);
  return stop;
}
