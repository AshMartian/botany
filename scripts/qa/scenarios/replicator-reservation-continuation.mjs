import { factoryUi } from './shared-factory-ui.mjs';

const count = (s, item) =>
  s.inventory.filter((i) => i.id === item).reduce((n, i) => n + i.quantity, 0);
const completed = (s) => s.production.completed.craft_wire ?? 0;

export default {
  mode: 'fixture',
  timeout: 360000,
  hypothesis:
    'Exact-save continuation: one Repeat click consumes only the remaining buffer and explains the last active batch in Craft before empty-buffer recovery survives reload.',
  async run(qa) {
    if (!qa.resumed)
      throw Error('Requires the retained solo-desktop-06 or solo-touch-03 save and report.');
    const ui = await factoryUi(qa),
      id = qa.aliases.replicator;
    if (!id) throw Error('Retained report has no replicator alias.');
    const before = await qa.state();
    qa.check(
      'exact-save-reservation-entry',
      count(before, 'wire') === 6 &&
        count(before, 'iron') === 0 &&
        !before.production.units[id].repeatRecipe &&
        completed(before) >= 1 &&
        completed(before) <= 2,
      before.production.units[id]
    );
    const finite = await qa.waitFor((s) => completed(s) === 2, 90000);
    qa.check(
      'second-finite-batch-finished',
      finite.production.units[id].stock.iron === 6 &&
        finite.production.units[id].stock.wire === 6 &&
        count(finite, 'wire') === 6 &&
        count(finite, 'iron') === 0,
      { unit: finite.production.units[id], inventory: finite.inventory }
    );
    await ui.task('replicator', 'orders');
    const power = ui.panel.locator('[aria-label="Station power"]:visible');
    qa.check('one-visible-operate-power-readout', (await power.count()) === 1, await power.count());
    await power.scrollIntoViewIfNeeded();
    qa.log('visible-wired-station-power', { text: await power.innerText() });
    await ui.capture('continued-wired-station-power');
    await qa.activate(ui.panel.getByRole('button', { name: 'Repeat when idle', exact: true }));
    await qa.waitFor((s) => s.production.units[id].repeatRecipe === 'craft_wire', 10000);
    await ui.task('replicator', 'craft');
    await qa.activate(ui.panel.getByRole('button', { name: 'Craft Wire details', exact: true }));
    const detail = qa.page.getByRole('dialog', { name: 'Craft Wire', exact: true });
    await detail.waitFor({ state: 'visible' });
    const reserved = await qa.waitFor(
      (s) => s.production.units[id].stock.iron === 2 && s.production.units[id].progress > 0,
      180000
    );
    const craft = ui.panel.getByTestId('craft-button-craft_wire');
    const text = (await detail.innerText()).replace(/\s+/g, ' ');
    qa.check(
      'last-active-batch-has-clear-reservation',
      completed(reserved) === 4 &&
        (await craft.isDisabled()) &&
        /0 available\s*· 2 in use/.test(text),
      { unit: reserved.production.units[id], text }
    );
    await ui.capture('continued-last-active-batch-in-use');
    await qa.activate(detail.getByRole('button', { name: 'Close Craft Wire', exact: true }));
    await detail.waitFor({ state: 'hidden' });
    await ui.task('replicator', 'orders');
    const exhausted = await qa.waitFor(
      (s) => completed(s) === 5 && !s.production.units[id].stock.iron,
      90000
    );
    qa.check(
      'all-five-buffer-batches-paid-once',
      exhausted.production.units[id].stock.wire === 15 &&
        count(exhausted, 'wire') === 6 &&
        count(exhausted, 'iron') === 0 &&
        exhausted.production.units[id].repeatRecipe === 'craft_wire',
      { unit: exhausted.production.units[id], inventory: exhausted.inventory }
    );
    await ui.capture('continued-repeat-buffer-exhausted');
    await ui.task('replicator', 'craft');
    await qa.activate(ui.panel.getByRole('button', { name: 'Craft Wire details', exact: true }));
    await detail.waitFor({ state: 'visible' });
    const emptyText = (await detail.innerText()).replace(/\s+/g, ' ');
    qa.check(
      'empty-buffer-blocker-has-no-stale-reservation',
      (await craft.isDisabled()) &&
        emptyText.includes('0 available') &&
        emptyText.includes('Insufficient resources.') &&
        !emptyText.includes('in use'),
      emptyText
    );
    await ui.capture('continued-empty-craft-no-stale-in-use');
    await qa.activate(detail.getByRole('button', { name: 'Close Craft Wire', exact: true }));
    await ui.task('replicator', 'orders');
    qa.note(
      'Exact retained prepared save; only normal inspection, one Repeat click and real simulation time. No funding, grants, injected ticks or save mutation. Runner performs the reload.'
    );
  },
  async afterReload(qa, before, after) {
    const id = qa.aliases.replicator,
      unit = after.production.units[id];
    qa.check(
      'continued-stock-repeat-pack-survive-reload',
      completed(after) === 5 &&
        JSON.stringify(before.production.units[id].stock) === JSON.stringify(unit.stock) &&
        unit.stock.wire === 15 &&
        !unit.stock.iron &&
        unit.repeatRecipe === 'craft_wire' &&
        count(after, 'wire') === 6 &&
        count(after, 'iron') === 0,
      { unit, inventory: after.inventory }
    );
    const ui = await factoryUi(qa);
    await ui.task('replicator', 'orders');
    await ui.capture('continued-repeat-reopened-after-reload');
  },
};
