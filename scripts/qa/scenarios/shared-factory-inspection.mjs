import fs from 'node:fs/promises';
import path from 'node:path';
import { factoryUi } from './shared-factory-ui.mjs';

export default {
  mode: 'fixture',
  timeout: 180000,
  hypothesis:
    'Exact-save wide inspection shows the whole factory graph including the lower generator/fuel rows, and generators report actual generation without consumer supply percentages.',
  async run(qa) {
    if (!qa.resumed) throw Error('Requires the retained large colony save and matching report.');
    const ui = await factoryUi(qa),
      ids = qa.aliases;
    for (const name of ['generator0', 'generator4', 'fuel0'])
      if (!ids[name]) throw Error('Missing retained alias: ' + name);
    if (await ui.panel.isVisible())
      await qa.activate(
        ui.panel.getByRole('button', { name: 'Close building inspector', exact: true })
      );
    await qa.view('overview');
    const world = await qa.world();
    // Real zoom controls reveal the lower power/fuel rows clipped by initial views.
    for (let n = 0; n < 6; n++)
      await qa.activate(world.getByRole('button', { name: 'Zoom out', exact: true }));
    const overview = await qa.state();
    qa.check(
      'retained-large-network-intact',
      overview.sites.length === 36 && overview.production.lines.length === 73,
      { sites: overview.sites.length, lines: overview.production.lines.length }
    );
    const repair = overview.production.lines.find(
      (line) => line.kind === 'belt' && line.from === ids.supply && line.to === ids.isolated
    );
    qa.check('paid-supply-to-isolated-repair-retained', !!repair && repair.sections > 0, repair);
    const geometry = await world.locator('[data-pin]').evaluateAll((pins) =>
      pins.map((pin) => {
        const r = pin.getBoundingClientRect();
        return {
          id: pin.getAttribute('data-pin'),
          x: r.x,
          y: r.y,
          width: r.width,
          height: r.height,
          onScreen:
            r.width > 0 &&
            r.height > 0 &&
            r.right > 0 &&
            r.left < innerWidth &&
            r.bottom > 0 &&
            r.top < innerHeight,
        };
      })
    );
    qa.log('wide-network-lower-row-geometry', {
      aliases: Object.fromEntries(
        ['generator0', 'generator4', 'fuel0', 'products'].map((name) => [name, ids[name]])
      ),
      pins: geometry,
    });
    await fs.writeFile(
      path.join(qa.out, 'wide-network-geometry.json'),
      JSON.stringify(
        { pins: geometry, sites: overview.sites, lines: overview.production.lines },
        null,
        2
      )
    );
    qa.check(
      'lower-power-and-fuel-rows-on-screen',
      ['generator0', 'generator4', 'fuel0'].every((name) =>
        geometry.some((p) => p.id === ids[name] && p.onScreen)
      ),
      geometry.filter((p) =>
        ['generator0', 'generator4', 'fuel0'].some((name) => p.id === ids[name])
      )
    );
    await qa.checkpoint('continued-entire-colony-with-lower-power-rows');
    for (const name of ['generator0', 'generator4']) {
      await qa.inspect(name);
      await qa.activate(ui.panel.getByRole('tab', { name: 'Manage', exact: true }));
      const power = ui.panel.locator('[aria-label="Station power"]:visible');
      await power.waitFor({ state: 'visible' });
      qa.check(
        name + '-one-visible-power-readout',
        (await power.count()) === 1,
        await power.count()
      );
      await power.scrollIntoViewIfNeeded();
      const text = await power.innerText(),
        current = await qa.state();
      qa.check(
        name + '-generation-not-consumer-supply',
        text.includes('Generation') && !text.includes('% supplied'),
        {
          text,
          stock: current.production.units[ids[name]]?.stock,
          burnSeconds: current.production.units[ids[name]]?.burnSeconds,
        }
      );
      qa.log('generator-live-power-and-stock', {
        name,
        text,
        unit: current.production.units[ids[name]],
      });
      await ui.capture('continued-' + name + '-actual-generation');
      await qa.activate(ui.panel.getByRole('tab', { name: 'Operate', exact: true }));
      await ui.capture('continued-' + name + '-fuel-controls');
      const fuel = ui.panel.locator('[aria-label="Generator fuel"]:visible');
      if (await fuel.count()) {
        await fuel.scrollIntoViewIfNeeded();
        qa.log('generator-visible-fuel', { name, text: await fuel.innerText() });
        await ui.capture('continued-' + name + '-fuel-readout');
      }
    }
    await ui.inventory('fuel0');
    const saved = await qa.state();
    qa.check(
      'fuel-depot-inspected-with-finite-stock',
      Number.isFinite(saved.production.units[ids.fuel0]?.stock.methane) &&
        Number.isFinite(saved.production.units[ids.fuel0]?.stock.oxygen),
      saved.production.units[ids.fuel0]
    );
    qa.log('fuel-depot-live-stock', {
      name: 'fuel0',
      stock: saved.production.units[ids.fuel0].stock,
    });
    await ui.capture('continued-fuel0-stock');
    if (await ui.panel.isVisible())
      await qa.activate(
        ui.panel.getByRole('button', { name: 'Close building inspector', exact: true })
      );
    await qa.view('overview');
    // Restore wide framing after inspector panning via the same normal controls.
    for (let n = 0; n < 3; n++)
      await qa.activate(world.getByRole('button', { name: 'Zoom out', exact: true }));
    await qa.checkpoint('continued-colony-wide-after-inspection');
    qa.note(
      'Inspection-only continuation of a prepared large colony. Normal overview/zoom, building tabs and scrolling; state reads record real generation and finite fuel. No queues, grants, injected ticks or repairs.'
    );
  },
};
