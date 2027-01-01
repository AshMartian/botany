import { expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { access, copyFile, mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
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
  const sourceFiles = [
    'tests/e2e/local-flight.spec.mjs',
    'config/playwright/suites/local-flight.config.ts',
    'scripts/local-agent/controls.mjs',
    'scripts/local-agent/contract.mjs',
    'scripts/qa/shared-colony-server.mjs',
    'src/views/gui/OrbitalMap.vue',
    'src/stores/navigationStore.ts',
    'src/models/scene/FogBanks.ts',
    'src/models/common/character/FoundryFinish.ts',
    'package-lock.json',
  ];
  await writeFile(
    info.outputPath('acceptance.json'),
    JSON.stringify(
      {
        mode: 'fresh',
        claim:
          'Navigation feature acceptance with prepared offline terrain; no economy or strategy claim',
        hypothesis:
          'Exact coordinate edits persist once; normal Pioneer flight reaches the requested corridor, debits reserve, and preserves landing and fuel after reload.',
        success:
          'Invalid/canceled edits cause no request; one declared rejected waypoint commit recovers with one accepted write; warning blocks without fuel loss; desktop lands within 46 map units, uses fuel, returns by native autopilot and reloads unchanged. Touch verifies editing, save recovery and waypoint reload only.',
        timeoutMs: info.timeout,
        expectedFailures: [
          'Invalid negative X',
          'One intercepted waypoint commit rejected with409',
          'Unacknowledged landing warning',
          'Refuel without methane',
          'Player view while piloting',
        ],
        setup:
          'Isolated new colony via normal Play with Friends UI, ordinary starting pack and Pioneer reserve. Real hash-checked cached Mars terrain, with external traffic blocked. One navigation commit receives a declared409 rejection to check normal recovery; no store write is injected. No structure/resource grants, flat terrain, save edits or clock overrides. Temporary operator-selected QA callsign; no model choice or strategy claim.',
        site: {
          origin: { x: 3744, z: 3744 },
          destination: { x: touch ? 4256.1 : 4256.25, z: 3744.75 },
          latitude: 16.875,
          longitude: -106.875,
          terrain: 'natural cached Mars raster; slope and flood warning recorded in captures',
          sources: 'No gathering or production claim',
        },
        revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
        dirty: execFileSync('git', ['status', '--short'], { encoding: 'utf8' }),
        sourceHashes: Object.fromEntries(
          await Promise.all(
            sourceFiles.map(async (file) => [
              file,
              createHash('sha256')
                .update(await readFile(file))
                .digest('hex'),
            ])
          )
        ),
        terrainManifestSha256: createHash('sha256')
          .update(await readFile(path.join(terrain, 'manifest.json')))
          .digest('hex'),
      },
      null,
      2
    )
  );
  const bridge = await build({
    entryPoints: ['scripts/qa/colony-browser.ts'],
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
  });
  await page.addInitScript({ content: bridge.outputFiles[0].text });
  const errors = [],
    missing = new Set(),
    consoleErrors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text().split('\n')[0].slice(0, 500));
  });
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
          rotation: { x: camera.rotation.x, y: camera.rotation.y, z: camera.rotation.z },
        },
        player: g.playerPosition,
        position: g.playerPosition
          ? window.__colonyGeographic(g.playerPosition)
          : g.geographicOrigin,
        shipYaw: window.scene.getTransformNodeByName('pioneer-shuttle')?.rotation.y,
        placing: stores.get('building').isPlacing,
        ui: document.body.innerText,
      };
    });
  const control = createControls({ page, state, manifest });
  const record = async (name, extra = {}) => {
    const { ship, navigation, camera, player, position, shipYaw } = await state();
    await writeFile(
      info.outputPath(name + '.json'),
      JSON.stringify({ ship, navigation, camera, player, position, shipYaw, ...extra }, null, 2)
    );
    console.log(name, navigation, ship.anchor, ship.fuel, ship.mode, ship.status, extra);
  };
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await button(/play with friends/i).waitFor({ timeout: 120000 });
  await activate(button(/play with friends/i));
  await page.getByLabel('Your callsign').fill('Flight QA');
  await activate(button('Create colony'));
  await page.waitForURL(/colony=/, { waitUntil: 'domcontentloaded' });
  try {
    await ready();
  } catch (error) {
    await writeFile(
      info.outputPath('startup-failure.json'),
      JSON.stringify(
        {
          error: String(error),
          errors,
          consoleErrors: [...new Set(consoleErrors)],
          missing: [...missing],
          observed: await page.evaluate(() => ({
            ui: document.body.innerText,
            game: window.__GAME_DEBUG__?.getState(),
          })),
        },
        null,
        2
      )
    );
    await capture('startup-failure');
    throw error;
  }
  const originAnchor = (await state()).ship.anchor;
  await record('before');
  if (!touch) {
    for (const mode of ['overview', 'oblique', 'player']) {
      await control({ command: 'view', mode });
      await record('origin-' + mode);
      await capture('origin-' + mode);
    }
  }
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
  let navigationCommitAttempts = 0;
  const commitRoute = /\/api\/colonies\/[A-Z2-9]{8}\/commit$/;
  const rejectWaypointOnce = async (route) => {
    const payload = route.request().postDataJSON();
    const waypointCommit = payload?.patches?.some(
      (patch) =>
        patch.db === 'game-inventory' &&
        patch.store === 'game-json' &&
        typeof patch.key === 'string' &&
        patch.key.endsWith('/terraform-navigation-v1')
    );
    if (!waypointCommit) return route.continue();
    navigationCommitAttempts++;
    if (navigationCommitAttempts === 1)
      return route.fulfill({
        status: 409,
        json: { rejected: true, error: 'Injected waypoint persistence failure' },
      });
    return route.continue();
  };
  await page.route(commitRoute, rejectWaypointOnce);
  const fuelBeforeSaveFailure = (await state()).ship.fuel;
  await activate(button('Set waypoint'));
  await expect(
    page.getByRole('alert').filter({ hasText: 'Waypoint not saved. Try again.' })
  ).toBeVisible();
  expect((await state()).navigation.waypoint).toBeNull();
  expect((await state()).ship.fuel).toBe(fuelBeforeSaveFailure);
  await record('waypoint-save-failed', { navigationCommitAttempts, clicks: await inputs.count() });
  await capture('waypoint-save-failed');
  await activate(button('Set waypoint'));
  await expect(button(/Waypoint saved/)).toBeVisible();
  expect(navigationCommitAttempts).toBe(2);
  await page.unroute(commitRoute, rejectWaypointOnce);
  await capture('saved');
  await activate(button(/Waypoint saved/));
  await activate(button('Close atlas'));
  await record('saved', {
    correction,
    total: await inputs.count(),
    navigationCommitAttempts,
    injectedRejectedCommits: 1,
  });
  await inputs.stop();
  const saved = (await state()).navigation.waypoint;
  expect(saved.x).toBeCloseTo(target.x, 8);
  expect(saved.z).toBe(target.z);
  expect((await state()).navigation).toMatchObject({
    requests: 2,
    pending: false,
  });
  const reopenInputs = await countUiClicks(page, touch);
  if (await button('Open navigation').isVisible()) await activate(button('Open navigation'));
  await activate(button('Open orbital atlas'));
  if (!(await summary.evaluate((e) => e.parentElement.open))) await activate(summary);
  await expect(x).toHaveValue(String(target.x));
  await expect(z).toHaveValue(String(target.z));
  await capture('save-recovery-reopened');
  await activate(button('Close atlas'));
  await record('save-recovery-reopened', { clicks: await reopenInputs.count() });
  await reopenInputs.stop();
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
  expect((await state()).navigation.requests).toBe(2);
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
  const landing = await state();
  const landed = landing.ship;
  await record('landed', {
    missing: [...missing],
    distanceToRequestedTarget: Math.hypot(landed.anchor.x - target.x, landed.anchor.z - target.z),
    horizontalAnchorTravel: Math.hypot(
      landed.anchor.x - originAnchor.x,
      landed.anchor.z - originAnchor.z
    ),
    verticalAnchorDifference: landed.anchor.y - originAnchor.y,
    fuelUsed: fuel - landed.fuel,
    actorDistanceToRequestedTarget: Math.hypot(
      landing.position.x - target.x,
      landing.position.z - target.z
    ),
  });
  expect(landed.error).toBe('');
  expect(landed.landed).toBeTruthy();
  expect(landed.fuel).toBeLessThan(fuel);
  expect(Math.hypot(landed.anchor.x - target.x, landed.anchor.z - target.z)).toBeLessThan(46);
  await capture('landed');
  const repeat = await control({ command: 'fly_to', ...target, acknowledgeRisk: true, seconds: 0 });
  expect(repeat.status).toBe('arrived');
  expect((await state()).ship.fuel).toEqual(landed.fuel);
  expect((await state()).navigation.requests).toBe(2);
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
  await capture('refuel-denied');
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
  const afterReloadRepeat = await control({ command: 'fly_to', ...back, seconds: 0 });
  expect(afterReloadRepeat.status).toBe('arrived');
  expect((await state()).ship.fuel).toEqual(returned.fuel);
  await record('reload-repeat-arrival', {
    status: afterReloadRepeat.status,
    distance: afterReloadRepeat.distanceRemaining,
  });
  await capture('reload');
  expect(errors).toEqual([]);
  expect([...missing]).toEqual([]);
});

test('actual controller obeys operator pause and steering, walks a waypoint and reloads', async ({
  browser,
  baseURL,
  request,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'One serial desktop controller trial.');
  const buildReply = await request.get('/build-info.json');
  expect(buildReply.ok()).toBe(true);
  expect(buildReply.headers()['content-type']).toContain('application/json');
  expect(buildReply.headers()['cache-control']).toBe('no-store');
  const buildInfo = await buildReply.json();
  expect(buildInfo.source).toBe('qa-worktree');
  expect(buildInfo.revision).toBe(
    execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  );
  expect(typeof buildInfo.dirty).toBe('boolean');
  await writeFile(info.outputPath('qa-source-build-info.json'), JSON.stringify(buildInfo, null, 2));
  const scratch = process.env.TMPDIR;
  expect(scratch).toBeTruthy();
  expect(/^\/(?:tmp|dev\/shm|run)(?:\/|$)/.test(scratch)).toBe(false);
  const scratchStat = await stat(scratch);
  expect(scratchStat.uid).toBe(process.getuid());
  expect(scratchStat.mode & 0o077).toBe(0);
  const data = await mkdtemp(path.join(scratch, 'controller-'));
  const terrainSource = path.join(
    process.env.TERRAFORM_AGENT_DATA || path.join(homedir(), '.local/share/terraform-colony-agent'),
    'terrain'
  );
  const manifest = JSON.parse(await readFile(path.join(terrainSource, 'manifest.json'), 'utf8'));
  await mkdir(path.join(data, 'terrain'), { mode: 0o700 });
  for (const [name, hash] of Object.entries(manifest)) {
    expect(name).toMatch(/^patch_\d+_\d+\.raw$/);
    const bytes = await readFile(path.join(terrainSource, name));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(hash);
    await writeFile(path.join(data, 'terrain', name), bytes);
  }
  await copyFile(
    path.join(terrainSource, 'manifest.json'),
    path.join(data, 'terrain/manifest.json')
  );
  const host = await browser.newContext({ baseURL });
  let code;
  try {
    const page = await host.newPage();
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /play with friends/i }).click();
    await page.getByLabel('Your callsign').fill('Controller host QA');
    await page.getByRole('button', { name: 'Create colony', exact: true }).click();
    await page.waitForURL(/colony=/, { waitUntil: 'domcontentloaded' });
    code = new URL(page.url()).searchParams.get('colony');
    expect(code).toBeTruthy();
  } finally {
    await host.close();
  }
  await writeFile(
    path.join(data, 'config.json'),
    JSON.stringify(
      {
        game: baseURL,
        code,
        callsign: 'Controller walk QA',
        zone: { x: 4256, z: 3744, radius: 64 },
        qaEvidence: true,
      },
      null,
      2
    )
  );
  await writeFile(
    path.join(data, 'goal.json'),
    JSON.stringify(
      {
        paused: false,
        objective: 'Observe the isolated navigation QA colony.',
        updated: new Date().toISOString(),
      },
      null,
      2
    )
  );
  await writeFile(
    info.outputPath('controller-acceptance.json'),
    JSON.stringify(
      {
        mode: 'fresh',
        hypothesis:
          'The actual local controller reads operator steering, blocks agent movement when paused, walks to an exact nearby waypoint using real keys, and retains identity, pack, position, waypoint and goal after reload.',
        success:
          'Agent walk is rejected while paused without movement; operator view/waypoint/checkpoint remain available; resumed walk ends within 2 map units; normal reload retains ID/pack/waypoint and player position within 2 map units; operator goal remains current.',
        timeoutMs: info.timeout,
        expectedFailure: 'Agent-attributed walk while operator-paused',
        setup:
          'Normal UI creates a private new colony; that host context closes before actual browser.mjs joins with its own new profile. Only hash-verified terrain RAW files and manifest are copied. Config and initial operator goal are setup. No production browser credential, save, structure, resource grant or clock override is copied. No inference is started.',
        privateData: data,
        socket: path.join(data, 'control.sock'),
        sourceHashes: Object.fromEntries(
          await Promise.all(
            [
              'scripts/local-agent/browser.mjs',
              'scripts/local-agent/manage.mjs',
              'scripts/local-agent/contract.mjs',
              'scripts/local-agent/controls.mjs',
              'scripts/qa/shared-colony-server.mjs',
              'scripts/local-agent/quests.mjs',
              'tests/e2e/local-flight.spec.mjs',
            ].map(async (file) => [
              file,
              createHash('sha256')
                .update(await readFile(file))
                .digest('hex'),
            ])
          )
        ),
      },
      null,
      2
    )
  );
  const env = { ...process.env, TERRAFORM_AGENT_DATA: data };
  const log = createWriteStream(info.outputPath('controller-process.log'));
  const child = spawn(process.execPath, ['scripts/local-agent/browser.mjs'], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  const exited = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => resolve({ code, signal }));
  });
  const runCli = promisify(execFile);
  const cli = async (args, agent = false) => {
    const result = await runCli(process.execPath, ['scripts/local-agent/manage.mjs', ...args], {
      env: { ...env, TERRAFORM_AGENT_CALLER: agent ? 'agent' : 'operator' },
      timeout: 180000,
      maxBuffer: 10 * 1024 * 1024,
    });
    return JSON.parse(result.stdout);
  };
  const record = (name, value) =>
    writeFile(info.outputPath('controller-' + name + '.json'), JSON.stringify(value, null, 2));
  try {
    await expect
      .poll(
        async () => {
          if (child.exitCode !== null || child.signalCode !== null)
            throw Error('Controller exited before ready; see controller-process.log');
          try {
            await access(path.join(data, 'control.sock'));
            return true;
          } catch {
            return false;
          }
        },
        { timeout: 210000 }
      )
      .toBe(true);
    const initial = await cli(['state']);
    expect(initial.missingTerrain).toEqual([]);
    await record('before', initial);
    const objective = 'Walk west to the exact QA waypoint; preserve the ordinary pack.';
    await cli(['steer', objective]);
    await cli(['steer', 'pause']);
    const renamed = await cli(['name', 'Navigation QA']);
    expect(renamed.chosenBy).toBe('operator');
    const named = await cli(['state']);
    expect(named.identity.name).toBe('Navigation QA');
    expect(named.identity.id).toBe(initial.identity.id);
    expect(named.identity.agentNamedAt).toBeNull();
    expect(named.pack).toEqual(initial.pack);
    expect(named.view).toBe('ground');
    expect(named.goal.paused).toBe(true);
    await record('operator-name-paused', named);
    const target = { x: initial.position.x - 8, z: initial.position.z };
    await expect(cli(['walk-to', String(target.x), String(target.z), '2'], true)).rejects.toThrow(
      /paused/
    );
    const paused = await cli(['state']);
    expect(paused.goal).toMatchObject({ paused: true, objective });
    expect(
      Math.hypot(paused.position.x - initial.position.x, paused.position.z - initial.position.z)
    ).toBeLessThan(0.1);
    const journal = await cli(['quests']);
    expect(journal.goal).toMatchObject({ paused: true, objective });
    expect(journal.quests.ready).toBe(true);
    expect(journal.quests).toHaveProperty('current');
    expect(journal.quests).toHaveProperty('next');
    await record('quests', journal);
    const questId = journal.quests.next?.trackable
      ? journal.quests.next.id
      : journal.quests.current?.trackable
        ? journal.quests.current.id
        : null;
    await expect(cli(['quest', 'turn-in', questId || 'starter-shovel'], true)).rejects.toThrow(
      /paused/
    );
    const opened = await cli(['quest', 'open']);
    expect(opened.quests.journal.open).toBe(true);
    await cli(['checkpoint']);
    const closed = await cli(['quest', 'close']);
    expect(closed.quests.journal.open).toBe(false);
    await cli(['waypoint', String(target.x), String(target.z)]);
    await cli(['view', 'overview']);
    await cli(['checkpoint']);
    await cli(['view', 'oblique']);
    await cli(['checkpoint']);
    await cli(['view', 'player']);
    await cli(['checkpoint']);
    await record('paused', await cli(['state']));
    await cli(['steer', 'resume']);
    if (questId) {
      const tracked = await cli(['quest', 'track', questId], true);
      expect(tracked.quests.trackedId).toBe(questId);
      expect(tracked.quests.current.id).toBe(questId);
      await record('quest-tracked', tracked);
      await cli(['checkpoint']);
      await cli(['quest', 'close']);
    } else {
      await record('quest-track-untested', {
        reason: 'No incomplete current/next quest available; no completion or rewards forced.',
      });
    }
    let walked;
    for (let attempt = 0; attempt < 2; attempt++) {
      walked = await cli(['walk-to', String(target.x), String(target.z), '12'], true);
      await record('walk-' + attempt, walked);
      if (walked.reached) break;
      expect(walked.status).toBe('progress');
    }
    expect(walked.reached).toBe(true);
    expect(walked.distanceRemaining).toBeLessThanOrEqual(2);
    await cli(['checkpoint']);
    const before = await cli(['state']);
    await record('before-reload', before);
    await cli(['call', JSON.stringify({ command: 'act', action: 'reload' })]);
    const after = await cli(['state']);
    await record('after-reload', after);
    expect(after.identity.id).toBe(initial.identity.id);
    expect(after.identity.name).toBe('Navigation QA');
    expect(after.pack).toEqual(initial.pack);
    expect(after.navigation.waypoint).toEqual(target);
    expect(after.goal).toEqual(before.goal);
    if (questId) expect(after.quests.trackedId).toBe(questId);
    expect(
      Math.hypot(after.position.x - before.position.x, after.position.z - before.position.z)
    ).toBeLessThanOrEqual(2);
    const walkAfterReload = await cli(['walk-to', String(target.x), String(target.z), '2'], true);
    expect(walkAfterReload.reached).toBe(true);
    await record('reload-repeat-walk', walkAfterReload);
    if (questId) {
      const repeatTrack = await cli(['quest', 'track', questId], true);
      expect(repeatTrack.unchanged).toBe(true);
      expect(repeatTrack.quests.trackedId).toBe(questId);
      await record('reload-repeat-track', repeatTrack);
      await cli(['quest', 'close']);
    }
    await cli(['checkpoint']);
    const report = await cli(['report']);
    await record('ledger-summary', report);
    expect(report.counts.find((row) => row.kind === 'page-error')?.count ?? 0).toBe(0);
  } finally {
    if (child.exitCode === null) child.kill('SIGINT');
    let closeTimer;
    try {
      await Promise.race([
        exited,
        new Promise((_, reject) => {
          closeTimer = setTimeout(
            () => reject(Error('Owned controller did not close within 30 seconds')),
            30000
          );
        }),
      ]);
    } finally {
      clearTimeout(closeTimer);
      log.end();
    }
    await expect
      .poll(async () => {
        try {
          await access(path.join(data, 'control.sock'));
          return false;
        } catch {
          return true;
        }
      })
      .toBe(true);
  }
});
