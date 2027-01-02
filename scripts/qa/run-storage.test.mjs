import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  collectQaScratch,
  createQaRun,
  finishQaRun,
  inspectQaRuns,
  pinQaRun,
  qaStorageRoot,
  rawPruneCandidates,
  readQaRun,
  releaseQaRun,
  unpinQaRun,
  withQaRunEnvironment,
} from './run-storage.mjs';

function fixture(t) {
  const parent =
    process.env.TERRAFORM_QA_TEST_ROOT || (existsSync('/mnt/TeeBee') ? '/mnt/TeeBee' : tmpdir());
  const root = mkdtempSync(path.join(parent, 'qars-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
function make(root, label = 'trial') {
  return createQaRun({ task: 'storage-test', label, root });
}

test('Node profile and trace staging use owned disk scratch across awaits', async (t) => {
  const run = make(fixture(t), 'node-environment');
  const previous = new Map(
    ['TMPDIR', 'TMP', 'TEMP', 'TERRAFORM_QA_RUN', 'TERRAFORM_QA_EVIDENCE'].map((key) => [
      key,
      process.env[key],
    ])
  );
  await withQaRunEnvironment(run, async () => {
    assert.equal(tmpdir(), run.scratch);
    assert.equal(process.env.TERRAFORM_QA_RUN, run.manifestPath);
    const profile = mkdtempSync(path.join(tmpdir(), 'playwright-profile-'));
    assert.equal(path.dirname(profile), run.scratch);
    await Promise.resolve();
    assert.equal(tmpdir(), run.scratch);
    await assert.rejects(withQaRunEnvironment(run, () => {}), /already active/);
  });
  for (const [key, value] of previous) assert.equal(process.env[key], value);
  run.finish('passed');
});

test('a failed runner restores the Node temporary environment', async (t) => {
  const run = make(fixture(t), 'failed-environment');
  const previous = tmpdir();
  await assert.rejects(
    withQaRunEnvironment(run, async () => {
      assert.equal(tmpdir(), run.scratch);
      throw Error('expected runner failure');
    }),
    /expected runner failure/
  );
  assert.equal(tmpdir(), previous);
  run.finish('failed');
});

test('Ashbox default uses a short per-user SSD root', () => {
  if (process.platform !== 'linux' || hostname().split('.')[0].toLowerCase() !== 'ashbox')
    return;

  const previous = process.env.TERRAFORM_QA_ROOT;
  delete process.env.TERRAFORM_QA_ROOT;
  try {
    const root = qaStorageRoot();
    assert.equal(root, path.join('/mnt/TeeBee/agent-sandboxes', `tqa-${process.getuid()}`));
    assert.ok(Buffer.byteLength(path.join(root, 's', '0'.repeat(12))) <= 60);
  } finally {
    if (previous == null) delete process.env.TERRAFORM_QA_ROOT;
    else process.env.TERRAFORM_QA_ROOT = previous;
  }
});
function update(run, mutate) {
  const m = JSON.parse(readFileSync(run.manifestPath, 'utf8'));
  mutate(m);
  writeFileSync(run.manifestPath, JSON.stringify(m), { mode: 0o600 });
}
function releaseFixture(root, rawName = 'raw.webm') {
  const run = make(root, 'release');
  const put = (name, value) => {
    const file = path.join(run.evidence, name);
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, value, { mode: 0o600 });
    return file;
  };
  const ref = (file) => ({
    path: file,
    sha256: createHash('sha256').update(readFileSync(file)).digest('hex'),
  });
  const raw = put(rawName, 'unit-test raw artifact; no real video claim');
  const replay = put(
    'export/replay.json',
    JSON.stringify({ schema: 'terraform-qa-replay/v1', complete: true, missing: [], artifacts: {} })
  );
  const timelapse = put('export/timelapse.mp4', 'unit-test reviewed derivative');
  const metadata = {
    schema: 'terraform-qa-footage/v1',
    source: { ...ref(raw), fullRange: true },
    output: { path: 'timelapse.mp4', sha256: ref(timelapse).sha256 },
    replay: { complete: true, missing: [], artifact: 'replay.json', sha256: ref(replay).sha256 },
    validation: { probe: true, fullDecode: true, duration: true, frames: true },
    review: { status: 'approved', reviewedBy: 'unit-fixture', reviewedAt: '2027-01-01T00:00:00Z' },
    pins: { heroMaster: false, unresolvedTimingBug: false },
  };
  const file = put('export/footage.json', JSON.stringify(metadata));
  const proof = () => ({
    reason: 'unit test of eligibility; no deletion',
    raw: ref(raw),
    export: { ...ref(file), reviewed: true },
    replay: { ...ref(replay), validated: true },
    timelapse: ref(timelapse),
    protectedPaths: metadata.replay.protectedPaths ?? [],
  });
  run.finish('passed');
  return {
    run,
    raw,
    replay,
    timelapse,
    metadata,
    file,
    proof,
    save: () => writeFileSync(file, JSON.stringify(metadata)),
  };
}
function abandoned(root) {
  const child = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import {createQaRun} from ${JSON.stringify(new URL('./run-storage.mjs', import.meta.url).href)};
     import {writeSync} from 'node:fs';
     writeSync(1,JSON.stringify(createQaRun({task:'storage-test',label:'abandoned',root:process.argv[1]})));
     process.kill(process.pid,'SIGKILL');`,
      root,
    ],
    { encoding: 'utf8' }
  );
  assert.equal(child.signal, 'SIGKILL', child.stderr);
  return JSON.parse(child.stdout);
}

test('managed runs have short private disk scratch, atomic owner identity and retained evidence on every finish', (t) => {
  const root = fixture(t);
  for (const status of ['passed', 'failed', 'interrupted']) {
    const run = make(root, status),
      m = readQaRun(run);
    assert.ok(Buffer.byteLength(run.scratch) <= 60);
    assert.equal(lstatSync(run.scratch).mode & 0o777, 0o700);
    assert.equal(lstatSync(run.manifestPath).mode & 0o777, 0o600);
    assert.equal(m.owner.pid, process.pid);
    assert.ok(m.owner.start);
    assert.equal(run.env.TMPDIR, run.scratch);
    writeFileSync(path.join(run.evidence, 'failure-or-success.txt'), 'unique result');
    mkdirSync(path.join(run.evidence, 'profiles'));
    writeFileSync(path.join(run.evidence, 'profiles', 'campaign.sqlite'), 'unique save');
    run.finish(status, { checks: 3 });
    run.finish(status);
    assert.equal(existsSync(run.scratch), false);
    assert.equal(readQaRun(run).status, status);
    assert.ok(existsSync(path.join(run.evidence, 'profiles', 'campaign.sqlite')));
    assert.equal(rawPruneCandidates(run).eligible, false);
  }
});

test('retained shared-world state outside the run must stay present and hash-identical before raw release', (t) => {
  const root = fixture(t),
    f = releaseFixture(root),
    protectedFile = path.join(root, 'shared-world-state.json');
  writeFileSync(protectedFile, 'retained player/world state', { mode: 0o600 });
  const protectedHash = createHash('sha256').update(readFileSync(protectedFile)).digest('hex');
  writeFileSync(
    f.replay,
    JSON.stringify({
      schema: 'terraform-qa-replay/v1',
      complete: true,
      missing: [],
      artifacts: {},
      sharedWorld: {
        protectedState: [{ path: protectedFile, bytes: 27, sha256: protectedHash, retain: true }],
      },
    })
  );
  f.metadata.replay.protectedPaths = [protectedFile];
  f.metadata.replay.sha256 = createHash('sha256').update(readFileSync(f.replay)).digest('hex');
  f.save();
  releaseQaRun(f.run, f.proof());
  assert.equal(rawPruneCandidates(f.run).eligible, true);
  assert.deepEqual(rawPruneCandidates(f.run).candidates, [f.raw]);
  assert.ok(existsSync(protectedFile));
  writeFileSync(protectedFile, 'changed while retained');
  assert.equal(rawPruneCandidates(f.run).eligible, false);
  assert.match(rawPruneCandidates(f.run).reason, /Protected replay artifact changed/);
  assert.ok(existsSync(f.raw));
});

test('traversal, long roots, nonprivate directories and symlink roots fail closed', (t) => {
  const root = fixture(t),
    target = path.join(root, 't'),
    link = path.join(root, 'link');
  mkdirSync(target, { mode: 0o700 });
  symlinkSync(target, link, 'dir');
  assert.throws(() => make(link), /Symlink/);
  for (const value of ['../escape', 'a/b', '..', 'bad\\path']) {
    assert.throws(() => createQaRun({ task: value, label: 'okay', root }), /slug/);
    assert.throws(() => createQaRun({ task: 'okay', label: value, root }), /slug/);
  }
  assert.throws(() => qaStorageRoot('relative'), /absolute/);
  assert.throws(
    () => qaStorageRoot(root + '/too-long-'.repeat(10)),
    /too long for Chromium IPC scratch.*short private disk-backed directory/
  );
  chmodSync(target, 0o777);
  assert.throws(() => make(target), /Unsafe private/);
  assert.equal(existsSync(path.join(root, 'escape')), false);
});

test(
  'RAM-backed overrides cannot silently become managed storage',
  { skip: process.platform !== 'linux' },
  () => {
    if (existsSync('/dev/shm'))
      assert.throws(() => qaStorageRoot('/dev/shm/qa-storage-test'), /RAM-backed/);
  }
);

test('live and reused PIDs are retained, including explicit gc apply', (t) => {
  const root = fixture(t),
    run = make(root);
  assert.equal(collectQaScratch({ root, apply: true }).retained[0].reason, 'live');
  assert.ok(existsSync(run.scratch));
  const start = readQaRun(run).owner.start;
  update(run, (m) => {
    m.owner.start = '1';
  });
  assert.equal(collectQaScratch({ root, apply: true }).retained[0].reason, 'reused-pid');
  assert.throws(() => run.finish('passed'), /original owner/);
  assert.ok(existsSync(run.scratch));
  update(run, (m) => {
    m.owner.start = start;
  });
  run.finish('passed');
});

test('dead-owner scratch is dry-run by default and recoverable without deleting evidence or unknown folders', (t) => {
  const root = fixture(t),
    run = abandoned(root),
    unknown = path.join(root, 's', 'manual');
  mkdirSync(unknown, { mode: 0o700 });
  writeFileSync(path.join(unknown, 'unique.txt'), 'unknown data');
  writeFileSync(path.join(run.evidence, 'checkpoint.json'), 'unique checkpoint');
  const dry = collectQaScratch({ root });
  assert.equal(dry.candidates.length, 1);
  assert.equal(dry.candidates[0].applied, false);
  assert.ok(existsSync(run.scratch));
  const result = collectQaScratch({ root, apply: true });
  assert.equal(result.candidates[0].applied, true);
  assert.equal(existsSync(run.scratch), false);
  assert.equal(readQaRun(run).status, 'interrupted');
  assert.ok(existsSync(path.join(run.evidence, 'checkpoint.json')));
  assert.ok(existsSync(path.join(unknown, 'unique.txt')));
  assert.deepEqual(inspectQaRuns({ root }).unknownScratch, [unknown]);
});

test('new runs recover only proven abandoned scratch automatically', (t) => {
  const root = fixture(t),
    run = abandoned(root),
    next = make(root, 'next');
  assert.equal(existsSync(run.scratch), false);
  assert.ok(existsSync(run.evidence));
  next.finish('passed');
});

test('a surviving helper keeps dead-owner scratch protected', async (t) => {
  const root = fixture(t),
    run = abandoned(root);
  const helper = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)', run.scratch], {
    cwd: run.scratch,
    stdio: 'ignore',
  });
  await once(helper, 'spawn');
  try {
    const gc = collectQaScratch({ root, apply: true });
    assert.equal(gc.candidates.length, 0);
    assert.match(gc.retained[0].reason, /Live process/);
    assert.ok(existsSync(run.scratch));
  } finally {
    const exited = once(helper, 'exit');
    helper.kill('SIGTERM');
    await exited;
  }
});

test('scratch substitution, manifest UID changes and unsafe evidence pin references cannot authorize cleanup', (t) => {
  const root = fixture(t),
    run = make(root),
    retained = run.scratch + '-retained',
    external = path.join(root, 'external');
  mkdirSync(external, { mode: 0o700 });
  writeFileSync(path.join(external, 'save.db'), 'preserve');
  renameSync(run.scratch, retained);
  symlinkSync(external, run.scratch, 'dir');
  assert.throws(() => run.finish('failed'), /Symlink/);
  assert.ok(existsSync(path.join(external, 'save.db')));
  rmSync(run.scratch);
  renameSync(retained, run.scratch);
  assert.throws(
    () => pinQaRun(run, { reason: 'unsafe', paths: ['../external'] }),
    /Unsafe evidence/
  );
  symlinkSync(external, path.join(run.evidence, 'external'), 'dir');
  assert.throws(() => pinQaRun(run, { reason: 'unsafe', paths: ['external/save.db'] }), /Symlink/);
  update(run, (m) => {
    m.owner.uid = (process.getuid?.() ?? 0) + 1;
  });
  assert.throws(() => readQaRun(run), /owner identity/);
  assert.equal(collectQaScratch({ root, apply: true }).candidates.length, 0);
  assert.ok(existsSync(run.scratch));
});

test('reviewed full-range export plus complete replay grants eligibility without deleting raw', (t) => {
  const f = releaseFixture(fixture(t));
  releaseQaRun(f.run, f.proof());
  assert.deepEqual(rawPruneCandidates(f.run).candidates, [f.raw]);
  assert.ok(existsSync(f.raw));
  assert.ok(existsSync(f.replay));
  assert.ok(existsSync(f.timelapse));
  writeFileSync(f.timelapse, 'changed after review');
  assert.equal(rawPruneCandidates(f.run).eligible, false);
  assert.match(rawPruneCandidates(f.run).reason, /hash mismatch/);
  assert.ok(existsSync(f.raw));
});

test('selected masters and timing bugs stay pinned until explicit unpin plus valid release', (t) => {
  const f = releaseFixture(fixture(t));
  pinQaRun(f.run, {
    reason: 'selected trailer master / unresolved timing bug',
    paths: ['raw.webm'],
  });
  assert.throws(() => releaseQaRun(f.run, f.proof()), /Pinned/);
  assert.throws(() => unpinQaRun(f.run), /explicit reason/);
  unpinQaRun(f.run, { reason: 'operator resolved timing issue and retired master' });
  for (const key of ['heroMaster', 'unresolvedTimingBug']) {
    f.metadata.pins[key] = true;
    f.save();
    assert.throws(() => releaseQaRun(f.run, f.proof()), /hero pins/);
    f.metadata.pins[key] = false;
  }
  f.save();
  releaseQaRun(f.run, f.proof());
  assert.equal(rawPruneCandidates(f.run).eligible, true);
  pinQaRun(f.run, { reason: 'new timing investigation' });
  assert.equal(rawPruneCandidates(f.run).eligible, false);
});

test('pending reviews, incomplete recipes and clipped highlights cannot release raw', (t) => {
  const f = releaseFixture(fixture(t));
  for (const [object, key, value] of [
    [f.metadata.review, 'status', 'pending'],
    [f.metadata.replay, 'complete', false],
    [f.metadata.source, 'fullRange', false],
    [f.metadata.validation, 'fullDecode', false],
    [f.metadata.replay, 'missing', ['retained save']],
  ]) {
    const original = object[key];
    object[key] = value;
    f.save();
    assert.throws(() => releaseQaRun(f.run, f.proof()), /Full-range reviewed/);
    object[key] = original;
  }
  f.save();
  assert.throws(
    () => releaseQaRun(f.run, { ...f.proof(), export: { ...f.proof().export, reviewed: false } }),
    /Reviewed export/
  );
  assert.throws(
    () => releaseQaRun(f.run, { ...f.proof(), replay: { ...f.proof().replay, validated: false } }),
    /validated replay/
  );
  assert.equal(rawPruneCandidates(f.run).eligible, false);
  assert.ok(existsSync(f.raw));
});

test('protected profiles, checkpoints, unsafe refs and changed recipes are never raw candidates', (t) => {
  const root = fixture(t);
  for (const rawName of [
    'profiles/campaign.webm',
    'checkpoints/state.webm',
    'snapshot-save.json',
    'campaign.sqlite',
  ]) {
    const f = releaseFixture(root, rawName);
    assert.throws(() => releaseQaRun(f.run, f.proof()), /protected paths/);
    assert.ok(existsSync(f.raw));
  }
  const f = releaseFixture(root);
  assert.throws(
    () =>
      releaseQaRun(f.run, { ...f.proof(), raw: { ...f.proof().raw, path: '../other/raw.webm' } }),
    /Unsafe evidence/
  );
  assert.throws(
    () => releaseQaRun(f.run, { ...f.proof(), protectedPaths: ['raw.webm'] }),
    /must be absolute/
  );
  assert.throws(
    () =>
      releaseQaRun(f.run, {
        ...f.proof(),
        replay: { ...f.proof().replay, sha256: '0'.repeat(64) },
      }),
    /hash mismatch/
  );
  symlinkSync(path.dirname(f.replay), path.join(f.run.evidence, 'elsewhere'), 'dir');
  assert.throws(
    () =>
      releaseQaRun(f.run, {
        ...f.proof(),
        replay: { ...f.proof().replay, path: 'elsewhere/replay.json' },
      }),
    /Symlink/
  );
});

test('finish records closed status but retains scratch while a helper still references it', async (t) => {
  const run = make(fixture(t));
  const helper = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)', run.scratch], {
    cwd: run.scratch,
    stdio: 'ignore',
  });
  await once(helper, 'spawn');
  try {
    const m = run.finish('interrupted');
    assert.equal(m.status, 'interrupted');
    assert.equal(m.scratchCleanup.retained, true);
    assert.ok(existsSync(run.scratch));
  } finally {
    const exited = once(helper, 'exit');
    helper.kill('SIGTERM');
    await exited;
  }
  run.finish('interrupted');
  assert.equal(existsSync(run.scratch), false);
});
