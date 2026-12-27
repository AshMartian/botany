import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { ORE_GAMEPLAY_GATES, scoreOreLoop, inspectOreLineage } from './ore-loop-score.mjs';
function complete() {
  return {
    completed: true,
    grants: 0,
    costBypasses: 0,
    errors: [],
    oreLoop: {
      completed: true,
      checks: ORE_GAMEPLAY_GATES.map((id) => ({ id, result: 'pass' })),
      authorityBoundary: {
        resourceGrants: 0,
        costBypasses: 0,
        inputMode: 'normal keyboard/pointer/UI',
        clockMode: 'real time; no injected ticks',
      },
    },
  };
}
test('missing travel, grants, errors and unverifiable lineage block paid score', () => {
  const report = complete();
  assert.equal(scoreOreLoop(report, { pass: true }).assessed.passed, 20);
  report.oreLoop.checks = report.oreLoop.checks.filter((c) => c.id !== 'reload-ore-persistence');
  report.grants = 1;
  report.errors.push('render exception');
  const score = scoreOreLoop(report, { pass: false });
  assert.equal(score.status, 'needs-attention');
  for (const id of [
    'reload-ore-persistence',
    'ordinary-input-no-grants',
    'paid-save-lineage',
    'completed-without-browser-errors',
  ])
    assert.equal(score.gates.find((g) => g.id === id).pass, false);
});
test('lineage checks saved bytes and inherited evidence while disclosing source changes', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ore-score-'));
  try {
    const input = path.join(temp, 'baseline.json');
    await fs.writeFile(input, '{}');
    const hash = (v) => crypto.createHash('sha256').update(v).digest('hex');
    const first = path.join(temp, 'first'),
      next = path.join(temp, 'next');
    for (const dir of [first, next]) await fs.mkdir(dir);
    const c = { id: 'survey-no-ore-grant', result: 'pass', observed: { spent: 0 } };
    const parent = {
      ...complete(),
      label: 'first',
      continuedFrom: input,
      oreLoop: { ...complete().oreLoop, checks: [c] },
    };
    const child = {
      ...complete(),
      label: 'next',
      continuedFrom: path.join(first, 'save.json'),
      continuationEvidence: { report: path.join(first, 'report.json') },
      oreLoop: { ...complete().oreLoop, checks: [{ ...c, inheritedFrom: 'first' }] },
    };
    await fs.writeFile(path.join(first, 'save.json'), '{"paid":true}');
    for (const [dir, report, bytes, source] of [
      [first, parent, '{}', 'old'],
      [next, child, '{"paid":true}', 'new'],
    ]) {
      await fs.writeFile(path.join(dir, 'report.json'), JSON.stringify(report));
      await fs.writeFile(
        path.join(dir, 'provenance.json'),
        JSON.stringify({ inputSaveSha256: hash(bytes), sourceHashes: { 'src/game.ts': source } })
      );
    }
    const ok = await inspectOreLineage(next);
    assert.equal(ok.pass, true);
    assert.deepEqual(ok.nodes[1].changedSinceChild, ['src/game.ts']);
    child.oreLoop.checks[0].observed = { spent: 48 };
    await fs.writeFile(path.join(next, 'report.json'), JSON.stringify(child));
    await fs.writeFile(path.join(first, 'save.json'), '{}');
    const bad = await inspectOreLineage(next);
    assert.equal(bad.pass, false);
    assert.ok(bad.errors.some((e) => e.includes('hash mismatch')));
    assert.ok(bad.errors.some((e) => e.includes('inherited check')));
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
});
