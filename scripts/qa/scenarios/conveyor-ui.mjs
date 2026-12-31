import {
  requireContinuation,
  actualEntry,
  nativeReady,
  settlePlayerSave,
  reloadVerifier,
} from './conveyor-common.mjs';
import reading from './conveyor-reading.mjs';
export default function (options = {}) {
  requireContinuation(options);
  return {
    mode: 'fixture',
    touch: options.touch === 'true',
    timeout: 300000,
    hypothesis:
      'The retained completed colony has clear map, close 3D models, inspector and expanded rich machine reading beside tool settings on the final public UI, with unchanged materials and exact reload.',
    async run(qa) {
      await actualEntry(qa, 'actual-entry-before-public-UI');
      await nativeReady(qa);
      const { page, activate: a, aliases: id } = qa,
        panel = page.getByTestId('building-inspector');
      const initial = await qa.state();
      if (await panel.isVisible())
        await a(panel.getByRole('button', { name: 'Close building inspector', exact: true }));
      await qa.walk();
      const beforeMap = await qa.state(),
        map = page.getByRole('button', { name: 'Open orbital atlas', exact: true });
      if (!(await map.isVisible()))
        await a(page.getByRole('button', { name: 'Open navigation', exact: true }));
      await a(map);
      await page.locator('.orbital-map[data-transitioning="false"]').waitFor({ state: 'visible' });
      await qa.checkpoint('ordinary-atlas-open');
      await a(page.getByRole('button', { name: 'Close atlas', exact: true }));
      await page.locator('.orbital-map').waitFor({ state: 'hidden' });
      const afterMap = await qa.state();
      qa.check(
        'map-preserves-all-material-state',
        JSON.stringify(beforeMap.inventory) === JSON.stringify(afterMap.inventory) &&
          JSON.stringify(beforeMap.production) === JSON.stringify(afterMap.production),
        { before: beforeMap.production, after: afterMap.production }
      );
      if (qa.touch) {
        if (options['skip-visuals'] !== 'true')
          await reading({ ...options, visual: 'true', 'visual-only': 'true' }).run(qa);
        if (await panel.isVisible())
          await a(panel.getByRole('button', { name: 'Close building inspector', exact: true }));
        await qa.walk();
        const before = page.viewportSize();
        await page.setViewportSize({ width: 390, height: 844 });
        qa.log('normal-orientation-resize', { before, after: page.viewportSize(), touch: true });
        await reading({ ...options, visual: 'false' }).run(qa);
      } else await reading({ ...options, visual: 'true' }).run(qa);
      await qa.waitFor((s) => /Paused/.test(s.production.units[id.processor].status));
      const final = await qa.state(),
        stocks = (s) =>
          Object.fromEntries(Object.entries(s.production.units).map(([id, u]) => [id, u.stock]));
      qa.check(
        'only-next-unmet-order-no-resources-used',
        JSON.stringify(initial.inventory) === JSON.stringify(final.inventory) &&
          JSON.stringify(initial.production.ore) === JSON.stringify(final.production.ore) &&
          JSON.stringify(initial.production.excavation) ===
            JSON.stringify(final.production.excavation) &&
          JSON.stringify(initial.production.completed) ===
            JSON.stringify(final.production.completed) &&
          JSON.stringify(stocks(initial)) === JSON.stringify(stocks(final)) &&
          final.production.units[id.processor].batches === 1,
        { before: initial.production, after: final.production, pack: final.inventory }
      );
      if (await panel.isVisible())
        await a(panel.getByRole('button', { name: 'Close building inspector', exact: true }));
      await qa.walk();
      await settlePlayerSave(qa);
      await qa.checkpoint('final-on-foot-pending-order');
      qa.note(
        'Final UI-only exact continuation after completed material. One genuine next Wire order is intentionally paused/unfunded; no extra materials, production, mining, pose edits or clock override.'
      );
    },
    afterReload: reloadVerifier({ ...options, 'material-only': 'false' }),
  };
}
