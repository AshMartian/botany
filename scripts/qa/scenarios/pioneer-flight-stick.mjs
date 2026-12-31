import { embark } from './pioneer-flight-range.mjs';
import { observe, sample, until, plan, close, byName } from './pioneer-flight-orbit.mjs';

async function layout(qa, name) {
  const { page, check } = qa;
  const controls = await page.evaluate(() => {
    const names = [
      '.flight-attitude-stick',
      '[aria-label="Roll left"]',
      '[aria-label="Roll right"]',
      '#pioneer-throttle',
      '.cut-controls button:last-child',
      '.cut-controls button:first-child',
    ];
    return names.map((sel) => {
      const el = document.querySelector(sel);
      if (!el) return { sel };
      const { x, y, width, height } = el.getBoundingClientRect();
      const cx = x + width / 2,
        cy = y + height / 2;
      return {
        sel,
        x: cx,
        y: cy,
        width,
        height,
        onScreen: x >= 0 && y >= 0 && x + width <= innerWidth && y + height <= innerHeight,
        hit: el.contains(document.elementFromPoint(cx, cy)),
      };
    });
  });
  await sample(qa, name);
  const center = page.viewportSize().width / 2;
  check(
    name + '-targeting',
    controls.every((c) => c.hit && c.onScreen) &&
      controls[0].x < center &&
      controls.slice(1).every((c) => c.x > center),
    controls
  );
  return controls;
}

// Two simultaneous native contacts, then both lifted. No input state writes.
async function dual(qa, controls, sign) {
  const { page } = qa;
  const stick = controls[0],
    roll = controls[sign === 1 ? 2 : 1];
  const session = await page.context().newCDPSession(page);
  const at = (fraction) => ({
    id: 1,
    x: stick.x + stick.width * 0.32 * fraction * sign,
    y: stick.y - stick.height * 0.32 * fraction * sign,
  });
  const second = { id: 2, x: roll.x, y: roll.y };
  const send = (type, touchPoints) =>
    session.send('Input.dispatchTouchEvent', { type, touchPoints });
  let moving;
  try {
    await send('touchStart', [at(0)]);
    await send('touchStart', [at(0), second]);
    for (const f of [0.3, 0.6, 1]) {
      await send('touchMove', [at(f), second]);
      await page.waitForTimeout(40);
    }
    await page.waitForTimeout(280);
    moving = await observe(page);
    await page.screenshot({ path: qa.out + '/held-' + (sign === 1 ? 'right' : 'left') + '.png' });
  } finally {
    await send(sign === 1 ? 'touchEnd' : 'touchCancel', []);
    await session.detach();
  }
  const released = await until(
    qa,
    'released-' + (sign === 1 ? 'right' : 'left'),
    (p) => Object.values(p.f.angularVelocity).every((n) => Math.abs(n) < 0.02),
    3200,
    90
  );
  const info = { sign, moving, released };
  qa.log('dual-input', info);
  qa.check(
    'coupled-' + (sign === 1 ? 'right' : 'left'),
    Object.values(moving.f.angularVelocity).every((rate) => sign * rate > 0.04) &&
      Math.abs(released.fuel - moving.fuel) < 0.00001,
    info
  );
}
async function launch(qa, controls) {
  const { page } = qa;
  const session = await page.context().newCDPSession(page);
  const center = { id: 1, x: controls[0].x, y: controls[0].y };
  const throttle = { id: 2, x: controls[3].x + controls[3].width * 0.33, y: controls[3].y };
  const send = (type, touchPoints) =>
    session.send('Input.dispatchTouchEvent', { type, touchPoints });
  try {
    await send('touchStart', [center]);
    await send('touchStart', [center, throttle]);
    await send('touchMove', [center, { ...throttle, x: throttle.x + 6 }]);
    await page.waitForTimeout(380);
    const p = await observe(page);
    qa.log('simultaneous-throttle', { p });
    await page.screenshot({ path: qa.out + '/held-throttle.png' });
  } finally {
    await send('touchEnd', []);
    await session.detach();
  }
  const current = await observe(page);
  qa.check('simultaneous-throttle', current.f.throttle > 0.4 && current.f.throttle < 1, current);
}
let end;
export default {
  mode: 'fixture',
  touch: true,
  startingFuel: 0.3,
  location: { latitude: 16.875, longitude: -106.875 },
  timeout: 240000,
  hypothesis:
    'Two native touches on the left navball stick and right roll buttons drive three axes together during a manual coast, release cleanly and allow guided landing. Rotation preserves target reachability and reload keeps fuel.',
  async run(qa) {
    const { page, activate, check } = qa;
    qa.note(
      'Emulated touchscreen, one parked ship at 30% with no other assistance. Movement, camera and vehicle use normal touches only.'
    );
    await embark(qa);
    await layout(qa, 'landscape');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(850);
    await layout(qa, 'portrait');
    await plan(qa, 'portrait-plan');
    await close(qa);
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(850);
    const controls = await layout(qa, 'rotated-back');
    await launch(qa, controls);
    await until(qa, 'rise', (s) => s.altitude > 19 && !s.landed, 11000, 50);
    await activate(byName(page, 'Cut'));
    const coast = await sample(qa, 'cut');
    check('powered-hop', coast.fuel < 0.3 && coast.f.throttle === 0, coast);
    await dual(qa, controls, 1);
    await sample(qa, 'coast-right');
    await dual(qa, controls, -1);
    await sample(qa, 'coast-left');
    await activate(byName(page, 'Autoland'));
    const automatic = await until(qa, 'guidance', (s) => s.mode === 'autopilot' || s.error, 5000);
    await sample(qa, 'guided');
    check(
      'automatic',
      automatic.mode === 'autopilot' && !(await page.locator('.flight-attitude-stick').isVisible()),
      automatic
    );
    await activate(byName(page, 'Autopilot on'));
    await activate(byName(page, 'Cut'));
    const manual = await sample(qa, 'takeover');
    check(
      'restored-stick',
      manual.mode === 'manual' && (await page.locator('.flight-attitude-stick').isVisible()),
      manual
    );
    await activate(byName(page, 'Autoland'));
    await until(qa, 'contact', (s) => s.landed, 145000, 100);
    await page.waitForTimeout(1500);
    end = await sample(qa, 'parked');
    await plan(qa, 'parked-plan');
    await close(qa);
    check('reserve', end.landed && end.fuel < coast.fuel && end.fuel >= 0.1, end);
  },
  async afterReload(qa) {
    const p = await sample(qa, 'restored');
    qa.check(
      'reload',
      p.landed &&
        !p.piloting &&
        Math.abs(p.fuel - end.fuel) < 0.00001 &&
        Math.hypot(p.anchor.x - end.anchor.x, p.anchor.z - end.anchor.z) < 0.01,
      { p, end }
    );
  },
};
