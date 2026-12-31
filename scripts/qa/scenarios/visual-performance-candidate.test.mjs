import test from 'node:test';
import assert from 'node:assert/strict';
import { candidateProfiles } from './visual-performance-candidate.mjs';
test('full touch matrix remains default; public-smoke restricts only explicit touch profile list', () => {
  assert.deepEqual(candidateProfiles(true), [
    { width: 844, height: 390 },
    { width: 390, height: 844 },
    { width: 320, height: 568 },
  ]);
  assert.deepEqual(candidateProfiles(true, { 'public-smoke': 'false' }), candidateProfiles(true));
  assert.deepEqual(candidateProfiles(true, { 'public-smoke': 'true' }), [
    { width: 390, height: 844 },
  ]);
  assert.deepEqual(candidateProfiles(false, { 'public-smoke': 'true' }), [
    { width: 1280, height: 820 },
  ]);
});
