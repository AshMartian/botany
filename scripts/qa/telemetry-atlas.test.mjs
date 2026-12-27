import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { installTelemetry, readTelemetry } from './telemetry.mjs';

let browser;
before(async () => {
  browser = await chromium.launch({
    executablePath: '/usr/bin/chromium-browser',
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });
});
after(async () => {
  await browser?.close();
});

async function fixture(options) {
  const page = await browser.newPage();
  await page.setContent(
    '<div class="orbital-map"><button class="transfer-action"><span>Transfer</span></button></div><button id="other">Other</button>'
  );
  await page.evaluate(() => {
    window.calls = [];
    window.caught = [];
    window.mode = 'normal';
    window.debugMutations = 0;
    const engine = {
      getDeltaTime: () => 16,
      webGLVersion: 2,
      getRenderWidth: () => 800,
      getRenderHeight: () => 600,
    };
    window.scene = {
      activeCamera: { position: { constructor: Object } },
      transformNodes: [],
      getEngine: () => engine,
      onAfterRenderObservable: { add() {} },
      onDisposeObservable: { addOnce() {} },
    };
    window.game = {
      teleportToVirtualPosition(point) {
        window.calls.push({ point, receiver: this === window.game });
        return Promise.resolve(true);
      },
    };
    window.__GAME_DEBUG__ = {
      mutate() {
        window.debugMutations++;
      },
      getInfo: () => 'read-only',
    };
    window.invoke = () => {
      try {
        window.game.teleportToVirtualPosition(window.destination ?? { x: 12, y: 0, z: 34 });
      } catch (error) {
        window.caught.push(error.message);
      }
    };
    document.querySelector('.transfer-action').addEventListener('click', () => {
      if (window.mode === 'none') return;
      window.invoke();
      if (window.mode === 'double') window.invoke();
    });
    document.querySelector('#other').addEventListener('click', () => window.invoke());
  });
  await installTelemetry(page, options);
  return page;
}

test('strict default blocks even native Atlas clicks and records prohibited API calls', async () => {
  const page = await fixture();
  try {
    await page.locator('.transfer-action').click();
    const data = await readTelemetry(page);
    assert.equal((await page.evaluate(() => window.calls)).length, 0);
    assert.deepEqual(data.forbiddenCalls, ['teleport']);
    assert.deepEqual(data.trustedAtlasTransfers, []);
  } finally {
    await page.close();
  }
});

test('opt-in still blocks direct API and developer mutation calls without a native button event', async () => {
  const page = await fixture({ allowAtlasTravel: true });
  try {
    await page.evaluate(() => {
      window.invoke();
      try {
        window.__GAME_DEBUG__.mutate();
      } catch (error) {
        window.caught.push(error.message);
      }
    });
    const data = await readTelemetry(page);
    assert.equal((await page.evaluate(() => window.calls)).length, 0);
    assert.equal(await page.evaluate(() => window.debugMutations), 0);
    assert.deepEqual(data.forbiddenCalls, ['teleport', 'mutate']);
    assert.deepEqual(data.trustedAtlasTransfers, []);
    assert.equal(await page.evaluate(() => window.__GAME_DEBUG__.getInfo()), 'read-only');
  } finally {
    await page.close();
  }
});

test('one trusted native Atlas click calls only the original API once and records its receipt', async () => {
  const page = await fixture({ allowAtlasTravel: true });
  try {
    await page.evaluate(() => {
      window.mode = 'double';
    });
    await page.locator('.transfer-action span').click();
    const calls = await page.evaluate(() => window.calls),
      data = await readTelemetry(page);
    assert.deepEqual(calls, [{ point: { x: 12, y: 0, z: 34 }, receiver: true }]);
    assert.deepEqual(data.forbiddenCalls, ['teleport']);
    assert.equal(data.trustedAtlasTransfers.length, 1);
    assert.equal(data.trustedAtlasTransfers[0].isTrusted, true);
    assert.equal(data.trustedAtlasTransfers[0].trusted, true);
    assert.equal(data.trustedAtlasTransfers[0].source, 'trusted-atlas-click');
    assert.equal(data.trustedAtlasTransfers[0].outcome, 'succeeded');
    assert.deepEqual(data.trustedAtlasTransfers[0].destination, { x: 12, y: 0, z: 34 });
  } finally {
    await page.close();
  }
});

test('synthetic clicks and trusted clicks on other buttons never authorize travel', async () => {
  const page = await fixture({ allowAtlasTravel: true });
  try {
    await page.evaluate(() => document.querySelector('.transfer-action').click());
    await page.locator('#other').click();
    const data = await readTelemetry(page);
    assert.equal((await page.evaluate(() => window.calls)).length, 0);
    assert.deepEqual(data.forbiddenCalls, ['teleport', 'teleport']);
    assert.deepEqual(data.trustedAtlasTransfers, []);
  } finally {
    await page.close();
  }
});

test('an unused trusted click expires and cannot authorize a subsequent microtask or later API call', async () => {
  const page = await fixture({ allowAtlasTravel: true });
  try {
    await page.evaluate(() => {
      window.mode = 'none';
      document.addEventListener(
        'click',
        () => {
          queueMicrotask(window.invoke);
          setTimeout(window.invoke, 0);
        },
        { once: true }
      );
    });
    await page.locator('.transfer-action').click();
    await page.waitForFunction(() => window.caught.length === 2);
    const data = await readTelemetry(page);
    assert.equal((await page.evaluate(() => window.calls)).length, 0);
    assert.deepEqual(data.forbiddenCalls, ['teleport', 'teleport']);
    assert.deepEqual(data.trustedAtlasTransfers, []);
  } finally {
    await page.close();
  }
});

test('reinstalling observation on the same scene neither duplicates a wrapper nor grants a second ticket', async () => {
  const page = await fixture({ allowAtlasTravel: true });
  try {
    await installTelemetry(page, { allowAtlasTravel: true });
    await page.locator('.transfer-action').click();
    await page.evaluate(() => window.invoke());
    const data = await readTelemetry(page);
    assert.equal((await page.evaluate(() => window.calls)).length, 1);
    assert.equal(data.trustedAtlasTransfers.length, 1);
    assert.deepEqual(data.forbiddenCalls, ['teleport']);
  } finally {
    await page.close();
  }
});

test('two separate native Atlas clicks produce two successful receipts and zero forbidden calls', async () => {
  const page = await fixture({ allowAtlasTravel: true });
  try {
    await page.locator('.transfer-action').click();
    await page.locator('.transfer-action').click();
    const data = await readTelemetry(page);
    assert.equal((await page.evaluate(() => window.calls)).length, 2);
    assert.deepEqual(data.forbiddenCalls, []);
    assert.equal(data.trustedAtlasTransfers.length, 2);
    assert(
      data.trustedAtlasTransfers.every(
        (receipt) =>
          receipt.trusted === true &&
          receipt.outcome === 'succeeded' &&
          Object.values(receipt.destination).every(Number.isFinite)
      )
    );
  } finally {
    await page.close();
  }
});

test('even a trusted Atlas click cannot produce a receipt for a non-finite destination', async () => {
  const page = await fixture({ allowAtlasTravel: true });
  try {
    await page.evaluate(() => {
      window.destination = { x: NaN, y: 0, z: 34 };
    });
    await page.locator('.transfer-action').click();
    const data = await readTelemetry(page);
    assert.equal((await page.evaluate(() => window.calls)).length, 0);
    assert.deepEqual(data.forbiddenCalls, ['teleport']);
    assert.deepEqual(data.trustedAtlasTransfers, []);
  } finally {
    await page.close();
  }
});
