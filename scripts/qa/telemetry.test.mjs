import test from 'node:test';
import assert from 'node:assert/strict';
import { motionObservations } from './telemetry.mjs';
const base = {
  movingFrames: 120,
  stationaryFrames: 120,
  maxStationaryWheelArc: 0,
  wheelIntervals: 720,
  maxWheelError: 1e-8,
  maxStraightSpeed: 2,
  resyncs: 0,
  contactSamples: 720,
  maxContactError: 0.06,
};
test('no motion evidence cannot pass', () => {
  assert(motionObservations([]).every((o) => o.result === 'unmeasured'));
});
test('measured continuous wheel and contact traces pass', () => {
  assert(motionObservations([base]).every((o) => o.result === 'pass'));
});
test('contact and discontinuity failures stay blocking', () => {
  const r = motionObservations([{ ...base, resyncs: 1, maxContactError: 0.081 }]);
  assert.equal(r.find((o) => o.id === 'RV03').result, 'fail');
  assert.equal(r.find((o) => o.id === 'RV04').result, 'fail');
});
