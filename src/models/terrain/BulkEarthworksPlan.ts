import { polygonDistance } from '@/models/building/PadPolygon';
import { bulkOutlineIssue } from './BulkEarthworksOutline';
import type { EarthworkPoint, EarthworkRequest } from './BulkEarthworksTypes';
export const EARTHWORK_REACH = 14;
export const EARTHWORK_MAX_SAMPLES = 4096;
export const EARTHWORK_MAX_CHUNKS = 9;
export const EARTHWORK_BLEND = 1.25;
export const EARTHWORK_VOLUME_PER_REGOLITH = 4;
export interface BulkEarthSample {
  key: string;
  point: EarthworkPoint;
  height: number;
  area: number;
  quantize?: (height: number) => number;
}
export interface BulkEarthEdit {
  key: string;
  point: EarthworkPoint;
  before: number;
  after: number;
  area: number;
}
export function settleEarthwork(fill: number, cut: number, remainder: number) {
  if (
    ![fill, cut, remainder].every(Number.isFinite) ||
    fill < 0 ||
    cut < 0 ||
    remainder < 0 ||
    remainder >= 4
  )
    throw Error('Invalid earthwork volume account.');
  const balance = remainder + cut - fill,
    units = Math.floor(balance / EARTHWORK_VOLUME_PER_REGOLITH),
    after = balance - units * EARTHWORK_VOLUME_PER_REGOLITH;
  if (!Number.isSafeInteger(units) || !Number.isFinite(after) || after < 0 || after >= 4)
    throw Error('Earthwork volume account overflow.');
  return {
    regolithNeeded: Math.max(0, -units),
    regolithYield: Math.max(0, units),
    remainderBefore: remainder,
    remainderAfter: after,
  };
}
export function bulkRequestIssue(request: EarthworkRequest): string {
  const geometry = bulkOutlineIssue(request.points);
  if (geometry) return geometry;
  if (!['flatten', 'raise', 'lower'].includes(request.mode))
    return 'Choose flatten, raise, or lower.';
  if (typeof request.useStorage !== 'boolean')
    return 'Choose whether nearby Storage Zones may be used.';
  if (!Number.isFinite(request.player?.x) || !Number.isFinite(request.player?.z))
    return 'Player position unavailable.';
  if (
    request.mode === 'flatten'
      ? !Number.isFinite(request.target)
      : !Number.isFinite(request.delta) || request.delta! < 0.25 || request.delta! > 2
  )
    return 'Choose a finite grade or a change from 0.25 to 2 m.';
  return '';
}
/** Area-lumped bilinear control volumes. Unique grid samples are supplied once, including seam copies. */
export function planBulkEarthworks(
  request: EarthworkRequest,
  samples: readonly BulkEarthSample[],
  remainder: number
) {
  const issue = bulkRequestIssue(request);
  if (issue) throw Error(issue);
  if (samples.length > EARTHWORK_MAX_SAMPLES)
    throw Error('Area exceeds the earthwork sample budget.');
  const outline = [...request.points],
    edits: BulkEarthEdit[] = [],
    seen = new Set<string>();
  let cutVolume = 0,
    fillVolume = 0;
  for (const sample of samples) {
    if (seen.has(sample.key)) throw Error('Duplicate earthwork sample.');
    seen.add(sample.key);
    if (
      ![sample.point.x, sample.point.z, sample.height, sample.area].every(Number.isFinite) ||
      sample.area <= 0
    )
      throw Error('Invalid earthwork sample.');
    const distance = polygonDistance(outline, sample.point.x, sample.point.z);
    if (distance >= EARTHWORK_BLEND) continue;
    if (
      Math.hypot(sample.point.x - request.player.x, sample.point.z - request.player.z) >
      EARTHWORK_REACH + 1e-7
    )
      throw Error('Keep every affected ground sample within 14 m of the player.');
    const t = Math.max(0, Math.min(1, 1 - Math.max(0, distance) / EARTHWORK_BLEND)),
      weight = t * t * (3 - 2 * t);
    const desired =
      request.mode === 'flatten'
        ? request.target! - sample.height
        : (request.mode === 'raise' ? 1 : -1) * request.delta!;
    const after = (sample.quantize ?? Math.fround)(sample.height + desired * weight),
      delta = after - sample.height;
    if (!Number.isFinite(after)) throw Error('Invalid target grade.');
    if (delta === 0) continue;
    if (delta > 0) fillVolume += delta * sample.area;
    else cutVolume -= delta * sample.area;
    edits.push({
      key: sample.key,
      point: { ...sample.point },
      before: sample.height,
      after,
      area: sample.area,
    });
  }
  return {
    edits,
    cutVolume,
    fillVolume,
    netVolume: fillVolume - cutVolume,
    ...settleEarthwork(fillVolume, cutVolume, remainder),
  };
}
