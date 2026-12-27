import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
test('a malformed report can never become a baseline', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'terraform-baseline-test-'));
  try {
    const report = path.join(folder, 'bad.json'),
      target = path.join(folder, 'baseline.json');
    await writeFile(report, '{}');
    const r = spawnSync(
      process.execPath,
      ['scripts/benchmark-game.mjs', 'accept-baseline', '--report', report, '--baseline', target],
      { encoding: 'utf8' }
    );
    assert.equal(r.status, 2);
    await assert.rejects(readFile(target));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
test('unknown command settings fail before launching any browser', () => {
  const r = spawnSync(process.execPath, ['scripts/benchmark-game.mjs', '--seconds', 'NaN'], {
    encoding: 'utf8',
  });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Invalid seconds/);
});

test('offline comparison refuses a calibration-invalid report even with passing metric trials', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'terraform-compare-status-'));
  try {
    const good = {
      schemaVersion: 1,
      suiteVersion: 'terraform-bench-v1',
      status: 'passed',
      validation: {
        readyForBaseline: true,
        allQaPassed: true,
        calibrationsVerified: true,
        selfComparison: 'pass',
      },
      compatibility: {
        host: 'h',
        browser: 'b',
        renderer: { kind: 'software' },
        profiles: ['desktop'],
        protocol: 'p',
        seed: 42,
        fixtureVersion: 'v1',
      },
      cases: [
        {
          id: 'desktop/starter/restore',
          trials: [1, 2, 3].map(() => ({
            status: 'passed',
            metrics: { loadMs: 1000 },
            checks: [{ name: 'qa', passed: true }],
          })),
        },
      ],
    };
    const bad = structuredClone(good);
    bad.status = 'invalid';
    bad.validation.calibrationsVerified = false;
    const baseline = path.join(folder, 'baseline.json'),
      candidate = path.join(folder, 'candidate.json');
    await writeFile(baseline, JSON.stringify(good));
    await writeFile(candidate, JSON.stringify(bad));
    const result = spawnSync(
      process.execPath,
      [
        'scripts/benchmark-game.mjs',
        'compare',
        '--baseline',
        baseline,
        '--report',
        candidate,
        '--output',
        folder,
      ],
      { encoding: 'utf8' }
    );
    assert.equal(result.status, 2);
    assert.match(result.stderr, /eligible|calibrat|valid/i);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
