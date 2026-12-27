import { defineConfig } from 'vite';
import path from 'node:path';

// A separate entry/build avoids bundling unrelated colony work in progress.
export default defineConfig({
  publicDir: false,
  server: { allowedHosts: ['ashbox.tailb01c12.ts.net'] },
  preview: { allowedHosts: ['ashbox.tailb01c12.ts.net'] },
  build: { rollupOptions: { input: path.resolve(__dirname, 'raised-lake.html') } },
});
