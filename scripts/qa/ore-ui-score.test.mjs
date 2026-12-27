import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreOreUI } from './ore-ui-score.mjs';
import { STORAGE_VIEWPORTS } from './storage-score.mjs';
function fixture() {
  const v = {
    knownAfterSurvey: 8,
    inventoryUnchanged: true,
    deliveryReceiptsAfterSurvey: { iron_ore: 0, silica_ore: 0 },
    assignmentSurvivedReload: true,
    outputRetained: 32,
    fullAndExhaustedVisible: true,
    returnedLocalMode: true,
    oreLedgerPreservedOnReturn: true,
    waypointCorrect: true,
    surveySectionFocused: true,
    recipeCardFocused: true,
    oneDialog: true,
    mainGoals: 11,
    overflow: 0,
    pageErrors: [],
    targets: [{ hit: true, height: 44, left: 0, right: 100, top: 0, bottom: 44, vw: 320, vh: 568 }],
  };
  return Object.fromEntries(STORAGE_VIEWPORTS.map((name) => [name, structuredClone(v)]));
}
const unit = { success: true, numPassedTests: 20, numFailedTests: 0 };
test('scores interface evidence without claiming paid extraction or physical travel', () => {
  const report = scoreOreUI(fixture(), unit);
  assert.equal(report.status, 'assessed-gates-pass');
  assert.equal(report.assessed.passed, 6);
  assert.ok(report.unmeasured.includes('Paid ore pipeline'));
});
test('rejects missingviews, free survey receipts, lost assignments, bad navigation, clipping and stale sources', () => {
  const input = fixture();
  input.desktop.deliveryReceiptsAfterSurvey.iron_ore = 1;
  input.touch.assignmentSurvivedReload = false;
  input.compact.mainGoals = 12;
  input.landscape.targets[0].height = 32;
  const report = scoreOreUI(input, unit, false);
  for (const id of ['OREUI02', 'OREUI03', 'OREUI04', 'OREUI05', 'OREUI06'])
    assert.equal(report.gates.find((g) => g.id === id).pass, false);
  delete input.touch;
  assert.equal(scoreOreUI(input, unit).status, 'needs-attention');
});
