import { createServer } from 'vite';
import path from 'node:path';
const auditRoot = process.env.STORAGE_QA_ROOT || process.cwd();
// Independent optimizer cache avoids stale Babylon chunks from other live QA sessions.
const server = await createServer({
  root: auditRoot,
  configFile: path.join(auditRoot, 'vite.config.js'),
  cacheDir: process.env.STORAGE_QA_ROOT
    ? path.join(auditRoot, '.vite-cache')
    : 'node_modules/.vite-storage-audit',
  plugins: [
    {
      name: 'qa-disable-source-watch',
      configResolved(config) {
        config.server.watch = null;
      },
    },
  ],
  server: { host: '127.0.0.1', port: 4183, strictPort: true },
});
await server.listen();
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, async () => {
    await server.close();
    process.exit(0);
  });
