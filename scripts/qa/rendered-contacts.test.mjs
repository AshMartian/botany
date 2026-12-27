import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RENDERED_CONTACT_BOUND_M, summarizeRenderedContacts } from './rendered-contacts.mjs';
const rover = () => ({
  id: 'real-view',
  wheels: Array.from({ length: 6 }, () => ({
    triangleResidual: 0.01,
    cpuResidual: 0.005,
    heightDifference: -0.005,
  })),
});
test('predeclared rendered-triangle gate uses the unchanged 0.08 m bound and reports both measurements', () => {
  assert.equal(RENDERED_CONTACT_BOUND_M, 0.08);
  const input = [rover()],
    before = JSON.stringify(input),
    result = summarizeRenderedContacts(input);
  assert.equal(result.result, 'pass');
  assert.equal(result.triangleLoaded, 6);
  assert.equal(result.triangleNull, 0);
  assert.equal(result.cpuLoaded, 6);
  assert.equal(result.triangleResidual.maxAbsolute, 0.01);
  assert.equal(result.triangleMinusCpuHeight.min, -0.005);
  assert.equal(JSON.stringify(input), before);
});
test('rejects a visible-mesh gap or sink even when the CPU-height check passes', () => {
  for (const error of [0.080001, -0.080001]) {
    const r = rover();
    r.wheels[0].triangleResidual = error;
    r.wheels[0].cpuResidual = 0;
    assert.equal(summarizeRenderedContacts([r]).result, 'fail');
  }
});
test('null triangles, missing wheels and absent rovers cannot become a pass', () => {
  assert.equal(summarizeRenderedContacts([]).result, 'unmeasured');
  const incomplete = rover();
  incomplete.wheels.pop();
  assert.equal(summarizeRenderedContacts([incomplete]).result, 'unmeasured');
  const missing = rover();
  missing.wheels[0].triangleResidual = null;
  const report = summarizeRenderedContacts([missing]);
  assert.equal(report.result, 'unmeasured');
  assert.equal(report.triangleNull, 1);
  missing.wheels[1].triangleResidual = 0.2;
  assert.equal(summarizeRenderedContacts([missing]).result, 'fail');
});
