import { expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { createControls } from '../../scripts/local-agent/controls.mjs';
import { captureUi, countUiClicks } from './helpers/uiAudit';

// Isolated control trial. Only the browser's normal inputs change this temporary colony.
test('set an exact waypoint, cancel and correct coordinates, fly Pioneer and reload', async ({
  page,
  baseURL,
}, info) => {
  test.skip(
    !info.project.metadata.localFlight,
    'Requires the isolated local flight project and offline terrain pack.'
  );
  const touch = info.project.name === 'touch';
  const terrain = path.join(
    process.env.TERRAFORM_AGENT_DATA || path.join(homedir(), '.local/share/terraform-colony-agent'),
    'terrain'
  );
  const manifest = JSON.parse(await readFile(path.join(terrain, 'manifest.json'), 'utf8'));
  const bridge = await build({
    entryPoints: ['scripts/qa/colony-browser.ts'],
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
  });
  await page.addInitScript({ content: bridge.outputFiles[0].text });
  const errors = [],
    missing = new Set();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route(
    (url) => url.origin !== baseURL,
    async (route) => {
      const url = new URL(route.request().url());
      const tile = /^\/mars\/(patch_\d+_\d+\.raw)$/.exec(url.pathname)?.[1];
      if (tile && !manifest[tile]) missing.add(tile);
      if (url.origin !== 'https://ashmartian.com' || !manifest[tile]) return route.abort();
      const bytes = await readFile(path.join(terrain, tile));
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(manifest[tile]);
      return route.fulfill({
        body: bytes,
        contentType: 'application/octet-stream',
        headers: { 'access-control-allow-origin': '*' },
      });
    }
  );
  const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' });
  const activate = (target) => (touch ? target.tap() : target.click());
  const capture = (name) => captureUi(page, info, name + '.png');
  const ready = async () => {
    await page.waitForFunction(
      () => {
        const g = window.__GAME_DEBUG__?.getState();
        return g?.isPlayerSpawned && !g.isWorldLoading && g.loadedChunkCount > 0;
      },
      null,
      { timeout: 150000 }
    );
    await expect(page.locator('#loading_overlay')).toBeHidden();
  };
  const state = () =>
    page.evaluate(() => {
      const stores = window.__colonyStores(),
        ship = stores.get('personal-starship'),
        nav = stores.get('navigation');
      const g = window.__GAME_DEBUG__.getState(),
        camera = window.scene.activeCamera;
      return {
        terrainRadius: window.terrainManager?.renderDistance,
        terrainChart: g.terrainChart,
        navigation: {
          waypoint: nav.waypoint,
          pending: nav.pending.waypoint,
          error: nav.errors.waypoint,
          requests: nav.request.waypoint,
        },
        ship: {
          ...ship.$state,
          position: ship.flight ? window.__colonyGeographic(ship.flight.position) : ship.anchor,
        },
        camera: {
          name: camera.name,
          position: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
        },
        placing: stores.get('building').isPlacing,
        ui: document.body.innerText,
      };
    });
  const control = createControls({ page, state, manifest });
  const record = async (name, extra = {}) => {
    const { ship, navigation, camera } = await state();
    await writeFile(
      info.outputPath(name + '.json'),
      JSON.stringify({ ship, navigation, camera, ...extra }, null, 2)
    );
    console.log(name, navigation, ship.anchor, ship.fuel, ship.mode, ship.status, extra);
  };
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await button(/play with friends/i).waitFor({ timeout: 120000 });
  await activate(button(/play with friends/i));
  await page.getByLabel('Your callsign').fill('Flight QA');
  await activate(button('Create colony'));
  await page.waitForURL(/colony=/, { waitUntil: 'domcontentloaded' });
  await ready();
  await record('before');
  const inputs = await countUiClicks(page, touch);
  if (await button('Open navigation').isVisible()) await activate(button('Open navigation'));
  await activate(button('Open orbital atlas'));
  await capture('entry');
  const summary = page.getByLabel('Edit destination coordinates');
  await activate(summary);
  const x = page.getByLabel('Destination map X'),
    z = page.getByLabel('Destination map Z');
  const original = await x.inputValue();
  expect((await z.inputValue()).length).toBeLessThanOrEqual(10);
  await activate(x);
  await x.fill('-1');
  await expect(button('Set waypoint')).toBeDisabled();
  await expect(button('Fly shuttle to destination')).toBeDisabled();
  await capture('invalid');
  await x.press('Escape');
  await expect(x).toHaveValue(original);
  await expect(button('Close atlas')).toBeVisible();
  expect((await state()).navigation.requests).toBe(0);
  await capture('cancel');
  const correction = await inputs.count();
  const target = { x: touch ? 4256.1 : 4256.25, z: 3744.75 };
  await activate(x);
  await x.fill(String(target.x));
  await x.press('Enter');
  await activate(z);
  await z.fill(String(target.z));
  await z.press('Enter');
  await capture('edited');
  await activate(button('Set waypoint'));
  await expect(button(/Waypoint saved/)).toBeVisible();
  await capture('saved');
  await activate(button(/Waypoint saved/));
  await activate(button('Close atlas'));
  await record('saved', { correction, total: await inputs.count() });
  await inputs.stop();
  const saved = (await state()).navigation.waypoint;
  expect(saved.x).toBeCloseTo(target.x, 8);
  expect(saved.z).toBe(target.z);
  expect((await state()).navigation).toMatchObject({
    requests: 1,
    pending: false,
  });
  if (touch) {
    await page.reload();
    await ready();
    expect((await state()).navigation.waypoint).toEqual(saved);
    if (await button('Open navigation').isVisible()) await activate(button('Open navigation'));
    await activate(button('Open orbital atlas'));
    await activate(summary);
    await expect(x).toHaveValue(String(target.x));
    await expect(z).toHaveValue(String(target.z));
    await capture('reopened');
    expect((await state()).navigation.waypoint).toEqual(saved);
    await record('reload');
    expect(errors).toEqual([]);
    return;
  }
  await control({ command: 'waypoint', ...target });
  await record('repeat');
  expect((await state()).navigation.requests).toBe(1);
  await expect(control({ command: 'waypoint', x: 0, z: 0 })).rejects.toThrow(
    /outside prepared offline terrain/
  );
  const fuel = (await state()).ship.fuel;
  const blocked = await control({ command: 'fly_to', ...target });
  await record('blocked', { status: blocked.status, feedback: blocked.feedback });
  expect(blocked.status).toBe('blocked');
  expect((await state()).ship.fuel).toBe(fuel);
  await button('Fly shuttle to destination').scrollIntoViewIfNeeded();
  await capture('blocked');
  const start = await control({ command: 'fly_to', ...target, acknowledgeRisk: true, seconds: 0 });
  await record('departure', { status: start.status, feedback: start.feedback });
  expect(start.status).toBe('in-flight');
  await expect.poll(async () => (await state()).ship.busy).toBeTruthy();
  await capture('flight');
  const tracking = await control({ command: 'fly_to', ...target, seconds: 1 });
  expect(tracking.status).toBe('in-flight');
  await record('tracking', { status: tracking.status });
  await expect.poll(async () => (await state()).ship.busy, { timeout: 90000 }).toBeFalsy();
  const landed = (await state()).ship;
  await record('landed', { missing: [...missing] });
  expect(landed.error).toBe('');
  expect(landed.landed).toBeTruthy();
  expect(landed.fuel).toBeLessThan(fuel);
  expect(Math.hypot(landed.anchor.x - target.x, landed.anchor.z - target.z)).toBeLessThan(46);
  await capture('landed');
  const repeat = await control({ command: 'fly_to', ...target, acknowledgeRisk: true, seconds: 0 });
  expect(repeat.status).toBe('arrived');
  expect((await state()).ship.fuel).toEqual(landed.fuel);
  expect((await state()).navigation.requests).toBe(1);
  await record('repeat-arrival', { status: repeat.status, distance: repeat.distanceRemaining });
  for (const mode of ['overview', 'oblique', 'player']) {
    const first = await control({ command: 'view', mode });
    expect(first.camera.name === 'construction-view').toBe(mode !== 'player');
    await record(mode, { camera: first.camera });
    await capture(mode);
    if (mode !== 'player') {
      const again = await control({ command: 'view', mode });
      expect(again.camera).toEqual(first.camera);
    }
  }
  // The rollout ends 9 metres in front of the stairs, outside interaction range.
  await expect(control({ command: 'ship', action: 'board' })).rejects.toThrow(/Aim at Pioneer/);
  // Walk back to the ramp, centred on the shuttle. Turn around using the
  // normal look control until the reticle offers Pioneer actions.
  await page.locator('#canvas').focus();
  for (let attempt = 0; attempt < 14; attempt++) {
    const aim = await page.evaluate(() => {
      const player = window.__colonyStores().get('player');
      const foot = window.scene.getMeshById('playerFoot_' + player.selfPlayerId);
      const ship = window.scene.getTransformNodeByName('pioneer-shuttle');
      return {
        yaw: foot.rotation.y,
        dz: foot.position.z - ship.position.z,
        scale: window.average || 1,
        board: player.interactions.some(
          (a) => a.targetId === 'personal-starship' && a.key === 'F' && !a.disabled
        ),
      };
    });
    console.log('approach', aim);
    if (aim.board) break;
    const angle = Math.atan2(Math.sin(Math.PI - aim.yaw), Math.cos(Math.PI - aim.yaw));
    if (Math.abs(Math.sin(aim.yaw)) < 0.08 && aim.dz > 5.2) {
      const key = Math.cos(aim.yaw) > 0 ? 'KeyS' : 'KeyW';
      await page.keyboard.down(key);
      try {
        await page.waitForTimeout(Math.min(650, 80 + 210 * (aim.dz - 5)));
      } finally {
        await page.keyboard.up(key);
      }
      await page.waitForTimeout(300);
      continue;
    }
    const dx = Math.max(-450, Math.min(450, Math.round(angle / (aim.scale * 0.004))));
    const dy = Math.abs(angle) < 0.09 ? (attempt % 2 ? -48 : 24) : 0;
    await page.mouse.move(620, 400);
    await page.mouse.down({ button: 'right' });
    try {
      await page.mouse.move(632, 400);
      await page.mouse.move(620 + dx, 400 + dy, { steps: 5 });
    } finally {
      await page.mouse.up({ button: 'right' });
    }
    await page.waitForTimeout(450);
  }
  await capture('reboard');
  await control({ command: 'ship', action: 'refuel' });
  await expect.poll(async () => (await state()).ship.error).toMatch(/methane/i);
  expect((await state()).ship.fuel).toBe(landed.fuel);
  await record('refuel-denied');
  await control({ command: 'ship', action: 'board' });
  await expect.poll(async () => (await state()).ship.piloting).toBe(true);
  await expect(control({ command: 'view', mode: 'player' })).rejects.toThrow(/while piloting/);
  for (const mode of ['ship-orbit', 'ship-overhead', 'ship-chase']) {
    await control({ command: 'view', mode });
    expect((await state()).ship.cameraMode.toLowerCase()).toBe(mode.slice(5));
    await capture(mode);
  }
  const back = { x: 3744, z: 3744 };
  await control({ command: 'waypoint', ...back });
  const autopilot = await control({ command: 'ship', action: 'autopilot-on' });
  expect(autopilot.ship.mode).toBe('autopilot');
  await record('autopilot');
  await expect.poll(async () => (await state()).ship.busy, { timeout: 90000 }).toBe(false);
  const returned = (await state()).ship;
  expect(returned.fuel).toBeLessThan(landed.fuel);
  expect(Math.hypot(returned.anchor.x - back.x, returned.anchor.z - back.z)).toBeLessThan(46);
  await record('returned');
  await page.reload();
  await ready();
  await record('reload', { missing: [...missing] });
  const reloaded = await state();
  expect(reloaded.navigation.waypoint).toEqual(back);
  expect(reloaded.ship.anchor).toEqual(returned.anchor);
  expect(reloaded.ship.fuel).toEqual(returned.fuel);
  expect(errors).toEqual([]);
  expect([...missing]).toEqual([]);
});
