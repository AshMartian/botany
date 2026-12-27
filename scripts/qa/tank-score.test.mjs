import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreTankEvidence } from './tank-score.mjs';
import { STORAGE_VIEWPORTS } from './storage-score.mjs';
const unit = { success: true, numPassedTests: 4, numFailedTests: 0 };
function fixture() {
  const view = {
    reloadLitres: 24,
    pageErrors: [],
    targets: [{ hit: true, height: 44, left: 0, top: 0, right: 100, bottom: 44, vw: 320, vh: 568 }],
    measured: [0, 12, 24].map((amount) => ({
      availableLitres: amount,
      capacityLitres: 24,
      fill: amount / 24,
      bars: [-1, 1].map((side) => ({
        side,
        enabled: amount > 0,
        fill: Math.max(0.0001, amount / 24),
        bottom: 0.63,
      })),
    })),
  };
  return Object.fromEntries(STORAGE_VIEWPORTS.map((name) => [name, structuredClone(view)]));
}
test('scores all measured tank gates, without inferring human/device or back-face visual review', () => {
  const report = scoreTankEvidence(fixture(), unit);
  assert.equal(report.status, 'assessed-gates-pass');
  assert.equal(report.assessed.passed, 4);
  assert.ok(report.unmeasured.includes('Visual review of back-face sight gauge'));
});
test('fails missing viewport, duplicate side, wrong level, lost reload and stale source', () => {
  const missing = fixture();
  delete missing.compact;
  assert.equal(scoreTankEvidence(missing, unit).status, 'needs-attention');
  const input = fixture();
  input.desktop.measured[1].bars[0].fill = 1;
  input.touch.measured[0].bars[0].side = 1;
  input.landscape.reloadLitres = 0;
  const report = scoreTankEvidence(input, unit, false);
  assert.equal(report.gates.find((g) => g.id === 'TK02').pass, false);
  assert.equal(report.gates.find((g) => g.id === 'TK04').pass, false);
});
