import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  clipPlan,
  replayGaps,
  footageReleaseEligibility,
  FOOTAGE_SCHEMA,
  exportFootage,
  verifyReplayBundle,
  chooseCpuEncoder,
  cpuEncoderArgs,
} from './footage.mjs';

test('timelapse drops frames after speeding time and preserves aspect with even dimensions', () => {
  const plan = clipPlan({ duration: 80 });
  assert.equal(plan.expectedDuration, 10);
  assert.equal(plan.fullRange, true);
  assert.match(plan.filter, /setpts=.*\/8,fps=24,scale=/);
  assert.match(plan.filter, /:h=-2$/);
  assert.equal(clipPlan({ duration: 80 }, { start: 10, end: 42, width: 641 }).width, 640);
  for (const options of [{ speed: 0 }, { end: 100 }, { start: 20, end: 10 }, { fps: Infinity }])
    assert.throws(() => clipPlan({ duration: 80 }, options));
});

const recipe = () => ({
  code: {
    commit: 'a'.repeat(40),
    dirty: false,
    sourceRef: '/repo',
    retainedRef: 'refs/terraform-qa/test/client',
    runnerCommit: 'a'.repeat(40),
    runnerRetainedRef: 'refs/terraform-qa/test/runner',
  },
  artifacts: { lockfile: 'package-lock.json', scenario: 'scenario.mjs', outcomes: 'report.json' },
  environment: { browserVersion: 'Chromium 1.0', nodeVersion: 'v22.22.1', renderer: 'gpu' },
  command: ['node', 'scenario.mjs'],
  setup: { mode: 'fixture', location: { latitude: 0, longitude: 0 }, assistance: ['funding'] },
});

test('reproduction requires source identity, setup, outcomes, and retained continuation state', () => {
  assert.deepEqual(replayGaps(recipe()), []);
  const dirty = recipe();
  dirty.code.dirty = true;
  dirty.continuation = true;
  dirty.sharedWorld = { recoveryInstructions: 'restore' };
  assert.deepEqual(replayGaps(dirty), [
    'artifacts.dirtySnapshot',
    'artifacts.checkpoint',
    'artifacts.priorReport',
    'sharedWorld.protectedState',
  ]);
  assert.ok(replayGaps({}).includes('setup.assistance'));
});

test(
  'nested replay artifact edits and missing dirty snapshots block proof',
  {
    skip: !process.env.TERRAFORM_QA_FOOTAGE_TEST_ROOT,
  },
  async () => {
    const root = process.env.TERRAFORM_QA_FOOTAGE_TEST_ROOT;
    await fs.mkdir(root, { recursive: true });
    const dir = await fs.mkdtemp(path.join(root, 'footage-proof-test-'));
    try {
      const artifact = path.join(dir, 'scenario.mjs');
      await fs.writeFile(artifact, 'original');
      const r = recipe();
      r.complete = true;
      r.missing = [];
      r.code.sourceRef = process.cwd();
      r.code.dirty = true;
      r.artifacts = Object.fromEntries(
        ['lockfile', 'scenario', 'outcomes', 'dirtySnapshot'].map((name) => [
          name,
          { path: 'scenario.mjs', sha256: createHash('sha256').update('original').digest('hex') },
        ])
      );
      // Use deliberately absent durable refs: these must independently block release.
      await fs.writeFile(path.join(dir, 'replay.json'), JSON.stringify(r));
      await assert.rejects(
        verifyReplayBundle(path.join(dir, 'replay.json')),
        /Incomplete replay bundle/
      );
      const git = promisify(execFile);
      const { stdout } = await git('git', ['rev-parse', 'HEAD']);
      r.code.commit = r.code.runnerCommit = stdout.trim();
      const ref = `refs/terraform-qa/test/footage-${process.pid}`;
      await git('git', ['update-ref', ref, stdout.trim(), '0'.repeat(40)]);
      try {
        r.code.retainedRef = r.code.runnerRetainedRef = ref;
        await fs.writeFile(path.join(dir, 'replay.json'), JSON.stringify(r));
        await verifyReplayBundle(path.join(dir, 'replay.json'));
        await fs.writeFile(artifact, 'edited');
        await assert.rejects(
          verifyReplayBundle(path.join(dir, 'replay.json')),
          /Replay artifact changed/
        );
        await fs.unlink(artifact);
        await assert.rejects(verifyReplayBundle(path.join(dir, 'replay.json')), { code: 'ENOENT' });
      } finally {
        await git('git', ['update-ref', '-d', ref, stdout.trim()]);
      }
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
);

const valid = () => ({
  schema: FOOTAGE_SCHEMA,
  validation: { probe: true, fullDecode: true, duration: true, frames: true },
  review: { status: 'approved', reviewedBy: 'curator', reviewedAt: '2027-01-01' },
  replay: { complete: true, missing: [], artifact: 'replay.json', sha256: 'b'.repeat(64) },
  source: { fullRange: true, path: '/run/raw.webm', sha256: 'c'.repeat(64) },
  output: { path: 'timelapse.mp4', sha256: 'a'.repeat(64) },
  pins: { heroMaster: false, unresolvedTimingBug: false },
});

test('raw release fails closed for incomplete recipes, highlights, pending review and pinned masters', () => {
  assert.equal(footageReleaseEligibility(valid()).eligible, true);
  for (const mutate of [
    (m) => (m.review.status = 'pending'),
    (m) => (m.replay.complete = false),
    (m) => m.replay.missing.push('scenario'),
    (m) => (m.source.fullRange = false),
    (m) => (m.pins.heroMaster = true),
    (m) => (m.pins.unresolvedTimingBug = true),
    (m) => delete m.validation.fullDecode,
    (m) => delete m.pins,
  ]) {
    const m = valid();
    mutate(m);
    assert.equal(footageReleaseEligibility(m).eligible, false);
  }
  assert.equal(footageReleaseEligibility(null).eligible, false);
});

test(
  'bounded FFmpeg export keeps raw intact, drops time and remains pinned without replay/review',
  {
    skip: process.env.TERRAFORM_QA_FOOTAGE_INTEGRATION !== '1',
    timeout: 60000,
  },
  async () => {
    const root = process.env.TERRAFORM_QA_FOOTAGE_TEST_ROOT;
    assert.ok(root, 'Set a disk-backed TERRAFORM_QA_FOOTAGE_TEST_ROOT under the admitted run');
    await fs.mkdir(root, { recursive: true });
    const dir = await fs.mkdtemp(path.join(root, 'footage-test-'));
    try {
      const source = path.join(dir, 'synthetic-source.mp4');
      const encoder = await chooseCpuEncoder();
      await promisify(execFile)('ffmpeg', [
        '-nostdin',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=320x180:rate=24:duration=4',
        '-an',
        '-filter_threads',
        '2',
        ...cpuEncoderArgs(encoder),
        source,
      ]);
      const digest = (data) => createHash('sha256').update(data).digest('hex');
      const original = digest(await fs.readFile(source));
      const out = path.join(dir, 'export');
      const result = await exportFootage({ source, out });
      assert.equal(result.source.sha256, original);
      assert.equal(digest(await fs.readFile(source)), original);
      assert.equal(result.transform.speed, 8);
      assert.equal(result.transform.encoder, encoder);
      assert.equal(result.output.audio, false);
      assert.equal(result.output.decodedFrames, 12);
      assert.ok(Math.abs(result.output.duration - 0.5) < 0.1);
      assert.equal(result.replay.complete, false);
      assert.equal(result.release.eligible, false);
      assert.equal(result.review.status, 'pending');
      await assert.rejects(exportFootage({ source, out }), { code: 'EEXIST' });
      assert.equal(digest(await fs.readFile(source)), original);
    } finally {
      await fs.rm(dir, { recursive: true, force: true }); // Only this test's exclusive synthetic directory.
    }
  }
);
