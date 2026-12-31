import { quarryInFrame, type QuarryPlan } from '@/models/terrain/QuarryPlan';
import { viewPoint } from '@/models/terrain/GeologyView';
import { activeOreFrame, orePointToEngine } from '@/models/terrain/OreCoordinates';
import type { VolumePoint } from '@/models/terrain/VolumeTypes';
/** Keep the work order's metric depths aligned with the existing geology view. */
export function quarryAtWorkface(plan: QuarryPlan, source: VolumePoint) {
  const frame = activeOreFrame();
  const base = viewPoint(plan.base, plan, frame, (x, z) => {
    const e = orePointToEngine({ x, y: 0, z });
    return globalThis.terrainManager?.sampleHeightAtEngine(e.x, e.z)?.y;
  });
  return quarryInFrame(plan, frame, plan.surfaceY + base.y - plan.base.y, source);
}
