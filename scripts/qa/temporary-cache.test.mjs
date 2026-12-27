import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('QA servers remove their own cache and recover abandoned caches only', (t) => {
  const temp = mkdtempSync(path.join(tmpdir(), 'terraform-qa-test-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const moduleUrl = new URL('./temporary-cache.mjs', import.meta.url);
  const run = (stop = '') =>
    spawnSync(process.execPath, ['--input-type=module', '-e',
      `import {temporaryViteCache} from '${moduleUrl}';
       import {writeSync} from 'node:fs';
       writeSync(1, temporaryViteCache()); ${stop}`],
      { encoding: 'utf8', env: { ...process.env, TMPDIR: temp, TMP: temp, TEMP: temp } });
  const interrupted = run("process.kill(process.pid, 'SIGKILL')");
  assert.equal(interrupted.signal, 'SIGKILL');
  const abandoned = interrupted.stdout;
  assert.ok(existsSync(abandoned));
  const base = path.dirname(abandoned);
  const retained = path.join(base, `vite-${process.pid}-ABC123`);
  const manual = path.join(base, 'manual');
  const link = path.join(base, `vite-${interrupted.pid}-xyz123`);
  mkdirSync(retained);
  mkdirSync(manual);
  symlinkSync(manual, link, 'dir');
  const finished = run();
  assert.equal(finished.status, 0, finished.stderr);
  assert.ok(!existsSync(finished.stdout));
  assert.ok(!existsSync(abandoned));
  for (const dir of [manual, retained, link]) assert.ok(existsSync(dir));
});
