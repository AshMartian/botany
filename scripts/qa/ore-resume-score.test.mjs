import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { ORE_RESUME_GATES, scoreOreResume, inspectResumeInput } from './ore-resume-score.mjs';
const fixture = () => ({
  completed: true,
  grants: 0,
  costBypasses: 0,
  errors: [],
  oreResume: {
    completed: true,
    authorityBoundary: {
      resourceGrants: 0,
      costBypasses: 0,
      inputMode: 'normal keyboard/pointer/UI',
      clockMode: 'real time; no injected ticks',
    },
    checks: ORE_RESUME_GATES.map((id) => ({ id, result: 'pass' })),
  },
});
test('resumed score cannot hide a water shortage behind successful physical ore gates', () => {
  const r = fixture();
  assert.equal(scoreOreResume(r, { pass: true }).status, 'assessed-gates-pass');
  r.oreResume.checks.find((c) => c.id === 'colony-remains-supported').result = 'fail';
  r.oreResume.checks = r.oreResume.checks.filter((c) => c.id !== 'paid-replacement-water-output');
  r.grants = 1;
  const result = scoreOreResume(r, { pass: false });
  assert.equal(result.status, 'needs-attention');
  for (const id of [
    'colony-remains-supported',
    'paid-replacement-water-output',
    'ordinary-input-no-grants',
    'input-and-inherited-evidence',
  ])
    assert.equal(result.gates.find((g) => g.id === id).pass, false);
});
test('missing lineage and evidence cannot become a passing integrity result', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ore-resume-score-'));
  try {
    assert.equal((await inspectResumeInput(dir)).pass, false);
    await fs.writeFile(path.join(dir, 'report.json'), JSON.stringify(fixture()));
    await fs.writeFile(path.join(dir, 'provenance.json'), '{}');
    assert.equal((await inspectResumeInput(dir)).pass, false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
