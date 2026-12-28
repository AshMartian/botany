import { test, expect, type Page, type Locator } from '@playwright/test';
import { fixtureAssets, installBenchmarkNetwork } from '../../scripts/bench/browser.mjs';
import { unprojectTerrain, type TerrainChart } from '../../src/models/terrain/PlanetTopology';

// This is an isolated saved-layout fixture, not a funded construction/progression claim.
// All interaction after Play uses ordinary controls; debug access below is read-only.
test.beforeEach(async ({ context, page, baseURL }, info) => {
  if (!baseURL) throw new Error('Explicit frozen candidate URL required');
  await installBenchmarkNetwork(context, { url: baseURL, assets: await fixtureAssets() });
  if (info.project.use.hasTouch) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  }
});

async function start(page: Page) {
  await page.goto('/?quality=low');
  await expect(page.locator('.play .button').first()).toBeVisible();
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('game-buildings', 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('placed-structures'))
          request.result.createObjectStore('placed-structures', { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('placed-structures', 'readwrite');
      tx.objectStore('placed-structures').put({
        id: 'guidance-habitat-fixture', blueprintId: 'habitat_dome_01',
        position: { x: 4, y: 250, z: 4 },
        globalPosition: { x: 34, y: 250, z: 34 },
        surfaceFrameVersion: 2,
        rotation: { x: 0, y: 0, z: 0, w: 1 }, placedByPlayerId: 'guidance-e2e',
      });
      tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('Fixture transaction aborted'));
    });
    db.close();
  });
  await play(page);
}
async function play(page: Page) {
  const button = page.locator('.play .button').first();
  if (await button.isVisible()) await button.click();
  await page.waitForFunction(() => {
    const state = (window as any).__GAME_DEBUG__?.getState();
    return state?.isPlayerSpawned && !state.isWorldLoading;
  }, null, { timeout: 90_000 });
  await expect(page.getByTestId('guidance-hud')).toBeVisible();
}
async function actionable(locator: Locator) {
  await locator.scrollIntoViewIfNeeded();
  await expect(locator).toBeVisible();
  const rect = await locator.boundingBox();
  expect(rect, 'Control has a rendered box').not.toBeNull();
  expect(rect!.width, 'Touch target width').toBeGreaterThanOrEqual(43.5);
  expect(rect!.height, 'Touch target height').toBeGreaterThanOrEqual(43.5);
  const hit = await locator.evaluate((element) => {
    const r = element.getBoundingClientRect();
    const target = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return !!target && (element === target || element.contains(target));
  });
  expect(hit, 'Control center is reachable and not covered').toBe(true);
}
async function selectQuest(page: Page, id: string) {
  const browse = page.getByRole('button', { name: '← Browse all quests' });
  if (await browse.isVisible()) await browse.click();
  await page.getByRole('searchbox', { name: 'Search quests' }).fill('');
  await page.getByRole('button', { name: 'All quests', exact: true }).click();
  await page.getByTestId(`quest-row-${id}`).click();
}
async function markHabitat(page: Page) {
  if (await page.evaluate(() => !!document.pointerLockElement)) await page.keyboard.press('m');
  else await page.getByRole('button', { name: 'Open orbital atlas' }).click();
  const atlas = page.getByRole('dialog', { name: 'Mars orbital atlas' });
  await expect(atlas).toBeVisible();
  await atlas.getByRole('button', { name: /◇.*Habitat|◇.*habitat_dome_01/ }).first().click();
  await atlas.getByRole('button', { name: 'Set waypoint', exact: true }).click();
  await expect(atlas.getByRole('button', { name: 'Waypoint saved ✓' })).toBeVisible();
  return atlas;
}
async function inventorySnapshot(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('game-inventory');
      req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
    });
    const result = await new Promise<unknown[]>((resolve, reject) => {
      const req = db.transaction('player-inventories', 'readonly').objectStore('player-inventories').getAll();
      req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
    });
    db.close();
    return JSON.stringify(result);
  });
}
async function focusGameplay(page: Page) {
  const viewport = page.viewportSize()!;
  // Ordinary pointer input on the unobstructed world/look area, not a DOM focus override.
  await page.mouse.click(viewport.width * .6, viewport.height * .52);
}
async function heldMovementOpensJournal(page: Page) {
  const joystick = page.getByLabel('Movement joystick', { exact: true });
  const cdp = await joystick.isVisible() ? await page.context().newCDPSession(page) : null;
  if (cdp) {
    const r = (await joystick.boundingBox())!;
    const finger = { x: r.x + r.width / 2, y: r.y + r.height / 2, id: 9 };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...finger, y: finger.y - 45 }] });
  } else {
    await focusGameplay(page);
    await page.keyboard.down('KeyW');
  }
  try {
    await expect.poll(() => page.evaluate(() => (window as any).__GAME_DEBUG__.getInputState().front)).toBe(true);
    await page.keyboard.press('j');
    await expect(page.getByRole('dialog', { name: 'Quest journal', exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => {
      const input = (window as any).__GAME_DEBUG__.getInputState();
      return ['front', 'back', 'left', 'right', 'sprint', 'walk', 'isMoving', 'jump'].some((key) => !!input[key]);
    }), { message: 'Opening the journal clears the held movement and jump input' }).toBe(false);
  } finally {
    if (cdp) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
      await cdp.detach();
    } else await page.keyboard.up('KeyW');
  }
  const browse = page.getByRole('button', { name: '← Browse all quests' });
  if (await browse.isVisible()) await browse.click();
  const search = page.getByRole('searchbox', { name: 'Search quests' });
  await search.click();
  await search.pressSequentially('jwasdvt');
  await expect(search).toHaveValue('jwasdvt');
  await expect(page.getByRole('dialog', { name: 'Quest journal', exact: true })).toBeVisible();
  await expect(page.locator('[role="dialog"]:visible')).toHaveCount(1);
  const input = await page.evaluate(() => (window as any).__GAME_DEBUG__.getInputState());
  for (const key of ['front', 'back', 'left', 'right', 'sprint', 'walk', 'isMoving', 'jump'])
    expect(!!input[key], `Search typing does not leak ${key} into gameplay`).toBe(false);
}
async function touchLayout(page: Page, phase: string) {
  let latest: unknown;
  await expect.poll(async () => {
    const result = await page.evaluate(() => {
      const boxes = (selector: string) => [...document.querySelectorAll(selector)].flatMap((element) => {
        const r = element.getBoundingClientRect(), style = getComputedStyle(element);
        if (!r.width || !r.height || style.visibility === 'hidden' || style.display === 'none') return [];
        return [{ selector, left: r.left, right: r.right, top: r.top, bottom: r.bottom }];
      });
      const guidance = [...boxes('[data-testid="guidance-hud"]'), ...boxes('[data-testid="field-survey"] .readout')];
      const controls = [...boxes('.touch-movement'), ...boxes('.touch-actions')];
      const overlaps = guidance.flatMap((a) => controls.flatMap((b) => {
        const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        return width > 1 && height > 1 ? [{ guidance: a, control: b, width, height }] : [];
      }));
      return { guidance, controls, overlaps, viewport: { width: innerWidth, height: innerHeight } };
    });
    latest = result;
    return result.overlaps;
  }, { message: `${phase}: shared HUD/readout must be disjoint from visible touch movement/action rectangles` }).toEqual([]);
  return latest;
}

test('@hud shared guidance, journal navigation and persisted independent visibility', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await start(page);
  await focusGameplay(page);
  await page.keyboard.press('v');
  const scan = page.getByTestId('field-survey').locator('.readout');
  await expect(scan).toContainText('BURIED ICE LENS');
  await expect.poll(async () => {
    const a = await page.getByTestId('guidance-hud').boundingBox(), b = await scan.boundingBox();
    return a && b ? b.y - (a.y + a.height) : -Infinity;
  }, { message: 'Normal V scan readout is below the shared HUD' }).toBeGreaterThanOrEqual(-1);
  await info.attach('scan-touch-layout', { body: JSON.stringify(await touchLayout(page, 'Active scan'), null, 2), contentType: 'application/json' });
  await page.screenshot({ path: info.outputPath('scan-hud-coexistence.png') });
  await page.keyboard.press('v');
  await expect(page.getByText(/BURIED ICE LENS/)).not.toBeVisible();
  await markHabitat(page);
  await page.keyboard.press('Escape');
  const hud = page.getByTestId('guidance-hud');
  await expect(hud).toHaveCount(1);
  await expect(hud.getByTestId('guidance-waypoint')).toBeVisible();
  await expect(hud.getByTestId('tracked-quest')).toBeVisible();
  expect(await page.locator('.travel-waypoint').count(), 'Standalone duplicate waypoint removed').toBe(0);
  expect((await page.getByTestId('field-survey').allTextContents()).join(' ')).not.toContain('Next:');
  const controls = hud.getByRole('button', { name: 'Show guidance controls', exact: true });
  if (await controls.isVisible()) await controls.click();
  for (const id of ['open-quest-journal', 'toggle-quest-hud', 'toggle-waypoints', 'toggle-entrances'])
    await actionable(hud.getByTestId(id));
  const geometry = await page.evaluate(() => {
    const rect = (s: string) => {
      const r = document.querySelector(s)?.getBoundingClientRect();
      return r ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height } : null;
    };
    return { hud: rect('[data-testid="guidance-hud"]'), bar: rect('#top_bar'),
      survey: rect('[data-testid="field-survey"] .readout'), width: innerWidth, height: innerHeight,
      scrollWidth: document.documentElement.scrollWidth };
  });
  expect(geometry.hud!.left).toBeGreaterThanOrEqual(0);
  expect(geometry.hud!.right).toBeLessThanOrEqual(geometry.width + 1);
  expect(geometry.hud!.bottom).toBeLessThanOrEqual(geometry.height + 1);
  if (geometry.bar?.height) expect(geometry.hud!.top).toBeGreaterThanOrEqual(geometry.bar.bottom);
  if (geometry.survey?.height) expect(geometry.survey.top).toBeGreaterThanOrEqual(geometry.hud!.bottom - 1);
  expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.width + 1);
  await info.attach('normal-touch-layout', { body: JSON.stringify(await touchLayout(page, 'Ordinary guidance'), null, 2), contentType: 'application/json' });
  await page.screenshot({ path: info.outputPath('shared-hud.png') });

  const savedWaypoint = await page.evaluate(() => localStorage.getItem('terraform-navigation-v1'));
  await hud.getByTestId('toggle-waypoints').click();
  await expect(hud.getByTestId('guidance-waypoint')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('terraform-navigation-v1'))).toBe(savedWaypoint);
  await hud.getByTestId('toggle-waypoints').click();
  await hud.getByTestId('toggle-quest-hud').click();
  await expect(hud.getByTestId('tracked-quest')).toHaveCount(0);
  await hud.getByTestId('toggle-entrances').click();
  await hud.getByTestId('open-quest-journal').click();
  const journal = page.getByRole('dialog', { name: 'Quest journal', exact: true });
  await expect(journal).toBeVisible();
  await expect(hud).not.toBeVisible();
  await page.screenshot({ path: info.outputPath('quest-journal-open.png') });
  expect(await journal.evaluate((element) => element.contains(document.activeElement)), 'Journal receives focus').toBe(true);
  await journal.getByRole('button', { name: 'Close quest journal' }).click();
  await expect(hud.getByTestId('open-quest-journal')).toBeFocused();
  await heldMovementOpensJournal(page);
  await selectQuest(page, 'power');
  await page.screenshot({ path: info.outputPath('quest-journal-power.png') });
  await expect(journal.getByTestId('quest-submit')).toBeDisabled();
  await actionable(journal.getByTestId('quest-track'));
  await journal.getByTestId('quest-track').click();
  await expect(journal.getByTestId('quest-track')).toHaveText('Stop tracking');
  // Hidden independent choices remain discoverable inside the journal.
  await journal.getByText('On-screen guidance', { exact: true }).click();
  await expect(journal.getByRole('checkbox', { name: 'Quest tracker', exact: true })).not.toBeChecked();
  await expect(journal.getByRole('checkbox', { name: 'Waypoints', exact: true })).toBeChecked();
  await expect(journal.getByRole('checkbox', { name: 'Entrances', exact: true })).not.toBeChecked();
  await journal.getByRole('checkbox', { name: 'Quest tracker', exact: true }).check();
  const before = await inventorySnapshot(page);
  const infoButton = journal.getByRole('button', { name: 'Information about Iron', exact: true }).first();
  await infoButton.click();
  await expect(journal.getByTestId('quest-item-info')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(journal.getByTestId('quest-item-info')).toHaveCount(0);
  await expect(journal).toBeVisible();
  await expect(infoButton).toBeFocused();
  const hints = journal.locator('.crafting-plan');
  if (await hints.count() && !await hints.evaluate(element => (element as HTMLDetailsElement).open)) await hints.locator('summary').click();
  const recipe = journal.locator('[data-testid^="show-recipe-"]').first();
  await recipe.scrollIntoViewIfNeeded();
  const recipeId = (await recipe.getAttribute('data-testid'))!.slice('show-recipe-'.length);
  await recipe.click();
  await expect(journal).not.toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Colony Build & Craft Hub' })).toBeVisible();
  await expect(page.getByTestId(`recipe-card-${recipeId}`)).toBeVisible();
  expect(await inventorySnapshot(page), 'Showing a recipe does not craft or grant resources').toBe(before);
  await page.getByRole('button', { name: 'Close build menu' }).click();
  await expect(hud.getByTestId('tracked-quest')).toContainText('Fund the power grid');
  await hud.getByTestId('toggle-waypoints').click();
  await hud.getByTestId('toggle-quest-hud').click();
  const persisted = await page.evaluate(() => JSON.parse(localStorage.getItem('terraform-guidance-v1')!));
  expect(persisted).toMatchObject({ trackedQuestId: 'power', questsVisible: false, waypointsVisible: false, entrancesVisible: false });
  await expect(hud.getByTestId('open-quest-journal')).toBeVisible();
  if (info.project.name === 'phone') {
    await page.reload(); await play(page);
    if (await controls.isVisible()) await controls.click();
    for (const id of ['toggle-quest-hud', 'toggle-waypoints', 'toggle-entrances'])
      await expect(hud.getByTestId(id)).toHaveAttribute('aria-pressed', 'false');
    expect(await page.evaluate(() => localStorage.getItem('terraform-navigation-v1'))).toBe(savedWaypoint);
    await hud.getByTestId('toggle-quest-hud').click();
    await expect(hud.getByTestId('tracked-quest')).toContainText('Fund the power grid');
  }
  expect(errors).toEqual([]);
});

async function markerSnapshot(page: Page) {
  return page.evaluate(() => {
    const scene = (window as any).scene;
    const ui = scene?.textures.find((texture: any) => texture.name === 'MiniMapUI');
    const map = ui?.getControlByName('GuidanceMiniMap');
    if (!map?.metadata?.guidanceMarkers) return null;
    const center = (r: any) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
    const m = center(map._currentMeasure);
    const canvas = scene.getEngine().getRenderingCanvas();
    const sx = canvas.clientWidth / scene.getEngine().getRenderWidth();
    const sy = canvas.clientHeight / scene.getEngine().getRenderHeight();
    return { ...map.metadata, markers: map.metadata.guidanceMarkers.map((marker: any) => {
      const c = ui.getControlByName('guidance_' + marker.id);
      const r = c?._currentMeasure;
      const p = r ? center(r) : null;
      return { ...marker, actual: p ? { x: (p.x - m.x) * sx, y: (p.y - m.y) * sy } : null };
    }), anchors: [...scene.transformNodes, ...scene.meshes].filter((node: any) => (node.metadata?.navigationEntrance?.important || node.name.includes('Door_detected')) && node.isEnabled()).map((node: any) => {
      node.computeWorldMatrix(true); const p = node.getAbsolutePosition();
      return { id: 'entrance:' + node.uniqueId, name: node.name, engine: { x: p.x, z: p.z } };
    }), state: (window as any).__GAME_DEBUG__.getState() };
  });
}
async function pan(page: Page, touch: boolean, canvas: Locator) {
  const rect = (await canvas.boundingBox())!;
  const from = { x: rect.x + rect.width * .35, y: rect.y + rect.height * .55 };
  const to = { x: rect.x + rect.width * .65, y: rect.y + rect.height * .62 };
  if (touch) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...from, id: 1 }] });
    for (let i = 1; i <= 10; i++) await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove', touchPoints: [{ x: from.x + (to.x - from.x) * i / 10, y: from.y + (to.y - from.y) * i / 10, id: 1 }],
    });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
  } else {
    await page.mouse.move(from.x, from.y); await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 12 }); await page.mouse.up();
  }
}

test('@map actual entrance/waypoint GUI alignment and normal-input return to player', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await start(page);
  const atlas = await markHabitat(page);
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await markerSnapshot(page))?.markers.filter((row: any) => row.kind === 'entrance').length || 0).toBeGreaterThan(0);
  await expect.poll(async () => (await markerSnapshot(page))?.markers.filter((row: any) => row.kind === 'waypoint').length || 0).toBe(1);
  const sample = (await markerSnapshot(page))!;
  expect(sample.anchors.length).toBeGreaterThan(0);
  for (const marker of sample.markers) {
    expect(marker.actual).not.toBeNull();
    expect(Math.abs(marker.actual.x - marker.left)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(marker.actual.y - marker.top)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(marker.left)).toBeLessThanOrEqual(sample.guidanceMapSize / 2 - sample.guidancePadding + .01);
    expect(Math.abs(marker.top)).toBeLessThanOrEqual(sample.guidanceMapSize / 2 - sample.guidancePadding + .01);
    if (marker.kind !== 'entrance') continue;
    const anchor = sample.anchors.find((row: any) => row.id === marker.id);
    expect(anchor, 'Important marker corresponds to an actual model entrance anchor').toBeTruthy();
    const canonical = unprojectTerrain({ x: anchor.engine.x + sample.state.terrainOrigin.x, z: anchor.engine.z + sample.state.terrainOrigin.z }, sample.state.terrainChart as TerrainChart);
    expect(marker.point.x).toBeCloseTo(canonical.x, 5);
    expect(marker.point.z).toBeCloseTo(canonical.z, 5);
  }
  const controls = page.getByRole('button', { name: 'Show guidance controls', exact: true });
  if (await controls.isVisible()) await controls.click();
  await page.getByTestId('toggle-entrances').click();
  await expect.poll(async () => (await markerSnapshot(page))?.markers.filter((row: any) => row.kind === 'entrance').length ?? -1).toBe(0);
  await page.getByTestId('toggle-entrances').click();
  await expect.poll(async () => (await markerSnapshot(page))?.markers.filter((row: any) => row.kind === 'entrance').length || 0).toBeGreaterThan(0);
  const waypoint = await page.evaluate(() => localStorage.getItem('terraform-navigation-v1'));
  await page.getByRole('button', { name: 'Open orbital atlas' }).click();
  await atlas.getByRole('button', { name: 'Inspect surface ↗' }).click();
  const surface = page.locator('.surface-survey');
  await expect(surface).toBeVisible();
  for (let i = 0; i < 20 && Number(await surface.getAttribute('data-detail-span')) > 192; i++)
    await page.getByRole('button', { name: 'Zoom in on surface' }).click();
  const before = await page.evaluate(() => (window as any).__GAME_DEBUG__.getState().geographicPosition);
  const initial = { x: Number(await surface.getAttribute('data-center-x')), z: Number(await surface.getAttribute('data-center-z')) };
  await pan(page, !!info.project.use.hasTouch, surface.locator('canvas'));
  await expect.poll(async () => Math.hypot(Number(await surface.getAttribute('data-center-x')) - initial.x, Number(await surface.getAttribute('data-center-z')) - initial.z)).toBeGreaterThan(1);
  const span = Number(await surface.getAttribute('data-span'));
  const returnButton = page.getByRole('button', { name: 'Return to player', exact: true });
  await actionable(returnButton);
  await returnButton.click();
  await expect.poll(async () => Math.hypot(Number(await surface.getAttribute('data-center-x')) - before.x, Number(await surface.getAttribute('data-center-z')) - before.z)).toBeLessThan(.01);
  expect(Number(await surface.getAttribute('data-span'))).toBeCloseTo(span, 5);
  // Observe across actual animation frames so a cancelled coast cannot reappear after focus.
  await page.evaluate(() => new Promise<void>((resolve) => { let n = 0; const frame = () => ++n === 24 ? resolve() : requestAnimationFrame(frame); requestAnimationFrame(frame); }));
  const after = await page.evaluate(() => (window as any).__GAME_DEBUG__.getState().geographicPosition);
  expect(after.x).toBeCloseTo(before.x, 5); expect(after.z).toBeCloseTo(before.z, 5);
  expect(Number(await surface.getAttribute('data-center-x'))).toBeCloseTo(before.x, 2);
  expect(Number(await surface.getAttribute('data-center-z'))).toBeCloseTo(before.z, 2);
  expect(await page.evaluate(() => localStorage.getItem('terraform-navigation-v1'))).toBe(waypoint);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.screenshot({ path: info.outputPath('return-to-player.png') });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('guidance-hud')).toBeVisible();
  expect(errors).toEqual([]);
});
