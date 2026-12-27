import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreStorageEvidence, STORAGE_VIEWPORTS } from './storage-score.mjs';
function observations() {
  const view = {
    horizontalOverflow: 0,
    padOverflow: 0,
    pageErrors: [],
    reloadUsed: 240,
    focusRetained: true,
    firstItemVisibleAtOpen: true,
    transferProof: [
      { buffered: 90, carried: 3 },
      { buffered: 93, carried: 0 },
      { buffered: 90, carried: 3 },
    ],
    custodyText: '4 manifests Reserved export Import held',
    reachability: [
      {
        hit: true,
        left: 0,
        right: 100,
        top: 0,
        bottom: 44,
        width: 320,
        height: 568,
        isControl: true,
        targetHeight: 44,
      },
    ],
    gauges: [0, 136, 240].map((used) => ({
      used,
      capacity: 240,
      free: 240 - used,
      fill: used / 240,
      groups: [
        { id: 'minerals', quantity: used },
        { id: 'volatiles', quantity: 0 },
        { id: 'components', quantity: 0 },
      ],
      collectDisabled: !used,
      loadDisabled: used === 240,
      gauges: [-1, 1].flatMap((side) =>
        ['capacity', 'minerals', 'volatiles', 'components'].map((group) => {
          const q = ['capacity', 'minerals'].includes(group) ? used : 0;
          return { side, group, fraction: Math.max(0.0001, q / 240), enabled: q > 0 };
        })
      ),
    })),
  };
  return Object.fromEntries(STORAGE_VIEWPORTS.map((name) => [name, structuredClone(view)]));
}
const unit = { numPassedTests: 6, numFailedTests: 0, success: true };
test('requires four viewports and preserves unmeasured limits rather than claiming aesthetic quality', () => {
  const input = observations(),
    report = scoreStorageEvidence(input, unit);
  assert.equal(report.status, 'assessed-gates-pass');
  assert.deepEqual(report.assessed, { passed: 7, total: 7 });
  assert.ok(report.unmeasured.includes('Novice comprehension'));
  delete input.compact;
  assert.equal(scoreStorageEvidence(input, unit).status, 'needs-attention');
});
test('fails incorrect capacity, stale source, missing manifests and clipped/small targets', () => {
  const input = observations();
  input.desktop.gauges[0].capacity = 128;
  input.touch.custodyText = 'No manifests';
  input.compact.reachability[0].targetHeight = 30;
  const report = scoreStorageEvidence(input, unit, false);
  for (const id of ['ST02', 'ST04', 'ST05', 'ST07'])
    assert.equal(report.gates.find((g) => g.id === id).pass, false);
});
