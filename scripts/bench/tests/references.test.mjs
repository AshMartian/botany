import test from 'node:test';
import assert from 'node:assert/strict';
import { referenceEvidence, matchingReferences } from '../references.mjs';
function report(target = 1000) {
  const id = 'mobile-mid/starter/1',
    score = target ?? 4000;
  return {
    compatibility: {
      profiles: { 'mobile-mid': { cpuTarget: target } },
      protocol: { version: 4, scenarioIds: ['starter'], repeats: 1 },
    },
    calibrations: {
      [id]: {
        valid: true,
        profile: 'mobile-mid',
        targetScore: target,
        rate: target === null ? 1 : 4,
        unthrottledScore: 4000,
        achievedScore: score,
      },
    },
    verifications: {
      [id]: {
        valid: true,
        unthrottled: { median: 4000 },
        throttled: { median: score, rate: target === null ? 1 : 4 },
      },
    },
    cases: [{ id: 'mobile-mid/starter/idle', trials: [{ calibrationId: id }] }],
  };
}
test('phase evidence must be complete and linked, independent of flags', () => {
  const x = report();
  assert.equal(referenceEvidence(x).valid, true);
  x.cases[0].trials[0].calibrationId = 'wrong';
  assert.equal(referenceEvidence(x).valid, false);
  const y = report();
  delete y.verifications['mobile-mid/starter/1'];
  assert.equal(referenceEvidence(y).valid, false);
});
test('native host drift remains invalid even in a normalized mobile lane', () => {
  const x = report();
  x.verifications['mobile-mid/starter/1'].unthrottled.median = 4500;
  assert.equal(referenceEvidence(x).valid, false);
});
test('desktop remains at rate one and score uncertainty cannot masquerade as regression', () => {
  const x = report(null);
  assert.equal(referenceEvidence(x).valid, true);
  x.calibrations['mobile-mid/starter/1'].rate = 2;
  assert.equal(referenceEvidence(x).valid, false);
  const a = report(),
    b = report();
  b.calibrations['mobile-mid/starter/1'].achievedScore = 1020;
  b.verifications['mobile-mid/starter/1'].throttled.median = 1020;
  assert.equal(matchingReferences(a, b), true);
  b.calibrations['mobile-mid/starter/1'].achievedScore = 1080;
  b.verifications['mobile-mid/starter/1'].throttled.median = 1080;
  assert.equal(matchingReferences(a, b), false);
});
