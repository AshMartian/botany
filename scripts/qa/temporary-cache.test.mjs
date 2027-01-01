import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

test('QA servers remove their own cache and recover abandoned caches only', (t) => {
  const temp = mkdtempSync(path.join(tmpdir(), 'terraform-qa-test-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  // Inject the gate only into this fixture. A cache test must never occupy the host lane.
  const moduleUrl = pathToFileURL(path.join(temp, 'temporary-cache.mjs'));
  copyFileSync(new URL('./temporary-cache.mjs', import.meta.url), moduleUrl);
  const gate = path.join(temp, 'host-resources.mjs');
  const run = (stop = '') =>
    spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import {temporaryViteCache} from '${moduleUrl}';
       import {writeSync} from 'node:fs';
       writeSync(1, temporaryViteCache()); ${stop}`,
      ],
      { encoding: 'utf8', env: { ...process.env, TMPDIR: temp, TMP: temp, TEMP: temp } }
    );
  writeFileSync(gate, "export function assertQaAdmission() { throw Error('no lease'); }");
  const denied = run();
  assert.equal(denied.status, 1);
  assert.match(denied.stderr, /Error: no lease/);
  assert.ok(!existsSync(path.join(temp, `terraform-vite-${process.getuid?.() ?? 'local'}`)));
  writeFileSync(gate, 'export function assertQaAdmission() {}');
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
