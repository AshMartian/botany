import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { inspectQaRuns } from './run-storage.mjs';

test('managed QA servers remove only owned scratch and recover dead-owner scratch', (t) => {
  const parent =
    process.env.TERRAFORM_QA_TEST_ROOT || (existsSync('/mnt/TeeBee') ? '/mnt/TeeBee' : tmpdir());
  const root = mkdtempSync(path.join(parent, 'qact-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const managedRoot = path.join(root, 'managed');
  const moduleUrl = new URL('./temporary-cache.mjs', import.meta.url).href;
  const child = (code) =>
    spawnSync(process.execPath, ['--input-type=module', '-e', code], {
      cwd: process.cwd(),
      encoding: 'utf8',
      env: { ...process.env, TERRAFORM_QA_ROOT: managedRoot },
    });
  const create = `import {temporaryViteCache} from ${JSON.stringify(moduleUrl)};
    process.stdout.write(temporaryViteCache());`;

  const completed = child(create);
  assert.equal(completed.status, 0, completed.stderr);
  const completedCache = completed.stdout;
  assert.ok(completedCache.startsWith(path.join(managedRoot, 's') + path.sep));
  assert.equal(existsSync(completedCache), false);
  const completedRun = inspectQaRuns({ root: managedRoot }).runs.find(
    (run) => run.label === 'server'
  );
  assert.equal(completedRun.status, 'passed');
  assert.equal(completedRun.scratchExists, false);

  const interrupted = child(`${create}\nprocess.kill(process.pid, 'SIGKILL');`);
  assert.equal(interrupted.signal, 'SIGKILL');
  const abandonedCache = interrupted.stdout;
  const abandonedScratch = path.dirname(abandonedCache);
  assert.ok(existsSync(abandonedScratch));

  const unknown = path.join(managedRoot, 's', 'manual');
  mkdirSync(unknown, { mode: 0o700 });
  writeFileSync(path.join(unknown, 'unique.txt'), 'not managed by this test');
  const recovered = child(create);
  assert.equal(recovered.status, 0, recovered.stderr);
  assert.equal(existsSync(recovered.stdout), false);
  assert.equal(existsSync(abandonedScratch), false);
  assert.ok(existsSync(path.join(unknown, 'unique.txt')));
  const runs = inspectQaRuns({ root: managedRoot }).runs;
  assert.equal(runs.find((run) => run.scratch === abandonedScratch).status, 'interrupted');
});
