import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PickingInfo, Vector3, type AbstractMesh } from '@babylonjs/core';
const layer = vi.hoisted(() => ({ kind: 'water_ice' as string | null }));
vi.mock('@/stores/inventoryStore', () => ({
  useInventoryStore: () => ({ polarReady: true, polarSpent: {} }),
}));
vi.mock('@/models/terrain/PolarBiome', () => ({
  polarSurfaceAt: () => ({ kind: layer.kind, water: { left: 8 }, co2: { left: 0 } }),
}));
import { PolarIceCollector } from '@/services/PolarIceCollector';
const old = window.terrainManager;
beforeEach(() => {
  layer.kind = 'water_ice';
  window.terrainManager = { sampleHeightAtEngine: () => ({ y: 10 }) } as any;
});
afterEach(() => {
  window.terrainManager = old;
});
function hit(y: number, metadata: object) {
  const h = new PickingInfo();
  h.pickedPoint = new Vector3(1, y, 1);
  h.pickedMesh = { metadata } as AbstractMesh;
  return h;
}
it('keeps intact polar surface collectible after its sector becomes a volume, using live depletion', () => {
  const collector = new PolarIceCollector(),
    h = hit(10, { volumetricTerrain: true });
  expect(collector.canInteract(h)).toBe(true);
  expect(collector.getInteractionText(h)).toEqual(['Harvest Water Ice · 8 kg', 'G']);
  layer.kind = null;
  expect(collector.canInteract(h)).toBe(false);
});
it('does not project surface ice deposits onto excavated walls or cave floors', () => {
  const collector = new PolarIceCollector();
  expect(collector.canInteract(hit(9, { volumetricTerrain: true }))).toBe(false);
  expect(collector.canInteract(hit(10, {}))).toBe(false);
  expect(collector.canInteract(hit(10, { isTerrainChunk: true }))).toBe(true);
});
