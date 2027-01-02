import fs from 'node:fs/promises';
import path from 'node:path';
import { factoryUi } from './shared-factory-ui.mjs';

const enriched = (s, id) =>
  (s.production.units[id]?.stock.enriched_soil ?? 0) +
  s.inventory
    .filter((item) => item.id === 'enriched_soil')
    .reduce((n, item) => n + item.quantity, 0);
const stockTotal = (unit) =>
  Object.values(unit?.stock ?? {}).reduce((sum, quantity) => sum + quantity, 0);
// Installed intent only. Progress, parcel turns, drive and other live counters may advance.
const installed = (line) =>
  line && {
    id: line.id,
    kind: line.kind,
    from: line.from,
    to: line.to,
    fromPort: line.fromPort,
    toPort: line.toPort,
    bends: line.bends,
    auto: !!line.auto,
    paused: !!line.paused,
    item: line.item,
    sections: line.sections,
    fast: !!line.fast,
    reserve: line.reserve,
  };

export default {
  mode: 'fixture',
  timeout: 180000,
  hypothesis:
    'A full Products header, Flow and installed conveyor agree on the blockage; one normal stock withdrawal changes the storage header to ready without editing route intent or losing goods.',
  async run(qa) {
    if (!qa.resumed)
      throw Error(
        'Resume shared-desktop-02/12-full-storage-connections-save.json with its matching report.'
      );
    const ui = await factoryUi(qa),
      ids = qa.aliases;
    if (!ids.products || !ids.factory2)
      throw Error('Matching retained Products/factory2 aliases required.');
    const before = await qa.state();
    qa.check(
      'retained-full-store-and-machine-blocker',
      stockTotal(before.production.units[ids.products]) === 240 &&
        before.production.units[ids.factory2]?.status === 'Output buffer full',
      {
        products: before.production.units[ids.products],
        factory: before.production.units[ids.factory2],
      }
    );
    const candidates = before.production.lines.filter(
      (line) => line.kind === 'belt' && line.to === ids.products
    );
    qa.check(
      'one-installed-final-products-belt',
      candidates.length === 1,
      candidates.map(installed)
    );
    const line = candidates[0],
      baseline = installed(line),
      initialEnriched = enriched(before, ids.products);
    qa.check(
      'unrelated-supply-soil-starts-at-twenty',
      before.production.units[ids.supply]?.stock.enriched_soil === 20,
      before.production.units[ids.supply]
    );
    await qa.inspect('products');
    await qa.activate(ui.panel.getByRole('tab', { name: 'Connections', exact: true }));
    await qa.waitFor(
      (state) => state.production.units[ids.products]?.status === 'Storage full',
      15000
    );
    const productsTitle = await ui.panel.locator('.inspector-heading h2').innerText();
    const header = ui.panel.locator('.inspector-heading [role="status"]');
    qa.check(
      'full-products-header-matches-stock',
      (await header.innerText()).includes('Storage full'),
      await header.innerText()
    );
    await ui.capture('continued-products-full-header');
    if (!qa.touch) await ui.task('factory2', 'queue');
    const blocked = await qa.state();
    qa.check(
      'full-machine-blocker-still-present-during-inspection',
      blocked.production.units[ids.factory2]?.status === 'Output buffer full',
      blocked.production.units[ids.factory2]
    );
    if (!qa.touch) await ui.capture('continued-full-machine-output-blocker');
    const world = await qa.world();
    if (await ui.panel.isVisible())
      await qa.activate(
        ui.panel.getByRole('button', { name: 'Close building inspector', exact: true })
      );
    await qa.activate(world.getByRole('button', { name: 'Manage', exact: true }));
    const flowInputsBefore = await qa.page.evaluate(() => ({ ...window.__factoryInputs }));
    qa.log('flow-route-count-start', {
      state: 'Manage open, inspector closed',
      counts: flowInputsBefore,
    });
    await qa.activate(world.getByTestId('world-flow'));
    await ui.pick(
      world.getByRole('combobox', { name: 'Find machine or route', exact: true }),
      line.id
    );
    const report = world.locator('.flow-dock .report');
    await report.waitFor({ state: 'visible' });
    const flowText = await report.innerText();
    const collectorName = before.colony.names?.[line.from] || 'Junction';
    qa.check(
      'flow-final-route-shows-full-receiver-and-remedy',
      flowText.includes('Destination full') &&
        flowText.includes(collectorName + ' → ' + productsTitle) &&
        /Collect receiver stock|Take items from the receiving buffer/.test(flowText),
      flowText
    );
    const flowInputsSelected = await qa.page.evaluate(() => ({ ...window.__factoryInputs }));
    qa.log('flow-route-count-selected', { counts: flowInputsSelected });
    await qa.checkpoint('continued-full-store-flow-proof');
    if (qa.touch) {
      await qa.activate(
        world.locator('.flow-dock').getByRole('button', { name: 'Edit line', exact: true })
      );
      const closeFlow = world.getByRole('button', { name: 'Close flow', exact: true });
      if (await closeFlow.isVisible()) await qa.activate(closeFlow);
    } else {
      // A native keyboard activation opens the existing readout with its shape locked.
      await qa.activate(world.getByRole('button', { name: 'Close flow', exact: true }));
      const route = world.locator('[data-route=' + JSON.stringify(line.id) + ']');
      await route.focus();
      await route.press('Enter');
    }
    qa.log('installed-final-belt-opened-through-controls', {
      id: line.id,
      method: qa.touch ? 'Flow Edit line tap' : 'native route button focus and Enter',
      from: line.from,
      to: line.to,
    });
    const reading = qa.page.getByTestId('route-reading');
    await reading.waitFor({ state: 'visible' });
    const text = await reading.innerText();
    qa.check(
      'installed-full-store-conveyor-explains-destination',
      text.includes('Destination full'),
      { id: line.id, reading: text }
    );
    const edit = world.getByTestId('edit-route');
    qa.check(
      'installed-route-opens-locked',
      (await edit.isVisible()) &&
        (await edit.getAttribute('aria-pressed')) === 'false' &&
        (await edit.getAttribute('aria-label')) === 'Edit route shape',
      { label: await edit.innerText(), pressed: await edit.getAttribute('aria-pressed') }
    );
    const flowInputsAfter = await qa.page.evaluate(() => ({ ...window.__factoryInputs }));
    qa.log('flow-route-count-end', {
      start: flowInputsBefore,
      selected: flowInputsSelected,
      end: flowInputsAfter,
      method: qa.touch ? 'Flow Edit line tap' : 'native route button Enter',
    });
    await fs.writeFile(
      path.join(qa.out, 'installed-full-store-readout.json'),
      JSON.stringify({ baseline, reading: text, worldText: await world.innerText() }, null, 2)
    );
    await qa.checkpoint('installed-full-store-conveyor');
    const after = await qa.state(),
      retained = after.production.lines.find((entry) => entry.id === line.id);
    qa.check(
      'inspection-preserves-installed-route-intent',
      JSON.stringify(installed(retained)) === JSON.stringify(baseline),
      { before: baseline, after: installed(retained) }
    );
    qa.check(
      'full-store-inspection-spends-no-stock',
      stockTotal(after.production.units[ids.products]) === 240 &&
        after.production.units[ids.factory2]?.status === 'Output buffer full',
      {
        products: after.production.units[ids.products],
        factory: after.production.units[ids.factory2],
      }
    );
    // One explicit normal withdrawal; do not edit or pause any conveyor.
    await ui.move('products', 'enriched_soil', 'take');
    const freed = await qa.waitFor(
      (state) =>
        stockTotal(state.production.units[ids.products]) < 240 &&
        state.production.units[ids.products]?.status === 'Storage ready',
      30000
    );
    qa.check(
      'one-withdrawal-conserves-enriched-goods',
      enriched(freed, ids.products) === initialEnriched &&
        freed.production.units[ids.supply]?.stock.enriched_soil === 20,
      {
        products: freed.production.units[ids.products],
        inventory: freed.inventory,
        supply: freed.production.units[ids.supply],
      }
    );
    await qa.activate(ui.panel.getByRole('tab', { name: 'Connections', exact: true }));
    qa.check(
      'products-ready-header-after-normal-withdrawal',
      (await header.innerText()).includes('Storage ready'),
      await header.innerText()
    );
    await ui.capture('continued-products-ready-after-withdrawal');
    const final = await qa.state();
    qa.check(
      'withdrawal-keeps-route-intent-and-enriched-goods',
      JSON.stringify(installed(final.production.lines.find((entry) => entry.id === line.id))) ===
        JSON.stringify(baseline) &&
        enriched(final, ids.products) === initialEnriched &&
        final.production.units[ids.supply]?.stock.enriched_soil === 20,
      {
        route: installed(final.production.lines.find((entry) => entry.id === line.id)),
        products: final.production.units[ids.products],
      }
    );
    qa.note(
      'Exact retained full-storage save. Products Connections header, real Flow selector and installed route readout inspected through normal controls. The machine blocker is checked in the retained state; its Queue is additionally inspected on desktop. One explicit Products enriched-soil withdrawal demonstrates full→ready and conserves pack+Products goods; unrelated Supply soil stays20. No Edit route, Save changes, grants or injected ticks. Runtime and ordinary neighbouring production may advance.'
    );
  },
  async afterReload(qa, before, after) {
    const to = qa.aliases.products,
      supply = qa.aliases.supply;
    const line = before.production.lines.find((entry) => entry.kind === 'belt' && entry.to === to);
    const retained = after.production.lines.find((entry) => entry.id === line?.id);
    qa.check(
      'full-store-route-and-goods-survive-reload',
      !!line &&
        JSON.stringify(installed(line)) === JSON.stringify(installed(retained)) &&
        enriched(after, to) === enriched(before, to) &&
        after.production.units[supply]?.stock.enriched_soil === 20,
      {
        before: installed(line),
        after: installed(retained),
        products: after.production.units[to],
        inventory: after.inventory,
      }
    );
    const ui = await factoryUi(qa);
    await qa.inspect('products');
    await qa.activate(ui.panel.getByRole('tab', { name: 'Connections', exact: true }));
    const current = await qa.waitFor(
      (state) =>
        state.production.units[to]?.status ===
        (stockTotal(state.production.units[to]) >= 240 ? 'Storage full' : 'Storage ready'),
      15000
    );
    const expected =
      stockTotal(current.production.units[to]) >= 240 ? 'Storage full' : 'Storage ready';
    const headerText = await ui.panel.locator('.inspector-heading [role="status"]').innerText();
    qa.check('reloaded-products-header-matches-actual-capacity', headerText.includes(expected), {
      used: stockTotal(current.production.units[to]),
      expected,
      headerText,
    });
    await ui.capture('continued-products-status-after-reload');
  },
};
