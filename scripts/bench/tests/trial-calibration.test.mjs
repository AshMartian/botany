import test from 'node:test';
import assert from 'node:assert/strict';
import { calibrateTrial, verifyTrial } from '../trial-calibration.mjs';
function fakeBrowser() {
  const contexts = [];
  let closed = 0;
  return {
    contexts: () => contexts,
    newContext: async () => {
      const page = { url: () => 'about:blank' },
        cdp = {};
      const context = {
        newPage: async () => page,
        newCDPSession: async (p) => {
          assert.equal(p, page);
          return cdp;
        },
        close: async () => {
          contexts.splice(contexts.indexOf(context), 1);
          closed++;
        },
      };
      contexts.push(context);
      return context;
    },
    closed: () => closed,
  };
}
test('each trial receives its own measured rate and verification uses that exact calibration', async () => {
  const browser = fakeBrowser();
  let calls = 0;
  const calibrate = async (_page, _cdp, profile) => {
    assert.equal(profile.maxDrift, 0.1);
    return { rate: ++calls + 2, profile: profile.id };
  };
  const first = await calibrateTrial(browser, 'mobile-mid', calibrate);
  const second = await calibrateTrial(browser, 'mobile-mid', calibrate);
  assert.equal(first.rate, 3);
  assert.equal(second.rate, 4);
  await verifyTrial(browser, second, async (_page, _cdp, value) => {
    assert.equal(value, second);
    return { valid: true };
  });
  assert.equal(browser.closed(), 3);
  assert.equal(browser.contexts().length, 0);
});
test('probes cannot run beside a game and close only their owned context after failures', async () => {
  const browser = fakeBrowser();
  const foreign = await browser.newContext();
  await assert.rejects(
    calibrateTrial(browser, 'mobile-mid', () => assert.fail()),
    /running game/
  );
  assert.equal(browser.closed(), 0);
  await foreign.close();
  await assert.rejects(
    calibrateTrial(browser, 'mobile-mid', async () => {
      throw Error('drift');
    }),
    /drift/
  );
  assert.equal(browser.contexts().length, 0);
  assert.equal(browser.closed(), 2);
});
