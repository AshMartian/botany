/** CPU latency fixture, not a physical-device or funded progression benchmark. */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname } from 'node:path';
import {
  initVolumeKernel,
  clearVolumeKernelCache,
  buildVolumePatch,
} from '../../src/models/terrain/VolumeKernel';
import { computeExcavation } from '../../src/models/terrain/ExcavationCompute';
import { prepareView, type ViewJob } from '../../src/models/terrain/ExcavationView';
import { captureTerrainWork } from '../../src/models/terrain/TerrainWork';
import { newExcavation, type SavedVolumePatch } from '../../src/models/terrain/ExcavationState';
import type { VolumeBrush } from '../../src/models/terrain/VolumeTypes';
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
if (!args.out || existsSync(args.out)) throw Error('Use --out=<new JSON path>');
const profile = (args.profile ?? 'rough-v1') as VolumeBrush['profile'];
await initVolumeKernel(new Uint8Array(readFileSync('node_modules/manifold-3d/manifold.wasm')));
const rows: unknown[] = [];
for (const [name, side, cuts] of [
  ['dense', 2, 16],
  ['spread', 4, 4],
] as const) {
  for (let trial = 0; trial < 3; trial++) {
    clearVolumeKernelCache();
    const state = newExcavation();
    for (let z = 0; z < side; z++)
      for (let x = 0; x < side; x++) {
        const p: SavedVolumePatch = {
          key: `${x}:${z}`,
          chunkX: 0,
          chunkZ: 0,
          resolution: 129,
          gridX: x * 8,
          gridZ: z * 8,
          origin: { x: x * 8, y: -32, z: z * 8 },
          width: 8,
          depth: 8,
          nx: 9,
          nz: 9,
          heights: Array(81).fill(0),
          cuts: [],
        };
        p.cuts = Array.from({ length: cuts }, (_, i) => ({
          id: `old-${i}`,
          profile: 'rough-v1',
          center: {
            x: x * 8 + 2.8 + (i % 4) * 0.65,
            y: -0.8 - Math.floor(i / 4) * 0.45,
            z: z * 8 + 3.2 + Math.sin(i) * 0.7,
          },
          radius: 1.6,
        }));
        state.patches[p.key] = p;
      }
    const patches = Object.values(state.patches),
      positions = new Float32Array(129 * 129 * 3);
    for (let z = 0; z < 129; z++)
      for (let x = 0; x < 129; x++) positions.set([x, 0, z], (z * 129 + x) * 3);
    // Warm canonical solids as a running workface does; old history is identical.
    for (const p of patches) buildVolumePatch(p);
    const makeJob = (sources: SavedVolumePatch[]): ViewJob => ({
      kind: 'view',
      masks: [],
      grids: [{ origin: { x: 0, y: 0, z: 0 }, resolution: 129, size: 128, positions }],
      sectors: sources.map((p) => ({
        patch: p,
        origin: p.origin,
        sealed: false,
        grid: 0,
        voids: [],
      })),
    });
    const existing = prepareView(makeJob(patches), buildVolumePatch);
    const before = JSON.stringify(state),
      start = performance.now();
    const measured = captureTerrainWork(() => {
      const result = computeExcavation({
        kind: 'cut',
        state,
        patches: [patches[0]],
        brush: { id: 'new', profile, center: { x: 4.4, y: -2.2, z: 4.9 }, radius: 1.5 },
        manual: false,
        regions: [],
        voids: {},
      });
      const acceptedMs = performance.now() - start;
      const job = makeJob(Object.values(result.state.patches));
      for (const s of job.sectors)
        if (s.patch.key !== patches[0].key) {
          const prior = existing.parts[s.patch.key];
          s.existing = { ...prior.geometry!, normals: prior.normals };
          // This fixture changes only sector zero. The service uses a 5m halo;
          // sector starts here are 8m apart, so the same four targets qualify.
          s.refresh = args.incremental !== 'true' || (s.origin.x <= 12 && s.origin.z <= 12);
        }
      const view = prepareView(job, buildVolumePatch);
      return { acceptedMs, removed: result.removedVolume, view };
    });
    const totalMs = performance.now() - start;
    if (JSON.stringify(state) !== before) throw Error('Input changed');
    const row = {
      name,
      trial,
      profile,
      totalMs,
      acceptedMs: measured.value.acceptedMs,
      removed: measured.value.removed,
      inputHash: createHash('sha256').update(before).digest('hex'),
      refreshed: Object.keys(measured.value.view.parts).length,
      geometryHash: createHash('sha256')
        .update(
          Buffer.concat(
            Object.values(measured.value.view.parts).flatMap((p) =>
              p.geometry
                ? [Buffer.from(p.geometry.positions.buffer), Buffer.from(p.geometry.indices.buffer)]
                : []
            )
          )
        )
        .digest('hex'),
      aoHashes: Object.fromEntries(
        Object.entries(measured.value.view.parts).map(([key, p]) => [
          key,
          createHash('sha256').update(Buffer.from(p.detail.ao.buffer)).digest('hex'),
        ])
      ),
      phases: measured.timings,
    };
    rows.push(row);
    console.log(JSON.stringify(row));
  }
}
clearVolumeKernelCache();
mkdirSync(dirname(args.out), { recursive: true });
writeFileSync(
  args.out,
  JSON.stringify(
    {
      scope:
        'Same-process CPU diagnostic; old histories unchanged; not gameplay latency, FPS or calibrated device evidence.',
      rows,
    },
    null,
    2
  )
);
