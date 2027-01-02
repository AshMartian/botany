import { volumeGridHeight } from './VolumeGrid';
import { validGeologyRegistration, type GeologyRegistration } from './GeologyRegistration';
import type { VolumeBrush, VolumePatch } from './VolumeTypes';

export interface SavedVolumePatch extends VolumePatch {
  registration?: GeologyRegistration;
  chunkX: number;
  chunkZ: number;
  gridX: number;
  gridZ: number;
  resolution: number;
  frame?: 'raster' | 'north' | 'south';
}

export interface ExcavationState {
  version: 1;
  patches: Record<string, SavedVolumePatch>;
  removedVolume: number;
  manualRemainder: number;
  autoOrdinal: Record<string, number>;
  /** Excavated cubic metres awaiting processing, anchored to the global 12 m deposit. */
  autoRemainder?: Record<string, number>;
  /** Durable scoop cooldown in milliseconds; absent in older saves. */
  manualReadyAt?: number;
  /** Cumulative uniquely paid/backfilled cubic metres; does not rewind extraction. */
  filledVolume?: number;
}

export const MAX_EXCAVATION_PATCHES = 4096;
// A full 360-cell Terr-C workface needs 160 accepted cuts in its busiest sector.
export const MAX_EXCAVATION_CUTS = 256;
// Independent bounded compact-column allowance preserves full legacy histories.
export const MAX_QUARRY_COLUMNS = 256;
export function withinExcavationCutBudget(cuts: readonly VolumeBrush[]) {
  const columns = cuts.filter((c) => c?.quarryColumn).length;
  return columns <= MAX_QUARRY_COLUMNS && cuts.length - columns <= MAX_EXCAVATION_CUTS;
}
const MAX_COORDINATE = 1e9;
export const MAX_EXCAVATION_VOLUME = 1e12;
export const MAX_EXCAVATION_FILLS = 128;
// Count serialized sector/chart copies, not just unique edit IDs. Bound this
// before walking every number so an oversized save cannot monopolize hydration.
export const MAX_FILL_VERTICES = 65536;
export const MAX_FILL_TRIANGLES = 131072;
export const MAX_SAVED_FILLS = 4096;
const SECTOR_CELLS = 8;
export const REGOLITH_VOLUME = 4;

export function newExcavation(): ExcavationState {
  return { version: 1, patches: {}, removedVolume: 0, manualRemainder: 0, autoOrdinal: {} };
}

function record(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );
}

function finite(value: unknown, low = -MAX_COORDINATE, high = MAX_COORDINATE): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= low && value <= high;
}

function integer(value: unknown, low: number, high: number): value is number {
  return finite(value, low, high) && Number.isInteger(value);
}

function key(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 256 &&
    !['__proto__', 'constructor', 'prototype'].includes(value)
  );
}

export function isVolumeBrush(value: unknown): value is VolumeBrush {
  if (
    !record(value) ||
    !key(value.id) ||
    !record(value.center) ||
    !finite(value.center.x) ||
    !finite(value.center.y) ||
    !finite(value.center.z) ||
    !finite(value.radius, 0.001, 64)
  )
    return false;
  if (value.backfilled !== undefined && value.backfilled !== true) return false;
  if (value.profile !== undefined && value.profile !== 'rough-v1') return false;
  if (value.axis !== undefined) {
    const v = value.axis;
    if (!record(v) || !finite(v.x) || !finite(v.y) || !finite(v.z)) return false;
    if (!finite(Math.hypot(v.x, v.y, v.z), 0.001, value.quarryColumn === true ? 2048 : 64))
      return false;
  }
  if (
    value.quarryColumn !== undefined &&
    (value.quarryColumn !== true ||
      !value.axis ||
      (value.axis as { x: number; z: number; y: number }).x !== 0 ||
      (value.axis as { z: number }).z !== 0 ||
      (value.axis as { y: number }).y <= 0)
  )
    return false;
  if (
    value.floorSlope !== undefined &&
    (!value.quarryColumn ||
      !record(value.floorSlope) ||
      !finite(value.floorSlope.x, -1.5, 1.5) ||
      !finite(value.floorSlope.z, -1.5, 1.5))
  )
    return false;
  if (value.protectedColumns === undefined) return true;
  if (!Array.isArray(value.protectedColumns) || value.protectedColumns.length > 256) return false;
  return value.protectedColumns.every(
    (column: unknown) =>
      record(column) &&
      finite(column.x) &&
      finite(column.z) &&
      finite(column.radius, 0.001, 256) &&
      finite(column.top) &&
      finite(column.bottom) &&
      column.top > column.bottom &&
      column.top - column.bottom <= 4096
  );
}

export function isSavedVolumePatch(value: unknown): value is SavedVolumePatch {
  if (
    !record(value) ||
    !key(value.key) ||
    !record(value.origin) ||
    !finite(value.origin.x) ||
    !finite(value.origin.y) ||
    !finite(value.origin.z) ||
    !finite(value.width, 0.001, 256) ||
    !finite(value.depth, 0.001, 256)
  )
    return false;
  if (value.registration !== undefined && !validGeologyRegistration(value.registration))
    return false;
  if (value.frame !== undefined && !['raster', 'north', 'south'].includes(String(value.frame)))
    return false;
  if (
    !integer(value.chunkX, -1e7, 1e7) ||
    !integer(value.chunkZ, -1e7, 1e7) ||
    !integer(value.resolution, 2, 4097) ||
    !integer(value.gridX, 0, value.resolution - 2) ||
    !integer(value.gridZ, 0, value.resolution - 2)
  )
    return false;
  if (
    value.gridX % SECTOR_CELLS !== 0 ||
    value.gridZ % SECTOR_CELLS !== 0 ||
    value.nx !== Math.min(SECTOR_CELLS + 1, value.resolution - value.gridX) ||
    value.nz !== Math.min(SECTOR_CELLS + 1, value.resolution - value.gridZ)
  )
    return false;
  const floor = value.origin.y;
  if (
    !Array.isArray(value.heights) ||
    value.heights.length !== Number(value.nx) * Number(value.nz) ||
    !value.heights.every(
      (height: unknown) => finite(height) && height > floor && height - floor <= 4096
    )
  )
    return false;
  if (value.fills !== undefined) {
    if (!Array.isArray(value.fills) || value.fills.length > MAX_EXCAVATION_FILLS) return false;
    const ids = new Set<string>();
    let lastCut = -1,
      lastFall = -1;
    const fallCuts: number[] = [];
    for (const fall of Array.isArray(value.settlements) ? value.settlements : []) {
      if (
        !record(fall) ||
        !integer(fall.afterCut, 0, Array.isArray(value.cuts) ? value.cuts.length : 0)
      )
        return false;
      fallCuts.push(fall.afterCut);
    }
    for (const fill of value.fills) {
      if (
        !record(fill) ||
        !key(fill.id) ||
        ids.has(fill.id) ||
        !integer(fill.afterCut, 0, Array.isArray(value.cuts) ? value.cuts.length : 0) ||
        !integer(
          fill.afterFall,
          0,
          Array.isArray(value.settlements) ? value.settlements.length : 0
        ) ||
        !isVolumeBrush(fill.brush) ||
        fill.brush.axis !== undefined ||
        fill.brush.protectedColumns !== undefined ||
        fill.brush.quarryColumn !== undefined ||
        fill.brush.floorSlope !== undefined ||
        !finite(fill.verticalScale, 0.001, 1) ||
        (fill.ceilingY !== undefined && !finite(fill.ceilingY))
      )
        return false;
      if (fill.yaw !== undefined && !finite(fill.yaw, -2 * Math.PI, 2 * Math.PI)) return false;
      if (fill.material === undefined) return false;
      if (fill.material !== undefined) {
        const m = fill.material;
        if (
          !record(m) ||
          !record(m.origin) ||
          ![m.origin.x, m.origin.y, m.origin.z].every((v) => finite(v)) ||
          !Array.isArray(m.positions) ||
          !Array.isArray(m.indices) ||
          m.positions.length > 12288 ||
          m.indices.length > 24576 ||
          (m.tolerance !== undefined && !finite(m.tolerance, 0, 0.001)) ||
          ((m.mergeFromVert !== undefined || m.mergeToVert !== undefined) &&
            (!Array.isArray(m.mergeFromVert) ||
              !Array.isArray(m.mergeToVert) ||
              m.mergeFromVert.length !== m.mergeToVert.length ||
              m.mergeFromVert.length > m.positions.length / 3 ||
              ![...m.mergeFromVert, ...m.mergeToVert].every((i) =>
                integer(i, 0, (m.positions as unknown[]).length / 3 - 1)
              ))) ||
          m.positions.length % 3 ||
          m.indices.length % 3 ||
          !m.positions.every((v) => finite(v, -4096, 4096)) ||
          !m.indices.every((i) => integer(i, 0, (m.positions as unknown[]).length / 3 - 1)) ||
          (m.positions.length === 0
            ? m.indices.length !== 0
            : m.positions.length < 12 || m.indices.length < 12)
        )
          return false;
        const patch = value as unknown as VolumePatch;
        for (let i = 0; i < m.positions.length; i += 3) {
          const x = (m.positions[i] as number) + Number(m.origin.x) - patch.origin.x;
          const y = (m.positions[i + 1] as number) + Number(m.origin.y);
          const z = (m.positions[i + 2] as number) + Number(m.origin.z) - patch.origin.z;
          if (
            x < -0.003 ||
            x > patch.width + 0.003 ||
            z < -0.003 ||
            z > patch.depth + 0.003 ||
            y < patch.origin.y - 0.003 ||
            y > volumeGridHeight(patch, patch.heights, x, z) + 0.003
          )
            return false;
        }
      }
      if (
        fill.heightOffsets !== undefined &&
        (!Array.isArray(fill.heightOffsets) ||
          fill.heightOffsets.length !== value.heights.length ||
          !fill.heightOffsets.every((h: unknown) => finite(h, -4096, 4096)))
      )
        return false;
      if (fill.afterCut < lastCut || fill.afterFall < lastFall) return false;
      if (
        fill.afterFall < fallCuts.filter((c) => c < Number(fill.afterCut)).length ||
        (Number(fill.afterFall) > 0 && fallCuts[Number(fill.afterFall) - 1] > Number(fill.afterCut))
      )
        return false;
      ids.add(fill.id);
      lastCut = fill.afterCut as number;
      lastFall = fill.afterFall as number;
    }
  }
  if (value.settlements !== undefined) {
    if (!Array.isArray(value.settlements) || value.settlements.length > 128) return false;
    const ids = new Set<string>();
    for (const event of value.settlements) {
      if (
        !record(event) ||
        !key(event.id) ||
        ids.has(event.id) ||
        !integer(event.afterCut, 0, Array.isArray(value.cuts) ? value.cuts.length : 0) ||
        !record(event.origin) ||
        ![event.origin.x, event.origin.y, event.origin.z].every((v) => finite(v)) ||
        !finite(event.drop, 0.00001, 4096) ||
        !Array.isArray(event.positions) ||
        event.positions.length < 12 ||
        event.positions.length > 98304 ||
        event.positions.length % 3 ||
        !event.positions.every((v) => finite(v, -4096, 4096)) ||
        !Array.isArray(event.indices) ||
        event.indices.length < 12 ||
        event.indices.length > 196608 ||
        event.indices.length % 3 ||
        !event.indices.every((v) => integer(v, 0, (event.positions as unknown[]).length / 3 - 1))
      )
        return false;
      ids.add(event.id);
    }
  }
  return (
    Array.isArray(value.cuts) &&
    withinExcavationCutBudget(value.cuts as VolumeBrush[]) &&
    value.cuts.every(isVolumeBrush)
  );
}

function sectorId(patch: SavedVolumePatch): string {
  return `${patch.frame ?? 'raster'}:${patch.chunkX}:${patch.chunkZ}:${patch.gridX}:${patch.gridZ}`;
}

/** Checks saved data before it can allocate geometry or grant resource credits. */
export function isExcavation(value: unknown): value is ExcavationState {
  if (
    !record(value) ||
    value.version !== 1 ||
    !record(value.patches) ||
    !record(value.autoOrdinal) ||
    !finite(value.removedVolume, 0, MAX_EXCAVATION_VOLUME) ||
    !finite(value.manualRemainder, 0, REGOLITH_VOLUME) ||
    value.manualRemainder >= REGOLITH_VOLUME
  )
    return false;
  if (value.manualReadyAt !== undefined && !finite(value.manualReadyAt, 0, Number.MAX_SAFE_INTEGER))
    return false;
  if (value.filledVolume !== undefined && !finite(value.filledVolume, 0, MAX_EXCAVATION_VOLUME))
    return false;
  if (
    value.autoRemainder !== undefined &&
    (!record(value.autoRemainder) ||
      Object.keys(value.autoRemainder).length > MAX_EXCAVATION_PATCHES ||
      !Object.entries(value.autoRemainder).every(
        ([id, amount]) => key(id) && finite(amount, 0, 4096)
      ))
  )
    return false;
  const patches = Object.entries(value.patches);
  const ordinals = Object.entries(value.autoOrdinal);
  if (patches.length > MAX_EXCAVATION_PATCHES || ordinals.length > MAX_EXCAVATION_PATCHES)
    return false;
  const seen = new Set<string>();
  const falls = new Map<string, string>();
  let fallVertices = 0;
  let fillVertices = 0,
    fillTriangles = 0,
    savedFills = 0;
  for (const [id, patch] of patches) {
    if (!record(patch)) return false;
    if (patch.fills !== undefined) {
      if (!Array.isArray(patch.fills) || patch.fills.length > MAX_EXCAVATION_FILLS) return false;
      savedFills += patch.fills.length;
      if (savedFills > MAX_SAVED_FILLS) return false;
      for (const fill of patch.fills) {
        if (
          !record(fill) ||
          !record(fill.material) ||
          !Array.isArray(fill.material.positions) ||
          !Array.isArray(fill.material.indices)
        )
          return false;
        fillVertices += fill.material.positions.length / 3;
        fillTriangles += fill.material.indices.length / 3;
        if (fillVertices > MAX_FILL_VERTICES || fillTriangles > MAX_FILL_TRIANGLES) return false;
      }
    }
    if (!key(id) || !isSavedVolumePatch(patch) || patch.key !== id || seen.has(sectorId(patch)))
      return false;
    seen.add(sectorId(patch));
    for (const event of patch.settlements ?? []) {
      const signature = JSON.stringify({ ...event, afterCut: 0 });
      if (falls.has(event.id) && falls.get(event.id) !== signature) return false;
      fallVertices += event.positions.length / 3; // Bound serialized copies as well as unique bodies.
      falls.set(event.id, signature);
      if (falls.size > 256 || fallVertices > 262144) return false;
    }
  }
  return ordinals.every(([id, ordinal]) => key(id) && integer(ordinal, 0, 1e9));
}
