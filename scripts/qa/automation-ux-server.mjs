import { createServer } from 'vite';
import path from 'node:path';
import { temporaryViteCache } from './temporary-cache.mjs';
const root = process.env.AUTOMATION_UX_ROOT || process.cwd();
const server = await createServer({
  root,
  configFile: path.join(root, 'vite.config.js'),
  cacheDir: temporaryViteCache(),
  plugins: [
    {
      name: 'qa-disable-source-watch',
      configResolved(config) {
        config.server.watch = null;
      },
    },
  ],
  server: {
    host: '127.0.0.1',
    port: Number(process.env.AUTOMATION_UX_PORT || 4282),
    strictPort: true,
  },
});
await server.listen();
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, async () => {
    await server.close();
    process.exit(0);
  });
