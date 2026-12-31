import {
  actualEntry,
  nativeReady,
  settlePlayerSave,
  reloadVerifier,
  requireContinuation,
} from './conveyor-common.mjs';
import { metric } from './visual-performance-metrics.mjs';
export default (options) => {
  requireContinuation(options);
  return {
    mode: 'fixture',
    touch: options.touch === 'true',
    timeout: 420000,
    hypothesis:
      'Repeated inspector/catalog/map openings plateau after settling, retain control access and preserve completed automation and exact reload; raw RAF gaps flag uncalibrated stalls.',
    async run(qa) {
      const { page, activate: a } = qa,
        panel = page.getByTestId('building-inspector');
      await actualEntry(qa, 'audit-actual-entry');
      await nativeReady(qa);
      if (!qa.touch) await page.setViewportSize({ width: 1280, height: 820 });
      qa.note(
        'Prepared retained colony, no grants/new material. Default quality=low. Other host jobs active; passive RAF is not GPU FPS or calibrated regression. Six seconds minimum after input; 250ms flags; cold=first browser opening, not cleared OS cache. Screenshot/export occurs after each measured interval.'
      );
      for (let n = 0; n < 3; n++) {
        await metric(qa, 'inspector-' + n, () => qa.inspect('processor'));
        await qa.checkpoint('inspector-' + n);
        await a(panel.getByRole('tab', { name: 'Connections', exact: true }));
        await qa.checkpoint('connections-' + n);
        await a(panel.getByRole('button', { name: 'Close building inspector', exact: true }));
        const ui = await qa.world();
        await a(ui.getByTestId('world-flow'));
        await metric(qa, 'flow-' + n);
        await qa.checkpoint('flow-' + n);
        await a(page.getByRole('button', { name: 'Close flow', exact: true }));
        await metric(qa, 'craft-' + n, () => qa.tool('Craft'));
        await qa.checkpoint('craft-before-hover-' + n);
        const card = page.locator('.craft-catalog .recipe-select').last();
        await a(card);
        await qa.checkpoint('craft-edge-' + n);
        const ingredient = page.getByRole('button', { name: /How to make/ }).first();
        if (await ingredient.count()) {
          await a(ingredient);
          await qa.checkpoint('ingredient-' + n);
        } else qa.note('UNTESTED ingredient row: last recipe has none');
        await page.keyboard.press('Escape');
        const closeCraft = page.getByRole('button', { name: 'Close build menu', exact: true });
        if (await closeCraft.isVisible()) await a(closeCraft);
        await qa.walk();
        const map = page.getByRole('button', { name: 'Open orbital atlas', exact: true });
        if (!(await map.isVisible()))
          await a(page.getByRole('button', { name: 'Open navigation', exact: true }));
        await metric(qa, 'map-open-' + n, async () => {
          await a(map);
          await page.locator('.orbital-map[data-transitioning="false"]').waitFor();
        });
        await qa.checkpoint('map-' + n);
        await a(page.getByRole('button', { name: 'Close atlas', exact: true }));
        await page.locator('.orbital-map').waitFor({ state: 'hidden' });
        await metric(qa, 'ground-return-' + n);
      }
      await qa.inspect('processor');
      const pause = panel.getByRole('button', { name: 'Pause building', exact: true });
      if (await pause.isVisible()) await a(pause);
      await a(panel.getByRole('button', { name: 'Close building inspector', exact: true }));
      await qa.walk();
      await settlePlayerSave(qa);
      qa.check(
        'paused-completed-automation-retained',
        /Paused/.test((await qa.state()).production.units[qa.aliases.processor].status),
        {}
      );
    },
    afterReload: reloadVerifier({ ...options, 'material-only': 'true' }),
  };
};
