/** Combine completed factory stress runs without repeating the GPU benchmark. */
import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import path from 'node:path';

const [output, ...runs] = process.argv.slice(2);
assert(
  output && runs.length,
  'Usage: node scripts/qa/district-report.mjs timings.json folder [folder ...]'
);
const report = Object.create(null);
const average = (values) => values.reduce((a, b) => a + b, 0) / values.length;
const probes = ['movement.probe', 'ik.ground', 'interaction.pick', 'camera.occlusion'];
for (const directory of runs) {
  const load = async (name) =>
    JSON.parse(await readFile(path.join(directory, name + '.json'), 'utf8'));
  const tag = path.basename(path.resolve(directory));
  assert(!report[tag], 'Use distinct directory names for each run');
  const { delivered } = await load('line');
  const views = (report[tag] = { delivered });
  for (const name of ['street', 'floor', 'yard', 'skyline']) {
    const captures = [await load(name)];
    if (name !== 'street' && process.env.DISTRICT_REPEAT === '1')
      captures.push(await load(name + '-repeat'));
    const times = captures.flatMap((c) => c.frameTimes).sort((a, b) => a - b);
    const windows = captures.map(
      ({
        renderer,
        quality,
        graphics,
        roots,
        roster,
        transit,
        zones,
        frame,
        frameTimes,
        metrics,
        errors,
        misses,
        render,
        clock,
      }) => {
        assert(
          !errors.length &&
            !misses.length &&
            frameTimes.length &&
            frameTimes.length === frame.samples
        );
        return {
          renderer,
          quality,
          graphics,
          roots,
          roster,
          transit,
          zones,
          frame,
          frameTimes: frameTimes.map((t) => +t.toFixed(3)),
          metrics,
          render,
          clock,
        };
      }
    );
    const mean = (fn) => average(windows.map(fn));
    const summary = {
      fps: mean((w) => w.frame.fps),
      p95_ms: times[Math.ceil(times.length * 0.95) - 1],
      gpu_ms: mean((w) => w.metrics[0]),
      cpu_ms: mean((w) => w.metrics[3]),
      calls: mean((w) => w.metrics[1]),
      probes_ms: mean((w) => probes.reduce((total, k) => total + w.zones[k].averageMs, 0)),
    };
    views[name] = { ...summary, windows };
    console.log(tag, name, summary.fps.toFixed(1) + ' FPS', summary.p95_ms.toFixed(1) + ' ms p95');
  }
}
await writeFile(output, JSON.stringify(report, null, 2) + '\n');
