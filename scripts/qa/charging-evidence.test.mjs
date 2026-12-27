import test from 'node:test';
import assert from 'node:assert/strict';
import { chargingEvidence } from './charging-evidence.mjs';
const before = { energyWh: 54, chargedWh: 0, motion: { odometer: 100, position: { x: 0, z: 0 } } };
const after = {
    energyWh: 54 - (20 * 2000) / (3600 * 2) + 10,
    chargedWh: 10,
    service: { phase: 'charging' },
    motion: { odometer: 120, position: { x: 5.4, z: 0 } },
  },
  pad = { x: 0, z: 0, radius: 3.2 };
test('uses recorded pre-service travel and paid energy when already docked', () => {
  assert.equal(chargingEvidence(before, after, pad).pass, true);
});
test('cannot count a stationary charge or teleport as approach', () => {
  assert.equal(
    chargingEvidence(before, { ...after, motion: { ...after.motion, odometer: 100 } }, pad).pass,
    false
  );
});
test('rejects unexplained energy and a wrong dock', () => {
  assert.equal(chargingEvidence(before, { ...after, energyWh: 200 }, pad).pass, false);
  assert.equal(chargingEvidence(before, after, { ...pad, x: 100 }).pass, false);
});
