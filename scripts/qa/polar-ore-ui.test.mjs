import test from 'node:test';
import assert from 'node:assert/strict';
import {
  pickPolarDestination,
  trustedAtlasTransfer,
  waitPolarNativeTerrain,
} from './polar-ore-ui.mjs';
test('globe pixel choice stays in the requested chart and prefers a clear polar latitude', () => {
  const picks = [
    { x: 0.4, y: 0.2, frame: 'north', point: { x: 2, z: 1100 } },
    { x: 0.5, y: 0.3, frame: 'north', point: { x: 3, z: 240 } },
    { x: 0.5, y: 0.7, frame: 'raster', point: { x: 3, z: 4600 } },
    { x: 0.5, y: 0.9, frame: 'south', point: { x: 3, z: 8950 } },
  ];
  assert.equal(pickPolarDestination(picks, 'north').point.z, 240);
  assert.equal(pickPolarDestination(picks, 'south').point.z, 8950);
  assert.equal(pickPolarDestination([], 'south'), null);
  assert.equal(
    pickPolarDestination(
      picks.filter((p) => p.frame === 'north'),
      'south'
    ),
    null
  );
});
function fakeTransfer({ trusted = true, frame = 'south', forbidden = [] } = {}) {
  const actions = [];
  let reads = 0;
  const alert = { waitFor: () => new Promise(() => {}), innerText: async () => '' };
  const map = {
    locator: (selector) =>
      selector.includes('checkbox') ? { isVisible: async () => false } : alert,
    getByRole: () => ({ click: async () => actions.push('trusted-ui-button-click') }),
    waitFor: async () => {},
  };
  const page = {
    locator: () => map,
    waitForFunction: async () => actions.push('native-neighbour-readiness'),
    evaluate: async () =>
      ++reads === 1 ? 0 : { transfers: [{ trusted, outcome: 'succeeded' }], forbidden },
  };
  return {
    actions,
    api: {
      page,
      waitState: async (predicate) => {
        const s = { app: { isWorldLoading: false }, spatial: { chart: frame } };
        assert.equal(predicate(s), true);
        return s;
      },
    },
  };
}
test('travel requires the real clicked chart and a successful trusted receipt', async () => {
  const valid = fakeTransfer();
  assert.equal((await trustedAtlasTransfer(valid.api, { frame: 'south' })).receipt.trusted, true);
  assert.deepEqual(valid.actions, ['trusted-ui-button-click', 'native-neighbour-readiness']);
  for (const options of [
    { trusted: false },
    { frame: 'north' },
    { forbidden: ['direct teleport API'] },
  ]) {
    const invalid = fakeTransfer(options);
    await assert.rejects(() => trustedAtlasTransfer(invalid.api, { frame: 'south' }));
  }
});

test('native readiness requires all nine neighbours, not only the arrival foot', async () => {
  const original = globalThis.window;
  try {
    let ready = false;
    globalThis.window = {
      scene: { meshes: [{ name: 'playerFoot_test', position: { x: 12, z: 8 } }] },
      terrainManager: {
        sampleHeightAtEngine: (x, z) => (ready || (x === 12 && z === 8) ? { y: 0 } : undefined),
      },
    };
    await waitPolarNativeTerrain({
      waitForFunction: async (predicate) => {
        assert.equal(predicate(), false);
        ready = true;
        assert.equal(predicate(), true);
      },
    });
  } finally {
    if (original === undefined) delete globalThis.window;
    else globalThis.window = original;
  }
});
