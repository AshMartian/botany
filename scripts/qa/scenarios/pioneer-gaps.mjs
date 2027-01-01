import sharp from 'sharp';
import { chooseOption } from '../ui-select.mjs';
import { chooseAtlasDestination } from '../polar-ore-ui.mjs';
import {
  paid,
  read,
  waitShip,
  capture,
  board,
  exit,
  support,
  dist,
  nearly,
  button,
} from './pioneer-mission.mjs';

async function water(qa) {
  const { page, check } = qa;
  const map = page.locator('.orbital-map'),
    slider = map.locator('#future-water'),
    land = button(page, 'Land here');
  if (!(await slider.isVisible()))
    await map.locator('summary').filter({ hasText: 'Planning water' }).click();
  await map.getByRole('checkbox', { name: 'Show potential inundation' }).check();
  const address = await map.locator('.atlas-sidebar .coords').innerText();
  await page.waitForTimeout(6500);
  async function sample(name, start) {
    const { data, info } = await sharp(await map.locator('.planet-canvas.is-active').screenshot())
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    let blue = 0,
      red = 0,
      total = 0;
    for (let y = 0; y < info.height; y++)
      for (let x = 0; x < info.width; x++) {
        if (
          Math.hypot(x - info.width / 2, y - info.height / 2) >
          Math.min(info.width, info.height) * 0.22
        )
          continue;
        const i = (y * info.width + x) * 3,
          r = data[i],
          g = data[i + 1],
          b = data[i + 2];
        total++;
        if (b > r * 1.1 && b > g * 0.95 && b > 45) blue++;
        if (r > b * 1.1 && r > 50) red++;
      }
    const s = {
      name,
      elapsed: Date.now() - start,
      blue: blue / total,
      red: red / total,
      total,
      level: Number(await slider.inputValue()),
      planning: (await read(page)).planningWater,
      disabled: await land.isDisabled(),
      risk: await map.locator('.risk').innerText(),
      address: await map.locator('.atlas-sidebar .coords').innerText(),
    };
    qa.log('atlas-water', s);
    await qa.checkpoint(name);
    return s;
  }
  await sample('default', Date.now());
  const results = [];
  for (const [name, keys] of [
    ['flood', ['End']],
    ['dry', ['Home']],
    ['rapid-flood', ['End', 'Home', 'End', 'Home', 'End']],
    ['rapid-dry', ['Home', 'End', 'Home', 'End', 'Home']],
  ]) {
    const start = Date.now();
    for (const key of keys) await slider.press(key);
    await page.waitForTimeout(700);
    results.push(await sample(name, start));
  }
  await page.waitForTimeout(3500);
  results.push(await sample('settled-dry', Date.now()));
  for (const s of results) {
    const wet = s.name.includes('flood');
    check(
      s.name + '-model',
      s.level === (wet ? 512 : 0) &&
        s.level === s.planning &&
        s.disabled === wet &&
        s.address === address,
      s
    );
    check(s.name + '-pixels', wet ? s.blue > 0.8 : s.red > 0.8, s);
  }
}
async function arrival(qa, variant) {
  const { page } = qa;
  await page.locator('.arrival').getByRole('button').click();
  const picker = page.getByRole('combobox', { name: 'Suggested landing region' });
  // Wait for the initial globe orientation before choosing the same polar patch.
  await page.locator('.planet-canvas.is-active:visible').waitFor({ timeout: 120000 });
  await picker.waitFor({ timeout: 120000 });
  await page.waitForTimeout(1250);
  if (variant === 'water') {
    await chooseOption(picker, 0);
    await water(qa);
  } else await chooseAtlasDestination(page, 'south', { log: qa.log });
  const land = button(page, 'Land here');
  // A transient unverified checkbox disappears as elevation finishes loading.
  // The chosen polar site is dry. Wait for that verdict instead of accepting blind.
  await page.locator('.atlas-sidebar .risk.highland').waitFor({ timeout: 120000 });
  qa.log('chosen-site', { readout: await page.locator('.atlas-sidebar').innerText() });
  await qa.checkpoint('landing-choice');
  await land.click();
  await waitShip(qa, (s) => s.arrivalSeen && !s.cinematic && !s.busy, 65000);
}
export default function scenario({ variant, approach }) {
  const fixture = ['remote', 'camera', 'finger', 'steps', 'watch'].includes(variant);
  const hypothesis = ['camera', 'finger'].includes(variant)
    ? 'Mouse or touch drag rotates the piloting view persistently, all camera modes cycle, throttle and landing remain available, powered descent emits transient dust and deployment faces out. Desktop robot can physically climb to hatch and return.'
    : {
        watch:
          'A summoned ship offers optional touch tracking, Orbit and drag, then hands movement back to the robot before touchdown.',
        steps:
          'At the same remote slope as the failed flight, approach from the normal +9 m exit, walk to the hatch floor and return to ground without a jump or boarding shortcut.',
        water:
          'At a fixed player-selected landing, 512 and 0 alternate the central globe between >80% blue and >80% red, following the final rapid key and matching the risk gate.',
        funded:
          'At a southern ice cap selected through the atlas, the robot can harvest and hand-craft a 1 methane and 4 oxygen payment, raising 30% to 40% reserve within 20 minutes with no seeded assistance.',
        remote:
          'After no-target rejection the pilot can select a remote atlas target over 400m, engage autopilot midflight, pay the quoted amount and leave on foot near the destination within 5 minutes.',
      }[variant];
  let saved, inventory;
  return {
    hypothesis,
    touch: ['finger', 'watch'].includes(variant),
    mode: fixture ? 'fixture' : 'fresh',
    timeout: variant === 'funded' ? 1200000 : 300000,
    ...(fixture
      ? {
          location:
            variant === 'steps'
              ? {
                  latitude: 90 - 3875.3407065674764 / 51.2,
                  longitude: 5408.667915824844 / 51.2 - 180,
                }
              : { latitude: 16.875, longitude: -106.875 },
          layout: [],
          inventory: {},
        }
      : { onArrival: (qa) => arrival(qa, variant) }),
    async run(qa) {
      qa.note(
        fixture
          ? 'Location only, no grants.'
          : 'Fresh Play and skipped launch, ordinary atlas selection. No grants or buildings.'
      );
      const s = await capture(qa, 'start');
      qa.check('initial-fuel', s.fuel === 0.3, s);
      if (variant === 'remote') await remote(qa);
      if (variant === 'watch') await watch(qa);
      if (variant === 'steps') {
        await board(qa);
        await exit(qa);
        await stairs(qa, approach !== 'forward');
      }
      if (['camera', 'finger'].includes(variant)) await camera(qa, variant === 'finger');
      if (variant === 'funded') await funded(qa);
      for (const view of ['overview', 'orbit', 'ground']) {
        await qa.view(view);
        await qa.page.waitForTimeout(500);
        await qa.checkpoint(view);
      }
      saved = await capture(qa, 'saved');
      if (variant === 'funded') inventory = await stores(qa.page);
    },
    async afterReload(qa) {
      const s = await capture(qa, 'reload');
      qa.check(
        'persistent',
        s.nearby &&
          dist(s.anchor, saved.anchor) < 0.01 &&
          nearly(s.fuel, saved.fuel) &&
          JSON.stringify(s.inventory) === JSON.stringify(saved.inventory),
        { s, saved }
      );
      if (inventory) {
        const after = await stores(qa.page);
        const sorted = (values) => JSON.stringify(Object.entries(values).sort());
        qa.check(
          'deposits-and-stock-persist',
          sorted(after.spent) === sorted(inventory.spent) &&
            sorted(after.stock) === sorted(inventory.stock),
          { inventory, after }
        );
        await qa.page
          .locator('.ship-panel')
          .getByRole('button', { name: /^Refuel/ })
          .click();
        await qa.page.locator('.ship-panel [role=alert]').waitFor();
        const retry = await capture(qa, 'repeat-unfunded');
        qa.check(
          'spent-reagents-cannot-replay',
          nearly(retry.fuel, 0.4) && /missing methane/i.test(retry.error),
          retry
        );
      }
      await board(qa);
      await capture(qa, 'reboard');
      await exit(qa);
      if (variant === 'remote' || variant === 'steps') await stairs(qa, approach !== 'forward');
    },
  };
}

async function remote(qa) {
  const { page, check } = qa;
  await cameraViews(qa, false);
  await page.keyboard.press('KeyT');
  await page.waitForTimeout(350);
  const rejected = await capture(qa, 'no-waypoint');
  check(
    'missing-destination-no-charge',
    /waypoint/.test(rejected.error) && rejected.fuel === 0.3 && rejected.mode === 'manual',
    rejected
  );
  await button(page, 'Atlas').click();
  const globe = page.locator('.planet-canvas.is-active:visible');
  await globe.waitFor();
  await page.waitForTimeout(1800);
  const box = await globe.boundingBox();
  await globe.click({
    position: { x: box.width / 2 + Math.min(box.width, box.height) * 0.26, y: box.height / 2 },
  });
  await page.waitForTimeout(500);
  await button(page, 'Set waypoint').click();
  await qa.checkpoint('selected');
  await page.getByRole('button', { name: 'Close atlas' }).click();
  await page.waitForTimeout(400);
  const a = await capture(qa, 'quoted'),
    range = dist(a.anchor, a.waypoint);
  const quote = await page.locator('.flight-target').innerText();
  check('remote-quote', range > 400 && quote.includes(((0.025 + range / 50000) * 100).toFixed(1)), {
    range,
    quote,
  });
  await page.keyboard.press('KeyZ');
  await waitShip(qa, (s) => !s.landed && s.altitude > 5);
  await qa.holdKey('KeyW', 370);
  await page.keyboard.press('KeyX');
  const coast = await capture(qa, 'coast');
  check(
    'manual',
    coast.altitude > 1 &&
      coast.flight.pitch > 0 &&
      coast.flight.throttle === 0 &&
      coast.fuel < a.fuel,
    coast
  );
  await button(page, 'Atlas').click();
  const fly = page.locator('.transfer-action');
  await fly.waitFor();
  if (await fly.isDisabled())
    await page.getByRole('checkbox', { name: /Accept future|Proceed with unverified/ }).check();
  const target = await page.locator('.atlas-sidebar .coords').innerText();
  const prior = await read(page);
  qa.log('midflight-command', { target, prior });
  await fly.click();
  const launch = await waitShip(qa, (s) => s.busy, 9000);
  const viewBefore = await physical(page);
  const overlayCamera = page.locator('.arrival button').filter({ hasText: 'Camera:' });
  await overlayCamera.click({ timeout: 3500 });
  await page.waitForTimeout(180);
  const orbit = await physical(page);
  await page.mouse.move(510, 365);
  await page.mouse.down();
  await page.mouse.move(660, 420, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  const rotated = await physical(page);
  await capture(qa, 'departure');
  qa.log('directed-view', { viewBefore, orbit, rotated });
  const directedDelta = Math.hypot(
    rotated.view[0] - orbit.view[0],
    rotated.view[2] - orbit.view[2]
  );
  check(
    'midflight-transfer',
    prior.piloting &&
      prior.altitude > 0 &&
      target.includes(Math.round(a.waypoint.x) + ', ' + Math.round(a.waypoint.z)) &&
      Math.abs(prior.fuel - launch.fuel - (0.025 + range / 50000)) < 0.001,
    { prior, launch, target, range }
  );
  const frames = await descent(qa);
  const end = await waitShip(qa, (s) => s.landed && !s.piloting && !s.busy, 120000);
  await capture(qa, 'arrival');
  check(
    'directed-camera',
    viewBefore.mode === 'Chase' && orbit.mode === 'Orbit' && directedDelta > 4,
    { viewBefore, orbit, rotated, directedDelta }
  );
  support(qa, end, 'remote-footprint');
  check(
    'remote-arrival',
    dist(end.anchor, a.waypoint) < 46 &&
      end.robotVisible &&
      end.nearby &&
      nearly(end.fuel, launch.fuel),
    end
  );
  await qa.walk();
  await qa.holdKey('KeyW', 800);
  verifyDescent(qa, frames);
  const moved = await capture(qa, 'remote-walk');
  check('restored-movement', dist(end.robot, moved.robot) > 0.25, moved);
  await page.waitForTimeout(5100);
}
async function stores(page) {
  return page.evaluate(async () => {
    const i = (await import('/src/stores/inventoryStore.ts')).useInventoryStore();
    const stock = {};
    for (const { id, quantity } of i.items) stock[id] = (stock[id] || 0) + quantity;
    const head = window.scene.meshes.find((m) => m.name.startsWith('playerHead_'));
    return { stock, spent: { ...i.polarSpent }, message: i.polarMessage, pitch: head.rotation.x };
  });
}
async function funded(qa) {
  const { page, check } = qa;
  const begin = Date.now(),
    before = await stores(page);
  qa.log('starting-stock', before);
  check(
    'empty-feedstocks',
    ['frozen_co2', 'water_ice', 'water', 'oxygen', 'hydrogen', 'methane'].every(
      (id) => !before.stock[id]
    ),
    before
  );
  const refuel = page.locator('.ship-panel').getByRole('button', { name: /^Refuel/ });
  await refuel.click();
  await page.locator('.ship-panel [role=alert]').waitFor();
  const rejected = await capture(qa, 'unfunded');
  check('no-free-fuel', rejected.fuel === 0.3 && !!rejected.error, rejected);
  await qa.walk();
  await page.locator('#canvas').click({ position: { x: 640, y: 400 } });
  for (let j = 0; j < 8; j++) await page.mouse.wheel(0, -120);
  await page.waitForTimeout(400);
  let y = 400;
  for (let j = 0; j < 5; j++) {
    const { pitch } = await stores(page);
    if (Math.abs(0.9 - pitch) < 0.1) break;
    y += Math.round((0.9 - pitch) / 0.004);
    await page.mouse.move(640, y, { steps: 8 });
    await page.waitForTimeout(350);
  }
  await qa.checkpoint('ice-source');
  let now = await stores(page),
    stale = 0;
  for (
    let presses = 1;
    presses <= 85 && !(now.stock.water_ice >= 3 && now.stock.frozen_co2 >= 1);
    presses++
  ) {
    await page.keyboard.press('KeyG');
    await page.waitForTimeout(500);
    const after = await stores(page);
    stale = JSON.stringify(now.stock) === JSON.stringify(after.stock) ? stale + 1 : 0;
    qa.log('harvest-G', { presses, after });
    if (stale > 3) throw Error('Harvest stalled: ' + JSON.stringify(after));
    if (!now.stock.water_ice && after.stock.water_ice) await qa.checkpoint('water-exposed');
    now = after;
  }
  check('gathered', now.stock.water_ice === 3 && now.stock.frozen_co2 >= 1, now);
  await qa.checkpoint('feedstocks');
  await page.keyboard.press('Shift+KeyB');
  await page.getByTestId('build-menu-overlay').waitFor();
  await page.getByTestId('tab-craft').click();
  for (const [name, id, n] of [
    ['Melt Water Ice', 'melt_water_ice', 3],
    ['Capture oxygen', 'capture_oxygen', 2],
    ['Capture hydrogen', 'capture_hydrogen', 1],
    ['Synthesize methane', 'synthesize_methane', 1],
  ]) {
    await page.getByRole('searchbox').click();
    await page.getByRole('searchbox').fill(name);
    await page.getByRole('spinbutton', { name: 'Batches' }).fill(String(n));
    const card = page.getByTestId('recipe-card-' + id);
    await card.hover({ position: { x: 18, y: 15 } });
    const action = page.getByTestId('craft-button-' + id);
    if (!(await action.isVisible()))
      await card.locator('.recipe-select').click({ position: { x: 18, y: 15 } });
    await action.click();
    await page.getByTestId('craft-feedback-toast').filter({ hasText: 'Crafted' }).waitFor();
    await page.waitForTimeout(350);
    qa.log('crafted', { id, n, after: await stores(page) });
  }
  await qa.checkpoint('crafted');
  await button(page, 'Close build menu').click();
  await page.getByTestId('build-menu-overlay').waitFor({ state: 'hidden' });
  const prepared = await capture(qa, 'funded');
  check(
    'payment-stock',
    prepared.inventory.methane === 1 && prepared.inventory.oxygen === 4,
    prepared
  );
  await paid(qa);
  const full = await capture(qa, 'refuelled');
  qa.log('funded-result', { elapsedMs: Date.now() - begin, after: await stores(page) });
  check('cost', nearly(full.fuel, 0.4) && !full.inventory.methane && !full.inventory.oxygen, full);
}
async function physical(page) {
  return page.evaluate(async () => {
    const scene = window.scene,
      ship = scene.getTransformNodeByName('pioneer-shuttle'),
      dust = scene.particleSystems.find((p) => p.name === 'Pioneer landing dust');
    const foot = scene.meshes.find((m) => m.name.startsWith('playerFoot_')),
      body = scene.meshes.find((m) => m.name.startsWith('characterBody_')),
      root = scene.meshes.find((m) => m.name.startsWith('characterRoot_'));
    const state = (await import('/src/stores/starshipStore.ts')).useStarshipStore();
    const dx = foot.position.x - ship.position.x,
      dz = foot.position.z - ship.position.z;
    const step = scene.getMeshByName('pioneer-walkable-stair');
    const view = scene.activeCamera,
      eye = view.globalPosition;
    return {
      time: performance.now(),
      phase: state.title,
      busy: state.busy,
      mode: state.cameraMode,
      view: [eye.x - ship.position.x, eye.y - ship.position.y, eye.z - ship.position.z],
      yaw: foot.rotation.y,
      bodyYaw: body?.rotation.y,
      visible: root?.isEnabled(),
      dx,
      dz,
      sole: foot.position.y - ship.position.y - 0.94,
      stair: step?.checkCollisions && step?.isEnabled(),
      dust: dust?.getActiveCount(),
      rate: dust?.emitRate,
      alt:
        ship.position.y -
        (window.terrainManager?.sampleHeightAtEngine(ship.position.x, ship.position.z)?.y ?? 0),
    };
  });
}
async function descent(qa) {
  const { page } = qa,
    frames = [];
  let dust = false,
    roll = false;
  for (let i = 0; i < 500; i++) {
    const f = await physical(page);
    frames.push(f);
    if (!f.busy && i > 3) break;
    if (!dust && f.phase === 'Mars arrival' && f.dust > 2) {
      dust = true;
      await qa.checkpoint('dust');
    }
    if (!roll && f.visible && f.phase === 'Touchdown' && f.dz > 2 && f.dz < 4.9) {
      roll = true;
      await qa.checkpoint('rollout');
    }
    await page.waitForTimeout(90);
  }
  qa.log('descent', {
    frames: frames.filter((f) => ['Mars arrival', 'Touchdown'].includes(f.phase)),
  });
  return frames;
}
function verifyDescent(qa, frames) {
  const samples = frames.filter(
    (f) => f.visible && f.phase === 'Touchdown' && f.dz > 1.4 && f.dz < 4.8
  );
  const active = frames.filter(
    (f) => f.phase === 'Mars arrival' && f.alt < 14 && f.dust > 0 && f.rate > 0
  );
  qa.check('powered-dust-and-fade', active.length > 0 && frames.at(-1).dust === 0, {
    active,
    last: frames.at(-1),
  });
  qa.check(
    'rollout-facing',
    samples.length >= 2 &&
      samples.at(-1).dz > samples[0].dz &&
      samples.every((f) => Math.cos(f.bodyYaw) > 0.98 && Math.cos(f.yaw) > 0.98),
    samples
  );
}
async function stairs(qa, reverse = false) {
  const { page, check } = qa;
  await qa.walk();
  if (!reverse) await faceHatch(qa);
  const initial = await physical(page);
  const frames = [];
  qa.log('stair-start', initial);
  for (const [direction, key, target] of [
    ['up', reverse ? 'KeyS' : 'KeyW', 1.25],
    ['down', reverse ? 'KeyW' : 'KeyS', 7.4],
  ]) {
    for (let i = 0; i < 30; i++) {
      const prev = await physical(page);
      if (direction === 'up' ? prev.dz < target : prev.dz > target) break;
      await qa.holdKey(key, Math.abs(prev.dz - target) > 1.5 ? 330 : 140);
      await page.waitForTimeout(130);
      const f = await physical(page);
      frames.push({ direction, ...f, probe: await stairProbe(page) });
      if (
        !frames.slice(0, -1).some((s) => s.direction === direction && s.dz > 2 && s.dz < 4.2) &&
        f.dz > 2 &&
        f.dz < 4.2
      )
        await qa.checkpoint('stairs-' + direction);
      if (i > 6 && Math.abs(f.dz - frames.at(-5).dz) < 0.02) break;
    }
    await qa.checkpoint(direction === 'up' ? 'hatch' : 'foot');
  }
  qa.log('stairs', { frames });
  check(
    'physical-ascent',
    frames.some((f) => f.direction === 'up' && f.dz < 1.5 && f.sole > 1.85 && f.stair),
    frames
  );
  check('physical-descent', frames.at(-1).dz > 6.8 && frames.at(-1).sole < 0.6, frames.at(-1));
}
async function cameraViews(qa, touch) {
  const { page, check } = qa;
  const gap = (a, b) => Math.hypot(...a.view.map((v, i) => v - b.view[i]));
  const act = async (el) => (touch ? el.tap() : el.click());
  await act(button(page, 'Board ship'));
  await page.waitForTimeout(700);
  const before = await physical(page);
  await qa.checkpoint('chase');
  const { width, height } = page.viewportSize();
  const at = (t) => ({ x: width * (0.37 + 0.22 * t), y: height * (0.37 + 0.09 * t) });
  const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.id, at(0));
  qa.log('camera-drag', { touch, hit, start: at(0), end: at(1) });
  if (touch) {
    const cd = await page.context().newCDPSession(page);
    await cd.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at(0)] });
    for (let n = 1; n <= 10; n++)
      await cd.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [at(n / 10)] });
    await cd.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cd.detach();
  } else {
    await page.mouse.move(at(0).x, at(0).y);
    await page.mouse.down();
    await page.mouse.move(at(1).x, at(1).y, { steps: 10 });
    await page.mouse.up();
  }
  await page.waitForTimeout(350);
  const after = await physical(page);
  await qa.checkpoint('rotated');
  await page.waitForTimeout(950);
  const held = await physical(page);
  check('camera-rotation-persists', gap(before, after) > 3 && gap(after, held) < 0.05, {
    before,
    after,
    held,
    hit,
  });
  const cycle = page.getByRole('button', { name: /^Camera/ });
  for (const mode of ['Orbit', 'Overhead', 'Chase']) {
    if (!touch && mode === 'Orbit') await page.keyboard.press('KeyC');
    else await act(cycle);
    await page.waitForTimeout(400);
    const pose = await physical(page);
    await qa.checkpoint('mode-' + mode);
    check(
      'camera-' + mode,
      pose.mode === mode && (mode === 'Chase' ? gap(pose, after) < 0.05 : gap(pose, after) > 2),
      pose
    );
  }
}
async function camera(qa, touch) {
  const { page, check } = qa;
  const act = async (el) => (touch ? el.tap() : el.click());
  await cameraViews(qa, touch);
  await act(button(page, 'Full'));
  await waitShip(qa, (s) => !s.landed && s.altitude > 1.2, 15000);
  await act(button(page, 'Cut'));
  const cut = await capture(qa, 'cut');
  check(
    'camera-no-thrust-interference',
    cut.flight.throttle === 0 && cut.altitude > 0 && cut.fuel < 0.3,
    cut
  );
  await act(page.getByRole('button', { name: /^Land ·/ }));
  const frames = await descent(qa);
  const end = await waitShip(qa, (s) => s.landed && !s.busy && !s.piloting);
  check('landing-charged', nearly(cut.fuel - end.fuel, 0.012), end);
  if (!touch) await stairs(qa);
  verifyDescent(qa, frames);
}

async function stairProbe(page) {
  return page.evaluate(() => {
    const scene = window.scene,
      s = scene.getMeshByName('pioneer-walkable-stair'),
      ship = scene.getTransformNodeByName('pioneer-shuttle'),
      foot = scene.meshes.find((m) => m.name.startsWith('playerFoot_'));
    const p = ship.position,
      bounds = s.getBoundingInfo().boundingBox;
    const V = p.constructor,
      Ray = scene.activeCamera.getForwardRay().constructor;
    const probe = (x, y, z) => {
      const hit = scene.pickWithRay(new Ray(new V(x, y, z), new V(0, -1, 0), 12), (m) => m === s);
      return hit?.pickedPoint?.y ?? null;
    };
    return {
      world: Array.from(s.getWorldMatrix().m),
      min: bounds.minimumWorld.asArray(),
      max: bounds.maximumWorld.asArray(),
      enabled: s.isEnabled(),
      collision: s.checkCollisions,
      ship: p.asArray(),
      foot: foot.position.asArray(),
      surface: [4.9, 4.2, 3.5, 2.8, 2.1, 1.4].map((z) => probe(p.x, p.y + 5, p.z + z)),
      under: [-0.2, 0, 0.2].map((dx) =>
        probe(foot.position.x + dx, foot.position.y, foot.position.z)
      ),
    };
  });
}
async function faceHatch(qa) {
  const { page } = qa;
  await page.locator('#canvas').click({ position: { x: 640, y: 400 } });
  await page.waitForTimeout(250);
  let x = 640;
  for (let n = 0; n < 12; n++) {
    const { yaw } = await physical(page);
    const angle = Math.atan2(Math.sin(Math.PI - yaw), Math.cos(Math.PI - yaw));
    if (Math.abs(angle) < 0.015) break;
    const scale = await page.evaluate(() => 0.004 * (window.average || 1));
    const movement = Math.round(Math.min(300, Math.max(-300, angle / scale)));
    qa.log('mouse-look', { yaw, angle, scale, movement });
    x += movement;
    await page.mouse.move(x, 400);
    await page.waitForTimeout(250);
  }
  qa.log('face-hatch', await physical(page));
}

// Dedicated near-level test. Polar terrain can reject the summon outright.
async function watch(qa) {
  const { page, check } = qa;
  await qa.walk();
  const prior = await read(page);
  await page.keyboard.press('KeyM');
  await page.locator('.summon-action').tap();
  await button(page, 'Watch ship').tap({ timeout: 9000 });
  const change = page.locator('.ship-panel').getByRole('button', { name: /^Camera/ });
  await change.tap({ timeout: 6000 });
  await page.waitForTimeout(220);
  const a = await physical(page);
  const cd = await page.context().newCDPSession(page);
  await cd.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: 330, y: 151 }],
  });
  for (let n = 1; n <= 5; n++)
    await cd.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: 330 + 30 * n, y: 151 + n * 6 }],
    });
  await cd.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cd.detach();
  await page.waitForTimeout(250);
  const b = await physical(page);
  const observed = await capture(qa, 'watch-orbit');
  await button(page, 'Return to robot').tap({ timeout: 5500 });
  const returned = await capture(qa, 'watch-return');
  check(
    'watch-rotate-and-return',
    observed.watching &&
      b.mode === 'Orbit' &&
      Math.hypot(b.view[0] - a.view[0], b.view[2] - a.view[2]) > 3 &&
      !returned.watching &&
      returned.camera === prior.camera,
    { a, b, observed, returned }
  );
  await qa.walk();
  await qa.holdKey('KeyW', 850);
  const arrived = await waitShip(qa, (s) => s.landed && !s.busy);
  check(
    'return-restores-walking',
    dist(arrived.robot, returned.robot) > 0.25 && arrived.fuel < prior.fuel,
    arrived
  );
  await capture(qa, 'watch-walk');
}
