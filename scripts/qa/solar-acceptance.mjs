// One admitted owner, one server and sequential disposable browser contexts.
import path from 'node:path';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'vite';
import { temporaryViteCache } from './temporary-cache.mjs';
import { assertQaAdmission } from './host-resources.mjs';
assertQaAdmission();
async function main() {
  const root = process.cwd();
  const out = '/mnt/sammy/qa/solar-petals';
  const batch = process.argv[2] ?? 'r11';
  const allowed = ['visual', 'desktop', 'touch', 'sunset', 'dawn'];
  const selected = new Set((process.argv[3] ?? allowed.join(',')).split(','));
  if ([...selected].some((name) => !allowed.includes(name)))
    throw Error('Unknown solar acceptance case');
  const base = 'http://127.0.0.1:4397';
  await mkdir(out, { recursive: true });
  await writeFile(
    path.join(out, 'acceptance-' + batch + '.json'),
    JSON.stringify({ results: [] }),
    { flag: 'wx' }
  );
  const server = await createServer({
    root,
    configFile: path.join(root, 'vite.app.config.ts'),
    logLevel: 'warn',
    cacheDir: temporaryViteCache(),
    server: { host: '127.0.0.1', port: 4397, strictPort: true, watch: null, hmr: false },
    optimizeDeps: {
      entries: [path.join(root, 'index.html'), path.join(root, 'scripts/qa/solar-scene.ts')],
    },
    plugins: [
      {
        name: 'solar-acceptance-fixture',
        configResolved(c) {
          c.server.watch = null;
        },
        configureServer(s) {
          s.middlewares.use('/solar-lab', (_req, res) => {
            res.setHeader('Content-Type', 'text/html');
            res.end(
              '<html><body style="margin:0"><canvas style="width:100vw;height:100vh;display:block"></canvas><script type="module" src="/scripts/qa/solar-scene.ts"></script></body></html>'
            );
          });
        },
      },
    ],
  });
  const results = [];
  async function run(name, args) {
    console.log('[solar acceptance] ' + name);
    await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, args, {
        cwd: root,
        stdio: 'inherit',
        env: process.env,
      });
      child.once('error', reject);
      child.once('exit', (code, signal) =>
        code === 0 ? resolve() : reject(Error(name + ' exited ' + code + ' ' + (signal ?? '')))
      );
    });
    results.push({ name, result: 'pass' });
    await writeFile(
      path.join(out, 'acceptance-' + batch + '.json'),
      JSON.stringify({ results }, null, 2)
    );
  }
  try {
    await mkdir(out, { recursive: true });
    await server.listen();
    if (selected.has('visual'))
      await run('mechanical visual fixture', [
        'scripts/qa/solar-visual.mjs',
        path.join(out, 'visual-' + batch),
        base + '/solar-lab',
      ]);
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
        ...extra,
      ]);
    }
  } catch (error) {
    await writeFile(
      path.join(out, 'acceptance-' + batch + '.json'),
      JSON.stringify({ results, failure: String(error) }, null, 2)
    );
    throw error;
  } finally {
    await server.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
