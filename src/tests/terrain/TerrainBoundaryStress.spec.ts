// @vitest-environment node
import { beforeAll, afterEach, describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import {
  initVolumeKernel,
  clearVolumeKernelCache,
  buildVolumePatch,
  previewVolumeCut,
} from '@/models/terrain/VolumeKernel';
import { applyExcavation } from '@/models/terrain/ExcavationOperations';
import { backhoeStroke, BACKHOE_STROKES } from '@/models/terrain/BackhoeWorkPlan';
import {
  newExcavation,
  isExcavation,
  type SavedVolumePatch,
} from '@/models/terrain/ExcavationState';
const patch = (cx: number, cz: number, offset = 0, slope = 0): SavedVolumePatch => ({
  key: `${cx}:${cz}:0:0`,
  chunkX: cx,
  chunkZ: cz,
  gridX: 0,
  gridZ: 0,
  resolution: 9,
  nx: 9,
  nz: 9,
  width: 8,
  depth: 8,
  origin: { x: cx * 8, y: -32, z: cz * 8 },
  heights: Array.from({ length: 81 }, (_, i) => slope * (cx * 8 - offset + (i % 9))),
  cuts: [],
});
function rayTop(patch: SavedVolumePatch, x: number, z: number): number {
  const mesh = buildVolumePatch(patch),
    p = mesh.positions,
    hits: number[] = [];
  x -= patch.origin.x;
  z -= patch.origin.z;
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const [a, b, c] = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]].map((v) => v * 3);
    const den = (p[b + 2] - p[c + 2]) * (p[a] - p[c]) + (p[c] - p[b]) * (p[a + 2] - p[c + 2]);
    if (Math.abs(den) < 1e-9) continue;
    const u = ((p[b + 2] - p[c + 2]) * (x - p[c]) + (p[c] - p[b]) * (z - p[c + 2])) / den,
      v = ((p[c + 2] - p[a + 2]) * (x - p[c]) + (p[a] - p[c]) * (z - p[c + 2])) / den;
    if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6)
      hits.push(u * p[a + 1] + v * p[b + 1] + (1 - u - v) * p[c + 1] + patch.origin.y);
  }
  return Math.max(...hits);
}
beforeAll(() =>
  initVolumeKernel(new Uint8Array(readFileSync('node_modules/manifold-3d/manifold.wasm')))
);
afterEach(clearVolumeKernelCache);
describe('terrain workface stress and boundary invariants', () => {
  it.each([
    { yaw: 0, far: 0 },
    { yaw: Math.PI / 4, far: 0 },
    { yaw: 0, far: 64 },
    { yaw: 0, far: 64, profile: 'rough-v1' as const },
    { yaw: Math.PI / 4, far: 0, profile: 'rough-v1' as const },
  ])(
    'conserves a deep $profile seam bench with $far distant saved sectors and yaw $yaw',
    ({ yaw, far, profile }) => {
      const source = { x: 8, y: 0, z: 3 },
        sectors = [patch(0, 0), patch(1, 0), patch(0, 1), patch(1, 1)];
      let state = newExcavation();
      state.manualRemainder = 0.375;
      state.autoOrdinal.legacy = 37;
      state.autoRemainder = { legacy: 2.25 };
      for (let i = 0; i < far; i++) {
        const p = patch(i + 100, 0);
        p.cuts = Array.from({ length: 96 }, (_, n) => ({
          id: `old-${i}-${n}`,
          center: { x: p.origin.x + 4, y: -4 - n * 0.002, z: 4 },
          radius: 1.3,
        }));
        state.patches[p.key] = p;
      }
      const saved = JSON.stringify(state),
        durations: number[] = [];
      let accepted = 0;
      for (let i = 0; i < BACKHOE_STROKES; i++) {
        const stroke = backhoeStroke(source, yaw, i, 0)!;
        if (!stroke.reachable) continue;
        const bounds = {
          x: stroke.radius + Math.abs(stroke.axis.x),
          z: stroke.radius + Math.abs(stroke.axis.z),
        };
        const touched = sectors.filter(
          (p) =>
            p.origin.x <= stroke.center.x + bounds.x &&
            p.origin.x + 8 >= stroke.center.x - bounds.x &&
            p.origin.z <= stroke.center.z + bounds.z &&
            p.origin.z + 8 >= stroke.center.z - bounds.z
        );
        const began = performance.now(),
          result = applyExcavation(
            state,
            touched,
            {
              id: `stroke-${i}`,
              profile,
              center: stroke.center,
              radius: stroke.radius,
              axis: stroke.axis,
            },
            false
          );
        durations.push(performance.now() - began);
        expect(result.removedVolume).toBeLessThan(1.5);
        expect(result.regolith).toBe(0);
        expect(result.state.removedVolume - state.removedVolume).toBeCloseTo(
          result.removedVolume,
          6
        );
        state = result.state;
        if (result.removedVolume > 1e-6) accepted++;
        if (i === 108) {
          state = JSON.parse(JSON.stringify(state));
          clearVolumeKernelCache();
        }
      }
      const restored = JSON.parse(JSON.stringify(state));
      expect(isExcavation(restored)).toBe(true);
      expect(state.manualRemainder).toBe(0.375);
      expect(state.autoOrdinal.legacy).toBe(37);
      expect(state.autoRemainder).toEqual({ legacy: 2.25 });
      expect(Object.values(state.patches).every((p) => p.cuts.length <= 256)).toBe(true);
      const initial = JSON.parse(saved);
      for (const [key, p] of Object.entries(initial.patches)) expect(state.patches[key]).toEqual(p);
      for (const dx of [-0.7, 0, 0.7])
        for (const dz of [3.8, 4.2, 4.6]) {
          const x = source.x + Math.cos(yaw) * dx + Math.sin(yaw) * dz,
            z = source.z - Math.sin(yaw) * dx + Math.cos(yaw) * dz;
          const p = Object.values(state.patches).find(
            (p) => x >= p.origin.x && x <= p.origin.x + 8 && z >= p.origin.z && z <= p.origin.z + 8
          )!;
          expect(rayTop(p, x, z)).toBeLessThan(-5.1);
        }
      const sorted = [...durations].sort((a, b) => a - b),
        metrics = {
          yaw,
          far,
          accepted,
          removed: state.removedVolume,
          p50: sorted[Math.floor(sorted.length * 0.5)],
          p95: sorted[Math.floor(sorted.length * 0.95)],
          max: sorted.at(-1),
          slowestOrdinal: durations.indexOf(Math.max(...durations)),
          durations,
          total: durations.reduce((a, b) => a + b, 0),
        };
      console.log('TERRAIN_BOUNDARY_STRESS', JSON.stringify({ ...metrics, durations: undefined }));
      if (process.env.TERRAIN_STRESS_OUTPUT) {
        mkdirSync(process.env.TERRAIN_STRESS_OUTPUT, { recursive: true });
        writeFileSync(
          `${process.env.TERRAIN_STRESS_OUTPUT}/bench-${far}-${yaw.toFixed(2)}-${profile ?? 'legacy'}.json`,
          JSON.stringify(metrics, null, 2)
        );
      }
    },
    120000
  );
});
