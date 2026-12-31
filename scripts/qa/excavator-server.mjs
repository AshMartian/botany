import { createServer } from 'vite';
import path from 'node:path';
import { temporaryViteCache } from './temporary-cache.mjs';
async function main() {
  const root = process.env.EXCAVATOR_QA_ROOT || process.cwd();
  const server = await createServer({
    root,
    configFile: path.join(root, 'vite.config.js'),
    cacheDir: temporaryViteCache(),
    plugins: [
      {
        name: 'excavator-frozen-source',
        configResolved(config) {
          config.server.watch = null;
        },
      },
    ],
    server: { host: '127.0.0.1', port: Number(process.env.EXCAVATOR_QA_PORT || 4388), strictPort: true },
  });
  await server.listen();
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.once(signal, async () => {
      await server.close();
      process.exit(0);
    });
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
