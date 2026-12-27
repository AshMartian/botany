import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

// An explicit store identity and monotonically increasing build number prevent
// accidentally publishing a test identifier or relying on reset CI counters.
const { STORE, NATIVE_APP_IDENTIFIER: identifier, STORE_BUILD_NUMBER: buildNumber } = process.env;
assert(['google-play', 'testflight'].includes(STORE), 'Unknown mobile store');
assert.match(
  identifier || '',
  STORE === 'google-play'
    ? /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/
    : /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/,
  'Set NATIVE_APP_IDENTIFIER to the registered store identifier'
);
assert.match(
  buildNumber || '',
  /^[1-9]\d{0,8}$/,
  'Supply a positive, increasing store build number (at most nine digits)'
);
assert(process.env.RUNNER_TEMP, 'RUNNER_TEMP is required');
const config = { identifier, build: { beforeBuildCommand: '' }, bundle: {} };
if (STORE === 'google-play') {
  config.bundle.android = { versionCode: Number(buildNumber) };
} else {
  assert.match(
    process.env.APPLE_DEVELOPMENT_TEAM || '',
    /^[A-Z0-9]{10}$/,
    'Set APPLE_DEVELOPMENT_TEAM'
  );
  config.bundle.iOS = {
    developmentTeam: process.env.APPLE_DEVELOPMENT_TEAM,
    bundleVersion: buildNumber,
  };
}
writeFileSync(
  join(process.env.RUNNER_TEMP, 'tauri-store.json'),
  JSON.stringify(config, null, 2) + '\n'
);
console.log('Prepared store identity and build version configuration.');
