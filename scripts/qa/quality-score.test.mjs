import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreQuality } from './quality-score.mjs';
const criteria = [
  { id: 'a', kind: 'automated', weight: 9, blocking: true },
  { id: 'v', kind: 'review', weight: 1, blocking: true },
  { id: 'h', kind: 'human', weight: 2, blocking: false },
];
test('missing evidence stays unmeasured, with no score inflation', () => {
  const r = scoreQuality([], criteria);
  assert.equal(r.status, 'incomplete');
  assert.equal(r.earned, 0);
  assert.equal(r.coveragePercent, 0);
  assert.deepEqual(r.missingRequired, ['a', 'v']);
});
test('a blocker cannot be averaged away', () => {
  const r = scoreQuality(
    [
      { id: 'a', result: 'pass', evidence: ['a.json'] },
      { id: 'v', result: 'fail', evidence: ['v.png'] },
    ],
    criteria
  );
  assert.equal(r.status, 'blocked');
  assert.deepEqual(r.blockers, ['v']);
  assert.equal(r.earned, 9);
});
test('valid review keeps novice readiness unmeasured', () => {
  const r = scoreQuality(
    [
      { id: 'a', result: 'pass', evidence: ['a.json'] },
      {
        id: 'v',
        result: 'pass',
        evidence: ['v.png'],
        reviewer: 'Astra (AI)',
        notes: 'Observed scoped footage',
      },
    ],
    criteria
  );
  assert.equal(r.status, 'assessed-gates-pass');
  assert.equal(r.earned, 10);
  assert.equal(r.total, 12);
  assert.equal(r.rows[2].result, 'unmeasured');
});
test('rejects unsupported and invented measurements', () => {
  for (const o of [
    [{ id: 'a', result: 'pass' }],
    [{ id: 'a', result: 'pass', evidence: ['a'], score: NaN }],
    [{ id: 'a', result: 'pass', evidence: ['a'], score: -1 }],
    [{ id: 'v', result: 'pass', evidence: ['v'] }],
    [{ id: 'z', result: 'pass', evidence: ['z'] }],
    [
      { id: 'a', result: 'fail', evidence: ['a'] },
      { id: 'a', result: 'pass', evidence: ['a'] },
    ],
  ])
    assert.throws(() => scoreQuality(o, criteria));
});
test('artifact scorer rejects an invented evidence path', async () => {
  const fs = await import('node:fs/promises'),
    os = await import('node:os'),
    path = await import('node:path');
  const { evaluateRun } = await import('./quality-score.mjs');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quality-'));
  try {
    await fs.writeFile(
      path.join(dir, 'report.json'),
      JSON.stringify({ completed: true, lateGame: { checks: [] } })
    );
    await assert.rejects(
      evaluateRun(dir, [{ id: 'UX01', result: 'pass', evidence: ['invented.png'] }]),
      /Evidence file missing/
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
