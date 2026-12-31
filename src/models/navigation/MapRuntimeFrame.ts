import { Vector3 } from '@babylonjs/core';
import WorldManager from '@/models/terrain/WorldManager';
import { projectTerrain, unprojectTerrain } from '@/models/terrain/PlanetTopology';
export interface MapFramePoint {
  x: number;
  z: number;
}
/** Snapshot the active terrain chart without changing map or travel state. */
export function getMapRuntimeFrame() {
  const origin = WorldManager.getTerrainOrigin(),
    chart = WorldManager.terrainChart;
  const native = (p: MapFramePoint) => ({ x: p.x + origin.x, z: p.z + origin.z });
  const project = (p: MapFramePoint) => {
    const q = projectTerrain(p, chart);
    if (chart === 'raster') q.x += Math.round((origin.x - q.x) / 18432) * 18432;
    return q;
  };
  return {
    chart,
    nativeCaps: true as const,
    interpolation: 'triangle' as const,
    origin,
    engineToGeographic: (p: MapFramePoint) => unprojectTerrain(native(p), chart),
    geographicToEngine: (p: MapFramePoint) => {
      const q = project(p);
      return { x: q.x - origin.x, z: q.z - origin.z };
    },
    engineToNative: native,
    projectGeographic: project,
  };
}
