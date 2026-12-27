import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const pkg = json('package.json');
const native = json('src-tauri/tauri.conf.json');
const npmLock = json('package-lock.json');
const cargo = readFileSync('src-tauri/Cargo.toml', 'utf8');
assert.equal(native.version, '../package.json', 'Tauri must use the npm app version');
assert.equal(npmLock.packages[''].version, pkg.version, 'npm lock version differs');
assert.equal(
  cargo.match(/^version = "([^"]+)"/m)?.[1],
  pkg.version,
  'Cargo package version differs'
);
assert.equal(native.build.frontendDist, '../dist-app');
assert.equal(native.build.beforeBuildCommand, 'npm run build:app');
assert(native.app.security.csp, 'Native release CSP is required');
assert(!native.app.withGlobalTauri, 'The local game does not need a global native bridge');
assert(existsSync('src-tauri/Cargo.lock'), 'Commit the native dependency lock');
assert.match(pkg.devDependencies['@tauri-apps/cli'], /^\d+\.\d+\.\d+$/, 'Pin the native generator');

if (process.argv.includes('--artifact')) {
  const dir = resolve('dist-app');
  const info = json(`${dir}/build-info.json`);
  assert.equal(info.version, pkg.version);
  assert.equal(info.renderer, 'webgl');
  if (process.env.GITHUB_SHA) assert.equal(info.revision, process.env.GITHUB_SHA);
  const html = readFileSync(`${dir}/index.html`, 'utf8');
  assert(!html.includes('/src/'), 'Only compiled app scripts may ship');
  for (const [, asset] of html.matchAll(/(?:src|href)="(\.\/assets\/[^\"]+)"/g)) {
    assert(existsSync(resolve(dir, asset)), `Missing compiled asset: ${asset}`);
  }
  assert(existsSync(`${dir}/resources/graphics/levels.json`), 'Local game resources must ship');
  assert(!existsSync(`${dir}/habitat-tour.html`), 'Release build must not depend on demos');
  const manifest = json(`${dir}/manifest.webmanifest`);
  assert.equal(manifest.start_url, './', 'Manifest must support project subpaths');
  for (const icon of manifest.icons)
    assert(existsSync(resolve(dir, icon.src)), `Missing icon: ${icon.src}`);
}
console.log('Release version, packaging and artifact contract passed.');
