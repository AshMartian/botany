// One admitted owner, one server and sequential disposable browser contexts.
import path from 'node:path';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'vite';
import { temporaryViteCache } from './temporary-cache.mjs';
import { assertQaAdmission } from './host-resources.mjs';
import { createQaRun } from './run-storage.mjs';

assertQaAdmission();

async function main() {
  const root = process.cwd();
  const batch = process.argv[2] ?? 'r11';
  const allowed = ['visual', 'desktop', 'touch', 'sunset', 'dawn'];
  const selected = new Set((process.argv[3] ?? allowed.join(',')).split(','));
  if ([...selected].some((name) => !allowed.includes(name)))
    throw Error('Unknown solar acceptance case');

  const runStorage = createQaRun({ task: 'solar-acceptance', label: batch });
  const out = runStorage.evidence;
  const base = 'http://127.0.0.1:4397';
  const results = [];
  const cleanupErrors = [];
  let server;
  let passed = false;
  let primaryError;

  try {
    await mkdir(out, { recursive: true });
    await writeFile(path.join(out, `acceptance-${batch}.json`), JSON.stringify({ results: [] }), {
      flag: 'wx',
    });
    server = await createServer({
      root,
      configFile: path.join(root, 'vite.app.config.ts'),
      logLevel: 'warn',
      cacheDir: temporaryViteCache({ scratch: runStorage.scratch }),
      server: { host: '127.0.0.1', port: 4397, strictPort: true, watch: null, hmr: false },
      optimizeDeps: {
        entries: [path.join(root, 'index.html'), path.join(root, 'scripts/qa/solar-scene.ts')],
      },
      plugins: [
        {
          name: 'solar-acceptance-fixture',
          configResolved(config) {
            config.server.watch = null;
          },
          configureServer(vite) {
            vite.middlewares.use('/solar-lab', (_req, res) => {
              res.setHeader('Content-Type', 'text/html');
              res.end(
                '<html><body style="margin:0"><canvas style="width:100vw;height:100vh;display:block"></canvas><script type="module" src="/scripts/qa/solar-scene.ts"></script></body></html>'
              );
            });
          },
        },
      ],
    });

    async function run(name, args) {
      console.log('[solar acceptance] ' + name);
      await new Promise((resolve, reject) => {
        const child = spawn(process.execPath, args, {
          cwd: root,
          stdio: 'inherit',
          env: { ...process.env, ...runStorage.env },
        });
        child.once('error', reject);
        child.once('exit', (code, signal) =>
          code === 0 ? resolve() : reject(Error(`${name} exited ${code} ${signal ?? ''}`))
        );
      });
      results.push({ name, result: 'pass' });
      await writeFile(
        path.join(out, `acceptance-${batch}.json`),
        JSON.stringify({ results }, null, 2)
      );
    }

    await server.listen();
    if (selected.has('visual')) {
      await run('mechanical visual fixture', [
        'scripts/qa/solar-visual.mjs',
        path.join(out, 'visual-' + batch),
        base + '/solar-lab',
      ]);
    }
    for (const [name, scenario, extra] of [
      ['desktop', 'solar-petals', ['--correction=true']],
      ['touch', 'solar-petals', ['--profile=touch']],
      ['sunset', 'solar-cycle', []],
      ['dawn', 'solar-cycle', ['--phase=dawn']],
    ]) {
      if (!selected.has(name)) continue;
      await run(name, [
        'scripts/playtest-colony.mjs',
        '--scenario=scripts/qa/scenarios/' + scenario + '.mjs',
        '--label=solar-' + name + '-' + batch,
        '--dev-url=' + base,
        '--evidence-root=' + path.join(out, 'colonies'),
        ...extra,
      ]);
    }
    passed = true;
  } catch (error) {
    primaryError = error;
    await writeFile(
      path.join(out, `acceptance-${batch}.json`),
      JSON.stringify({ results, failure: String(error) }, null, 2)
    );
    throw error;
  } finally {
    try {
      await server?.close();
    } catch (error) {
      cleanupErrors.push(`server close: ${error.message}`);
      passed = false;
    }
    if (cleanupErrors.length) {
      await writeFile(
        path.join(out, 'cleanup-errors.json'),
        JSON.stringify(cleanupErrors, null, 2)
      );
      await writeFile(
        path.join(out, `acceptance-${batch}.json`),
        JSON.stringify(
          { results, failure: primaryError && String(primaryError), cleanupErrors },
          null,
          2
        )
      );
      await writeFile(
        path.join(runStorage.evidence, 'cleanup-retained.json'),
        JSON.stringify({ out, cleanupErrors }, null, 2)
      );
      console.error('[solar acceptance] retaining managed scratch because helper closure failed');
      if (!primaryError) throw Error(cleanupErrors.join('; '));
    } else {
      try {
        const finished = runStorage.finish(passed ? 'passed' : 'failed', { out, cleanupErrors });
        if (finished.scratchCleanup?.retained) {
          const detail = { reason: finished.scratchCleanup.reason };
          await writeFile(
            path.join(runStorage.evidence, 'scratch-retained.json'),
            JSON.stringify(detail, null, 2)
          );
          console.error('[solar acceptance] retaining managed scratch: ' + detail.reason);
        }
      } catch (error) {
        cleanupErrors.push(`managed cleanup: ${error.message}`);
        await writeFile(
          path.join(runStorage.evidence, 'cleanup-retained.json'),
          JSON.stringify({ cleanupErrors }, null, 2)
        );
        console.error('[solar acceptance] retaining managed scratch: ' + error.message);
        if (!primaryError) throw error;
      }
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
