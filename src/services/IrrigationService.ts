import { startColonyLighting } from './ColonyLighting';
import { sceneGroundNavigation } from './RoverService';
import { mineWorldPoint, mineRigClear, mineLiftRouteIssue } from './MineNavigation';
import { startMineLifts } from './MineLiftView';
import { startWeather } from './PlanetWeather';
import { useBorerStore } from '@/stores/borerStore';
import { postRenderTask } from './PostRenderTask';
import { sharedSimulationOwner } from './shared/SharedClient';
import { withSharedMutation, type RoomOwner } from './shared/SharedActions';
import { sharedActive } from './shared/WorldScope';
import performanceService from './PerformanceService';
import { startWorksites } from './WorksiteView';
import { toRaw } from 'vue';
import { fieldCover } from '@/models/biology/Outdoor';
import { paintWild, paintRegions, wildView } from './WildView';
import { outdoorView } from './OutdoorView';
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
import { colonyNavigation } from './ColonyNavigation';
import { startRovers } from './RoverService';
import WorldManager from '@/models/terrain/WorldManager';
import { useColonyStore } from '@/stores/colonyStore';
import { SEEDER } from '@/models/machines/Irrigation';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { useBuildingStore } from '@/stores/buildingStore';
import BuildingSpawnService from './BuildingSpawnService';
import { useQuestStore } from '@/stores/questStore';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';

export async function reconcileBeforeTick(room?: RoomOwner) {
  await useUtilityStore().reconcile(room);
  await useRecoveryStore().reconcile(room);
}

export function startIrrigation(scene: Scene) {
  startMineLifts(scene);
  const buildings = useBuildingStore();
  const machines = useMachineStore();
  const colony = useColonyStore();
  const production = useProductionStore();
  void colony.initializeWaterFrame();
  if (production.ready) void buildings.recoverPipeSplices();
  startWeather(scene, colony);
  const excavation = startExcavation(scene);
  startColonyLighting(scene);
  startOrePresentation(scene);
  startRovers(scene);
  startWorksites(scene);
  startMachineActivity(scene);
  startStoragePresentation(scene);
  startTankPresentation(scene);
  startRecovery(scene);
  startOnboarding(scene);
  const renderLines = siteLineMeshes(scene);
  const ground = (x: number, z: number) => window.terrainManager?.sampleHeightAtEngine(x, z)?.y;
  const fields = outdoorView(toRaw(scene), ground);
  const forest = wildView(toRaw(scene), ground);
  const effect = BuildRegistry.getById(SEEDER)?.onPlacedEffect;
  let elapsed = 0;
  let linesPending = false;
  const scheduleTick = postRenderTask(scene, () =>
    withSharedMutation(
      async (room) => {
        if (!(await colony.initializeWaterFrame(room))) return;
        BuildingSpawnService.reconcileLegacyAnchors(room);
        await reconcileBeforeTick(room);
        if (scene.isDisposed) return;
        const changed = await performanceService.measure('simulation.colony', () =>
          production.tick(
            (state) => ({
              ...colonyNavigation(scene, state, excavation),
              bore: (id, ledger, rig, power) =>
                useBorerStore().tick(excavation, id, ledger, rig, power),
              excavate: (site, ledger) => excavation.automateWork(site, ledger, true),
              mobileDrill: true,
              localRigGround: (height) => sceneGroundNavigation(scene, true, () => height).ground,
              minePoint: mineWorldPoint,
              rigClear: (point, height) => mineRigClear(scene, point, height),
              mineLiftClear: (site, state) => mineLiftRouteIssue(scene, site, state),
              extendMineLift: (site, state, from, to) =>
                excavation.extendMineLift(site, state, from, to),
              mineOre: (site, ledger) => excavation.mineOre(site, ledger, true),
            }),
            'colony',
            room
          )
        );
        performanceService.measure('simulation.quests', () => useQuestStore().remember());
        const state = await production.commandState(room);
        linesPending = true;
        for (const site of buildings.placedBuildings) {
          if (site.blueprintId !== SEEDER) continue;
          const { x, z } = site.position;
          if (!effect || !window.terrainManager) continue;
          // Reconcile newly streamed neighbours without adding another coat on reload.
          // A primed bed and underground mycelium alone leave bare ground.
          // Quantize the splat to avoid churning tiles as leaves grow.
          const fraction = Math.floor(fieldCover(state.biology?.stands?.[site.id]) * 8) / 8;
          if (!fraction) continue;
          const radius = effect.radius * Math.sqrt(fraction);
          for (const chunk of window.terrainManager.loadedChunks.values()) {
            const mesh = chunk.getMesh();
            if (!mesh?.isVisible || mesh.isDisposed()) continue;
            const { minimumWorld: min, maximumWorld: max } = mesh.getBoundingInfo().boundingBox;
            if (
              x + radius < min.x ||
              x - radius > max.x ||
              z + radius < min.z ||
              z - radius > max.z
            )
              continue;
            chunk.paintSplatAtLocal(
              x - mesh.position.x,
              z - mesh.position.z,
              radius,
              'moss',
              (effect.strength ?? 0.9) * Math.sqrt(fraction),
              'minimum',
              room
            );
          }
        }
        if (window.terrainManager) {
          paintRegions(window.terrainManager.loadedChunks.values(), toRaw(state).biology);
          const origin = WorldManager.getGlobalPlayerPosition();
          paintWild(
            window.terrainManager.loadedChunks.values(),
            toRaw(state).biology?.wild,
            origin,
            room
          );
        }
        if (!room && changed.length)
          await buildings
            .saveIrrigation(changed, room)
            .catch((error) => console.error('Irrigation save failed', error));
      },
      undefined,
      'tick'
    )
  );
  scene.onBeforeRenderObservable.add(() => {
    if (linesPending) {
      linesPending = false;
      renderLines(
        toRaw(buildings.placedBuildings),
        toRaw(production.data.lines ?? []),
        machines.irrigation
      );
    }
    const delta = Math.min(1000, scene.getEngine().getDeltaTime());
    fields(toRaw(buildings.placedBuildings), toRaw(production.data).biology?.stands, delta / 1000);
    forest(toRaw(production.data).biology, WorldManager.getGlobalPlayerPosition(), delta / 1000);
    // Keep at most one second of debt while a previous durable commit settles.
    elapsed = Math.min(1000 + delta, elapsed + delta);
    const idleSharedColony =
      sharedActive() && !buildings.placedBuildings.length && !colony.data.settlers;
    // Leave crop transactions exclusive, and advance shared time on just the leased client.
    if (
      elapsed >= 1000 &&
      !production.busy &&
      !idleSharedColony &&
      sharedSimulationOwner() &&
      scheduleTick()
    )
      elapsed -= 1000;
  });
}
