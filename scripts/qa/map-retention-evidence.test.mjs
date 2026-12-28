import test from 'node:test';
import assert from 'node:assert/strict';
import {
  retainedCoverage,
  referenceAnchors,
  retentionFailures,
} from './map-retention-evidence.mjs';
const tile = (width = 128, opacity = 1, stale = false) => ({
  key: 'native',
  bounds: { x: 0, z: 0, width: 16, height: 16 },
  width,
  height: width,
  opacity,
  stale,
});
const p = { x: 8, z: 8 };
test('fixed world anchors accept same or better visible texel density', () => {
  const a = referenceAnchors([tile()], p, 1);
  assert.equal(a.length, 9);
  assert.deepEqual(retentionFailures([tile(256)], a), []);
  assert.equal(retentionFailures([tile(64)], a).length, 9);
});
test('resident fine image hidden by opaque coarse image does not prove retention', () =>
  assert.equal(retainedCoverage([tile(), tile(64)], p, 8), 0));
test('cross-LOD useful fallback remains valid while transparent refinement arrives', () =>
  assert.equal(retainedCoverage([tile(), tile(256, 0.25)], p, 8), 1));
test('fading sharp detail away into coarse does not pass', () =>
  assert.equal(retainedCoverage([tile(64), tile(128, 0.25)], p, 8), 0.25));
test('stale image and missing region cannot satisfy visible sharpened coverage', () => {
  assert.equal(retainedCoverage([tile(128, 1, true)], p, 8), 0);
  assert.equal(retainedCoverage([tile()], { x: 17, z: 8 }, 8), 0);
});
test('missing or malformed evidence fails closed', () => {
  assert.throws(() => referenceAnchors([], p, 1));
  assert.throws(() => retainedCoverage([tile(128, NaN)], p, 8));
});
