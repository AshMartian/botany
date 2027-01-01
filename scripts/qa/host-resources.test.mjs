import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { hostCommand, memorySnapshot, workerArgs } from './host-resources.mjs';

const linux = process.platform === 'linux';
const scopeTest = {
  skip: !linux || !existsSync(`/run/user/${process.getuid?.()}/systemd/private`),
  timeout: 15000,
};
const source = new URL('host-resources.mjs', import.meta.url).href;
const available = { gib: 20, some: 0, full: 0, cpu: 0 };
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'terraform-host-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
async function until(ok) {
  for (let i = 0; i < 200; i++) {
    if (ok()) return;
    await delay(25);
  }
  assert.fail(`Timed out waiting for ${ok}`);
}
function launch(dir, code, options = [], env = {}) {
  const program = `import { hostCommand } from ${JSON.stringify(source)};
    process.exitCode = await hostCommand(process.argv.slice(1), {
      dir: process.cwd(), sample: () => (${JSON.stringify(available)})
    });`;
  const child = spawn(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      program,
      'run',
      '--kind=test',
      ...options,
      '--wait-ms=5000',
      '--timeout-ms=6000',
      '--',
      process.execPath,
      '--input-type=module',
      '-e',
      code,
    ],
    { cwd: dir, env: { ...process.env, ...env } }
  );
  let stderr = '';
  child.stderr.on('data', (data) => {
    stderr += data;
  });
  const done = new Promise((resolve) =>
    child.once('exit', (code, signal) => resolve({ code, signal, stderr }))
  );
  return { child, done };
}
const sleep = 'setTimeout(() => {}, 8000)';
const mark = (name) =>
  `import * as fs from 'node:fs'; fs.writeFileSync('${name}', String(process.pid));`;
const text = (file) => readFileSync(file, 'utf8');
function alive(pid) {
  try {
    return !text(`/proc/${pid}/stat`).includes(') Z ');
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ESRCH') return false;
    throw error;
  }
}

test('memory status separates available RAM, shared memory and occupied swap in GiB', () => {
  const sample = memorySnapshot(`MemAvailable:   20971520 kB
SwapCached:     524288 kB
SwapTotal:      41943040 kB
SwapFree:       1048576 kB
Shmem:          5767168 kB
ShmemHugePages: 0 kB`);
  assert.deepEqual(sample, { gib: 20, swapUsedGiB: 39, swapFreeGiB: 1, shmemGiB: 5.5 });
});

test('Vitest defaults preserve explicit worker flags and unrelated commands', () => {
  assert.deepEqual(workerArgs(['vitest', 'run']), [
    'vitest',
    'run',
    '--minWorkers=1',
    '--maxWorkers=2',
  ]);
  const args = ['vitest', '--minWorkers=1', '--max-workers', '2'];
  assert.deepEqual(workerArgs(args), args);
  assert.deepEqual(workerArgs(['node', '-v']), ['node', '-v']);
});

test(
  'admission rejects symlink directories and refuses memory or CPU pressure before spawn',
  { skip: !linux },
  async (t) => {
    const dir = fixture(t);
    symlinkSync(dir, join(dir, 'link'));
    await assert.rejects(hostCommand(['status'], { dir: join(dir, 'link') }), /Unsafe/);
    for (const overrides of [{ gib: 11 }, { full: 2 }, { some: 6 }, { cpu: 65 }]) {
      const result = await hostCommand(['run', '--kind=build', '--wait-ms=0', '--', 'never-run'], {
        dir,
        sample: () => ({ ...available, ...overrides }),
      });
      assert.equal(result, 75);
      assert.deepEqual(readdirSync(dir).sort(), ['link', 'lock']);
    }
  }
);

test(
  'independent launchers serialize, reject a copied lease and remove a cancelled waiter',
  scopeTest,
  async (t) => {
    const dir = fixture(t);
    const first = launch(
      dir,
      mark('active') +
        `
    if (process.env.GOMAXPROCS !== '2') process.exit(1);
    const id = setInterval(() => {
      if (fs.existsSync('release')) { fs.writeFileSync('ended', ''); clearInterval(id); }
    }, 20);`
    );
    await until(() => existsSync(join(dir, 'active')));
    const owner = JSON.parse(text(join(dir, 'owner.json')));
    const cancelled = launch(dir, mark('never'), [], { TERRAFORM_QA_LEASE: owner.id });
    await until(() => readdirSync(dir).some((file) => file.endsWith('.wait')));
    cancelled.child.kill('SIGINT');
    assert.equal((await cancelled.done).code, 130);
    assert.equal(existsSync(join(dir, 'never')), false);
    const second = launch(dir, mark('second') + "if (!fs.existsSync('ended')) process.exit(5);");
    await until(() => readdirSync(dir).some((file) => file.endsWith('.wait')));
    writeFileSync(join(dir, 'release'), '');
    assert.equal((await first.done).code, 0);
    assert.equal((await second.done).code, 0);
    assert.ok(!readdirSync(dir).some((file) => file.endsWith('.wait')));
  }
);

test(
  'valid nested job reuses its ancestor and preserves arguments and exit code',
  scopeTest,
  async (t) => {
    const dir = fixture(t);
    const nested = launch(
      dir,
      `import {hostCommand} from ${JSON.stringify(source)};
    process.exitCode = await hostCommand(['run','--kind=types','--wait-ms=0','--',process.execPath,
      '-e', "if (process.argv[1] === '$HOME a;b') process.exit(23)", '$HOME a;b'], {dir:process.cwd()});`
    );
    const result = await nested.done;
    assert.equal(result.code, 23, result.stderr);
  }
);

test(
  'orphaned lease is recovered before a new job and detached helpers disappear',
  scopeTest,
  async (t) => {
    const dir = fixture(t);
    const first = launch(
      dir,
      mark('runner') +
        `
    import { spawn } from 'node:child_process';
    const detached = spawn('/usr/bin/sleep', ['10'], { detached: true, stdio: 'ignore' });
    detached.unref();
    fs.writeFileSync('detached', String(detached.pid)); ${sleep}`
    );
    await until(() => existsSync(join(dir, 'detached')));
    const pids = ['runner', 'detached'].map((file) => Number(text(join(dir, file))));
    assert.ok(pids.every(alive));
    first.child.kill('SIGKILL');
    await first.done;
    // The in-scope watchdog should stop the job even with no subsequent launch.
    await until(() => !pids.some(alive));
    const second = await launch(dir, mark('next')).done;
    assert.equal(second.code, 0, second.stderr);
    assert.match(second.stderr, /Recovering abandoned/);
  }
);

test('a managed TERM cleans up and leaves the child evidence intact', scopeTest, async (t) => {
  const dir = fixture(t);
  const first = launch(dir, mark('started') + sleep);
  await until(() => existsSync(join(dir, 'started')));
  first.child.kill('SIGTERM');
  assert.equal((await first.done).code, 143);
  assert.equal(alive(Number(text(join(dir, 'started')))), false);
});

test(
  'a helper moved to another scope is tracked and cleaned without signaling its scope',
  scopeTest,
  async (t) => {
    const dir = fixture(t);
    const worker = `
    import { spawn } from 'node:child_process';
    import { writeFileSync } from 'node:fs';
    const helper = spawn('/usr/bin/systemd-run', ['--user', '--scope', '--quiet', '--collect', '--',
      '/usr/bin/sleep', '10'], { detached: true, stdio: 'ignore' });
    helper.unref();
    writeFileSync('moved', String(helper.pid)); ${sleep}`;
    const first = launch(
      dir,
      mark('started') +
        `
    import { Worker } from 'node:worker_threads';
    new Worker(new URL('data:text/javascript,' + encodeURIComponent(${JSON.stringify(worker)})));
    ${sleep}`
    );
    await until(() => existsSync(join(dir, 'moved')));
    const pid = Number(text(join(dir, 'moved')));
    await until(() =>
      JSON.parse(text(join(dir, 'owner.json'))).moved.some((item) => item.pid === pid)
    );
    first.child.kill('SIGTERM');
    const result = await first.done;
    assert.equal(result.code, 143, result.stderr);
    assert.equal(alive(pid), false);
  }
);

test(
  'emergency pressure stops an admitted sleeper without requeueing or deleting evidence',
  scopeTest,
  async (t) => {
    const dir = fixture(t);
    const evidence = join(dir, 'started');
    const code = await hostCommand(
      [
        'run',
        '--kind=test',
        '--',
        process.execPath,
        '--input-type=module',
        '-e',
        `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(evidence)}, String(process.pid)); ${sleep}`,
      ],
      { dir, sample: () => (existsSync(evidence) ? { ...available, gib: 5 } : available) }
    );
    assert.equal(code, 124);
    assert.equal(alive(Number(text(evidence))), false);
    assert.ok(!existsSync(join(dir, 'owner.json')));
  }
);

test(
  'stale start time cannot reserve a queue slot or kill an unrelated PID',
  scopeTest,
  async (t) => {
    const dir = fixture(t);
    const stale = { pid: process.pid, start: '0', id: randomUUID() };
    writeFileSync(join(dir, '0.wait'), JSON.stringify(stale));
    writeFileSync(join(dir, 'owner.json'), JSON.stringify({ ...stale, moved: [stale] }));
    const result = await launch(dir, 'process.exit(75)').done;
    assert.equal(result.code, 1, result.stderr);
    assert.deepEqual(readdirSync(dir), ['lock']);
  }
);

test(
  'runtime limit cleans a sleeper while admission timeout is reserved for a blocked waiter',
  scopeTest,
  async (t) => {
    const dir = fixture(t);
    const active = launch(dir, mark('started') + sleep, ['--timeout-ms=500']);
    await until(() => existsSync(join(dir, 'started')));
    const waiting = await launch(dir, mark('never'), ['--wait-ms=0']).done;
    assert.equal(waiting.code, 75, waiting.stderr);
    assert.equal(existsSync(join(dir, 'never')), false);
    const result = await active.done;
    assert.equal(result.code, 124, result.stderr);
    assert.equal(alive(Number(text(join(dir, 'started')))), false);
  }
);

test('a symlink to the launcher executes its entry point', { skip: !linux }, (t) => {
  const dir = fixture(t);
  const link = join(dir, 'launcher.mjs');
  symlinkSync(new URL(source), link);
  // An unauthorized scoped transition must fail, not silently succeed.
  const result = spawnSync(process.execPath, [link, '_scoped', dir, '/usr/bin/true'], {
    env: { ...process.env, TERRAFORM_QA_LEASE: '' },
  });
  assert.equal(result.status, 1);
});

test('a nested child exiting 75 does not request publisher requeue', scopeTest, async (t) => {
  const dir = fixture(t);
  const result = await launch(
    dir,
    `import {hostCommand} from ${JSON.stringify(source)};
    const status = await hostCommand(['run','--kind=test','--wait-ms=0','--',process.execPath,
      '-e','process.exit(75)'], {dir:process.cwd()});
    process.exitCode = status === 1 ? 0 : 13;`
  ).done;
  assert.equal(result.code, 0, result.stderr);
});

test(
  'fast runner exit after launcher SIGKILL cleans detached helpers before a watchdog tick',
  scopeTest,
  async (t) => {
    const dir = fixture(t);
    const runner = launch(
      dir,
      mark('runner') +
        `
    import { spawn } from 'node:child_process';
    const helper = spawn('/usr/bin/sleep', ['10'], { detached: true, stdio: 'ignore' });
    helper.unref();
    fs.writeFileSync('helper', String(helper.pid));
    const id = setInterval(() => { if (fs.existsSync('finish')) clearInterval(id); }, 5);`
    );
    await until(() => existsSync(join(dir, 'helper')));
    const pid = Number(text(join(dir, 'helper')));
    runner.child.kill('SIGKILL');
    await runner.done;
    writeFileSync(join(dir, 'finish'), '');
    await until(() => !alive(pid));
  }
);

test(
  'stale scope is recovered even if memory headroom blocks its successor',
  scopeTest,
  async (t) => {
    const dir = fixture(t);
    const original = launch(dir, mark('old') + sleep);
    await until(() => existsSync(join(dir, 'old')));
    const pid = Number(text(join(dir, 'old')));
    original.child.kill('SIGKILL');
    await original.done;
    const status = await hostCommand(['run', '--kind=build', '--wait-ms=0', '--', 'never-run'], {
      dir,
      sample() {
        assert.equal(existsSync(join(dir, 'owner.json')), false);
        return { ...available, gib: 5 };
      },
    });
    assert.equal(status, 75);
    await until(() => !alive(pid));
  }
);

test(
  'browser session bus isolation stays local to browser jobs, including nested launches',
  scopeTest,
  async (t) => {
    const dir = fixture(t);
    const original = process.env.DBUS_SESSION_BUS_ADDRESS;
    const check = `
    import { spawnSync } from 'node:child_process';
    if (process.env.DBUS_SESSION_BUS_ADDRESS !== 'unix:path=/dev/null') process.exit(9);
    const systemd = spawnSync('/usr/bin/systemctl', ['--user', 'show', '--property=ControlGroup']);
    if (systemd.status !== 0) process.exit(10);`;
    const direct = await hostCommand(
      ['run', '--kind=browser', '--', process.execPath, '--input-type=module', '-e', check],
      { dir, sample: () => available }
    );
    assert.equal(direct, 0);
    assert.equal(process.env.DBUS_SESSION_BUS_ADDRESS, original);
    const nested = await launch(
      dir,
      `
    import {hostCommand} from ${JSON.stringify(source)};
    const original = process.env.DBUS_SESSION_BUS_ADDRESS;
    if (original !== 'unix:path=/nonexistent-qa-fixture') process.exit(11);
    process.exitCode = await hostCommand(['run', '--kind=browser', '--wait-ms=0', '--', process.execPath,
      '--input-type=module', '-e', ${JSON.stringify(check)}], {dir:process.cwd()});
    if (process.env.DBUS_SESSION_BUS_ADDRESS !== original) process.exit(12);`,
      [],
      { DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nonexistent-qa-fixture' }
    ).done;
    assert.equal(nested.code, 0, nested.stderr);
  }
);
