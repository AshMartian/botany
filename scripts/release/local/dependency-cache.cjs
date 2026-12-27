// npm ci runs with --ignore-scripts. Script-only edits cannot affect the installation.
const { accessSync, constants, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { isDeepStrictEqual } = require('node:util');

function manifest(dir) {
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  delete pkg.scripts;
  return pkg;
}
function matches(source, cache) {
  const lock = (dir) => readFileSync(join(dir, 'package-lock.json'));
  try {
    for (const bin of ['vite', 'tsc', 'vitest']) {
      accessSync(join(cache, 'node_modules', '.bin', bin), constants.X_OK);
    }
    return lock(source).equals(lock(cache)) && isDeepStrictEqual(manifest(source), manifest(cache));
  } catch {
    return false;
  }
}
if (!matches(process.argv[2], process.argv[3])) process.exitCode = 1;
