import WorldManager from '@/models/terrain/WorldManager';
import type { LiveMapTile } from './LiveMapTypes';
import type { MapPoint } from './AtlasCoordinates';

export interface LandingCandidate {
  name: string;
  point: MapPoint;
  elevation: number;
  margin: number;
}
/** Candidates are above a hypothetical planning sea. They do not assert present water. */
export function shoreLandingCandidates(
  tile: Pick<LiveMapTile, 'width' | 'height' | 'heights'>,
  level: number
): LandingCandidate[] {
  if (!Number.isFinite(level)) return [];
  const candidates: Array<LandingCandidate & { score: number }> = [];
  for (let row = 2; row < tile.height - 2; row++) {
    const latitude = 90 - ((row + 0.5) / tile.height) * 180;
    if (Math.abs(latitude) > 60) continue;
    for (let col = 0; col < tile.width; col++) {
      const i = row * tile.width + col;
      const h = tile.heights[i];
      if (!Number.isFinite(h) || h < level + 12 || h > level + 70) continue;
      const neighbours = [
        tile.heights[i - tile.width],
        tile.heights[i + tile.width],
        tile.heights[row * tile.width + ((col + 1) % tile.width)],
        tile.heights[row * tile.width + ((col + tile.width - 1) % tile.width)],
      ];
      if (neighbours.some((n) => !Number.isFinite(n))) continue;
      const relief = Math.max(h, ...neighbours) - Math.min(h, ...neighbours);
      const shore = Math.min(...neighbours) <= level + 14;
      candidates.push({
        name: '',
        point: {
          x: ((col + 0.5) / tile.width) * WorldManager.WORLD_WIDTH,
          z: ((row + 0.5) / tile.height) * WorldManager.WORLD_HEIGHT,
        },
        elevation: h,
        margin: h - level,
        score: Math.abs(h - level - 24) + relief * 0.3 + (shore ? 0 : 12),
      });
    }
  }
  candidates.sort((a, b) => a.score - b.score);
  const chosen: LandingCandidate[] = [];
  for (const candidate of candidates) {
    if (
      chosen.some(({ point }) => {
        const dx = Math.abs(point.x - candidate.point.x);
        return (
          Math.hypot(Math.min(dx, WorldManager.WORLD_WIDTH - dx), point.z - candidate.point.z) <
          WorldManager.WORLD_WIDTH / 8
        );
      })
    )
      continue;
    chosen.push({
      ...candidate,
      name: ['Shore terrace', 'Basin rim', 'Coastal upland'][chosen.length],
    });
    if (chosen.length === 3) break;
  }
  return chosen;
}
