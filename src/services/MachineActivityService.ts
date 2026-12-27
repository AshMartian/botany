import { operator } from '@/models/machines/ToolControl';
import type { Scene } from '@babylonjs/core';
import { pilotedExcavator } from '@/models/machines/ExcavatorDrive';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';
import { useAppStore } from '@/stores/appStore';
import { advanceMechanismPhase, excavatorWorkEligible, machineActivity } from './MachineActivity';

const started = new WeakSet<Scene>();
/** Presentation only. Animation cannot collect, consume, repair or persist resources. */
export function startMachineActivity(scene: Scene) {
  if (started.has(scene)) return;
  started.add(scene);
  const production = useProductionStore(),
    buildings = useBuildingStore(),
    machines = useMachineStore();
  const oreCursors = new Map<string, number | undefined>();
  const observer = scene.onBeforeRenderObservable.add(() => {
    if (scene.isDisposed || document.hidden || useAppStore().mapOpen) return;
    const powerFraction = machines.powerGridStats.efficiency;
    const live = new Set<string>();
    for (const site of buildings.placedBuildings) {
      if (site.blueprintId !== 'excavator_01') continue;
      live.add(site.id);
      const drive = scene.getTransformNodeByName(`placed_${site.id}_auger_drive`);
      if (!drive || drive.isDisposed()) continue;
      const unit = production.data.units[site.id];
      const previousCursor = oreCursors.get(site.id),
        cursor = unit?.oreCursor;
      const oreCursorAdvanced =
        previousCursor !== undefined && cursor !== undefined && cursor > previousCursor;
      oreCursors.set(site.id, cursor);
      const activity = machineActivity({
        enabled:
          operator.value?.id !== site.id &&
          pilotedExcavator.value !== site.id &&
          machines.isMachineEnabled(site.id),
        powerFraction,
        condition: unit?.condition,
        canWork:
          production.ready && excavatorWorkEligible(site, production.data, oreCursorAdvanced),
      });
      drive.rotation.y = advanceMechanismPhase(
        drive.rotation.y,
        activity.rate,
        scene.getEngine().getDeltaTime() / 1000
      );
      drive.metadata = {
        ...drive.metadata,
        mechanismActivity: activity.state,
        mechanismRate: activity.rate,
        mechanismPhase: drive.rotation.y,
      };
    }
    for (const id of oreCursors.keys()) if (!live.has(id)) oreCursors.delete(id);
  });
  const stop = () => {
    if (observer) scene.onBeforeRenderObservable.remove(observer);
    started.delete(scene);
    oreCursors.clear();
  };
  scene.onDisposeObservable.addOnce(stop);
  return stop;
}
