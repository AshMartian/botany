// Compare Playwright Perf downloads without mixing worker CPU into scene time.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

function collect(root) {
  const rows = new Map();
  for (const dir of readdirSync(root, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    for (const file of readdirSync(join(root, dir.name))) {
      const match = /^terrain-performance(-first|-repeat)?\.json$/.exec(file);
      if (!match) continue;
      const raw = readFileSync(join(root, dir.name, file));
      const { snapshot, frames, device } = JSON.parse(raw);
      const phase = match[1]?.slice(1) ?? 'gravity';
      const key = [
        phase,
        device.viewport.width,
        device.viewport.height,
        device.devicePixelRatio,
        snapshot.quality,
      ].join('/');
      if (rows.has(key)) throw Error('Use one run per input directory: ' + key);
      const round = (n) => Math.round(n * 10) / 10;
      const peak = (name) => round(snapshot.zones['excavation.' + name]?.maxMs ?? 0);
      if (
        !frames.length ||
        !snapshot.zones['excavation.sync'] ||
        !snapshot.zones['excavation.details']
      )
        throw Error('Incomplete capture ' + key);
      rows.set(key, {
        sha256: createHash('sha256').update(raw).digest('hex'),
        browser: device.userAgent,
        frames: frames.length,
        syncMaxMs: peak('sync'),
        detailsMaxMs: peak('details'),
        snapshotMaxMs: peak('snapshot'),
        attachMaxMs: peak('attach'),
        maskUploadMaxMs: peak('maskUpload'),
        frameMaxMs: round(Math.max(...frames.map((f) => f.frameMs))),
        longTasks: snapshot.longTasks,
        workerSceneMaxMs: Object.fromEntries(
          Object.entries(snapshot.terrainWorker.phases).map(([name, v]) => [name, round(v.maxMs)])
        ),
      });
    }
  }
  if (!rows.size) throw Error('No terrain captures in ' + root);
  return rows;
}
const [before, after] = process.argv.slice(2).map(collect);
if (!after || before.size !== after.size) throw Error('Expected two matched runs');
const report = {};
for (const [key, a] of before) {
  const b = after.get(key);
  if (!b || a.browser !== b.browser) throw Error('Unmatched capture ' + key);
  report[key] = { before: a, after: b };
}
console.log(JSON.stringify(report, null, 2));
