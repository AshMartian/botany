import { capture, support, dist, button } from './pioneer-mission.mjs';

// Read-only local positions. The native foot collision pivot sits 94 cm above the boot.
function pose(page) {
  return page.evaluate(() => {
    const scene = window.scene,
      ship = scene.getTransformNodeByName('pioneer-shuttle');
    const stores = window.__colonyStores();
    const players = stores.get('player');
    const s = stores.get('personal-starship');
    const mesh = (prefix) => scene.getMeshById(prefix + '_' + players.selfPlayerId);
    const foot = mesh('playerFoot'),
      body = mesh('characterBody');
    return {
      time: performance.now(),
      dx: foot.position.x - ship.position.x,
      dz: foot.position.z - ship.position.z,
      sole: foot.position.y - ship.position.y - 0.94,
      yaw: foot.rotation.y,
      pitch: mesh('playerHead').rotation.x,
      body: body.rotation.y,
      ramp: scene.getMeshByName('pioneer-ground-ramp')?.isEnabled(),
      visible: mesh('characterRoot').isEnabled(),
      scale: window.average || 1,
      boarding: s.boarding,
      disembarking: s.disembarking,
      busy: s.busy,
      pilot: s.piloting,
      fuel: s.fuel,
      error: s.error,
      actions: players.interactions.map(({ key, text, targetId, disabled, detail }) => ({
        key,
        text,
        targetId,
        disabled,
        detail,
      })),
    };
  });
}
async function finger(page) {
  const session = await page.context().newCDPSession(page);
  return async (type, point) => {
    try {
      await session.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: point ? [{ id: 1, ...point }] : [],
      });
    } finally {
      if (!point) await session.detach();
    }
  };
}

// Use a continuous drag so tiny corrective movements don't become taps.
async function face(qa, goal, pitch = 0) {
  const { page, touch } = qa;
  const path = [];
  for (let attempt = 0; attempt < 5; attempt++) {
    const before = await pose(page);
    if (Math.cos(goal - before.yaw) > Math.cos(0.009) && Math.abs(pitch - before.pitch) < 0.02)
      return;
    const start = await page.evaluate((t) => {
      for (const fx of [0.48, 0.39, 0.53, 0.6])
        for (const fy of [0.48, 0.57, 0.4]) {
          const x = Math.round(innerWidth * fx),
            y = Math.round(innerHeight * fy);
          const el = document.elementFromPoint(x, y);
          if (t ? el?.closest('#controller_look') : el?.id === 'canvas') return { x, y };
        }
    }, touch);
    if (!start) throw Error('No free look area');
    const f = touch ? await finger(page) : null;
    let { x, y } = start;
    if (f) await f('touchStart', start);
    else {
      await page.mouse.move(x, y);
      await page.mouse.down({ button: 'right' });
    }
    try {
      for (let n = 0; n < 17; n++) {
        const p = await pose(page),
          yaw = Math.atan2(Math.sin(goal - p.yaw), Math.cos(goal - p.yaw)),
          tilt = pitch - p.pitch;
        path.push({ yaw, tilt, scale: p.scale });
        if (n && Math.abs(yaw) < 0.009 && Math.abs(tilt) < 0.02) return;
        const delta = (v) => Math.round(Math.min(160, Math.max(-160, v / (p.scale * 0.004))));
        x += n ? delta(yaw) : 12;
        y += n ? delta(tilt) : 0;
        if (
          x < 8 ||
          y < 8 ||
          x > page.viewportSize().width - 8 ||
          y > page.viewportSize().height - 8
        )
          break;
        if (f) await f('touchMove', { x, y });
        else await page.mouse.move(x, y);
        await page.waitForTimeout(120);
      }
    } finally {
      if (f) await f('touchEnd');
      else await page.mouse.up({ button: 'right' });
      qa.log('look', { goal, pitch, path: [...path] });
    }
  }
  throw Error('Look adjustment did not converge');
}

async function move(qa, key, ms) {
  const { page } = qa;
  if (!qa.touch) return qa.holdKey('Key' + key, ms);
  const box = await page.locator('#controller_box_move').boundingBox();
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  const [dx, dy] = { W: [0, -32], S: [0, 32], A: [-32, 0], D: [32, 0] }[key];
  const send = await finger(page);
  qa.log('joystick', { x, y, dx, dy, ms });
  try {
    await send('touchStart', { x, y });
    await send('touchMove', { x: x + dx, y: y + dy });
    await page.waitForTimeout(ms);
  } finally {
    await send('touchEnd');
  }
}

async function approach(qa, axis, target, tol = 0.17) {
  const frames = [];
  for (let n = 0; n < 30; n++) {
    const p = await pose(qa.page);
    frames.push(p);
    const d = target - p[axis];
    if (Math.abs(d) < tol || p.boarding || p.pilot) break;
    const positive = Math.cos(p.yaw) * d > 0;
    const key = axis === 'dx' ? (positive ? 'D' : 'A') : positive ? 'W' : 'S';
    await move(qa, key, Math.round(Math.min(800, 85 + Math.abs(d) * 236)));
    await qa.page.waitForTimeout(150);
  }
  qa.log('approach', { axis, target, frames });
  qa.check(
    'walk-' + axis + '-' + target,
    Math.abs(target - frames.at(-1)[axis]) < tol,
    frames.at(-1)
  );
  return frames.at(-1);
}

async function observe(qa, phase, done) {
  const frames = [];
  const { page } = qa;
  let shot = false;
  const end = Date.now() + 20000;
  do {
    const p = await pose(page);
    frames.push(p);
    if (done(p)) break;
    if (!shot && p.visible && p.dz > 1.9 && p.dz < 4.2) {
      shot = true;
      await qa.checkpoint(phase + '-stairs');
    }
    await page.waitForTimeout(65);
  } while (Date.now() < end);
  qa.log(phase, { frames });
  return frames;
}

async function disembark(qa) {
  const { page, check } = qa;
  await page.locator('.flight-hud').waitFor({ timeout: 10000 });
  const pilot = await capture(qa, 'cockpit');
  check(
    'landed-pilot',
    pilot.piloting && pilot.landed && !pilot.robotVisible && pilot.fuel === 0.3,
    pilot
  );
  await qa.activate(button(page, 'Exit ship'));
  const frames = await observe(
    qa,
    'exit',
    (p) => !p.pilot && !p.disembarking && !p.busy && p.visible && p.dz > 7
  );
  const down = frames.filter((p) => p.visible && p.dz > 1.4 && p.dz < 5);
  await page.waitForTimeout(1300);
  const clear = await pose(page);
  await qa.checkpoint('ground-after-exit');
  check(
    'visible-descent',
    down.length >= 3 &&
      down[0].sole > down.at(-1).sole + 0.45 &&
      down.at(-1).dz > down[0].dz + 1 &&
      down.every((p) => Math.cos(p.body) > 0.95) &&
      frames.some((p) => p.visible && p.dz > 5 && p.dz < 6.8 && p.ramp),
    down
  );
  check(
    'no-reentry',
    clear.dz > 7 && clear.visible && !clear.pilot && !clear.boarding && clear.fuel === 0.3,
    clear
  );
}

async function climb(qa) {
  const { page, check } = qa;
  const upper = await approach(qa, 'dz', 2.45, 0.25);
  await qa.checkpoint('upper-stairs');
  check(
    'stair-supported',
    upper.visible &&
      Math.abs(upper.dx) < 0.45 &&
      upper.sole > 1.15 &&
      !upper.pilot &&
      !upper.boarding,
    upper
  );
  // Only forward input. No action button, jump, or pilot shortcut.
  await move(qa, 'W', 475);
  const ascent = await observe(qa, 'enter', (p) => p.pilot || (!p.busy && !p.boarding));
  if (!ascent.at(-1).pilot) {
    await move(qa, 'W', 250);
    ascent.push(...(await observe(qa, 'enter-again', (p) => p.pilot || (!p.busy && !p.boarding))));
  }
  const last = ascent.at(-1);
  check('hatch-auto-board', last.pilot && last.fuel === 0.3 && !last.visible, ascent);
  await disembark(qa);
}

async function sideTarget(qa, side) {
  const { page, check } = qa;
  const card = page.getByTestId('machine-glance');
  const look = Math.atan2(-side.dx, -side.dz);
  let p;
  for (const offset of [0, 0.12, -0.12, 0.22, -0.22]) {
    await face(qa, look + offset);
    await page.waitForTimeout(480);
    p = await pose(page);
    qa.log('side-aim', { p });
    if (p.actions.some((a) => a.text === 'Board shuttle')) break;
  }
  const disabled = qa.touch
    ? page.locator('.crosshair-tooltip').getByRole('button', { name: 'Board shuttle' })
    : card.locator('.glance-action[aria-disabled=true]').filter({ hasText: 'Board shuttle' });
  const sideText = await page.locator('body').innerText();
  await qa.checkpoint('side-target');
  check(
    'disabled-off-axis',
    p.actions.some((a) => a.text === 'Board shuttle' && a.disabled) &&
      (await disabled.isVisible()) &&
      (!qa.touch || (await disabled.isDisabled())) &&
      /Approach front stairs/.test(sideText) &&
      /1 Methane\s*·\s*4 Oxygen/.test(sideText),
    { p, sideText }
  );
  if (!qa.touch) await page.keyboard.press('KeyF');
  await page.waitForTimeout(320);
  const still = await pose(page);
  check('no-side-entry', still.visible && !still.pilot && !still.boarding, still);
  await qa.activate(card.getByRole('button', { name: 'Show details' }), { timeout: 4000 });
  const detail = card.getByRole('region', { name: 'Target details' });
  await detail.waitFor({ timeout: 3000 });
  await qa.checkpoint('side-details');
  check('details-open', !!(await detail.innerText()).trim(), await detail.innerText());
  await qa.activate(card.getByRole('button', { name: 'Hide details' }), { timeout: 4000 });
  await detail.waitFor({ state: 'hidden', timeout: 3000 });
  await qa.walk();
  await face(qa, 0);
}

async function target(qa) {
  const { page } = qa;
  let p;
  for (const pitch of [0, -0.11, 0.12, -0.24, 0.24]) {
    await face(qa, Math.PI, pitch);
    await page.waitForTimeout(500);
    p = await pose(page);
    qa.log('aim', { p });
    if (p.actions.some((a) => a.key === 'F' && a.text === 'Board shuttle')) break;
  }
  const text = await page.locator('body').innerText();
  qa.log('target-text', { text });
  await qa.checkpoint('target');
  qa.check(
    'common-actions',
    p.actions.some((a) => a.key === 'F' && a.text === 'Board shuttle' && !a.disabled) &&
      p.actions.some((a) => a.key === 'E' && a.text.includes('Refuel')) &&
      /Pioneer/i.test(text) &&
      /1 Methane\s*·\s*4 Oxygen/.test(text) &&
      !(await button(page, 'Board ship').isVisible()),
    p
  );
}
async function command(qa, key) {
  if (qa.touch) {
    const control = qa.page
      .locator('.crosshair-tooltip')
      .getByRole('button', { name: key === 'F' ? 'Board shuttle' : /^Refuel/ });
    await control.tap({ timeout: 4500 });
  } else await qa.page.keyboard.press('Key' + key);
}
export default function scenario({ variant } = {}) {
  if (variant === 'paid') return paidHolds();
  const slope = variant === 'slope';
  let saved;
  return {
    mode: 'fixture',
    touch: slope,
    timeout: 300000,
    hypothesis:
      'Only a centred ascent through the supported hatch auto-boards. Leaving traverses the stairs visibly, restores walking without reentry, and preserves landing and fuel across reload. Target actions still permit explicit boarding after unfunded refuelling fails.',
    location: slope
      ? { latitude: 90 - 3875.3407065674764 / 51.2, longitude: 5408.667915824844 / 51.2 - 180 }
      : { latitude: 16.875, longitude: -106.875 },
    layout: [],
    inventory: {},
    async run(qa) {
      const { page, check } = qa;
      qa.note(
        'Starting location only. No goods, buildings, simulations or time overrides. One landed shuttle with fixed yaw. Compare side, middle stair and hatch.'
      );
      const initial = await capture(qa, 'start');
      support(qa, initial, 'clear-footprint');
      check(
        'starting-reserve',
        initial.fuel === 0.3 && !initial.inventory.methane && !initial.inventory.oxygen,
        initial
      );
      for (const view of ['overview', 'orbit', 'ground']) {
        await qa.view(view);
        await page.waitForTimeout(550);
        await qa.checkpoint(view);
      }
      await face(qa, 0);
      const side = await approach(qa, 'dx', slope ? 3 : -3, 0.4);
      await qa.checkpoint('off-axis');
      check(
        'off-axis-ground',
        !side.pilot && !side.boarding && side.sole < 0.45 && Math.abs(side.dx) > 2.4,
        side
      );
      await sideTarget(qa, side);
      await approach(qa, 'dz', 8.8, 0.3);
      await approach(qa, 'dx', 0);
      await face(qa, Math.PI);
      const partial = await approach(qa, 'dz', 3.45, 0.28);
      await qa.checkpoint('partial');
      const retreat = await approach(qa, 'dz', 7.8, 0.3);
      check(
        'back-out',
        partial.sole > 0.45 &&
          !partial.boarding &&
          !retreat.pilot &&
          retreat.visible &&
          retreat.dz > 7.4,
        { partial, retreat }
      );
      await climb(qa);
      saved = await capture(qa, 'saved');
    },
    async afterReload(qa) {
      const { page, check } = qa;
      await qa.walk();
      await page.waitForTimeout(800);
      const s = await capture(qa, 'restored');
      check(
        'restore',
        s.robotVisible &&
          !s.piloting &&
          dist(saved.globalRobot, s.globalRobot) < 0.18 &&
          dist(saved.anchor, s.anchor) < 0.001 &&
          s.fuel === saved.fuel,
        { before: saved, after: s }
      );
      await face(qa, 0);
      await page.waitForTimeout(420);
      const away = await pose(page);
      check(
        'no-action-when-facing-away',
        !away.actions.some((a) => /Board shuttle|Refuel/.test(a.text)),
        away
      );
      await face(qa, Math.PI);
      await approach(qa, 'dz', 5, 0.25);
      await target(qa);
      await command(qa, 'E');
      await page.waitForTimeout(700);
      const reject = await capture(qa, 'missing-fuel');
      check(
        'missing-methane',
        reject.fuel === 0.3 && !reject.piloting && /methane/i.test(reject.error),
        reject
      );
      await command(qa, 'F');
      const stop = button(page, 'Cancel boarding');
      await stop.waitFor({ timeout: 3500 });
      const started = await pose(page);
      if (qa.touch) await stop.tap({ timeout: 2000 });
      else await page.keyboard.press('Escape');
      await page.waitForTimeout(1300);
      const cancelled = await pose(page);
      await qa.checkpoint('cancelled');
      check(
        'cancel-before-pilot',
        started.boarding &&
          !started.pilot &&
          !cancelled.pilot &&
          !cancelled.boarding &&
          !cancelled.busy &&
          cancelled.visible &&
          cancelled.fuel === 0.3,
        { started, cancelled }
      );
      await face(qa, Math.PI);
      const awayAgain = await approach(qa, 'dz', 6.1, 0.25);
      check('cancel-retreat', awayAgain.dz > cancelled.dz + 0.35 && !awayAgain.boarding, awayAgain);
      await climb(qa);
      await qa.walk();
      await face(qa, Math.PI);
      await approach(qa, 'dz', 5, 0.3);
      await target(qa);
      await command(qa, 'F');
      const explicit = await observe(qa, 'explicit', (p) => p.pilot);
      check(
        'explicit-boarding',
        explicit.some((p) => p.visible && p.dz < 4 && p.sole > 0.35) && explicit.at(-1).pilot,
        explicit
      );
      await disembark(qa);
      const again = await approach(qa, 'dz', 10.5, 0.3);
      check(
        'regained-walking',
        again.dz > 10 && again.visible && !again.pilot && again.fuel === 0.3,
        again
      );
      await qa.checkpoint('walking');
    },
  };
}

function paidHolds() {
  const stock = (s, batches) =>
    s.fuel === (3 + batches) / 10 &&
    s.inventory.methane === 4 - batches &&
    s.inventory.oxygen === 16 - batches * 4 &&
    s.refuelPending === null &&
    !s.busy &&
    !s.piloting;
  return {
    mode: 'fixture',
    touch: true,
    timeout: 180000,
    hypothesis:
      'One continuous 2.5 s E hold and one 2.5 s Refuel touch each buy exactly one batch despite multiple cooldowns. Release does not buy another batch. Reload retains 50% fuel, 2 methane, 8 oxygen and no pending receipt.',
    location: { latitude: 16.875, longitude: -106.875 },
    inventory: { methane: 4, oxygen: 16 },
    layout: [],
    async run(qa) {
      const { page, check } = qa;
      qa.note(
        'Location and four fuel batches granted before play. Native touch joystick and camera drag, keyboard E in the touch context, then a touch hold. No sourcing or progression claim.'
      );
      const start = await capture(qa, 'stock');
      check('four-batches', stock(start, 0), start);
      support(qa, start, 'clear-footprint');
      await qa.walk();
      await approach(qa, 'dz', 8.8, 0.3);
      await approach(qa, 'dx', 0);
      await face(qa, Math.PI);
      await approach(qa, 'dz', 5, 0.25);
      await target(qa);
      for (const [name, count] of [
        ['keyboard', 1],
        ['touch', 2],
      ]) {
        const send = name === 'touch' ? await finger(page) : null;
        const box = await page
          .locator('.crosshair-tooltip')
          .getByRole('button', { name: /^Refuel/ })
          .boundingBox();
        const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        const start = Date.now();
        const samples = [];
        try {
          if (send) await send('touchStart', point);
          else await page.keyboard.down('KeyE');
          for (const t of [120, 650, 1220, 1810, 2300]) {
            await page.waitForTimeout(Math.max(0, start + t - Date.now()));
            const p = await pose(page);
            samples.push({ elapsed: Date.now() - start, ...p });
            if (t === 1220) await qa.checkpoint(name + '-held');
          }
          await page.waitForTimeout(Math.max(0, start + 2500 - Date.now()));
        } finally {
          if (send) await send('touchEnd');
          else await page.keyboard.up('KeyE');
        }
        qa.log('held-refuel', { name, point, duration: Date.now() - start, samples });
        await page.waitForTimeout(1200);
        const after = await capture(qa, name + '-released');
        check(name + '-single-batch', stock(after, count), after);
      }
    },
    async afterReload(qa) {
      await qa.walk();
      const after = await capture(qa, 'verified-stock');
      qa.check('two-batches-persist', stock(after, 2), after);
      const before = await pose(qa.page);
      await move(qa, Math.cos(before.yaw) > 0 ? 'W' : 'S', 650);
      await qa.page.waitForTimeout(300);
      const walked = await pose(qa.page);
      qa.check(
        'walk-after-payment',
        walked.visible && !walked.pilot && walked.dz > before.dz + 0.25,
        { before, walked }
      );
      await qa.checkpoint('walking');
    },
  };
}

export { approach, face, command, target, move };
