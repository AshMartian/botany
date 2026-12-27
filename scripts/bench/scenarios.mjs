import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

export const FIXTURE_VERSION = 'bench-fixture-v1';
export const SCENARIO_IDS = ['empty', 'starter', 'developed'];
const SPAWN = { x: 64, z: 64 };
const FIXED_TIME = '2026-12-22T00:00:00.000Z';
const STARTER = [
  'replicator_01',
  'wind_turbine_01',
  'solar_array_01',
  'water_extractor_01',
  'water_tank_01',
  'moss_seeder_01',
];
const DEVELOPED = [
  'habitat_dome_01',
  'commons_01',
  'hydroponics_01',
  'solar_array_01',
  'wind_turbine_01',
  'water_extractor_01',
  'water_tank_01',
  'moss_seeder_01',
];

export function createFixturePlan({ scenarioId = 'empty', seed = 42 } = {}) {
  assert(SCENARIO_IDS.includes(scenarioId), `Unknown benchmark scenario: ${scenarioId}`);
  assert(
    Number.isSafeInteger(seed) && seed >= 0 && seed <= 0x7fffffff,
    'Benchmark seed must be an integer from 0 through 2147483647'
  );
  const prefix = `bench-v1-${seed}`;
  const count = scenarioId === 'empty' ? 0 : scenarioId === 'starter' ? 6 : 32;
  const structures = Array.from({ length: count }, (_, index) => ({
    id: `${prefix}-building-${index}`,
    blueprintId: scenarioId === 'starter' ? STARTER[index] : DEVELOPED[index % DEVELOPED.length],
    offset:
      scenarioId === 'starter'
        ? { x: ((index % 3) - 1) * 12, z: 14 + Math.floor(index / 3) * 14 }
        : { x: ((index % 8) - 3.5) * 12, z: 14 + Math.floor(index / 8) * 14 },
  }));
  const supplies = count
    ? [
        { id: 'iron', name: 'Iron', quantity: 5, maxStackSize: 5 },
        { id: 'iron', name: 'Iron', quantity: 5, maxStackSize: 5 },
        { id: 'regolith', name: 'Regolith', quantity: 20, maxStackSize: 20 },
        { id: 'silicon', name: 'Silicon', quantity: 10, maxStackSize: 999 },
      ]
    : [];
  const inventory = supplies.map((item, index) => ({
    ...item,
    stackable: true,
    consumable: false,
    stackId: `${prefix}-stack-${index}`,
    iconPath: `/resources/graphics/textures/items/${item.id}.jpg`,
    position: { type: 'inventory', index },
  }));
  return {
    fixtureVersion: FIXTURE_VERSION,
    scenarioId,
    seed,
    playerId: `${prefix}-player`,
    spawn: { ...SPAWN },
    structures,
    inventory,
    colony: {
      settlers: 0,
      residents: [],
      clock: 0,
      food: 0,
      arrival: 0,
      flights: {},
      nextResident: 1,
    },
    expectedCounts: {
      structures: count,
      inventoryStacks: inventory.length,
      inventoryUnits: count ? 40 : 0,
      residents: 0,
    },
    evidence: {
      construction: 'fixture-cost-bypass',
      inventory: 'seeded-fixture-supplies',
      population: 'static-zero',
      terraforming: 'none-at-setup',
    },
  };
}

export function materializeFixture(plan, groundHeights = []) {
  assert(
    groundHeights.length === plan.structures.length && groundHeights.every(Number.isFinite),
    'Every fixture structure requires a finite terrain sample'
  );
  const buildings = plan.structures.map((row, index) => ({
    id: row.id,
    blueprintId: row.blueprintId,
    position: { x: row.offset.x, y: groundHeights[index], z: row.offset.z },
    globalPosition: {
      x: plan.spawn.x + row.offset.x,
      y: groundHeights[index],
      z: plan.spawn.z + row.offset.z,
    },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: plan.playerId,
  }));
  const fixture = { ...plan, buildings };
  return {
    ...fixture,
    fixtureFingerprint: createHash('sha256').update(JSON.stringify(fixture)).digest('hex'),
  };
}

async function ready(page, timeoutMs = 120000) {
  await page.waitForFunction(
    () => {
      const state = window.__GAME_DEBUG__?.getState?.();
      return state?.isPlayerSpawned && !state.isWorldLoading && state.loadedChunkCount > 0;
    },
    null,
    { timeout: timeoutMs }
  );
}
async function play(page, timeoutMs) {
  await page.locator('.play .button').first().click({ timeout: timeoutMs });
  await ready(page, timeoutMs);
}

/** Read only production globals and origin stores; never import application source modules. */
export async function getBenchmarkState(page) {
  return page.evaluate(async () => {
    const read = async (name, store, key) => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onupgradeneeded = () => request.transaction.abort();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        return await new Promise((resolve, reject) => {
          const tx = db.transaction(store, 'readonly');
          const request =
            key === undefined ? tx.objectStore(store).getAll() : tx.objectStore(store).get(key);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
      } finally {
        db.close();
      }
    };
    const playerId = localStorage.getItem('terraform_together_player_id');
    const inventory = (await read('game-inventory', 'player-inventories', playerId)) ?? [];
    const buildings = (await read('game-buildings', 'placed-structures')) ?? [];
    const totals = {};
    for (const item of inventory) totals[item.id] = (totals[item.id] ?? 0) + item.quantity;
    const game = window.__GAME_DEBUG__?.getState?.();
    const scene = window.scene;
    return {
      game,
      inventory: totals,
      inventoryStacks: inventory.length,
      structureIds: buildings.map((row) => row.id).sort(),
      structureTypes: buildings.map((row) => row.blueprintId).sort(),
      colony: JSON.parse(localStorage.getItem('terraform-colony-v1') ?? '{}'),
      scene: scene
        ? {
            meshes: scene.meshes.length,
            activeMeshes: scene.getActiveMeshes().length,
            activeTriangles: Math.round(scene.getActiveIndices() / 3),
            skeletons: scene.skeletons.length,
            renderWidth: scene.getEngine().getRenderWidth(),
            renderHeight: scene.getEngine().getRenderHeight(),
          }
        : null,
    };
  });
}

/** Only the runner's newly created, single-page incognito context may be seeded. */
export async function setupScenario(page, options = {}) {
  assert(
    options.isolatedContext === true,
    'Benchmark fixtures require isolatedContext:true from a fresh owned browser context'
  );
  assert(
    page.url() === 'about:blank',
    'Benchmark setup requires a new blank page; never seed an existing game page'
  );
  assert(
    page.context().pages().length === 1,
    'Benchmark setup requires a single-page owned context'
  );
  const plan = createFixturePlan(options);
  const url = new URL(options.url);
  assert(['http:', 'https:'].includes(url.protocol), 'Benchmark URL must be HTTP(S)');
  if (options.quality) url.searchParams.set('quality', options.quality);
  const start = performance.now();
  await page.goto(url.href, {
    waitUntil: 'domcontentloaded',
    timeout: options.timeoutMs ?? 120000,
  });
  const navigationMs = performance.now() - start;
  const untouched = await page.evaluate(async () => ({
    keys: Object.keys(localStorage),
    databases: (await indexedDB.databases()).map((entry) => entry.name),
  }));
  assert.deepEqual(
    untouched.keys,
    [],
    'Refusing to overwrite existing localStorage in benchmark context'
  );
  assert.deepEqual(
    untouched.databases,
    [],
    'Refusing to overwrite existing IndexedDB in benchmark context'
  );
  const preferences = {
    playerId: plan.playerId,
    spawn: plan.spawn,
    colony: plan.colony,
    time: FIXED_TIME,
  };
  await page.evaluate((value) => {
    localStorage.setItem('terraform_together_player_id', value.playerId);
    localStorage.setItem(
      'playerGlobalPosition',
      JSON.stringify({
        position: { x: value.spawn.x / (144 * 128), z: value.spawn.z / (72 * 128) },
        timestamp: value.time,
      })
    );
    localStorage.setItem('terraform-colony-v1', JSON.stringify(value.colony));
    localStorage.setItem(
      'settings',
      JSON.stringify([
        { name: 'music', value: false },
        { name: 'sound', value: false },
        { name: 'dev_mode', value: false },
      ])
    );
  }, preferences);
  await play(page, options.timeoutMs ?? 120000);
  const coldSpawnMs = performance.now() - start;
  let fixture = plan.structures.length ? null : materializeFixture(plan, []);
  let fixtureReloadMs = null;
  if (plan.structures.length) {
    const heights = await page.evaluate(
      (structures) =>
        structures.map(
          (row) =>
            window.terrainManager?.sampleHeightAtEngine(row.offset.x, row.offset.z)?.y ?? null
        ),
      plan.structures
    );
    fixture = materializeFixture(plan, heights);
    await page.evaluate(async (value) => {
      const put = async (name, store, rows, keyed) => {
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open(name);
          request.onupgradeneeded = () => {
            if (!request.result.objectStoreNames.contains(store))
              request.result.createObjectStore(store, keyed ? { keyPath: 'id' } : undefined);
          };
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        try {
          await new Promise((resolve, reject) => {
            const tx = db.transaction(store, 'readwrite');
            const table = tx.objectStore(store);
            table.clear();
            if (keyed) rows.forEach((row) => table.put(row));
            else table.put(rows, value.playerId);
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error);
          });
        } finally {
          db.close();
        }
      };
      await put('game-buildings', 'placed-structures', value.buildings, true);
      await put('game-inventory', 'player-inventories', value.inventory, false);
      localStorage.setItem('terraform-colony-v1', JSON.stringify(value.colony));
      localStorage.setItem(
        'playerGlobalPosition',
        JSON.stringify({
          position: { x: value.spawn.x / (144 * 128), z: value.spawn.z / (72 * 128) },
          timestamp: '2026-12-22T00:00:00.000Z',
        })
      );
    }, fixture);
    const reloadStart = performance.now();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await play(page, options.timeoutMs ?? 120000);
    fixtureReloadMs = performance.now() - reloadStart;
  }
  const state = await getBenchmarkState(page);
  assert.equal(
    state.game.placedBuildingCount,
    plan.expectedCounts.structures,
    'Fixture structure count did not restore'
  );
  assert.deepEqual(
    state.structureIds,
    fixture.buildings.map((row) => row.id).sort(),
    'Fixture identity mismatch'
  );
  assert.equal(
    state.inventoryStacks,
    plan.expectedCounts.inventoryStacks,
    'Fixture inventory did not restore'
  );
  return {
    fixtureVersion: FIXTURE_VERSION,
    fixtureFingerprint: fixture.fixtureFingerprint,
    scenarioId: plan.scenarioId,
    seed: plan.seed,
    expectedCounts: plan.expectedCounts,
    evidence: plan.evidence,
    timing: { navigationMs, coldSpawnMs, fixtureReloadMs, totalSetupMs: performance.now() - start },
    state,
  };
}

export async function runCheckpoint(
  page,
  { id, input = 'keyboard', holdMs = 1200, timeoutMs = 30000 } = {}
) {
  assert(
    ['movement', 'crafting', 'atlas', 'reload'].includes(id),
    `Unknown benchmark checkpoint: ${id}`
  );
  const before = await getBenchmarkState(page);
  const start = performance.now();
  let details = {};
  if (id === 'movement') {
    assert(['keyboard', 'touch'].includes(input), 'Movement input must be keyboard or touch');
    if (input === 'touch') {
      const stick = await page.getByLabel('Movement joystick').boundingBox();
      assert(stick, 'Touch joystick is not visible');
      const cdp = await page.context().newCDPSession(page);
      const origin = { x: stick.x + stick.width / 2, y: stick.y + stick.height / 2, id: 1 };
      try {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [origin] });
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ ...origin, y: origin.y - 45 }],
        });
        await page.waitForTimeout(holdMs);
      } finally {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await cdp.detach();
      }
    } else {
      await page.locator('#canvas').focus();
      await page.keyboard.down('KeyW');
      try {
        await page.waitForTimeout(holdMs);
      } finally {
        await page.keyboard.up('KeyW');
      }
    }
    await page.waitForFunction(() => !window.__GAME_DEBUG__?.getInputState?.()?.isMoving, null, {
      timeout: timeoutMs,
    });
    await page.waitForFunction(
      () => window.__GAME_DEBUG__?.getState?.()?.isFlying === false,
      null,
      { timeout: timeoutMs }
    );
    const after = await getBenchmarkState(page);
    const distance = Math.hypot(
      after.game.playerPosition.x - before.game.playerPosition.x,
      after.game.playerPosition.z - before.game.playerPosition.z
    );
    assert(distance > 0.1, 'Player did not move under real input');
    assert(
      Number.isFinite(after.game.playerPosition.y) &&
        Math.abs(after.game.playerPosition.y - before.game.playerPosition.y) < 10,
      'Movement lost terrain grounding'
    );
    details = {
      input,
      horizontalDistance: distance,
      released: true,
      groundingEvidence: after.game.ikState?.hasGroundContact ?? null,
    };
  } else if (id === 'crafting') {
    assert(
      (before.inventory.iron ?? 0) >= 2,
      'Craft checkpoint requires seeded or earned Iron >=2'
    );
    const touchBuild = page.getByRole('button', { name: 'Build', exact: true });
    if (await touchBuild.isVisible()) {
      await touchBuild.click();
      await page.getByTestId('craft-guide').click();
    } else {
      await page.locator('#canvas').focus();
      await page.keyboard.press('Shift+KeyB');
    }
    await page.getByTestId('tab-craft').click();
    const craft = page.getByTestId('craft-button-craft_wire');
    await craft.waitFor({ state: 'visible', timeout: timeoutMs });
    assert(await craft.isEnabled(), 'Craft Wire is unavailable with the prepared inventory');
    await craft.click();
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="craft-feedback-toast"]')
          ?.textContent?.includes('Crafted'),
      null,
      { timeout: timeoutMs }
    );
    const after = await getBenchmarkState(page);
    assert.equal(
      after.inventory.iron,
      before.inventory.iron - 2,
      'Craft must persist exact Iron cost'
    );
    assert.equal(
      after.inventory.wire,
      (before.inventory.wire ?? 0) + 3,
      'Craft must persist exactly three Wire'
    );
    await page.getByRole('button', { name: 'Close build menu' }).click();
    details = {
      input: 'normal-ui',
      recipe: 'craft_wire',
      ironSpent: 2,
      wireGranted: 3,
      funding: 'fixture-supplies-not-earned-progression',
    };
  } else if (id === 'atlas') {
    if (await page.evaluate(() => !!document.pointerLockElement))
      await page.evaluate(() => document.exitPointerLock());
    await page.getByRole('button', { name: 'Open orbital atlas' }).click();
    await page.locator('.planet-canvas').waitFor({ state: 'visible', timeout: timeoutMs });
    const site = page.locator('.site-list button').first();
    const selectedStructure = (await site.count()) > 0;
    if (selectedStructure) await site.click();
    await page.getByRole('button', { name: 'Set waypoint' }).click();
    await page.getByRole('button', { name: 'Inspect surface ↗' }).click();
    await page.locator('.surface-survey canvas').waitFor({ state: 'visible', timeout: timeoutMs });
    assert(
      Number(await page.locator('.surface-survey').getAttribute('data-detail-span')) > 0,
      'Build lacks scale-aware survey'
    );
    let zoomSteps = 0;
    while (Number(await page.locator('.surface-survey').getAttribute('data-detail-span')) > 192) {
      assert(zoomSteps < 20, 'Survey did not reach detailed scale');
      await page.getByLabel('Zoom in on surface').click();
      zoomSteps++;
    }
    await page.getByLabel('Planning level').fill('512');
    await page.waitForFunction(
      () => document.querySelector('.risk')?.textContent?.includes('Below planning water level'),
      null,
      { timeout: timeoutMs }
    );
    assert(
      await page.getByRole('button', { name: 'Prototype transfer to destination' }).isDisabled(),
      'Flood-risk transfer must require acceptance'
    );
    await page.getByRole('button', { name: /^Return/ }).click();
    details = {
      selectedStructure,
      globe: true,
      survey: true,
      zoomSteps,
      waterScenario: 512,
      floodAcknowledgementRequired: true,
      transferExecuted: false,
    };
  } else {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await play(page, timeoutMs);
    const after = await getBenchmarkState(page);
    assert.deepEqual(after.inventory, before.inventory, 'Reload changed inventory totals');
    assert.deepEqual(after.structureIds, before.structureIds, 'Reload changed structure identity');
    details = {
      inventoryRestored: true,
      structuresRestored: true,
      scope: 'origin-same-browser-reload-not-crash-atomicity',
    };
  }
  return {
    id,
    passed: true,
    durationMs: performance.now() - start,
    details,
    before,
    after: await getBenchmarkState(page),
  };
}

/** Handler-level terrain QA, explicitly separate from crosshair/physical-input mining coverage. */
export async function runMiningCheckpoint(page) {
  const before = await getBenchmarkState(page);
  const result = await page.evaluate(() => window.__GAME_DEBUG__?.collectRegolithAt?.(-3, 5));
  assert(result && result.deltaY < -0.2, 'Debug handler scoop did not deform terrain');
  const after = await getBenchmarkState(page);
  assert.equal(
    after.inventory.regolith,
    (before.inventory.regolith ?? 0) + 1,
    'Mining must persist exactly one Regolith'
  );
  return {
    id: 'mining-handler',
    passed: true,
    evidence: 'debug-handler-call-not-crosshair-input',
    result,
    before,
    after,
  };
}
