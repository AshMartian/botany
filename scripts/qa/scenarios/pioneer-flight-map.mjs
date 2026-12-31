import { sample, plan, close, choose, byName } from './pioneer-flight-orbit.mjs';
export default function scenario({ variant } = {}) {
  let start;
  return {
    mode: 'fixture',
    touch: variant === 'touch',
    hypothesis:
      'The retained orbit opens with both apsides and the entire flight line visible. Dragging and using Fit trajectory recentres the orbit and neither planning nor repeated viewport changes spends fuel.',
    async run(qa) {
      const { check, page, activate } = qa;
      start = await sample(qa, 'resumed');
      check('coasting', qa.resumed && start.pe > 6000 && start.f.throttle === 0, start);
      for (const name of qa.touch ? ['landscape', 'portrait'] : ['desktop']) {
        if (name === 'portrait') {
          await page.setViewportSize({ width: 390, height: 844 });
          await page.waitForTimeout(800);
          await sample(qa, 'portrait-hud');
        }
        const p = await plan(qa, name + '-auto-fit');
        const canvas = page.locator('.planet-canvas.is-active:visible');
        const r = await canvas.boundingBox();
        await qa.drag(r.x + r.width * 0.3, r.y + r.height * 0.55, r.width * 0.37, 0);
        await page.waitForTimeout(1100);
        await sample(qa, name + '-dragged');
        await activate(byName(page, 'Fit trajectory'));
        await page.waitForTimeout(1200);
        await sample(qa, name + '-fitted');
        await choose(qa, /Deorbit/);
        await page.waitForTimeout(1300);
        const preview = await sample(qa, name + '-preview');
        check(
          name + '-preview-only',
          Math.abs(preview.fuel - start.fuel) < 1e-6 && preview.mode === 'manual' && p.pe > 6000,
          preview
        );
        await close(qa);
      }
    },
    async afterReload(qa) {
      const p = await sample(qa, 'verified');
      qa.check(
        'persisted',
        p.pe > 6000 && Math.abs(start.fuel - p.fuel) < 1e-6 && p.f.throttle === 0,
        p
      );
    },
  };
}
