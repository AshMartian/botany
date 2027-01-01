import { computed, watch } from 'vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useTerrainStore } from '@/stores/terrainStore';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildHeightStore } from '@/stores/buildHeightStore';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { structureSupport } from '@/models/building/StructureSupport';
import type { LevelReference } from '@/models/building/BuildHeight';
import { distance } from '@/models/building/SitePlan';
import { stationName } from '@/models/machines/ConnectionReadout';
import { localPosition } from '@/models/machines/Spatial';
import WorldManager from '@/models/terrain/WorldManager';

// Both construction cameras use the same floor references and saved grade planes.
export function useBuildHeightReferences() {
  const buildings = useBuildingStore(),
    colony = useColonyStore(),
    terrain = useTerrainStore(),
    height = useBuildHeightStore(),
    production = useProductionStore();
  const references = computed<LevelReference[]>(() => {
    const aim = colony.aim;
    if (!aim) return [];
    const origin = WorldManager.getSpatialOrigin();
    const nearby = buildings.placedBuildings.flatMap((site) => {
      if (site.id === buildings.worldBuild?.moving?.id || distance(site.position, aim) > 64)
        return [];
      if (site.blueprintId === 'living_dome_01') {
        const bed = production.data.biology?.beds[site.id];
        if (!bed || bed.growth < 1 || (bed.health ?? 1) <= 0) return [];
      }
      const source = BuildRegistry.getById(site.blueprintId);
      if (!source) return [];
      const support = structureSupport({
        ...source,
        floorPlan: site.floorPlan,
        foundationFootprint: site.foundationFootprint,
      });
      if (support.mode !== 'grade') return [];
      return [
        {
          id: 'site:' + site.id,
          label: stationName(site, colony.data.names),
          kind: support.kind,
          point: { ...site.position },
          floor: support.floor,
        },
      ];
    });
    const pads = Object.values(terrain.chunks).flatMap((chunk) =>
      (chunk.gradingLevels ?? []).flatMap((grade) => {
        const point = localPosition(grade.point, origin);
        if (![point.x, point.y, point.z].every(Number.isFinite) || distance(point, aim) > 64)
          return [];
        const samples = [
          [0, 0],
          [0.5, 0],
          [-0.5, 0],
          [0, 0.5],
          [0, -0.5],
        ];
        if (
          !samples.every(([x, z]) => {
            const y = window.terrainManager?.sampleHeightAtEngine(point.x + x, point.z + z)?.y;
            return y !== undefined && Math.abs(y - point.y) < 0.015;
          })
        )
          return [];
        return [
          { id: 'grade:' + chunk.chunkId + ':' + grade.id, label: 'Graded area', point, floor: 0 },
        ];
      })
    );
    return [...nearby, ...pads]
      .sort((a, b) => distance(a.point, aim) - distance(b.point, aim))
      .slice(0, 24);
  });
  watch(
    references,
    (levels) => {
      height.references = levels;
      // Matching captures a level. If its source moves or disappears, keep the
      // chosen plane as an explicit manual draft rather than mislabelling it.
      if (height.mode === 'level' && height.reference) {
        const reference = levels.find((r) => r.id === height.reference);
        if (!reference || Math.abs(reference.point.y + reference.floor - height.level) > 0.002) {
          height.reference = '';
          height.quoting = true;
        }
      }
    },
    { immediate: true }
  );
}
