import type { Mesh } from '@babylonjs/core';
import WorldManager from '@/models/terrain/WorldManager';
import TerrainModificationManager from '@/models/terrain/TerrainModificationManager';
import { useTerrainStore } from '@/stores/terrainStore';
import {
  EARTHWORK_BLEND,
  EARTHWORK_MAX_CHUNKS,
  EARTHWORK_MAX_SAMPLES,
  EARTHWORK_REACH,
  planBulkEarthworks,
  type BulkEarthSample,
} from '@/models/terrain/BulkEarthworksPlan';
import type { EarthworkRequest } from '@/models/terrain/BulkEarthworksTypes';
import type { EarthworkSavedChunk, EarthworkReceipt } from '@/models/machines/EarthworkLedger';
import { polygonDistance } from '@/models/building/PadPolygon';
interface Copy {
  id: string;
  mesh: Mesh;
  index: number;
  x: number;
  z: number;
  before: number;
  offset: number;
}
interface Sample extends BulkEarthSample {
  copies: Copy[];
}
export interface EarthworkTerrainQuote {
  plan: ReturnType<typeof planBulkEarthworks>;
  chunks: EarthworkSavedChunk[];
  samples: Sample[];
  ids: string[];
}
const yieldControl = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
export async function quoteEarthworkTerrain(
  request: EarthworkRequest,
  remainder: number
): Promise<EarthworkTerrainQuote> {
  const manager = window.terrainManager;
  if (!manager) throw Error('Terrain is not ready.');
  const xs = request.points.map((p) => p.x),
    zs = request.points.map((p) => p.z),
    outline = [...request.points],
    x0 = Math.max(0, Math.floor((Math.min(...xs) - EARTHWORK_BLEND) / 128)),
    x1 = Math.min(143, Math.floor((Math.max(...xs) + EARTHWORK_BLEND) / 128)),
    z0 = Math.max(0, Math.floor((Math.min(...zs) - EARTHWORK_BLEND) / 128)),
    z1 = Math.min(71, Math.floor((Math.max(...zs) + EARTHWORK_BLEND) / 128));
  if ((x1 - x0 + 1) * (z1 - z0 + 1) > EARTHWORK_MAX_CHUNKS)
    throw Error('Area exceeds the loaded chunk work budget.');
  const grid = new Map<string, Sample>(),
    chunks = new Map<string, EarthworkSavedChunk>(),
    spacing = 128 / 127,
    origin = WorldManager.getGlobalPlayerPosition();
  for (let cz = z0; cz <= z1; cz++)
    for (let cx = x0; cx <= x1; cx++) {
      const id = cx + '_' + cz,
        chunk = manager.loadedChunks.get(id),
        mesh = chunk?.getMesh(),
        positions = chunk?.getMutablePositions(),
        base = chunk?.getBaseGrid();
      if (
        !chunk?.isFullyReady() ||
        !mesh ||
        !positions ||
        chunk.getResolution() !== 128 ||
        !(base instanceof Float32Array) ||
        base.length !== 128 ** 2 ||
        !base.every(Number.isFinite)
      )
        throw Error('Load all affected terrain before reviewing earthwork.');
      const saved =
        (await useTerrainStore().loadPersistedChunk(id)) ??
        (await useTerrainStore().getOrCreateChunk(cx, cz));
      const overrides = new Map(
        saved.vertexData.map((v) => [
          v.x + ',' + v.y,
          typeof v.height === 'number' ? v.height : null,
        ])
      );
      const snapshot: EarthworkSavedChunk = {
        id,
        resolution: 128,
        baseGrid: Array.from(base),
        vertices: [],
        template: JSON.parse(
          JSON.stringify({
            chunkId: id,
            width: 128,
            height: 128,
            defaultVertexData: saved.defaultVertexData,
            resourceNodes: saved.resourceNodes,
            updatedAt: saved.updatedAt,
          })
        ),
      };
      chunks.set(id, snapshot);
      const minX = Math.max(
          0,
          Math.floor((Math.min(...xs) - EARTHWORK_BLEND - cx * 128) / spacing)
        ),
        maxX = Math.min(127, Math.ceil((Math.max(...xs) + EARTHWORK_BLEND - cx * 128) / spacing)),
        minZ = Math.max(0, Math.floor((Math.min(...zs) - EARTHWORK_BLEND - cz * 128) / spacing)),
        maxZ = Math.min(127, Math.ceil((Math.max(...zs) + EARTHWORK_BLEND - cz * 128) / spacing));
      for (let z = minZ; z <= maxZ; z++)
        for (let x = minX; x <= maxX; x++) {
          const point = { x: cx * 128 + x * spacing, z: cz * 128 + z * spacing };
          if (polygonDistance(outline, point.x, point.z) >= EARTHWORK_BLEND) continue;
          const gx = cx * 127 + x,
            gz = cz * 127 + z,
            key = gx + ',' + gz,
            index = z * 128 + x,
            before = positions[index * 3 + 1],
            height = before + mesh.position.y;
          const current = grid.get(key);
          if (current && Math.abs(current.height - height) > 1e-5)
            throw Error('Terrain seam is updating. Review again.');
          const sample = current ?? {
            key,
            point,
            height,
            area:
              spacing ** 2 *
              (gx === 0 || gx === 144 * 127 ? 0.5 : 1) *
              (gz === 0 || gz === 72 * 127 ? 0.5 : 1),
            copies: [],
            quantize: (h: number) => Math.fround(h - mesh.position.y) + mesh.position.y,
          };
          sample.copies.push({ id, mesh, index, x, z, before, offset: mesh.position.y });
          grid.set(key, sample);
          snapshot.vertices.push({
            x,
            z,
            before,
            after: before,
            savedBefore: overrides.get(x + ',' + z) ?? null,
          });
          if (grid.size > EARTHWORK_MAX_SAMPLES)
            throw Error('Area exceeds the earthwork sample budget.');
        }
      await yieldControl();
    }
  const plan = planBulkEarthworks(request, [...grid.values()], remainder),
    editMap = new Map(plan.edits.map((e) => [e.key, e])),
    selected: Sample[] = [];
  const blocked = TerrainModificationManager.getInstance().bulkProtection();
  for (const sample of grid.values()) {
    const edit = editMap.get(sample.key);
    if (!edit) continue;
    if (blocked(sample.point.x - origin.x, sample.point.z - origin.z))
      throw Error('The area touches a protected foundation, dome, cave, or excavation.');
    selected.push(sample);
    for (const copy of sample.copies) {
      const v = chunks.get(copy.id)!.vertices.find((v) => v.x === copy.x && v.z === copy.z)!;
      v.after = edit.after - copy.offset;
    }
  }
  const kept = [...chunks.values()]
    .map((c) => ({ ...c, vertices: c.vertices.filter((v) => v.after !== v.before) }))
    .filter((c) => c.vertices.length);
  if (!kept.length) throw Error('This area already matches the selected grade.');
  return { plan, chunks: kept, samples: selected, ids: kept.map((c) => c.id) };
}
export function validateEarthworkTerrain(
  quote: EarthworkTerrainQuote,
  player: { x: number; z: number }
): void {
  const manager = window.terrainManager,
    origin = WorldManager.getGlobalPlayerPosition(),
    blocked = TerrainModificationManager.getInstance().bulkProtection();
  for (const sample of quote.samples) {
    if (Math.hypot(sample.point.x - player.x, sample.point.z - player.z) > EARTHWORK_REACH + 1e-7)
      throw Error('Move within 14 m of every affected ground sample and review again.');
    if (blocked(sample.point.x - origin.x, sample.point.z - origin.z))
      throw Error('A protected surface changed after review.');
    for (const c of sample.copies) {
      const chunk = manager?.loadedChunks.get(c.id),
        mesh = chunk?.getMesh(),
        p = chunk?.getMutablePositions();
      if (
        !chunk?.isFullyReady() ||
        mesh !== c.mesh ||
        mesh.isDisposed() ||
        !p ||
        p[c.index * 3 + 1] !== c.before ||
        mesh.position.y !== c.offset
      )
        throw Error('Terrain changed or unloaded after review. Review again.');
    }
  }
}
export function receiptProtectionIssue(receipt: EarthworkReceipt): boolean {
  const origin = WorldManager.getGlobalPlayerPosition(),
    blocked = TerrainModificationManager.getInstance().bulkProtection();
  for (const c of receipt.chunks) {
    const [cx, cz] = c.id.split('_').map(Number);
    for (const v of c.vertices)
      if (blocked(cx * 128 + (v.x * 128) / 127 - origin.x, cz * 128 + (v.z * 128) / 127 - origin.z))
        return true;
  }
  return false;
}
export function applyEarthworkMeshes(
  receipt: EarthworkReceipt,
  records: Record<string, import('@/stores/terrainStore').TerrainChunkData>,
  lockedIds: readonly string[]
): void {
  for (const c of receipt.chunks) {
    const chunk = window.terrainManager?.loadedChunks.get(c.id);
    if (!chunk) continue;
    if (!lockedIds.includes(c.id))
      throw Error('Affected terrain loaded during recovery. Retry to verify it.');
    const p = chunk.getMutablePositions(),
      data = records[c.id];
    if (!chunk.isFullyReady() || !p || !data || data.width !== 128 || data.height !== 128)
      throw Error('Affected terrain is not ready to synchronize.');
    const overrides = new Map(
      data.vertexData
        .filter((v) => typeof v.height === 'number' && Number.isFinite(v.height))
        .map((v) => [v.x + ',' + v.y, v])
    );
    for (const v of c.vertices)
      if (!overrides.has(v.x + ',' + v.z))
        throw Error('Current durable ground target missing. Reload before recovery.');
    for (const v of overrides.values())
      if (v.x >= 0 && v.y >= 0 && v.x < 128 && v.y < 128) p[(v.y * 128 + v.x) * 3 + 1] = v.height!;
    chunk.commitStitchedPositions(p);
    window.terrainManager?.syncChunkNormals([chunk]);
    for (const v of c.vertices)
      if (p[(v.z * 128 + v.x) * 3 + 1] !== overrides.get(v.x + ',' + v.z)!.height)
        throw Error('Ground synchronization failed. Retry recovery.');
  }
}
