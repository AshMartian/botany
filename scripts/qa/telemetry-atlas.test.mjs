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

async function fixture(options, withShip = false) {
  const page = await browser.newPage();
  page.qaSourceRequests = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/src/')) page.qaSourceRequests.push(request.url());
  });
  await page.route('http://telemetry.test/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/src/services/PersonalStarship.ts')
      return route.fulfill({
        contentType: 'application/javascript',
        body: `export function getPersonalStarship() { return window.personalShip; }
               export function prepareSurface(point) {
                 return window.game.teleportToVirtualPosition(point, window.personalShip.current);
               }
               export function arriveAt(point, owner) {
                 return window.game.teleportToVirtualPosition(point, owner);
               }`,
      });
    if (path === '/src/services/ArrivalSequence.ts')
      return route.fulfill({
        contentType: 'application/javascript',
        body: `import { arriveAt } from '/src/services/PersonalStarship.ts';
               export function startArrivalSequence(point, owner) { return arriveAt(point, owner); }`,
      });
    if (path === '/src/models/starship/PlanetFlight.ts')
      return route.fulfill({
        contentType: 'application/javascript',
        body: 'export const localPositionToPlanet=p=>p, planetVectorToAddress=p=>p;',
      });
    if (path === '/src/models/terrain/WorldManager.ts')
      return route.fulfill({
        contentType: 'application/javascript',
        body: 'export default { toGlobal(point) { return { ...point }; } };',
      });
    if (path === '/src/stores/playerStore.ts')
      return route.fulfill({
        contentType: 'application/javascript',
        body: 'export function usePlayerStore() { return { selfPlayerId: "test" }; }',
      });
    return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
  });
  await page.goto('http://telemetry.test/');
  await page.setContent(
    '<div class="orbital-map"><button class="transfer-action"><span>Transfer</span></button></div><button id="other">Other</button>'
  );
  await page.evaluate((withShip) => {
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
      getMeshByName: (name) =>
        name === 'playerFoot_test' ? { position: { x: 1, y: 2, z: 3 } } : null,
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
    if (withShip)
      window.personalShip = {
        async travel(point) {
          await new Promise((resolve) => setTimeout(resolve, 20));
          const destination =
            window.flightMode === 'wrong'
              ? { x: 99, y: 0, z: 88 }
              : { x: point.x, y: 0, z: point.z };
          await window.game.teleportToVirtualPosition(destination);
          if (window.flightMode === 'return')
            await window.game.teleportToVirtualPosition({ x: 1, y: 2, z: 3 });
          if (window.flightMode === 'double')
            await window.game.teleportToVirtualPosition(destination);
          return true;
        },
      };
    document.querySelector('.transfer-action').addEventListener('click', () => {
      if (window.mode === 'none') return;
      if (window.mode === 'flight') {
        try {
          window.personalShip
            .travel({ x: 12, z: 34 })
            .catch((error) => window.caught.push(error.message));
        } catch (error) {
          window.caught.push(error.message);
        }
        return;
      }
      window.invoke();
      if (window.mode === 'double') window.invoke();
    });
    document.querySelector('#other').addEventListener('click', () => window.invoke());
  }, withShip);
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

test('a trusted shuttle command leases only its exact asynchronous destination', async () => {
  const page = await fixture({ allowAtlasTravel: true }, true);
  try {
    await page.evaluate(() => {
      window.mode = 'flight';
    });
    await page.locator('.transfer-action').click();
    await page.waitForFunction(() => window.calls.length === 1);
    const data = await readTelemetry(page);
    assert.deepEqual(data.forbiddenCalls, []);
    assert.equal(data.trustedAtlasTransfers.length, 1);
    assert.equal(data.trustedAtlasTransfers[0].flightLeg, 'outbound');
    assert.equal(data.trustedAtlasTransfers[0].outcome, 'succeeded');
    await page.evaluate(() => window.invoke());
    assert.deepEqual((await readTelemetry(page)).forbiddenCalls, ['teleport']);
  } finally {
    await page.close();
  }
});

test('direct and synthetic shuttle commands never acquire an asynchronous lease', async () => {
  const page = await fixture({ allowAtlasTravel: true }, true);
  try {
    await page.evaluate(() => {
      window.mode = 'flight';
      try {
        window.personalShip.travel({ x: 12, z: 34 });
      } catch (error) {
        window.caught.push(error.message);
      }
      document.querySelector('.transfer-action').click();
    });
    assert.equal((await page.evaluate(() => window.calls)).length, 0);
    assert.deepEqual((await readTelemetry(page)).forbiddenCalls, [
      'starship.travel',
      'starship.travel',
    ]);
  } finally {
    await page.close();
  }
});

test('a shuttle lease rejects mismatched coordinates and duplicate outbound calls', async () => {
  for (const mode of ['wrong', 'double']) {
    const page = await fixture({ allowAtlasTravel: true }, true);
    try {
      await page.evaluate((mode) => {
        window.mode = 'flight';
        window.flightMode = mode;
      }, mode);
      await page.locator('.transfer-action').click();
      await page.waitForFunction(() => window.caught.length === 1);
      const data = await readTelemetry(page);
      assert.deepEqual(data.forbiddenCalls, ['teleport']);
      assert.equal((await page.evaluate(() => window.calls)).length, mode === 'wrong' ? 0 : 1);
      assert.equal(data.trustedAtlasTransfers.length, mode === 'wrong' ? 0 : 1);
    } finally {
      await page.close();
    }
  }
});

test('a shuttle may recover once to the captured original pose after outbound completion', async () => {
  const page = await fixture({ allowAtlasTravel: true }, true);
  try {
    await page.evaluate(() => {
      window.mode = 'flight';
      window.flightMode = 'return';
    });
    await page.locator('.transfer-action').click();
    await page.waitForFunction(() => window.calls.length === 2);
    const data = await readTelemetry(page);
    assert.deepEqual(data.forbiddenCalls, []);
    assert.deepEqual(
      data.trustedAtlasTransfers.map((r) => r.flightLeg),
      ['outbound', 'return']
    );
    assert.deepEqual(data.trustedAtlasTransfers[1].destination, { x: 1, y: 2, z: 3 });
    await page.evaluate(() => {
      window.destination = { x: 1, y: 2, z: 3 };
      window.invoke();
    });
    assert.deepEqual((await readTelemetry(page)).forbiddenCalls, ['teleport']);
  } finally {
    await page.close();
  }
});

test('orbital handover needs native service caller, trusted input, active flight and exact subpoint', async () => {
  const page = await fixture({ allowAtlasTravel: true, allowSurfaceHandover: true }, true);
  try {
    await page.evaluate(async () => {
      const { prepareSurface } = await import('/src/services/PersonalStarship.ts');
      window.personalShip.current = () => true;
      const point = { x: 12, y: 0, z: 34 };
      const ship = {
        piloting: true,
        busy: true,
        landed: false,
        flightElapsedSeconds: 50,
        flight: { position: point },
        flightEnvironment: {},
        flightGeographicAnchor: {},
      };
      window.__colonyStores = () => new Map([['personal-starship', ship]]);
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div class="flight-plan"><button class="plan-action">Begin deorbit</button></div>'
      );
      window.attempt = (mode) => {
        ship.landed = mode === 'ground';
        try {
          if (mode === 'direct')
            window.game.teleportToVirtualPosition(point, window.personalShip.current);
          else prepareSurface(mode === 'wrong' ? { ...point, x: 15 } : point);
        } catch (error) {
          window.caught.push(error.message);
        }
      };
      document.querySelector('.plan-action').click();
      window.attempt('untrusted');
    });
    await page.locator('.plan-action').click();
    await page.evaluate(() => ['wrong', 'ground', 'direct', 'real'].forEach(window.attempt));
    const data = await readTelemetry(page);
    assert.deepEqual(data.forbiddenCalls, Array(4).fill('teleport'));
    assert.equal((await page.evaluate(() => window.calls)).length, 1);
    assert.equal(data.trustedAtlasTransfers[0]?.source, 'native-surface-handover');
    assert.equal(data.trustedAtlasTransfers[0]?.outcome, 'succeeded');
  } finally {
    await page.close();
  }
});

test('replacement arrival permits one exact trusted landing through the native arrival service', async () => {
  const page = await fixture({ allowAtlasTravel: true }, true);
  try {
    await page.evaluate(async () => {
      window.personalShip.current = () => true;
      const ship = { replacementPending: true, selectingLanding: true, arrivalSeen: false };
      window.__colonyStores = () => new Map([['personal-starship', ship]]);
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div class="orbital-map" data-arrival="true"><button class="primary-action">Land here</button></div>'
      );
      document.querySelector('[data-arrival] button').addEventListener('click', () => {
        ship.pendingDestination = { x: 12, z: 34 };
      });
      const arrival = await import('/src/services/ArrivalSequence.ts');
      const personal = await import('/src/services/PersonalStarship.ts');
      window.attemptArrival = async (kind) => {
        const point = kind === 'wrong' ? { x: 13, y: 0, z: 34 } : { x: 12, y: 0, z: 34 };
        try {
          if (kind === 'direct') await personal.arriveAt(point, window.personalShip.current);
          else await arrival.startArrivalSequence(point, window.personalShip.current);
        } catch (error) {
          window.caught.push(error.message);
        }
      };
    });
    await page.evaluate(async () => {
      document.querySelector('[data-arrival] button').click();
      await window.attemptArrival('real');
    });
    await page.locator('[data-arrival] button').click();
    await page.evaluate(async () => {
      await window.attemptArrival('wrong');
      await window.attemptArrival('direct');
      await window.attemptArrival('real');
      await window.attemptArrival('real');
    });
    const data = await readTelemetry(page);
    assert.equal((await page.evaluate(() => window.calls)).length, 1);
    assert.deepEqual(data.forbiddenCalls, ['teleport', 'teleport', 'teleport', 'teleport']);
    assert.equal(data.trustedAtlasTransfers[0].source, 'replacement-arrival');
    assert.deepEqual(data.trustedAtlasTransfers[0].destination, { x: 12, y: 0, z: 34 });
  } finally {
    await page.close();
  }
});

test('compiled mode skips source requests without weakening direct mutation guards', async () => {
  const page = await fixture({ allowAtlasTravel: true, allowSurfaceHandover: true, allowSourceImports: false }, true);
  try {
    assert.deepEqual(page.qaSourceRequests, []);
    await page.evaluate(() => {
      window.invoke();
      try { window.__GAME_DEBUG__.mutate(); } catch (error) { window.caught.push(error.message); }
    });
    const data = await readTelemetry(page);
    assert.equal(data.capabilities.sourceImportsAllowed, false);
    assert.equal(data.capabilities.personalShuttleGuard, false);
    assert.deepEqual(data.forbiddenCalls, ['teleport', 'mutate']);
    assert.deepEqual(data.trustedAtlasTransfers, []);
    assert.deepEqual(await page.evaluate(() => window.calls), []);
    assert.equal(await page.evaluate(() => window.debugMutations), 0);
    assert.deepEqual(page.qaSourceRequests, []);
  } finally { await page.close(); }
});
