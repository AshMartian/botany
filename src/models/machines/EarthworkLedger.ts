import type { EarthworkRequest } from '@/models/terrain/BulkEarthworksTypes';
import type { TerrainChunkData } from '@/stores/terrainStore';
import { settleEarthwork, bulkRequestIssue } from '@/models/terrain/BulkEarthworksPlan';
export const EARTHWORK_LEDGER_KEY = 'terraform-earthworks-v1';
export interface EarthworkSavedVertex {
  x: number;
  z: number;
  before: number;
  after: number;
  savedBefore: number | null;
}
export interface EarthworkSavedChunk {
  template: Omit<TerrainChunkData, 'vertexData' | 'baseGrid'>;
  id: string;
  resolution: number;
  baseGrid: number[];
  vertices: EarthworkSavedVertex[];
}
export interface EarthworkReceipt {
  id: string;
  playerId: string;
  phase: 'prepared' | 'applied' | 'refund';
  request: EarthworkRequest;
  chunks: EarthworkSavedChunk[];
  needed: number;
  yielded: number;
  carryBefore: number;
  carryAfter: number;
  cutVolume: number;
  fillVolume: number;
}
export interface EarthworkLedger {
  version: 1;
  carry: Record<string, number>;
  pending: EarthworkReceipt | null;
}
function record(v: unknown): v is Record<string, any> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
export function restoreEarthworkLedger(value: unknown): EarthworkLedger {
  if (value === undefined) return { version: 1, carry: {}, pending: null };
  if (!record(value)) throw Error('Invalid earthwork recovery ledger.');
  const parsed = value as Record<string, any>;
  if (
    !record(value) ||
    parsed.version !== 1 ||
    !record(parsed.carry) ||
    !(parsed.pending === null || record(parsed.pending))
  )
    throw Error('Invalid earthwork recovery ledger.');
  for (const [id, q] of Object.entries(parsed.carry))
    if (!id || typeof q !== 'number' || !Number.isFinite(q) || q < 0 || q >= 4)
      throw Error('Invalid earthwork fractional carry.');
  const r = parsed.pending;
  if (r) {
    if (
      !r.id ||
      typeof r.id !== 'string' ||
      !r.playerId ||
      typeof r.playerId !== 'string' ||
      !['prepared', 'applied', 'refund'].includes(r.phase) ||
      !record(r.request) ||
      !Array.isArray(r.request.points) ||
      r.request.points.length < 3 ||
      r.request.points.length > 16 ||
      r.request.points.some(
        (p: any) => !record(p) || !Number.isFinite(p.x) || !Number.isFinite(p.z)
      ) ||
      !['flatten', 'raise', 'lower'].includes(r.request.mode) ||
      typeof r.request.useStorage !== 'boolean' ||
      !Array.isArray(r.chunks) ||
      !r.chunks.length ||
      r.chunks.length > 9
    )
      throw Error('Invalid earthwork recovery receipt.');
    if (bulkRequestIssue(r.request)) throw Error('Invalid earthwork recovery request.');
    if (
      ![r.needed, r.yielded].every((q) => Number.isSafeInteger(q) && q >= 0) ||
      (r.needed && r.yielded) ||
      ![r.carryBefore, r.carryAfter].every((q) => Number.isFinite(q) && q >= 0 && q < 4) ||
      ![r.cutVolume, r.fillVolume].every((q) => Number.isFinite(q) && q >= 0)
    )
      throw Error('Invalid earthwork recovery balance.');
    let count = 0;
    const chunks = new Set<string>();
    const physicalSamples = new Set<string>();
    let actualCut = 0,
      actualFill = 0;
    for (const c of r.chunks) {
      if (
        !record(c) ||
        typeof c.id !== 'string' ||
        !/^\d+_\d+$/.test(c.id) ||
        chunks.has(c.id) ||
        c.resolution !== 128 ||
        !Array.isArray(c.baseGrid) ||
        c.baseGrid.length !== 128 ** 2 ||
        !c.baseGrid.every(Number.isFinite) ||
        !Array.isArray(c.vertices) ||
        !c.vertices.length ||
        !record(c.template) ||
        c.template.chunkId !== c.id ||
        c.template.width !== 128 ||
        c.template.height !== 128 ||
        !record(c.template.defaultVertexData) ||
        !Array.isArray(c.template.resourceNodes) ||
        c.template.resourceNodes.length > 4096 ||
        typeof c.template.updatedAt !== 'string'
      )
        throw Error('Invalid earthwork recovery terrain.');
      chunks.add(c.id);
      const [cx, cz] = c.id.split('_').map(Number);
      if (cx > 143 || cz > 71) throw Error('Earthwork receipt is outside the planet.');
      const seen = new Set<string>();
      for (const v of c.vertices) {
        const key = v?.x + ',' + v?.z;
        if (
          !record(v) ||
          !Number.isInteger(v.x) ||
          !Number.isInteger(v.z) ||
          v.x < 0 ||
          v.x >= 128 ||
          v.z < 0 ||
          v.z >= 128 ||
          !Number.isFinite(v.before) ||
          !Number.isFinite(v.after) ||
          !(v.savedBefore === null || Number.isFinite(v.savedBefore)) ||
          seen.has(key)
        )
          throw Error('Invalid earthwork recovery vertex.');
        seen.add(key);
        count++;
        const gx = cx * 127 + v.x,
          gz = cz * 127 + v.z,
          physical = gx + ',' + gz;
        if (!physicalSamples.has(physical)) {
          physicalSamples.add(physical);
          const area =
              (128 / 127) ** 2 *
              (gx === 0 || gx === 144 * 127 ? 0.5 : 1) *
              (gz === 0 || gz === 72 * 127 ? 0.5 : 1),
            delta = v.after - v.before;
          if (delta > 0) actualFill += delta * area;
          else actualCut -= delta * area;
        }
      }
    }
    if (count > 4096 * 4 || physicalSamples.size > 4096)
      throw Error('Earthwork recovery work budget exceeded.');
    if (
      Math.abs(actualCut - r.cutVolume) > 1e-7 * Math.max(1, actualCut) ||
      Math.abs(actualFill - r.fillVolume) > 1e-7 * Math.max(1, actualFill)
    )
      throw Error('Earthwork receipt terrain volume does not balance.');
    const balance = settleEarthwork(r.fillVolume, r.cutVolume, r.carryBefore);
    if (
      balance.regolithNeeded !== r.needed ||
      balance.regolithYield !== r.yielded ||
      balance.remainderAfter !== r.carryAfter
    )
      throw Error('Earthwork receipt does not balance.');
  }
  return JSON.parse(JSON.stringify(value)) as EarthworkLedger;
}
