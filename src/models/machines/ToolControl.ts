import { shallowRef } from 'vue';
import type { WorldPoint } from './Spatial';
import type { ProductionSite, ProductionState } from './Production';
import { oreWorkStrokes } from '../terrain/OreWorkPlan';
import { orePointInFrame } from '../terrain/OreCoordinates';

export interface Aim {
  tool: 'bucket' | 'bore' | 'vein';
  heading: number;
  reach: number;
  pitch: number;
}
export interface ToolResult {
  pending?: boolean;
  status: string;
  credited?: boolean;
  /** Positive terrain removal, exposed only after the operator transaction commits. */
  receipt?: { id: string; volume: number };
}
export interface ToolSession {
  id: string;
  tool?: Aim['tool'];
  shot?: Aim;
  result?: ToolResult;
}
export type Operate = (site: ProductionSite, state: ProductionState, shot: Aim) => ToolResult;

// Control belongs to the open cab. Only completed work, never held controls,
// enters the durable ledger. A shot is acknowledged after the save commits.
export const operator = shallowRef<ToolSession>();

export function toolTarget(anchor: WorldPoint, state: ProductionState, id: string, aim: Aim) {
  if (aim.tool === 'vein') {
    const u = state.units[id],
      ore = u?.oreDepositId && state.ore?.deposits[u.oreDepositId];
    if (!ore || ore.spent >= ore.capacity) return;
    const center = orePointInFrame(ore.center, ore.frame, anchor);
    const i = u.oreCursor ?? 0;
    const next = oreWorkStrokes(anchor, { ...ore, center })[i];
    if (!next) return;
    return { ...next, index: i };
  }
  if (
    ![aim.heading, aim.reach, aim.pitch].every(Number.isFinite) ||
    aim.heading < 0 ||
    aim.heading >= 360 ||
    aim.pitch < 0 ||
    aim.pitch > 60 ||
    aim.reach < 3.5 ||
    aim.reach > 7
  )
    return;
  const bucket = aim.tool === 'bucket';
  const azimuth = (aim.heading * Math.PI) / 180;
  const down = (aim.pitch * Math.PI) / 180;
  let index = 0;
  // Each shaft advances only into the next overlapping sphere. Recover the
  // face from committed solids after a save, heading change or machine swap.
  const collar = ['feed', anchor.x, anchor.y, anchor.z, aim.heading].join(':');
  // All pitches share the same mouth four metres ahead of the rig.
  const strokeKey = (n: number) => (n === 0 ? collar : [collar, aim.pitch, n].join(':'));
  if (!bucket) {
    const history = new Set(
      Object.values(state.excavation?.patches ?? {}).flatMap((p) => p.cuts.map((c) => c.id))
    );
    while (history.has(strokeKey(index))) index++;
    if (index > 16) return;
  }
  const distance = bucket ? aim.reach : 4 + 1.25 * index * Math.cos(down);
  const depth = bucket ? 0.4 : 0.55 + 1.25 * index * Math.sin(down);
  const center = {
    x: anchor.x + Math.sin(azimuth) * distance,
    y: anchor.y - depth,
    z: anchor.z - Math.cos(azimuth) * distance,
  };
  return {
    center,
    radius: bucket ? 1.25 : 1.4,
    index,
    strokeId: bucket
      ? ['bucket', id, center.x.toFixed(3), center.y.toFixed(3), center.z.toFixed(3)].join(':')
      : strokeKey(index),
  };
}
