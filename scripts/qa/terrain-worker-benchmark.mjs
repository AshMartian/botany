#!/usr/bin/env node
/** Standalone compiled-kernel comparison; no live game, grants, storage or scene edits. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, readdir, stat, cp, symlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { build } from 'vite';
import { chromium } from '@playwright/test';
const args = Object.fromEntries(
  process.argv.slice(2).map((v) => {
    const i = v.indexOf('=');
    assert(i > 2, 'Use --key=value');
    return [v.slice(2, i), v.slice(i + 1)];
  })
);
const root = path.resolve(args.root || fileURLToPath(new URL('../../', import.meta.url)));
const out = path.resolve(
  args.out || path.join(os.tmpdir(), `terrain-worker-benchmark-${Date.now()}`)
);
assert(
  !(await stat(out).catch(() => null)),
  'Evidence folder exists; preserve it and use a new --out'
);
await mkdir(out, { recursive: true });
const samples = Number(args.samples || 2);
const rough = args.rough === 'true';
const sectorCounts = (args.counts || '1,4,16').split(',').map(Number);
assert(
  sectorCounts.length && sectorCounts.every((n) => [1, 4, 16, 64].includes(n)),
  'counts must be a subset of 1,4,16,64'
);
assert(Number.isInteger(samples) && samples >= 1 && samples <= 3, 'samples must be 1..3');
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const sourceFiles = [
  'package-lock.json',
  ...[
    'ExcavationCompute',
    'ExcavationJob',
    'Excavation.worker',
    'ExcavationOperations',
    'VolumeKernel',
    'TerrainWork',
    'TerrainGravity',
    'ExcavationState',
    'VolumeTypes',
    'GeologyRegistration',
    'PlanetTopology',
    'RoughBrush',
  ].map((n) => `src/models/terrain/${n}.ts`),
];
async function sourceIdentity() {
  const files = {};
  for (const f of sourceFiles) {
    const bytes = await readFile(path.join(root, f)).catch((e) => {
      throw e;
    });
    if (bytes) files[f] = digest(bytes);
  }
  return files;
}
const sourceBefore = await sourceIdentity();
for (const f of Object.keys(sourceBefore)) {
  const bytes = await readFile(path.join(root, f));
  assert.equal(digest(bytes), sourceBefore[f]);
  await mkdir(path.dirname(path.join(out, 'source', f)), { recursive: true });
  await writeFile(path.join(out, 'source', f), bytes);
}
await writeFile(
  path.join(out, 'executed-runner.mjs'),
  await readFile(fileURLToPath(import.meta.url))
);
let revision;
try {
  revision = execFileSync('git', ['-c', `safe.directory=${root}`, 'rev-parse', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
  }).trim();
} catch {
  revision = 'unavailable';
}
const fixture = fileURLToPath(new URL('./terrain-worker-benchmark/index.html', import.meta.url));
const artifact = path.join(out, 'artifact');
const buildRoot = path.join(out, 'fixture-source');
await mkdir(buildRoot);
await cp(path.dirname(fixture), path.join(buildRoot, 'scripts/qa/terrain-worker-benchmark'), {
  recursive: true,
});
await symlink(path.join(root, 'src'), path.join(buildRoot, 'src'), 'dir');
const buildEntry = path.join(buildRoot, 'scripts/qa/terrain-worker-benchmark/index.html');
let server, browser;
const result = {
  version: 1,
  startedAt: new Date().toISOString(),
  root,
  revision,
  source: sourceBefore,
  command: process.argv,
  notes: [
    rough
      ? 'Versioned rough-v1 radius1.8 undercuts: identical new-geometry payloads on sync/worker, not throughput comparisons to the legacy radius1.5 fixture.'
      : 'Legacy exact spherical radius1.5 undercuts isolate settlement overhead.',
    'Synthetic actual-browser kernel fixture; no paid gameplay or device/FPS acceptance.',
    'Sync and worker execute identical computeExcavation with identical payload. Initialization/reference/validation are outside measured segments.',
    'Main interval/RAF timings include scheduling; worker CPU elapsed and round trip are separate. Nested worker phase times overlap.',
    'Results may overlap unrelated host work. No calibrated baseline or physical iPad claim.',
  ],
  rows: [],
  errors: [],
};
let deadline;
try {
  await build({
    configFile: false,
    root: buildRoot,
    base: './',
    publicDir: false,
    logLevel: 'warn',
    resolve: { alias: { '@': path.join(root, 'src') } },
    build: {
      target: 'esnext',
      outDir: artifact,
      emptyOutDir: true,
      sourcemap: false,
      rollupOptions: { input: buildEntry },
    },
  });
  const sourceAfter = await sourceIdentity();
  assert.deepEqual(
    sourceAfter,
    sourceBefore,
    'Source changed while building standalone artifact; rerun with new label'
  );
  const built = [];
  async function walk(dir) {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const f = path.join(dir, e.name);
      if (e.isDirectory()) await walk(f);
      else
        built.push({
          path: path.relative(artifact, f),
          sha256: digest(await readFile(f)),
        });
    }
  }
  await walk(artifact);
  result.artifact = built;
  const html = built.find((f) => f.path.endsWith('.html'));
  assert(html, 'No compiled HTML');
  const mime = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.wasm': 'application/wasm',
    '.css': 'text/css',
  };
  server = createServer(async (req, res) => {
    try {
      const requested = decodeURIComponent(new URL(req.url, 'http://local').pathname),
        local = path.resolve(artifact, '.' + requested);
      if (!local.startsWith(artifact + path.sep)) {
        res.writeHead(403);
        res.end();
        return;
      }
      const bytes = await readFile(local);
      res.writeHead(200, {
        'Content-Type': mime[path.extname(local)] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      res.end(bytes);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((yes, no) => {
    server.once('error', no);
    server.listen(Number(args.port || 0), '127.0.0.1', yes);
  });
  const port = server.address().port;
  result.url = `http://127.0.0.1:${port}/${html.path}`;
  const launchArgs = [
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
  ];
  if ((args.renderer || process.env.BENCH_QA_RENDERER) === 'hardware')
    launchArgs.push('--use-angle=gl-egl');
  browser = await chromium.launch({ headless: true, args: launchArgs });
  result.chromium = browser.version();
  deadline = setTimeout(() => {
    result.errors.push('90-second capture bound reached');
    void browser?.close();
  }, 90000);
  const context = await browser.newContext({
    viewport: { width: 1024, height: 768 },
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => result.errors.push(String(e)));
  await page.goto(result.url);
  await page.waitForFunction(() => window.terrainBenchmark?.ready, null, {
    timeout: 30000,
  });
  result.identity = await page.evaluate(() => window.terrainBenchmark.identity);
  assert.equal(result.identity.visibility, 'visible');
  for (const sectors of sectorCounts)
    for (const scenario of ['connected', 'island', 'restored'])
      for (const cache of ['cold', 'warm'])
        for (let trial = 0; trial < samples; trial++) {
          const pair = [];
          for (const kind of trial % 2 ? ['worker', 'sync'] : ['sync', 'worker']) {
            const options = { sectors, scenario, cache, path: kind, trial, rough };
            const row = await page.evaluate(
              (options) => window.terrainBenchmark.runCase(options),
              options
            );
            result.rows.push(row);
            pair.push(row);
            await writeFile(path.join(out, 'results.json'), JSON.stringify(result, null, 2));
          }
          assert.equal(pair[0].inputHash, pair[1].inputHash);
          assert.equal(pair[0].outputHash, pair[1].outputHash, 'Sync/worker differ');
        }
  const substantial = result.rows.filter((r) => r.path === 'worker' && r.workerElapsedMs > 50);
  assert(substantial.length, 'No worker job exceeded 50ms; responsiveness not demonstrated');
  assert(
    substantial.some(
      (r) => r.heartbeats.interval.callbacks >= 3 && r.heartbeats.raf.callbacks >= 2
    ),
    'No measured heartbeats during substantial worker job'
  );
  result.responsiveness = {
    substantialWorkerJobs: substantial.length,
    withThreeIntervalAndTwoRafCallbacks: substantial.filter(
      (r) => r.heartbeats.interval.callbacks >= 3 && r.heartbeats.raf.callbacks >= 2
    ).length,
    assertion:
      'At least one actual >50ms worker computation had >=3 interval and >=2 RAF callbacks while its request was in flight.',
  };
  assert.equal(result.errors.length, 0, 'Browser errors');
  result.passed = true;
} catch (error) {
  result.passed = false;
  result.errors.push(error.stack || String(error));
  process.exitCode = 1;
} finally {
  clearTimeout(deadline);
  await browser?.close().catch(() => {});
  if (server) await new Promise((r) => server.close(r));
  result.finishedAt = new Date().toISOString();
  await writeFile(path.join(out, 'results.json'), JSON.stringify(result, null, 2));
  await writeFile(
    path.join(out, 'source-manifest.json'),
    JSON.stringify({ root, revision, files: sourceBefore, artifact: result.artifact }, null, 2)
  );
}
console.log(
  JSON.stringify(
    {
      out,
      passed: result.passed,
      observations: result.rows.length,
      responsiveness: result.responsiveness,
      errors: result.errors,
    },
    null,
    2
  )
);
