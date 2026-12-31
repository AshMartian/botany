import lifecycle from './visual-performance-lifecycle.mjs';
import { metric } from './visual-performance-metrics.mjs';
import { settlePlayerSave } from './conveyor-common.mjs';
export default (options) => {
  const base = lifecycle({ ...options, touch: 'true' }),
    run = base.run;
  base.timeout = 480000;
  base.run = async (qa) => {
    qa.page.on('response', (response) => {
      if (response.status() >= 400)
        qa.log('network-response-error', { status: response.status(), url: response.url() });
    });
    const checkpoint = qa.checkpoint;
    qa.checkpoint = async (label) => {
      if (/^map-/.test(label)) {
        const box = await qa.page.locator('.orbital-map .planet-canvas').boundingBox();
        if (box) {
          await qa.drag(box.x + box.width * 0.3, box.y + box.height * 0.5, 100, 35);
          await qa.page.waitForTimeout(1200);
        }
        qa.log(
          'map-overview-state',
          await qa.page.evaluate(() => {
            let C = scene.getEngine().constructor;
            while (C && !C.Instances) C = Object.getPrototypeOf(C);
            return (C?.Instances ?? []).flatMap((e) =>
              (e.scenes ?? []).flatMap((s) =>
                s.meshes
                  .filter((m) => m.metadata?.overviewState || /globe/i.test(m.name))
                  .map((m) => ({
                    name: m.name,
                    state: m.metadata?.overviewState,
                    ready: m.isReady(),
                  }))
              )
            );
          })
        );
      }

      qa.log('action-bounds', {
        label,
        viewport: qa.page.viewportSize(),
        items: await qa.page.evaluate(() =>
          [...document.querySelectorAll('button,input,[role=combobox]')]
            .filter((e) => {
              const r = e.getBoundingClientRect();
              return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden';
            })
            .map((e) => {
              const r = e.getBoundingClientRect();
              return {
                name: e.getAttribute('aria-label') || e.textContent.trim().slice(0, 50),
                w: r.width,
                h: r.height,
                inside: r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
                hit: e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)),
                disabled: !!e.disabled,
              };
            })
        ),
      });
      return checkpoint(label);
    };
    await qa.walk();
    await qa.checkpoint('initial-touch-HUD');
    await run(qa);
    for (const size of [
      { width: 390, height: 844 },
      { width: 320, height: 568 },
    ]) {
      await qa.page.setViewportSize(size);
      await qa.walk();
      await metric(qa, 'responsive-HUD-' + size.width);
      await qa.checkpoint('responsive-HUD-' + size.width);
      await qa.world();
      await qa.checkpoint('responsive-world-' + size.width);
      await qa.walk();
    }
    qa.note(
      'Worker-rich stats remain unverified after bounded desktop approach failure; no redundant aim replay.'
    );
    await settlePlayerSave(qa);
  };
  return base;
};
