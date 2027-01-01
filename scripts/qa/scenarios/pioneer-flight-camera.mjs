import { sample, until } from './pioneer-flight-orbit.mjs';

let start;
export default {
  mode: 'fixture',
  touch: true,
  hypothesis:
    'All three orbit camera views remain usable on the retained coast in both phone orientations, without spending propellant or interrupting the orbit. Chase must stay on the same side when signed pitch crosses zero.',
  async run(qa) {
    const { page, activate, check } = qa;
    const button = page.getByRole('button', { name: /^Camera, View:/ });
    start = await sample(qa, 'retained');
    check('retained-orbit', qa.resumed && start.pe > 6000 && start.f.throttle === 0, start);
    for (const orientation of ['landscape', 'portrait']) {
      if (orientation === 'portrait') await page.setViewportSize({ width: 390, height: 844 });
      const views = [];
      for (let i = 0; i < 3; i++) {
        await page.waitForTimeout(1100);
        const label = await button.getAttribute('aria-label');
        views.push(label);
        const p = await sample(qa, orientation + '-' + i);
        check(
          orientation + '-coast-' + i,
          p.piloting && p.pe > 6000 && p.f.throttle === 0 && Math.abs(p.fuel - start.fuel) < 1e-6,
          { label, p }
        );
        await activate(button);
      }
      check(
        orientation + '-camera-cycle',
        new Set(views).size === 3 && (await button.getAttribute('aria-label')) === views[0],
        views
      );
    }
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(700);
    const box = await page.locator('.flight-attitude-stick').boundingBox();
    const session = await page.context().newCDPSession(page);
    const contact = (dy) => ({
      id: 1,
      x: box.x + box.width / 2,
      y: box.y + box.height * (0.5 + dy),
    });
    const send = (type, touchPoints) =>
      session.send('Input.dispatchTouchEvent', { type, touchPoints });
    const record = await page.evaluateHandle(() => {
      const frames = [];
      const s = window.__colonyStores().get('personal-starship');
      const hull = window.scene.getTransformNodeByName('pioneer-shuttle');
      let id;
      function frame() {
        const eye = window.scene.activeCamera.globalPosition,
          p = hull.position;
        frames.push({
          mode: s.cameraMode,
          pitch: s.flight.pitch,
          yaw: s.flight.yaw,
          seconds: s.flightElapsedSeconds,
          offset: [eye.x - p.x, eye.y - p.y, eye.z - p.z],
        });
        id = requestAnimationFrame(frame);
      }
      frame();
      return () => {
        cancelAnimationFrame(id);
        return frames;
      };
    });
    let frames;
    try {
      await send('touchStart', [contact(0)]);
      await send('touchMove', [contact(0.41)]);
      await until(qa, 'pitch-towards-zero', (p) => p.f.pitch < 0.055, 5200, 25);
    } finally {
      await send('touchEnd', []);
      await session.detach();
      await page.waitForTimeout(1400);
      frames = await record.evaluate((fn) => fn());
      await record.dispose();
      qa.log('chase-frames', { frames });
    }
    const neutral = await sample(qa, 'crossed-zero');
    const index = frames.findIndex((f, i) => i && f.pitch <= 0 && frames[i - 1].pitch > 0);
    const jumps = frames
      .slice(1)
      .map((f, i) => Math.hypot(...f.offset.map((n, j) => n - frames[i].offset[j])));
    check(
      'no-chase-flip',
      index > 0 && frames.every((f) => f.mode === 'Chase') && Math.max(...jumps) < 5,
      {
        index,
        nearZero: frames.slice(index - 2, index + 3),
        maxJump: Math.max(...jumps),
        zeroJump: jumps[index - 1],
      }
    );
    check(
      'neutral-stick',
      neutral.f.pitch < 0 &&
        Math.abs(neutral.f.angularVelocity.x) < 0.02 &&
        Math.abs(neutral.fuel - start.fuel) < 1e-6 &&
        neutral.pe > 6000,
      neutral
    );
  },
  async afterReload(qa) {
    const p = await sample(qa, 'restored');
    qa.check(
      'persisted',
      p.pe > 6000 && p.piloting && Math.abs(start.fuel - p.fuel) < 1e-6 && p.f.throttle === 0,
      p
    );
  },
};
