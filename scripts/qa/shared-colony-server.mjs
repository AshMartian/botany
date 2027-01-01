import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer, loadEnv } from 'vite';
import { temporaryViteCache } from './temporary-cache.mjs';
const root = process.cwd(),
  scratch = temporaryViteCache();
const cacheDir = path.join(scratch, 'optimizer');
// Source QA provenance is distinct from a clean production build identity.
const buildInfo = {
  version: JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version,
  revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  dirty: Boolean(
    execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim()
  ),
  renderer: 'webgl',
  source: 'qa-worktree',
};
process.env.TERRAFORM_COLONY_DB = path.join(scratch, 'colony.sqlite');
const server = await createServer({
  root,
  cacheDir,
  logLevel: 'warn',
  plugins: [
    {
      name: 'shared-qa-no-watch',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url?.split('?')[0] !== '/build-info.json') return next();
          res.setHeader('content-type', 'application/json; charset=utf-8');
          res.setHeader('cache-control', 'no-store');
          res.end(JSON.stringify(buildInfo));
        });
      },
      configResolved(config) {
        config.server.watch = null;
      },
    },
  ],
  define: {
    'import.meta.env.VUE_APP_RESOURCES_PATH': JSON.stringify(
      loadEnv('development', root, 'VUE_APP_').VUE_APP_RESOURCES_PATH || '/resources/'
    ),
  },
  optimizeDeps: { entries: [path.join(root, 'index.html')] },
  server: {
    host: '127.0.0.1',
    port: Number(process.env.SHARED_COLONY_QA_PORT || 4910),
    strictPort: true,
    watch: null,
  },
});
await server.listen();
console.log('Shared colony QA server ready');
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, async () => {
    await server.close();
    process.exit();
  });
