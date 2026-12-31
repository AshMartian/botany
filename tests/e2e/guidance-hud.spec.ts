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
        globalPosition: { x: 3748, y: 250, z: 3748 },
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
async function journalPreferences(page: Page) {
  const journal = page.getByRole('dialog', { name: 'Quest journal', exact: true });
  if (!await journal.isVisible()) await page.getByTestId('open-quest-journal').click();
  const details = journal.locator('.guidance-visibility');
  if (!await details.evaluate(el => (el as HTMLDetailsElement).open)) await details.locator('summary').click();
  return journal;
}
async function setGuidanceVisibility(page: Page, id: 'toggle-quest-hud' | 'toggle-waypoints' | 'toggle-entrances', checked: boolean) {
  const button = page.getByTestId(id);
  if (await button.isVisible()) {
    if ((await button.getAttribute('aria-pressed') === 'true') !== checked) await button.click();
    await expect(button).toHaveAttribute('aria-pressed', String(checked));
  } else {
    const journal = await journalPreferences(page);
    const label = { 'toggle-quest-hud': 'Quest tracker', 'toggle-waypoints': 'Waypoints', 'toggle-entrances': 'Entrances' }[id];
    const checkbox = journal.getByRole('checkbox', { name: label, exact: true });
    await actionable(checkbox.locator('..'));
    await checkbox.setChecked(checked);
    await expect(checkbox).toBeChecked({ checked });
    await journal.getByRole('button', { name: 'Close quest journal' }).click();
  }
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
  else {
    const atlas = page.getByRole('button', { name: 'Open orbital atlas' });
    if (!await atlas.isVisible()) await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
    await atlas.click();
  }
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
  // Right-drag is ordinary look input. A primary world click can now legitimately
  // open the habitat under the pointer, especially in a short landscape viewport.
  await page.mouse.move(viewport.width * .6, viewport.height * .52);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(viewport.width * .6 + 4, viewport.height * .52, { steps: 2 });
  await page.mouse.up({ button: 'right' });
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
  // Current main opens the Terr-A discoveries console when no physical scanner is equipped.
  // Validate that real modal contract instead of reviving the retired V HUD overlay.
  const surveyConsole = page.getByRole('dialog', {name:'Terr-A',exact:true});
  await expect(surveyConsole).toBeVisible();
  await expect(page.getByTestId('guidance-hud')).not.toBeVisible();
  await page.screenshot({path:info.outputPath('survey-console-exclusive.png')});
  await page.getByRole('button',{name:'Close machine console'}).click();
  await expect(page.getByTestId('guidance-hud')).toBeVisible();
  await markHabitat(page);
  await page.keyboard.press('Escape');
  const hud = page.getByTestId('guidance-hud');
  await expect(hud).toHaveCount(1);
  if (info.project.use.isMobile) await expect(hud.getByTestId('guidance-waypoint')).toHaveCount(0);
  else await expect(hud.getByTestId('guidance-waypoint')).toBeVisible();
  await expect(hud.getByTestId('tracked-quest')).toBeVisible();
  expect(await page.locator('.travel-waypoint').count(), 'Standalone duplicate waypoint removed').toBe(0);
  expect((await page.getByTestId('field-survey').allTextContents()).join(' ')).not.toContain('Next:');
  const visibleControls = info.project.use.isMobile ? ['open-quest-journal', 'tracked-quest'] : ['open-quest-journal', 'toggle-quest-hud', 'toggle-waypoints', 'toggle-entrances'];
  for (const id of visibleControls)
    await actionable(hud.getByTestId(id));
  expect(await hud.innerText()).not.toContain('NEXT QUEST');
  if (info.project.use.isMobile) {
    expect(await hud.innerText()).not.toContain('XP');
    await expect(hud.locator('button')).toHaveCount(2);
    await expect(hud.getByTestId('quest-progress')).toHaveText(/\d+ \/ 3 Regolith|In progress|Complete/);
    const current = await hud.getByTestId('tracked-quest').locator('strong').innerText();
    await hud.getByRole('button', { name: 'Open current quest details' }).click();
    await expect(page.getByTestId('quest-guide')).toHaveAttribute('data-mobile-view', 'detail');
    await expect(page.getByTestId('quest-detail').getByRole('heading', { level: 3, exact: true, name: current })).toBeVisible();
    await page.getByRole('button', { name: 'Close quest journal' }).click();
    await expect(hud.getByTestId('tracked-quest')).toBeFocused();
    await hud.getByRole('button', { name: 'Open quest list' }).click();
    await expect(page.getByTestId('quest-guide')).toHaveAttribute('data-mobile-view', 'browse');
    await expect(page.getByRole('searchbox', { name: 'Search quests' })).toBeVisible();
    await page.getByRole('button', { name: 'Close quest journal' }).click();
  }
  const geometry = await page.evaluate(() => {
    const rect = (s: string) => {
      const r = document.querySelector(s)?.getBoundingClientRect();
      return r ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height } : null;
    };
    return { hud: rect('[data-testid="guidance-hud"]'), bar: rect('#top_bar'), handle: rect('.touch-hud-handle'),
      survey: rect('[data-testid="field-survey"] .readout'), width: innerWidth, height: innerHeight,
      scrollWidth: document.documentElement.scrollWidth };
  });
  expect(geometry.hud!.left).toBeGreaterThanOrEqual(0);
  expect(geometry.hud!.right).toBeLessThanOrEqual(geometry.width + 1);
  expect(geometry.hud!.bottom).toBeLessThanOrEqual(geometry.height + 1);
  if (geometry.handle?.height) {
    expect(geometry.hud!.top).toBeCloseTo(geometry.handle.top, 0);
    expect(geometry.hud!.right).toBeLessThanOrEqual(geometry.handle.left - 8);
  } else if (geometry.bar?.height) expect(geometry.hud!.top).toBeGreaterThanOrEqual(geometry.bar.bottom);
  if (geometry.survey?.height) expect(geometry.survey.top).toBeGreaterThanOrEqual(geometry.hud!.bottom - 1);
  expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.width + 1);
  await info.attach('normal-touch-layout', { body: JSON.stringify(await touchLayout(page, 'Ordinary guidance'), null, 2), contentType: 'application/json' });
  await page.screenshot({ path: info.outputPath('shared-hud.png') });

  const savedWaypoint = await page.evaluate(() => localStorage.getItem('terraform-navigation-v1'));
  await setGuidanceVisibility(page, 'toggle-waypoints', false);
  await expect(hud.getByTestId('guidance-waypoint')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('terraform-navigation-v1'))).toBe(savedWaypoint);
  await setGuidanceVisibility(page, 'toggle-waypoints', true);
  await setGuidanceVisibility(page, 'toggle-quest-hud', false);
  await expect(hud.getByTestId('tracked-quest')).toHaveCount(0);
  await setGuidanceVisibility(page, 'toggle-entrances', false);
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
  await expect(journal.getByTestId('quest-submit')).toHaveCount(0);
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
  await expect(hud.getByTestId('tracked-quest')).toContainText('Build a Solar Array');
  await setGuidanceVisibility(page, 'toggle-waypoints', false);
  await setGuidanceVisibility(page, 'toggle-quest-hud', false);
  const persisted = await page.evaluate(() => JSON.parse(localStorage.getItem('terraform-guidance-v1')!));
  expect(persisted).toMatchObject({ trackedQuestId: 'power', questsVisible: false, waypointsVisible: false, entrancesVisible: false });
  await expect(hud.getByTestId('open-quest-journal')).toBeVisible();
  if (info.project.name === 'phone') {
    await page.reload(); await play(page);
    const preferences = await journalPreferences(page);
    for (const label of ['Quest tracker', 'Waypoints', 'Entrances'])
      await expect(preferences.getByRole('checkbox', { name: label, exact: true })).not.toBeChecked();
    expect(await page.evaluate(() => localStorage.getItem('terraform-navigation-v1'))).toBe(savedWaypoint);
    await preferences.getByRole('checkbox', { name: 'Quest tracker', exact: true }).check();
    await preferences.getByRole('button', { name: 'Close quest journal' }).click();
    await expect(hud.getByTestId('tracked-quest')).toContainText('Build a Solar Array');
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
  const showMap = page.getByRole('button', { name: 'Show local map', exact: true });
  if (await showMap.isVisible()) await showMap.click();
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
    const origin = {x:sample.guidancePlayer.point.x-sample.state.playerPosition.x,z:sample.guidancePlayer.point.z-sample.state.playerPosition.z};
    const canonical = unprojectTerrain({ x: anchor.engine.x + origin.x, z: anchor.engine.z + origin.z }, sample.guidanceChart as TerrainChart);
    expect(marker.point.x).toBeCloseTo(canonical.x, 5);
    expect(marker.point.z).toBeCloseTo(canonical.z, 5);
  }
  await setGuidanceVisibility(page, 'toggle-entrances', false);
  await expect.poll(async () => (await markerSnapshot(page))?.markers.filter((row: any) => row.kind === 'entrance').length ?? -1).toBe(0);
  await setGuidanceVisibility(page, 'toggle-entrances', true);
  await expect.poll(async () => (await markerSnapshot(page))?.markers.filter((row: any) => row.kind === 'entrance').length || 0).toBeGreaterThan(0);
  const waypoint = await page.evaluate(() => localStorage.getItem('terraform-navigation-v1'));
  if (!await page.getByRole('button', { name: 'Open orbital atlas' }).isVisible()) await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
  await page.getByRole('button', { name: 'Open orbital atlas' }).click();
  await atlas.getByRole('button', { name: 'Inspect surface ↗' }).click();
  const surface = page.locator('.surface-survey');
  await expect(surface).toBeVisible();
  for (let i = 0; i < 20 && Number(await surface.getAttribute('data-detail-span')) > 192; i++)
    await page.getByRole('button', { name: 'Zoom in on surface' }).click();
  const before = await page.evaluate(() => (window as any).__GAME_DEBUG__.getState().playerPosition);
  const bodyGlobal = {x:Number(await surface.getAttribute('data-player-x')),z:Number(await surface.getAttribute('data-player-z'))};
  const initial = { x: Number(await surface.getAttribute('data-center-x')), z: Number(await surface.getAttribute('data-center-z')) };
  await pan(page, !!info.project.use.hasTouch, surface.locator('canvas'));
  await expect.poll(async () => Math.hypot(Number(await surface.getAttribute('data-center-x')) - initial.x, Number(await surface.getAttribute('data-center-z')) - initial.z)).toBeGreaterThan(1);
  const span = Number(await surface.getAttribute('data-span'));
  const returnButton = page.getByRole('button', { name: 'Return to player', exact: true });
  await actionable(returnButton);
  await returnButton.click();
  await expect.poll(async () => Math.hypot(Number(await surface.getAttribute('data-center-x')) - bodyGlobal.x, Number(await surface.getAttribute('data-center-z')) - bodyGlobal.z)).toBeLessThan(.01);
  expect(Number(await surface.getAttribute('data-span'))).toBeCloseTo(span, 5);
  // Observe across actual animation frames so a cancelled coast cannot reappear after focus.
  await page.evaluate(() => new Promise<void>((resolve) => { let n = 0; const frame = () => ++n === 24 ? resolve() : requestAnimationFrame(frame); requestAnimationFrame(frame); }));
  const after = await page.evaluate(() => (window as any).__GAME_DEBUG__.getState().playerPosition);
  expect(after.x).toBeCloseTo(before.x, 5); expect(after.z).toBeCloseTo(before.z, 5);
  expect(Number(await surface.getAttribute('data-center-x'))).toBeCloseTo(bodyGlobal.x, 2);
  expect(Number(await surface.getAttribute('data-center-z'))).toBeCloseTo(bodyGlobal.z, 2);
  expect(await page.evaluate(() => localStorage.getItem('terraform-navigation-v1'))).toBe(waypoint);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.screenshot({ path: info.outputPath('return-to-player.png') });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('guidance-hud')).toBeVisible();
  expect(errors).toEqual([]);
});

// A 100% content-box panel plus its border previously extended a compact screen
// by two pixels. Exercise the real dialog in both normal and expanded states.
test('@hud journal border stays within viewport', async ({ page }) => {
  await page.goto('/?quality=low');
  await play(page);
  await page.getByTestId('open-quest-journal').click();
  const journal = page.getByRole('dialog', { name: 'Quest journal', exact: true });
  for (const expanded of [false, true]) {
    if (expanded) {
      const expand = journal.getByRole('button', { name: 'Expand quest journal', exact: true });
      if (!(await expand.isVisible())) break;
      await expand.click();
    }
    await expect(journal).toBeVisible();
    const bounds = await journal.boundingBox();
    const viewport = page.viewportSize()!;
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(-0.5);
    expect(bounds!.y).toBeGreaterThanOrEqual(-0.5);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport.width + 0.5);
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height + 0.5);
    await actionable(journal.getByRole('button', { name: 'Close quest journal' }));
  }
  await journal.getByRole('button', { name: 'Close quest journal' }).click();
  await expect(journal).toBeHidden();
});
