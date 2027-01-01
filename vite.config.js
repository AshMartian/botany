/// <reference types="vitest" />
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import path from 'path';
import { copyFileSync } from 'node:fs';

export default defineConfig({
  plugins: [
    vue(),
    {
      name: 'shared-colony-development-api',
      async configureServer(server) {
        // Model/component tests must not open or modify a developer's shared colony database.
        if (server.config.mode === 'test') return;
        const { createColonies } = await import('./src/server/colonies.mjs');
        const colonies = createColonies({ filename: process.env.TERRAFORM_COLONY_DB || path.join(server.config.root, 'node_modules/.terraform-colonies/dev.sqlite') });
        server.middlewares.use((req,res,next) => {
          void colonies.handle(req,res).then((handled) => { if (!handled) next(); }).catch(next);
        });
        server.httpServer?.once('close', () => colonies.close());
      },
    },
    {
      name: 'habitat-preview-files',
      apply: 'build',
      writeBundle({ dir }) {
        if (!dir) return;
        copyFileSync('docs/habitat-shift.mp4', path.join(dir, 'habitat-shift.mp4'));
        copyFileSync('docs/KIMODO_EVALUATION.md', path.join(dir, 'kimodo-benchmark.md'));
        copyFileSync(path.join(dir, 'index.html'), path.join(dir, 'habitat.html'));
      },
    },
  ],
  envPrefix: 'VUE_APP_',
  worker: { format: 'es' },
  build: { rollupOptions: { input: ['index.html', 'habitat-tour.html', 'raised-lake.html'] } },
  server: {
    allowedHosts: ['ashbox.tailb01c12.ts.net'],
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    include: ['src/tests/**/*.spec.ts'],
    setupFiles: ['./src/tests/setup.ts'],
  },
});
