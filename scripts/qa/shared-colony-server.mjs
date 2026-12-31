import path from 'node:path';
import { createServer, loadEnv } from 'vite';
import { temporaryViteCache } from './temporary-cache.mjs';
const root = process.cwd(),
  scratch = temporaryViteCache();
const cacheDir = path.join(scratch, 'optimizer');
process.env.TERRAFORM_COLONY_DB = path.join(scratch, 'colony.sqlite');
const server = await createServer({
  root,
  cacheDir,
  logLevel: 'warn',
  plugins: [
    {
      name: 'shared-qa-no-watch',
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
