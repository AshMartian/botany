import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const runner = path.resolve('scripts/bench/native-linux.mjs');

test('native timing rejects a locked desktop before launching a driver or reading a binary', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'terraform-native-guard-'));
  try {
    const dbus = path.join(root, 'gdbus');
    writeFileSync(dbus, '#!/bin/sh\nprintf "(true,)\\n"\n');
    chmodSync(dbus, 0o700);
    const result = spawnSync(
      process.execPath,
      [
        runner,
        '--binary=/nonexistent/native-app',
        '--driver=/nonexistent/driver',
        `--output=${root}/evidence`,
      ],
      {
        encoding: 'utf8',
        env: { ...process.env, DISPLAY: ':0', PATH: root + path.delimiter + process.env.PATH },
      }
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Desktop is locked/);
    assert.doesNotMatch(result.stderr, /ENOENT|spawn \/nonexistent/);
    assert.equal(existsSync(path.join(root, 'evidence', 'report.json')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('invalid durations and quality names cannot produce mislabeled timing results', () => {
  for (const arg of ['--repeats=0', '--seconds=-1', '--qualities=ultra', '--dpr=0']) {
    const result = spawnSync(process.execPath, [runner, '--binary=/nonexistent/native-app', arg], {
      encoding: 'utf8',
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /must be positive|Invalid quality|Invalid device pixel/);
    assert.doesNotMatch(result.stdout, /Starting tauri|Starting chromium/);
  }
});

test('single-runtime verification cannot be labeled a performance comparison', () => {
  const result = spawnSync(
    process.execPath,
    [runner, '--binary=/nonexistent/native-app', '--runtime=tauri'],
    { encoding: 'utf8' }
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Performance comparison requires both runtimes/);
  assert.doesNotMatch(result.stdout, /Starting tauri|Starting chromium/);
});
