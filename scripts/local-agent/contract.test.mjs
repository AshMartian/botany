import test from 'node:test';
import assert from 'node:assert/strict';
import { localURL, validateAction, buildAllowed, progressKey, walkKey } from './contract.mjs';
test('offline endpoints reject remote hosts, credentials and non-HTTP protocols', () => {
  for (const s of [
    'https://127.0.0.1',
    'http://example.com',
    'http://u:p@localhost',
    'file:///tmp/a',
  ])
    assert.throws(() => localURL(s));
  assert.equal(localURL('http://127.0.0.1:14175').port, '14175');
});
test('model input cannot become arbitrary evaluation or unbounded held input', () => {
  for (const s of [
    { action: 'eval' },
    { action: 'hold', key: 'KeyW', ms: 4000 },
    { action: 'hold', key: 'KeyM', ms: 1000 },
    { action: 'key', key: 'F12' },
    { action: 'click', ref: 'button' },
    { action: 'ground', x: NaN, y: 1 },
  ])
    assert.throws(() => validateAction(s));
  assert.equal(validateAction({ action: 'hold', key: 'KeyD', ms: 3000 }).ms, 3000);
});
test('paid construction requires outpost position and separation from shared depots', () => {
  const zone = { x: 500, z: 0, radius: 64 };
  assert.throws(() => buildAllowed({ position: { x: 0, z: 0 }, sites: [] }, zone));
  assert.throws(() =>
    buildAllowed(
      {
        position: { x: 500, z: 0 },
        sites: [{ owned: false, blueprint: 'storage_depot_01', x: 200, z: 0 }],
      },
      zone
    )
  );
  assert.doesNotThrow(() =>
    buildAllowed(
      {
        position: { x: 500, z: 0 },
        sites: [{ owned: false, blueprint: 'storage_depot_01', x: 0, z: 0 }],
      },
      zone
    )
  );
});
test('actual material access cannot silently fund the outpost from another player’s depot', () => {
  const zone = { x: 500, z: 0, radius: 64 };
  const state = {
    position: { x: 500, z: 0 },
    sites: [],
    materials: { sources: [{ id: 'shared', owned: false }] },
  };
  assert.throws(() => buildAllowed(state, zone), /shared storage/);
  assert.doesNotThrow(() =>
    buildAllowed({ ...state, materials: { sources: [{ id: 'earned', owned: true }] } }, zone)
  );
});
test('time passing alone cannot satisfy the progress detector', () => {
  const s = { position: { x: 1, z: 1 }, owned: [], pack: { iron: 1 }, ui: 'waiting', units: {} };
  assert.equal(progressKey({ ...s, clock: 1 }), progressKey({ ...s, clock: 100 }));
  assert.notEqual(progressKey(s), progressKey({ ...s, position: { x: 3, z: 1 } }));
});
test('walking follows measured camera-relative axes and rejects blocked calibration', () => {
  const at = { x: 0, z: 0 };
  assert.equal(walkKey({ x: 100, z: 1 }, at, { x: 1, z: 0 }, { x: 0, z: 1 }), 'KeyD');
  assert.equal(walkKey({ x: 100, z: 1 }, at, { x: -1, z: 0 }, { x: 0, z: -1 }), 'KeyA');
  assert.equal(walkKey({ x: 0, z: -100 }, at, { x: 1, z: 0 }, { x: 0, z: 1 }), 'KeyS');
  assert.throws(() => walkKey({ x: 1, z: 1 }, at, { x: 0, z: 0 }, { x: 0, z: 1 }));
});
