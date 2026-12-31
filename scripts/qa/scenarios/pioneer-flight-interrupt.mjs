import { sample, until, close } from './pioneer-flight-orbit.mjs';

let start;
async function interrupt(qa, kind) {
  const { page, check } = qa;
  const stick = page.locator('.flight-attitude-stick');
  await stick.waitFor();
  const rect = await stick.boundingBox();
  const session = await page.context().newCDPSession(page);
  // Playwright forces background tabs to stay focused. Restore ordinary browser
  // focus handling before performing a real tab switch.
  if (kind === 'blur') await session.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  const point = { id: 1, x: rect.x + rect.width * 0.8, y: rect.y + rect.height * 0.2 };
  const press = (type, touchPoints) =>
    session.send('Input.dispatchTouchEvent', { type, touchPoints });
  const rates = (p) => Math.hypot(p.f.angularVelocity.x, p.f.angularVelocity.y);
  let before,
    neutral,
    focused = true;
  try {
    await press('touchStart', [point]);
    before = await until(qa, 'held-' + kind, (p) => rates(p) > 0.11, 4500, 85);
    if (kind === 'map') {
      await page.keyboard.press('KeyM');
      await page.locator('.flight-plan').waitFor({ timeout: 7000 });
    } else {
      const other = await page.context().newPage();
      try {
        await other.bringToFront();
        focused = await page.evaluate(() => document.hasFocus());
        qa.log('focus-check', { focused });
        await other.waitForTimeout(350);
        await page.bringToFront();
      } finally {
        await other.close();
      }
    }
    neutral = await until(qa, 'neutral-' + kind, (p) => rates(p) < 0.02, 5200, 140);
    await sample(qa, kind + '-reset');
  } finally {
    await press('touchEnd', []).catch(() => {});
    await session.detach();
  }
  if (kind === 'map') await close(qa);
  check(
    kind + '-input-reset',
    (kind === 'map' || !focused) && rates(neutral) < 0.02 && neutral.fuel === start.fuel,
    { before, neutral, focused }
  );
}
export default {
  mode: 'fixture',
  touch: true,
  hypothesis:
    'Opening M and moving browser focus away while a native finger remains down both return the joystick to neutral with no propellant use.',
  async run(qa) {
    qa.note(
      'Continued orbital checkpoint. Native touchscreen with keyboard M and browser focus change. Playwright forced focus disabled for native blur. The second page is blank in the same isolated context.'
    );
    start = await sample(qa, 'restored');
    qa.check(
      'retained-orbit',
      qa.resumed && start.piloting && start.pe > 6000 && start.f.throttle === 0,
      start
    );
    await interrupt(qa, 'map');
    await interrupt(qa, 'blur');
  },
  async afterReload(qa) {
    const p = await sample(qa, 'after-reset');
    qa.check(
      'persistent-coast',
      p.mode === 'manual' && Math.abs(p.fuel - start.fuel) < 0.00001 && p.pe > 6000,
      p
    );
  },
};
