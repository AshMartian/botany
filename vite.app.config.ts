import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
function revision() {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return 'local';
  }
}
function dirty() {
  // A temporary git archive has no .git directory to query.
  if (process.env.TERRAFORM_ARCHIVE_REV && process.env.TERRAFORM_ARCHIVE_REV === process.env.GITHUB_SHA)
    return false;
  try {
    return Boolean(execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim());
  } catch {
    return true;
  }
}

const buildRevision = revision();
// Keep the release artifact independent of documentation/demo entry points.
// Relative URLs work on custom native protocols and project Pages subpaths.
export default defineConfig({
  base: './',
  plugins: [
    vue(),
    {
      name: 'release-build-info',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'build-info.json',
          source:
            JSON.stringify(
              { version, revision: buildRevision, dirty: dirty(), renderer: 'webgl' },
              null,
              2
            ) + '\n',
        });
      },
    },
  ],
  envPrefix: 'VUE_APP_',
  define: {
    'import.meta.env.VUE_APP_RELEASE': JSON.stringify(buildRevision),
    // Never inherit a developer's resource host or demo links in shipped bundles.
    'import.meta.env.VUE_APP_RESOURCES_PATH': JSON.stringify('resources/'),
    'import.meta.env.VUE_APP_DEMOS': 'false',
  },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  worker: { format: 'es' },
  build: { outDir: 'dist-app', sourcemap: false },
  server: {
    host: process.env.TAURI_DEV_HOST || '127.0.0.1',
    port: 1420,
    strictPort: true,
  },
});
