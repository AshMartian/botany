import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isStorageRoofArrival,
  isClearOfArrivalRoof,
  arrivalHumanObstacleIds,
} from './polar-arrival-egress.mjs';
const observed = () => ({
  foot: { x: 0.017, y: 278.036, centerY: 278.036, soleY: 277.146, z: 0.004 },
  support: {
    id: 'paid-south-storage',
    blueprintId: 'storage_depot_01',
    enabled: true,
    x: 0,
    y: 275.683,
    z: 0,
    radius: 2.2,
  },
  terrainY: 275.683,
});
test('roof egress guard is restricted to known enabled Storage with actual elevated foot support', () => {
  const s = observed();
  assert.equal(isStorageRoofArrival(s, 'paid-south-storage'), true);
  assert.equal(isStorageRoofArrival(s, 'another-storage'), false);
  for (const change of [
    (x) => (x.support.blueprintId = 'excavator_01'),
    (x) => (x.support.enabled = false),
    (x) => (x.foot.x = 4),
    (x) => (x.foot.soleY = x.terrainY),
    (x) => (x.terrainY = undefined),
    (x) => (x.foot.soleY = x.support.y + 6),
  ]) {
    const bad = observed();
    change(bad);
    assert.equal(isStorageRoofArrival(bad, 'paid-south-storage'), false);
  }
});
test('human planning removes only the known support beyond normal human exclusions', () => {
  const sites = [
    { id: 'paid-south-storage', blueprintId: 'storage_depot_01' },
    { id: 'other-storage', blueprintId: 'storage_depot_01' },
    { id: 'miner', blueprintId: 'excavator_01' },
    { id: 'd', blueprintId: 'hauler_01' },
    { id: 'landing', blueprintId: 'landing_pad_01' },
    { id: 'pad', blueprintId: 'terrain_pad_01' },
  ];
  assert.deepEqual(arrivalHumanObstacleIds(sites, 'paid-south-storage'), [
    'other-storage',
    'miner',
  ]);
});
test('egress success requires native settling outside storage plus human clearance', () => {
  const s = observed();
  assert.equal(isClearOfArrivalRoof(s), false);
  s.foot.x = 3.2;
  assert.equal(isClearOfArrivalRoof(s), false);
  s.foot.soleY = s.terrainY + 0.1;
  assert.equal(isClearOfArrivalRoof(s), true);
  s.foot.x = 3;
  assert.equal(isClearOfArrivalRoof(s), false);
});

test('native settling uses actual collider sole despite center offset and rejects airborne sole', () => {
  const s = observed();
  s.foot.x = 3.2;
  s.foot.y = s.terrainY + 1;
  s.foot.centerY = s.foot.y;
  s.foot.soleY = s.terrainY + 0.11;
  assert.equal(isClearOfArrivalRoof(s), true);
  s.foot.soleY = s.terrainY + 0.8;
  assert.equal(isClearOfArrivalRoof(s), false);
  s.foot.soleY = undefined;
  assert.equal(isClearOfArrivalRoof(s), false);
  s.foot.x = 0;
  s.foot.y = s.terrainY + 1;
  s.foot.soleY = s.terrainY + 0.11;
  assert.equal(isStorageRoofArrival(s, 'paid-south-storage'), false);
});
