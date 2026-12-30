import { useBorerStore } from '@/stores/borerStore';
import { startWorksites } from './WorksiteView';
import { toRaw } from 'vue';
import { startExcavation } from './ExcavationService';
import { startOrePresentation } from './OrePresentationService';
import { startTankPresentation } from './TankPresentationService';
import { siteLineMeshes } from './SiteLineMeshes';
import { startOnboarding } from './OnboardingService';
import { startMachineActivity } from './MachineActivityService';
import { startStoragePresentation } from './StoragePresentationService';
import { useRecoveryStore } from '@/stores/recoveryStore';
import { startRecovery } from './RecoveryService';
import { useUtilityStore } from '@/stores/utilityStore';
import { Scene } from '@babylonjs/core';
import { sceneGroundNavigation, startRovers } from './RoverService';
import { useColonyStore } from '@/stores/colonyStore';
import { MATURE_LITRES, SEEDER } from '@/models/machines/Irrigation';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { useBuildingStore } from '@/stores/buildingStore';
import BuildingSpawnService from './BuildingSpawnService';
import { useQuestStore } from '@/stores/questStore';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';

export function startIrrigation(scene: Scene) {
  const buildings = useBuildingStore();
  const machines = useMachineStore();
  const colony = useColonyStore();
  const production = useProductionStore();
  colony.initializeWaterFrame();
  void production.load().then((ready) => {
    if (ready) void buildings.recoverPipeSplices();
  });
  const excavation = startExcavation(scene);
  startOrePresentation(scene);
  startRovers(scene);
  startWorksites(scene);
  startMachineActivity(scene);
  startStoragePresentation(scene);
  startTankPresentation(scene);
  startRecovery(scene);
  startOnboarding(scene);
  const renderLines = siteLineMeshes(scene);
  const effect = BuildRegistry.getById(SEEDER)?.onPlacedEffect;
  let elapsed = 0;
  let linesPending = false;
  scene.onBeforeRenderObservable.add(() => {
    // Keep the simulation transaction intact. Route geometry and machine
    // indicators can consume its committed state on the next frame.
    if (linesPending) {
      linesPending = false;
      renderLines(
        toRaw(buildings.placedBuildings),
        toRaw(production.data.lines ?? []),
        machines.irrigation
      );
    }
    elapsed += Math.min(1000, scene.getEngine().getDeltaTime());
    if (elapsed < 1000) return;
    elapsed -= 1000;
    if (!colony.initializeWaterFrame()) return;
    BuildingSpawnService.reconcileLegacyAnchors();
    void useUtilityStore().reconcile();
    void useRecoveryStore().reconcile();
    const routes = machines.irrigation;
    void production.tick(
      () => ({
        ...sceneGroundNavigation(scene),
        bore: (id, state, rig, power) => useBorerStore().tick(excavation, id, state, rig, power),
        excavate: (site, state) => excavation.automateWork(site, state),
        mobileDrill: true,
        mineOre: (site, state) => excavation.mineOre(site, state),
      }),
      routes
    );
    useQuestStore().remember();
    linesPending = true;
    const grid = machines.powerGridStats;
    const changed = colony.tick(
      buildings.placedBuildings,
      routes,
      grid.efficiency,
      grid.netPowerKw
    );
    for (const site of buildings.placedBuildings) {
      if (site.blueprintId !== SEEDER) continue;
      const { x, z } = site.position;
      if (!effect || !site.irrigatedLitres || !window.terrainManager) continue;
      // Reconcile newly streamed neighbours without adding another coat on reload.
      const fraction = site.irrigatedLitres / MATURE_LITRES;
      const radius = effect.radius * Math.sqrt(fraction);
      for (const chunk of window.terrainManager.loadedChunks.values()) {
        const mesh = chunk.getMesh();
        if (!mesh?.isVisible || mesh.isDisposed()) continue;
        const { minimumWorld: min, maximumWorld: max } = mesh.getBoundingInfo().boundingBox;
        if (x + radius < min.x || x - radius > max.x || z + radius < min.z || z - radius > max.z)
          continue;
        chunk.paintSplatAtLocal(
          x - mesh.position.x,
          z - mesh.position.z,
          radius,
          'moss',
          (effect.strength ?? 0.9) * Math.sqrt(fraction),
          'minimum'
        );
      }
    }
    if (changed.length)
      void buildings
        .saveIrrigation(changed)
        .catch((error) => console.error('Irrigation save failed', error));
  });
}
