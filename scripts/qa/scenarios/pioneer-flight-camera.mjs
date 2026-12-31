import { sample } from './pioneer-flight-orbit.mjs';

let start;
export default {
  mode: 'fixture',
  touch: true,
  hypothesis:
    'All three orbit camera views remain usable on the retained coast in both phone orientations, without spending propellant or interrupting the orbit.',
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
