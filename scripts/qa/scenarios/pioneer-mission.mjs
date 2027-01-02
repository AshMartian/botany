import { chooseOption } from '../ui-select.mjs';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const nearly = (a, b) => Math.abs(a - b) < 1e-7;

// All game imports are read-only probes. Never command a scene, ship or inventory here.
async function read(page) {
  return page.evaluate(async () => {
    const s = (await import('/src/stores/starshipStore.ts')).useStarshipStore();
    const i = (await import('/src/stores/inventoryStore.ts')).useInventoryStore();
    const b = (await import('/src/stores/buildingStore.ts')).useBuildingStore();
    const { BuildRegistry } = await import('/src/models/building/BuildRegistry.ts');
    const W = (await import('/src/models/terrain/WorldManager.ts')).default;
    const nav = (await import('/src/stores/navigationStore.ts')).useNavigationStore();
    const scene = window.scene;
    const foot = scene.getMeshByName('playerFoot_' + i.currentPlayerId);
    const xyz = ({ x, y, z }) => ({ x, y, z });
    const at = foot.position;
    const ship = scene.getTransformNodeByName('pioneer-shuttle');
    const pad = ({ x, y, z }) => {
      const heights = [
        [0, 0],
        [-4, -3],
        [4, -3],
        [-4, 3],
        [4, 3],
        [0, 6],
        [0, 9],
      ].map(([dx, dz]) => window.terrainManager.sampleHeightAtEngine(x + dx, z + dz)?.y);
      return {
        x,
        y,
        z,
        heights,
        relief: Math.max(...heights) - Math.min(...heights),
        gap: y - Math.max(...heights),
        obstacles: b.placedBuildings.map((site) => {
          const radius = BuildRegistry.getById(site.blueprintId)?.footprintRadius ?? 5;
          const horizontal = Math.hypot(site.position.x - x, site.position.z - z);
          return {
            id: site.id,
            radius,
            horizontal,
            dy: site.position.y - y,
            margin: horizontal - radius - 10,
          };
        }),
      };
    };
    const inventory = Object.fromEntries(
      ['methane', 'oxygen'].map((id) => [
        id,
        i.items.filter((item) => item.id === id).reduce((n, item) => n + item.quantity, 0),
      ])
    );
    return JSON.parse(
      JSON.stringify({
        ...s.$state,
        landingTarget: s.landingTarget && xyz(s.landingTarget),
        inventory,
        robot: xyz(at),
        globalRobot: xyz(W.toGlobal(at)),
        robotVisible: scene.getMeshByName('characterRoot_' + i.currentPlayerId)?.isEnabled(),
        camera: scene.activeCamera.name,
        shipEnabled: ship?.isEnabled(),
        marker: scene.getMeshByName('Pioneer landing target')?.isEnabled(),
        distance: ship
          ? Math.hypot(at.x - ship.position.x, at.y - ship.position.y, at.z - ship.position.z)
          : null,
        pad: ship ? pad(ship.position) : null,
        firstCandidate: pad({ x: at.x + 14, y: at.y, z: at.z }),
        planningWater: nav.planningWaterLevel,
        waypoint: nav.waypoint,
      })
    );
  });
}
async function waitShip(qa, condition, timeout = 45000) {
  const end = Date.now() + timeout;
  let s;
  do {
    s = await read(qa.page);
    if (condition(s)) return s;
    await qa.page.waitForTimeout(150);
  } while (Date.now() < end);
  qa.log('timeout', { condition: String(condition), s });
  throw Error('Timed out waiting for ' + String(condition));
}
async function capture(qa, name) {
  const s = await read(qa.page);
  qa.log('shuttle-observation', { name, s });
  await qa.checkpoint(name);
  return s;
}
function support(qa, s, name) {
  qa.check(
    name,
    s.shipEnabled &&
      s.landed &&
      s.pad.relief !== null &&
      s.pad.relief <= 0.85001 &&
      nearly(s.pad.gap, 0.03) &&
      s.pad.obstacles.every((o) => o.margin >= -0.0001),
    s.pad
  );
}
async function opening(qa, skip) {
  const { page, check } = qa;
  qa.note(
    'Normal Play and landing UI only. Boot choice before telemetry guard. No seeded goods, location, clocks or saves.'
  );
  const overlay = page.locator('.arrival');
  await overlay.waitFor();
  if (skip) await overlay.getByRole('button').click();
  else {
    for (const [name, phase, settle = 0] of [
      ['launch', '1986'],
      ['staging', 'S-IC separation'],
      ['second-stage', 'S-II separation'],
      ['parking', 'Earth parking orbit'],
      ['trans-mars', 'Trans-Mars injection'],
      ['free-flight', 'Earth escape', 800],
      ['transfer', 'Hohmann transfer'],
      ['mars-capture', 'Mars orbit insertion'],
    ]) {
      await overlay.locator('h1').filter({ hasText: phase }).waitFor({ timeout: 30000 });
      if (settle) await page.waitForTimeout(settle);
      await qa.checkpoint(name);
      if (name === 'transfer') {
        await page.setViewportSize({ width: 700, height: 960 });
        await page.waitForTimeout(900);
        await qa.checkpoint('portrait-transfer');
        await page.setViewportSize({ width: 1280, height: 800 });
      }
    }
  }
  const picker = page.getByRole('combobox', { name: 'Suggested landing region' });
  await picker.waitFor({ timeout: 60000 });
  await page.waitForTimeout(1100);
  const before = await capture(qa, 'orbit');
  check('await-human-choice', before.selectingLanding && !before.arrivalSeen, before);
  await chooseOption(picker, skip ? 1 : 0);
  const land = button(page, 'Land here');
  const atlas = page.locator('[data-arrival="true"]');
  const coords = atlas.locator('.atlas-sidebar .coords');
  const address = await coords.innerText();
  const [, x, z] = address.match(/·\s*([\d]+),\s*([\d]+)\s*$/);
  const destination = { x: Number(x), z: Number(z) };
  qa.log('player-choice', {
    address,
    destination,
    risk: await atlas.locator('.atlas-sidebar').innerText(),
  });
  if (!skip) {
    const slider = atlas.locator('#future-water');
    if (!(await slider.isVisible()))
      await atlas.locator('summary').filter({ hasText: 'Planning water' }).click();
    await slider.press('End');
    await atlas.locator('.risk.lowland').waitFor();
    check('flood-risk-gated', await land.isDisabled(), await atlas.locator('.risk').innerText());
    await qa.checkpoint('risk');
    await slider.press('Home');
    await atlas.locator('.risk.highland').waitFor();
    check(
      'corrected-preview',
      (await land.isEnabled()) && address === (await coords.innerText()),
      await coords.innerText()
    );
  }
  await qa.checkpoint('selected');
  await land.click();
  if (!skip) {
    await overlay.locator('h1').filter({ hasText: 'atmospheric entry' }).waitFor();
    await qa.checkpoint('entry');
    await overlay.locator('h1').filter({ hasText: 'Landing configuration' }).waitFor();
    await qa.checkpoint('configuration');
    await overlay.locator('h1').filter({ hasText: 'Mars arrival' }).waitFor({ timeout: 60000 });
    await qa.checkpoint('descent');
    await overlay.locator('h1').filter({ hasText: 'Touchdown' }).waitFor();
    await page.waitForTimeout(2150);
    await qa.checkpoint('rollout');
  }
  const s = await waitShip(qa, (s) => s.arrivalSeen && !s.cinematic && !s.busy, 60000);
  check(
    'selected-landing',
    s.anchor &&
      dist(s.anchor, destination) < 46 &&
      dist(s.globalRobot, s.anchor) < 10 &&
      s.fuel === 0.3,
    { destination, s }
  );
}
async function openAtlas(qa) {
  await qa.walk();
  await qa.page.keyboard.press('KeyM');
  await qa.page.locator('.summon-action').waitFor();
}
async function summon(qa, watch, checkTarget = true) {
  const { page, check } = qa;
  await openAtlas(qa);
  const start = await read(page);
  await page.locator('.summon-action').click();
  const transit = checkTarget ? await waitShip(qa, (s) => s.busy && s.landingTarget, 7000) : null;
  if (watch) {
    await waitShip(qa, (s) => s.marker);
    await capture(qa, 'ground-target');
    await button(page, 'Watch ship').click();
    await page.waitForTimeout(900);
    const tracked = await capture(qa, 'watch');
    check(
      'opt-in-camera',
      tracked.watching && tracked.camera !== start.camera && !transit.watching,
      tracked
    );
    await button(page, 'Return to robot').click();
    const restored = await read(page);
    check(
      'opt-out-camera',
      !restored.watching && restored.camera === start.camera,
      restored.camera
    );
  }
  const end = await waitShip(qa, (s) => s.landed && !s.busy && s.fuel < start.fuel);
  check(
    checkTarget ? 'summon-cost-and-target' : 'summon-paid-and-landed',
    end.fuel < start.fuel &&
      (!checkTarget || dist(transit.landingTarget, end.anchor) < 0.01) &&
      dist(start.robot, end.robot) < 1,
    { from: start.anchor, to: end.anchor, target: transit?.landingTarget, remaining: end.fuel }
  );
  support(qa, end, 'summon-clearance');
  return end;
}
async function paid(qa) {
  const { page, check } = qa;
  const a = await read(page);
  await page
    .locator('.ship-panel')
    .getByRole('button', { name: /^Refuel/ })
    .click();
  const b = await waitShip(qa, (s) => !s.busy && (s.fuel > a.fuel || s.error), 10000);
  check(
    'paid-refuel',
    nearly(b.fuel - a.fuel, 0.1) &&
      a.inventory.methane - b.inventory.methane === 1 &&
      a.inventory.oxygen - b.inventory.oxygen === 4 &&
      !b.refuelPending,
    { before: a, after: b }
  );
}
async function board(qa) {
  await button(qa.page, 'Board ship').click();
  await qa.page.locator('.flight-hud').waitFor();
}
async function exit(qa) {
  await button(qa.page, 'Exit ship').click();
  await button(qa.page, 'Board ship').waitFor();
}
async function flight(qa) {
  const { page, check } = qa;
  await openAtlas(qa);
  await page.getByTestId('atlas-return-player').click();
  await button(page, 'Set waypoint').click();
  await page.getByRole('button', { name: 'Close atlas' }).click();
  await board(qa);
  const start = await capture(qa, 'board');
  await page.keyboard.press('KeyZ');
  await waitShip(qa, (s) => !s.landed && s.altitude > 1);
  await qa.holdKey('KeyW', 370);
  await page.keyboard.press('KeyX');
  const cut = await read(page);
  await page.waitForTimeout(320);
  const coast = await capture(qa, 'coast');
  check(
    'manual-thrust-tilt-coast',
    coast.altitude > 1 &&
      coast.flight.pitch > 0 &&
      coast.fuel < start.fuel &&
      coast.flight.throttle === 0 &&
      coast.flight.velocity.y < cut.flight.velocity.y &&
      nearly(coast.fuel, cut.fuel),
    { start, cut, coast }
  );
  await page.keyboard.press('KeyT');
  const auto = await waitShip(qa, (s) => s.mode === 'autopilot' && s.landingTarget, 5000);
  await capture(qa, 'autopilot');
  const end = await waitShip(qa, (s) => s.landed && s.mode === 'manual', 120000);
  check(
    'autopilot-touchdown',
    dist(auto.landingTarget, end.anchor) < 7 && end.fuel > 0 && end.fuel <= coast.fuel,
    { auto, end }
  );
  if (end.piloting) await exit(qa);
  await capture(qa, 'touchdown');
}
// Chromium's touch protocol provides a sustained finger press. Locator tap
// covers the other controls. Neither operation writes a game input state.
async function touchFlight(qa, orientation, remote = false) {
  const { page, check } = qa;
  const viewport =
    orientation === 'landscape' ? { width: 844, height: 390 } : { width: 390, height: 844 };
  await page.setViewportSize(viewport);
  await page.waitForTimeout(550);
  await button(page, 'Board ship').tap();
  const pitch = button(page, 'Pitch forward');
  await pitch.waitFor();
  if (remote) {
    await button(page, 'Atlas').tap();
    const globe = page.locator('.planet-canvas.is-active:visible');
    await globe.waitFor();
    await page.waitForTimeout(1500);
    const bounds = await globe.boundingBox();
    await globe.tap({
      position: {
        x: bounds.width / 2 + Math.min(bounds.width, bounds.height) * 0.18,
        y: bounds.height / 2,
      },
    });
    await page.waitForTimeout(400);
    await button(page, 'Set waypoint').tap();
    await page.getByRole('button', { name: 'Close atlas' }).tap();
    await pitch.waitFor();
    await page.waitForTimeout(350);
    const line = await page.locator('.flight-target').innerText();
    qa.log('autopilot-target', { line });
  }
  const initial = await capture(qa, orientation + '-board');
  const session = await page.context().newCDPSession(page);
  await button(page, 'Full').tap();
  await waitShip(qa, (s) => !s.landed && s.altitude > 0.5, 8000);
  const box = await pitch.boundingBox();
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  qa.log('touch-hold', { point, viewport, control: 'Pitch forward', milliseconds: 400 });
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  try {
    await page.waitForTimeout(400);
  } finally {
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await session.detach();
  }
  await button(page, 'Cut').tap();
  const cut = await capture(qa, orientation + '-cut');
  check(
    orientation + '-manual',
    cut.altitude > 0.5 &&
      cut.flight.pitch > 0 &&
      cut.flight.throttle === 0 &&
      cut.fuel < initial.fuel,
    { cut, initial }
  );
  await page.getByRole('button', { name: /^Land ·/ }).tap();
  const end = await waitShip(qa, (s) => s.landed && !s.busy && !s.piloting);
  check(orientation + '-land', nearly(cut.fuel - end.fuel, 0.012) && end.nearby, end);
  await capture(qa, orientation + '-landed');
}
async function depletion(qa) {
  const { page, check } = qa;
  // The same physical ship repeats a paid sortie until the remainder fits a short burn.
  for (let n = 0; n < 12; n++) {
    const a = await read(page);
    if (a.fuel < 0.025) break;
    await summon(qa, false, false);
  }
  const low = await capture(qa, 'low-fuel');
  if (low.fuel > 0.0125) {
    await board(qa);
    await page.keyboard.press('KeyZ');
    await waitShip(qa, (s) => !s.landed && s.altitude > 0.4);
    await page.keyboard.press('KeyX');
    await page.keyboard.press('KeyL');
    await waitShip(qa, (s) => s.landed && !s.busy && !s.piloting);
  }
  const remaining = await read(page);
  if (remaining.fuel > 0) {
    await board(qa);
    await page.keyboard.press('KeyZ');
    await waitShip(qa, (s) => s.fuel === 0, 25000);
    await capture(qa, 'dry');
    await waitShip(qa, (s) => s.landed, 90000);
    await exit(qa);
  }
  const empty = await capture(qa, 'empty');
  await openAtlas(qa);
  const summonButton = page.locator('.summon-action');
  await summonButton.scrollIntoViewIfNeeded();
  const notice = await page.locator('.prototype-section').innerText();
  check(
    'empty-disabled',
    (await summonButton.isDisabled()) && /Summon needs .*fuel/i.test(notice),
    notice
  );
  const bounds = await summonButton.boundingBox();
  await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.waitForTimeout(750);
  const rejected = await capture(qa, 'rejected');
  check(
    'empty-summon-rejected',
    rejected.fuel === 0 &&
      !rejected.busy &&
      (await summonButton.isDisabled()) &&
      dist(rejected.anchor, empty.anchor) < 0.01,
    rejected
  );
  await page.getByRole('button', { name: 'Close atlas' }).click();
  await paid(qa);
  const recovered = await summon(qa, false, false);
  check('recovered-after-payment', recovered.fuel > 0 && recovered.fuel < 0.1, recovered);
}
async function range(qa) {
  await qa.walk();
  const initial = await read(qa.page);
  const samples = [];
  for (let i = 0; i < 24; i++) {
    const s = await read(qa.page);
    samples.push({
      distance: s.distance,
      nearby: s.nearby,
      board: await button(qa.page, 'Board ship').isVisible(),
    });
    if (s.distance > 17.1) break;
    await qa.holdKey('KeyW', s.distance < 16 ? 700 : 220);
  }
  const beyond = await capture(qa, 'out-of-range');
  qa.check(
    'board-range',
    initial.nearby &&
      initial.distance < 17 &&
      beyond.distance >= 17 &&
      !beyond.nearby &&
      !(await button(qa.page, 'Board ship').isVisible()),
    samples
  );
}
export default function scenario(options = {}) {
  const variant = options.variant ?? 'opening';
  const fresh = ['opening', 'skip'].includes(variant);
  if (
    !fresh &&
    !['compact', 'staggered', 'spread', 'depletion', 'flight', 'slope', 'touch'].includes(variant)
  )
    throw Error('Unknown variant');
  let saved;
  const spacing = variant === 'spread' ? 24 : 8;
  const stagger = variant === 'staggered';
  const assisted = {
    location: {
      latitude: Number(options.latitude ?? (variant === 'slope' ? 70 : 16.875)),
      longitude: Number(options.longitude ?? (variant === 'slope' ? 30 : -106.875)),
    },
    layout: ['compact', 'staggered', 'spread'].includes(variant)
      ? [
          { name: 'east', blueprint: 'storage_depot_01', x: 14, z: spacing, yaw: stagger ? 45 : 0 },
          {
            name: 'west',
            blueprint: 'storage_depot_01',
            x: 14 + (stagger ? 4 : 0),
            z: -spacing,
            yaw: stagger ? 135 : 0,
          },
        ]
      : [],
    inventory: ['compact', 'depletion'].includes(variant) ? { methane: 2, oxygen: 8 } : {},
  };
  return {
    touch: variant === 'touch',
    reducedMotion: variant === 'depletion' && options.motion === 'reduce',
    mode: fresh ? 'fresh' : 'fixture',
    hypothesis:
      {
        opening:
          'Staged opening pauses for player choice, gates flood exposure and lands beside the selected site at 30% fuel with a mobile robot.',
        skip: 'Skipping launch retains the atlas decision and lands by the selected second suggestion.',
        touch:
          'Emulated touch taps and sustained pitch input lift, tilt, coast and land the ship in landscape and portrait, with a 1.2-point landing burn.',
        flight:
          'Manual lift, pitch and coast consume only powered fuel. Local autopilot engaged in flight touches down within 7 m of its target in 120 s.',
        depletion:
          'At zero fuel a paid summon fails. Consuming one methane and four oxygen restores ten fuel points and permits another sortie.',
      }[variant] ??
      'A paid summon finds a supported footprint clear of the ' +
        variant +
        ' site, persists it, and allows boarding.',
    timeout: 300000,
    ...(fresh ? { onArrival: (qa) => opening(qa, variant === 'skip') } : assisted),
    async run(qa) {
      const { page, check } = qa;
      qa.note(
        'Feature acceptance only. Setup and hash in report and provenance. Terrain heights are loaded scene samples, planning water is hypothetical. No local resource harvesting or strategy inference.'
      );
      const s = await capture(qa, 'ground');
      check('initial-reserve', s.fuel === 0.3, s.fuel);
      if (fresh) {
        support(qa, s, 'supported-arrival');
        await page
          .locator('.ship-panel')
          .getByRole('button', { name: /^Refuel/ })
          .click();
        const denied = await waitShip(qa, (s) => !!s.error && !s.busy, 6000);
        check('unfunded-refuel', /methane/i.test(denied.error) && denied.fuel === s.fuel, denied);
        await qa.walk();
        await qa.holdKey('KeyW', 1200);
        const walked = await capture(qa, 'walked');
        check('robot-mobile', dist(walked.robot, s.robot) > 0.25 && !walked.piloting, {
          before: s.robot,
          after: walked.robot,
        });
      } else if (variant === 'depletion') await depletion(qa);
      else if (variant === 'touch') {
        await touchFlight(qa, 'landscape', options.waypoint === 'remote');
        await touchFlight(qa, 'portrait');
        await page.waitForTimeout(5200);
      } else if (variant === 'flight') await flight(qa);
      else {
        if (variant === 'spread') await range(qa);
        if (variant === 'compact')
          check(
            'first-candidate-blocked',
            s.firstCandidate.obstacles.some((o) => o.margin < 0),
            s.firstCandidate
          );
        const landed = await summon(qa, variant === 'compact');
        await capture(qa, 'rendezvous');
        for (const view of ['overview', 'orbit', 'ground']) {
          await qa.view(view);
          await page.waitForTimeout(350);
          await qa.checkpoint('landed-' + view);
        }
        if (variant === 'compact') await paid(qa);
        if (landed.nearby) {
          await board(qa);
          await exit(qa);
        }
      }
      saved = await capture(qa, 'parked');
    },
    async afterReload(qa) {
      const reloaded = await capture(qa, 'reloaded');
      qa.check(
        'ship-persistence',
        saved.anchor &&
          reloaded.anchor &&
          dist(saved.anchor, reloaded.anchor) < 0.01 &&
          nearly(saved.anchor.y, reloaded.anchor.y) &&
          nearly(saved.fuel, reloaded.fuel) &&
          saved.arrivalSeen === reloaded.arrivalSeen &&
          !reloaded.cinematic &&
          JSON.stringify(saved.inventory) === JSON.stringify(reloaded.inventory),
        { saved, reloaded }
      );
      if (fresh)
        qa.check('robot-reloads-within-boarding-range', reloaded.nearby && reloaded.distance < 17, {
          distance: reloaded.distance,
          robot: reloaded.globalRobot,
          anchor: reloaded.anchor,
        });
      if (reloaded.nearby) {
        if (['compact', 'depletion'].includes(variant)) await paid(qa);
        if (variant === 'touch') await button(qa.page, 'Board ship').tap();
        else await board(qa);
        const pilot = await capture(qa, 'reboard');
        qa.check('reboard', pilot.piloting && pilot.flight.fuel === pilot.fuel, pilot);
        if (variant === 'touch') await button(qa.page, 'Exit ship').tap();
        else await exit(qa);
      } else await summon(qa, false);
    },
  };
}

export { paid, read, waitShip, capture, board, exit, support, dist, nearly, button };
