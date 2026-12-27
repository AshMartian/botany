import { toRaw } from 'vue';
import { fieldSoilCap } from '@/models/biology/Outdoor';
import { paintWild, paintRegions, wildView } from './WildView';
import { outdoorView } from './OutdoorView';
import { startExcavation } from './ExcavationService';
import { startOrePresentation } from './OrePresentationService';
import { startTankPresentation } from './TankPresentationService';
import { wiredSites } from '@/models/building/SitePlan';
import { siteLineMeshes } from './SiteLineMeshes';
import { coatedMetal } from '@/models/scene/SurfaceMaterials';
import { startOnboarding } from './OnboardingService';
import { startMachineActivity } from './MachineActivityService';
import { startStoragePresentation } from './StoragePresentationService';
import { useRecoveryStore } from '@/stores/recoveryStore';
import { startRecovery } from './RecoveryService';
import { useUtilityStore } from '@/stores/utilityStore';
import { Color3, Mesh, MeshBuilder, Scene, Vector3 } from '@babylonjs/core';
import { sceneGroundNavigation, startRovers } from './RoverService';
import WorldManager from '@/models/terrain/WorldManager';
import { useColonyStore } from '@/stores/colonyStore';
import { MATURE_LITRES, SEEDER } from '@/models/machines/Irrigation';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { useBuildingStore } from '@/stores/buildingStore';
import BuildingSpawnService from './BuildingSpawnService';
import { useQuestStore } from '@/stores/questStore';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';

function makeHose(scene: Scene, from: Vector3, to: Vector3) {
  const path: Vector3[] = [];
  const segments = Math.max(2, Math.ceil(Vector3.Distance(from, to) * 2));
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const p = Vector3.Lerp(from, to, t);
    const ground = window.terrainManager?.sampleHeightAtEngine(p.x, p.z);
    p.y = (ground?.y ?? p.y) + 0.09 + 0.55 * Math.pow(2 * t - 1, 6);
    path.push(p);
  }
  const mesh = MeshBuilder.CreateTube(
    'irrigation-hose',
    { path, radius: 0.075, tessellation: 8 },
    scene
  );
  mesh.isPickable = false;
  return mesh;
}

export function startIrrigation(scene: Scene) {
  const buildings = useBuildingStore();
  const machines = useMachineStore();
  const colony = useColonyStore();
  const production = useProductionStore();
  colony.initializeWaterFrame();
  void production.load();
  const excavation = startExcavation(scene);
  startOrePresentation(scene);
  startRovers(scene);
  startMachineActivity(scene);
  startStoragePresentation(scene);
  startTankPresentation(scene);
  startRecovery(scene);
  startOnboarding(scene);
  const renderLines = siteLineMeshes(scene);
  const ground = (x: number, z: number) => window.terrainManager?.sampleHeightAtEngine(x, z)?.y;
  const fields = outdoorView(toRaw(scene), ground);
  const forest = wildView(toRaw(scene), ground);
  const hoses = new Map<string, Mesh>();
  const flowing = coatedMetal(scene, 'irrigation-flow', '#198FAA', 'utility');
  flowing.emissiveColor = Color3.FromHexString('#074D61');
  const idle = coatedMetal(scene, 'irrigation-idle', '#805437', 'utility');
  const effect = BuildRegistry.getById(SEEDER)?.onPlacedEffect;
  let elapsed = 0;
  let lastOrigin = '';
  scene.onBeforeRenderObservable.add(() => {
    const delta = Math.min(1000, scene.getEngine().getDeltaTime());
    fields(toRaw(buildings.placedBuildings), toRaw(production.data).biology?.stands, delta / 1000);
    forest(toRaw(production.data).biology, WorldManager.getGlobalPlayerPosition(), delta / 1000);
    elapsed += delta;
    if (elapsed < 1000) return;
    elapsed -= 1000;
    if (!colony.initializeWaterFrame()) return;
    const origin = WorldManager.getGlobalPlayerPosition(),
      originKey = `${origin.x}:${origin.z}`;
    if (lastOrigin !== originKey) {
      for (const mesh of hoses.values()) mesh.dispose();
      hoses.clear();
      lastOrigin = originKey;
    }
    BuildingSpawnService.reconcileLegacyAnchors();
    void useUtilityStore().reconcile();
    void useRecoveryStore().reconcile();
    void production.tick(() => ({
      ...sceneGroundNavigation(scene),
      excavate: (site, state) => excavation.automate(site, state),
      mineOre: (site, state) => excavation.mineOre(site, state),
    }));
    useQuestStore().remember();
    const lines = production.data.lines ?? [];
    const disabled = machines.disabledBuildingIds;
    renderLines(
      buildings.placedBuildings,
      lines,
      wiredSites(buildings.placedBuildings, disabled, lines),
      disabled
    );
    const pipes = lines.filter((l) => l.kind === 'pipe' && !l.paused);
    const routes = machines.irrigation;
    const grid = machines.powerGridStats;
    const live = new Set<string>();
    for (const site of buildings.placedBuildings) {
      const route = routes.get(site.id);
      if (!route) continue;
      for (const target of route.links) {
        if (
          pipes.some(
            (l) =>
              (l.from === site.id && l.to === target.id) ||
              (l.to === site.id && l.from === target.id)
          )
        )
          continue;
        const key = JSON.stringify([site.id, target.id]);
        live.add(key);
        let mesh = hoses.get(key);
        if (!mesh) {
          const a = site.position,
            b = target.position;
          mesh = makeHose(scene, new Vector3(a.x, a.y, a.z), new Vector3(b.x, b.y, b.z));
          hoses.set(key, mesh);
        }
        mesh.material = route.litresPerMinute > 0 ? flowing : idle;
      }
    }
    for (const [key, mesh] of hoses)
      if (!live.has(key)) {
        mesh.dispose();
        hoses.delete(key);
      }
    const changed = colony.tick(
      buildings.placedBuildings,
      routes,
      grid.efficiency,
      grid.netPowerKw
    );
    for (const site of buildings.placedBuildings) {
      if (site.blueprintId !== SEEDER) continue;
      const { x, z } = site.position;
      if (!effect || !window.terrainManager) continue;
      // Reconcile newly streamed neighbours without adding another coat on reload.
      // Enriched ground persists after its pioneers die. Quantize the
      // splat so small changes in fertility do not churn streamed tiles.
      const quality = production.data.biology?.patches['field:' + site.id]?.quality ?? 0;
      const fraction = Math.max(
        (site.irrigatedLitres ?? 0) / MATURE_LITRES,
        Math.floor((quality / fieldSoilCap) * 8) / 8
      );
      if (!fraction) continue;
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
    if (window.terrainManager) {
      paintRegions(window.terrainManager.loadedChunks.values(), toRaw(production.data).biology);
      paintWild(
        window.terrainManager.loadedChunks.values(),
        toRaw(production.data).biology?.wild,
        origin
      );
    }
    if (changed.length)
      void buildings
        .saveIrrigation(changed)
        .catch((error) => console.error('Irrigation save failed', error));
  });
}
