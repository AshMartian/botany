import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { scoreExcavation, EXCAVATION_SOURCE_SCOPE } from './excavation-quality.mjs';
const ids = [
  'normal-input-changes-solid-and-inventory',
  'scoop-cooldown-does-not-double-grant',
  'second-cut-extends-persisted-rock',
  'entered-below-surface',
  'retained-solid-ceiling',
  'reload-retains-cuts-and-yield',
  'no-browser-errors',
];
test('missing observations fail rather than becoming a quality pass', async () => {
  const result = await scoreExcavation({}, '/missing-excavation-source');
  assert.equal(result.passed, 0);
  assert.equal(result.failed, 9);
});
test('an otherwise complete run fails stale source and a wrong volume payout', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'excavation-score-'));
  try {
    const sourceHashes = {};
    for (const f of EXCAVATION_SOURCE_SCOPE) {
      const p = path.join(root, f);
      await fs.mkdir(path.dirname(p), { recursive: true });
      await fs.writeFile(p, 'fixture');
      sourceHashes[f] = crypto.createHash('sha256').update('fixture').digest('hex');
    }
    const report = {
      sourceHashes,
      assertions: ids.map((id) => ({ id, pass: true })),
      milestones: [
        {
          name: '06-horizontal-workface',
          items: [{ id: 'regolith', quantity: 2 }],
          excavation: { removedVolume: 9.5, manualRemainder: 1.5 },
        },
      ],
    };
    assert.equal((await scoreExcavation(report, root)).failed, 0);
    await fs.writeFile(path.join(root, EXCAVATION_SOURCE_SCOPE[0]), 'changed');
    report.milestones[0].items[0].quantity = 3;
    const bad = await scoreExcavation(report, root);
    assert.equal(bad.failed, 2);
    assert.equal(bad.gates.find((g) => g.id === 'current-excavation-source').stale.length, 1);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
