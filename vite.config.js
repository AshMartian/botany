/// <reference types="vitest" />
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import path from 'path';
import { copyFileSync } from 'node:fs';

export default defineConfig({
  plugins: [
    vue(),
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
