import WorldManager from '@/models/terrain/WorldManager';

export interface MapFramePoint {
  x: number;
  z: number;
}
/** Read-only map projection over current main's raster gameplay; never changes terrain or travel. */
export function getMapRuntimeFrame() {
  const player = WorldManager.getGlobalPlayerPosition();
  const origin = { x: player.x, z: player.z };
  return {
    chart: 'raster' as const,
    nativeCaps: false as const,
    interpolation: 'bilinear' as const,
    origin,
    engineToGeographic: (point: MapFramePoint): MapFramePoint => ({
      x: point.x + origin.x,
      z: point.z + origin.z,
    }),
    geographicToEngine: (point: MapFramePoint): MapFramePoint => ({
      x: point.x - origin.x,
      z: point.z - origin.z,
    }),
    engineToNative: (point: MapFramePoint): MapFramePoint => ({
      x: point.x + origin.x,
      z: point.z + origin.z,
    }),
    projectGeographic: (point: MapFramePoint): MapFramePoint => ({ x: point.x, z: point.z }),
  };
}
