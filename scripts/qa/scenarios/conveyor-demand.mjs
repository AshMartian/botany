import fs from 'node:fs/promises';
import path from 'node:path';
import { chooseOption as choosePointerOption } from '../ui-select.mjs';

// Prepared buildings and pack funding only; all loading, wiring, orders and motion
// after setup use ordinary controls and the real-time colony simulation.
export default function scenario(options = {}) {
  const variant = options.variant ?? 'compact';
  const spacing = variant === 'spread' ? 20 : 10;
  const yaw = variant === 'rotated' ? 90 : 0;
  return {
    mode: 'fixture',
    timeout: 900000,
    touch: options.touch === 'true',
    hypothesis:
      'A shared warehouse supplies only the queued ingredients to two different factories, then stops without draining unrelated stock; paused work recovers and paid routes persist.',
    location: { latitude: 16.875, longitude: -106.875 },
    inventory: { wire: 100, iron: 40, silicon: 12, regolith: 5 },
    paused: ['wire', 'wafer'],
    layout: [
      { name: 'wind', blueprint: 'wind_turbine_01', x: -10, z: -15 },
      { name: 'pylon', blueprint: 'power_pylon_01', x: 0, z: -10 },
      { name: 'storage', blueprint: 'storage_depot_01', x: 0, z: 5, yaw: 180 },
      { name: 'wire', blueprint: 'replicator_01', x: -spacing, z: 15, yaw },
      { name: 'wafer', blueprint: 'replicator_01', x: spacing, z: 15, yaw: yaw + 90 },
    ],
    async run(qa) {
      const { page, activate, aliases: ids, waitFor, check, checkpoint } = qa;
      const inspector = page.getByTestId('building-inspector');
      const chooseOption = async (control, value) => {
        if (!qa.touch) return choosePointerOption(control, value);
        if (await control.evaluate(element => element.tagName === 'SELECT')) {
          qa.log('native-form-choice', { value });
          return control.selectOption(String(value));
        }
        await activate(control);
        const list = page.locator('#' + await control.getAttribute('aria-controls'));
        const option = list.locator('[role=option][data-value=' + JSON.stringify(String(value)) + ']');
        await option.waitFor({ state: 'visible' });
        if (await option.getAttribute('aria-disabled') === 'true') throw Error('Locked option: ' + value);
        await activate(option);
      };

      const initialCompleted = (await qa.state()).production.completed;
      const wireTarget = (initialCompleted.craft_wire ?? 0) + 2;
      const waferTarget = (initialCompleted.craft_silicon_wafer ?? 0) + 2;
      if (!qa.resumed || (await qa.state()).production.lines.filter(line => line.kind === 'belt').length < 2) {
        await qa.view('overview');
        await checkpoint('overview');
        await qa.view('orbit');
        await checkpoint('oblique');
        await qa.view('ground');
        await checkpoint('ground');
        async function connect(kind, from, to) {
          const existing = (await qa.state()).production.lines?.find(line => line.from === ids[from] && line.to === ids[to]);
          if (existing) { qa.log('retain-paid-connection', { kind, from, to, line: existing }); return; }

          const ui = await qa.world();
          await qa.tool(kind);
          await chooseOption(
            ui.getByRole('combobox', { name: 'Line source', exact: true }),
            ids[from]
          );
          await chooseOption(
            ui.getByRole('combobox', { name: 'Line destination', exact: true }),
            ids[to]
          );
          await activate(ui.getByTestId('world-connect'));
          const s = await waitFor((s) =>
            s.production.lines?.some((l) => l.from === ids[from] && l.to === ids[to])
          );
          qa.log('paid-connection', {
            kind,
            from,
            to,
            line: s.production.lines.find((l) => l.from === ids[from] && l.to === ids[to]),
          });
        }
        await connect('Wire', 'wind', 'pylon');
        // Reject the actual 24 m cable boundary, cancel without spending, then
        // construct paid relay pylons through normal placement to recover.
        let ui = await qa.world();
        await qa.tool('Wire');
        await chooseOption(
          ui.getByRole('combobox', { name: 'Line source', exact: true }),
          ids.pylon
        );
        await chooseOption(
          ui.getByRole('combobox', { name: 'Line destination', exact: true }),
          ids.wire
        );
        check(
          'over-range-wire-rejected',
          await ui.getByTestId('world-connect').isDisabled(),
          await ui.innerText()
        );
        const beforeCancel = await qa.state();
        await checkpoint('range-rejected');
        await activate(ui.getByRole('button', { name: 'Cancel', exact: true }));
        const cancelled = await qa.state();
        check(
          'cancel-range-plan-does-not-spend',
          JSON.stringify(beforeCancel.inventory) === JSON.stringify(cancelled.inventory) &&
            beforeCancel.production.lines.length === cancelled.production.lines.length,
          { before: beforeCancel.inventory, after: cancelled.inventory }
        );
        await qa.view('overview');
        if (!ids.relayA) await qa.place('power_pylon_01', { name: 'relayA', x: -8, z: 0 });
        if (!ids.relayB) await qa.place('power_pylon_01', { name: 'relayB', x: 8, z: 0 });
        await connect('Wire', 'pylon', 'relayA');
        await connect('Wire', 'pylon', 'relayB');
        await connect('Wire', 'relayA', 'wire');
        await connect('Wire', 'relayB', 'wafer');
        await connect('Conveyor', 'storage', 'wire');
        await connect('Conveyor', 'storage', 'wafer');
      } else {
        await qa.view('overview');
        await checkpoint('continued-paid-layout');
        check(
          'retained-paid-routes',
          (await qa.state()).production.lines.filter((line) => line.kind === 'belt').length === 2,
          (await qa.state()).production.lines
        );
      }
      await page.evaluate(() => {
        window.__demandClicks = { clicks: 0, touchClicks: 0, keys: 0 };
        document.addEventListener('click', (event) => {
          if (event.isTrusted) { window.__demandClicks.clicks++; if (event.pointerType === 'touch') window.__demandClicks.touchClicks++; }
        });
        document.addEventListener('keydown', (event) => {
          if (event.isTrusted) window.__demandClicks.keys++;
        });
      });
      async function connections(label) {
        await qa.inspect('storage');
        await activate(inspector.getByRole('tab', { name: 'Connections', exact: true }));
        const inventory = await inspector.evaluate((el) => {
          const bounds = (e) => {
            const r = e.getBoundingClientRect();
            return { x: r.x, y: r.y, width: r.width, height: r.height };
          };
          const visible = (e) =>
            e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0;
          return {
            viewport: { width: innerWidth, height: innerHeight },
            panel: bounds(el),
            text: el.innerText,
            controls: [
              ...el.querySelectorAll('button,input,select,[role=tab],[role=combobox],summary'),
            ]
              .filter(visible)
              .map((e) => ({
                name: e.getAttribute('aria-label') || e.textContent.trim(),
                ...bounds(e),
                centerHit: (() => {
                  const r = e.getBoundingClientRect();
                  return e.contains(
                    document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
                  );
                })(),
              })),
            navigation: [...el.querySelectorAll('[role=tab]')]
              .filter(visible)
              .map((e) => ({ name: e.textContent.trim(), ...bounds(e) })),
            counts: window.__demandClicks,
          };
        });
        await fs.writeFile(
          path.join(qa.out, label + '-dom.json'),
          JSON.stringify(inventory, null, 2)
        );
        await checkpoint(label);
      }
      // The first receiver is enabled with an empty warehouse to inspect stock wait.
      await qa.inspect('wire');
      let resume = inspector.getByRole('button', { name: 'Resume building', exact: true });
      if (await resume.isVisible()) await activate(resume);
      await connections(
        Object.values((await qa.state()).production.units[ids.storage]?.stock ?? {}).some(
          (n) => n > 0
        )
          ? 'entry-inlets'
          : 'empty-source'
      );
      // Inspect and load through the existing storage inventory controls.
      await qa.inspect('storage');
      await activate(inspector.getByRole('tab', { name: 'Inventory', exact: true }));
      const move = inspector.getByRole('button', { name: 'Move items', exact: true });
      if (await move.isVisible()) await activate(move);
      for (const [item, minimum] of [
        ['iron', 8],
        ['silicon', 8],
        ['regolith', 5],
      ]) {
        for (
          let stack = 0;
          stack < 12 &&
          ((await qa.state()).production.units[ids.storage].stock[item] ?? 0) < minimum;
          stack++
        ) {
          const before = (await qa.state()).production.units[ids.storage].stock[item] ?? 0;
          await activate(page.getByTestId('stock-pack-' + item), { timeout: 60000 });
          await activate(inspector.getByRole('button', { name: /^Store \d+ / }), {
            timeout: 60000,
          });
          await waitFor(
            (state) => (state.production.units[ids.storage].stock[item] ?? 0) > before,
            60000
          );
        }
      }
      const loaded = await qa.state();
      check(
        'warehouse-loaded-by-player',
        loaded.production.units[ids.storage].stock.regolith === 5,
        loaded.production.units[ids.storage]
      );
      await connections('no-work-queued');
      for (const [name, recipe] of [
        ['wire', 'craft_wire'],
        ['wafer', 'craft_silicon_wafer'],
      ]) {
        await qa.inspect(name);
        const task = inspector.getByRole('combobox', { name: 'Building task', exact: true });
        if (await task.isVisible()) await chooseOption(task, 'orders');
        await chooseOption(
          inspector.getByRole('combobox', { name: 'Automatic recipe', exact: true }),
          recipe
        );
        await inspector.getByRole('spinbutton', { name: 'Batches', exact: true }).fill('2');
        await activate(inspector.getByTestId('queue-order'));
      }
      await checkpoint('orders-configured');
      for (const name of ['wire', 'wafer']) {
        await qa.inspect(name);
        const resume = inspector.getByRole('button', { name: 'Resume building', exact: true });
        if (await resume.isVisible()) await activate(resume);
      }
      await connections('active-inlets');
      await waitFor(
        (state) =>
          state.production.lines.some(
            (line) => line.kind === 'belt' && line.status === 'Inputs supplied'
          ),
        60000
      );
      await connections('buffered-for-work');
      const made = await waitFor(
        (s) =>
          (s.production.completed.craft_wire ?? 0) >= wireTarget &&
          (s.production.completed.craft_silicon_wafer ?? 0) >= waferTarget,
        150000
      );
      check(
        'different-factories-produce',
        !made.production.units[ids.wire].stock.silicon &&
          !made.production.units[ids.wafer].stock.iron &&
          made.production.units[ids.storage].stock.regolith === 5,
        { completed: made.production.completed, units: made.production.units }
      );
      await connections('queues-finished');
      // Remove only Silicon through player inventory controls, leaving other
      // stock behind, then queue another wafer to reproduce the misleading wait.
      await activate(inspector.getByRole('tab', { name: 'Inventory', exact: true }));
      for (
        let i = 0;
        i < 20 && ((await qa.state()).production.units[ids.storage].stock.silicon ?? 0) > 0;
        i++
      ) {
        const stockBefore = (await qa.state()).production.units[ids.storage].stock.silicon ?? 0;
        await activate(page.getByTestId('stock-here-silicon'));
        await activate(inspector.getByRole('button', { name: /^Take \d+ Silicon to pack$/ }));
        await waitFor(
          (state) => (state.production.units[ids.storage].stock.silicon ?? 0) < stockBefore,
          60000
        );
      }
      await qa.inspect('wafer');
      const targetWafer = ((await qa.state()).production.completed.craft_silicon_wafer ?? 0) + 1;
      await inspector.getByRole('spinbutton', { name: 'Batches', exact: true }).fill('1');
      await activate(inspector.getByTestId('queue-order'));
      await connections('wrong-stock-wait');
      check(
        'wrong-stock-not-supplied',
        (await inspector.innerText()).includes('No demand for this stock'),
        await inspector.innerText()
      );
      await activate(inspector.getByRole('tab', { name: 'Inventory', exact: true }));
      for (
        let i = 0;
        i < 6 && ((await qa.state()).production.units[ids.storage].stock.silicon ?? 0) < 4;
        i++
      ) {
        const stockBefore = (await qa.state()).production.units[ids.storage].stock.silicon ?? 0;
        await activate(page.getByTestId('stock-pack-silicon'), { timeout: 60000 });
        await activate(inspector.getByRole('button', { name: /^Store \d+ Silicon$/ }), {
          timeout: 60000,
        });
        await waitFor(
          (state) => (state.production.units[ids.storage].stock.silicon ?? 0) > stockBefore,
          60000
        );
      }
      await waitFor((s) => (s.production.completed.craft_silicon_wafer ?? 0) >= targetWafer, 90000);
      await connections('wrong-stock-recovered');
      await qa.inspect('wire');
      await checkpoint('wire-produced');
      await activate(inspector.getByRole('button', { name: /^Take \d+ Wire to pack$/ }));
      await qa.inspect('wafer');
      await checkpoint('wafer-produced');
      const before = await qa.state();
      await qa.walk();
      await qa.holdKey('KeyW', 400);
      await page.waitForTimeout(8000);
      const after = await qa.state();
      check(
        'finished-queues-stop-intake',
        JSON.stringify(before.production.units[ids.storage].stock) ===
          JSON.stringify(after.production.units[ids.storage].stock),
        { before: before.production.units[ids.storage], after: after.production.units[ids.storage] }
      );
      await qa.view('orbit');
      await checkpoint('finished-oblique');
      qa.note(
        'Fixture-funded feature trial; not fresh-save economy, optimal layout or physical-device performance evidence. Touch profiles use trusted taps for inspector actions and icon pickers, native form input and disclosed keyboard camera navigation.'
      );
    },
    async afterReload(qa, before, after) {
      for (const name of ['storage', 'wire', 'wafer']) {
        const id = qa.aliases[name];
        qa.check(
          'stock-and-queue-reload-' + name,
          JSON.stringify(before.production.units[id].stock) ===
            JSON.stringify(after.production.units[id].stock) &&
            before.production.units[id].batches === after.production.units[id].batches,
          { before: before.production.units[id], after: after.production.units[id] }
        );
      }
      qa.check(
        'paid-conveyors-reload',
        after.production.lines?.filter((l) => l.kind === 'belt').length === 2,
        after.production.lines
      );
      await qa.inspect('storage');
      await qa.checkpoint('storage-after-reload');
      qa.check('completed-ledger-reload', JSON.stringify(before.production.completed) === JSON.stringify(after.production.completed), { before: before.production.completed, after: after.production.completed });
      // Repeat the affected factory operation after reload with retained inputs.
      const inspector = qa.page.getByTestId('building-inspector');
      const target = (after.production.completed.craft_wire ?? 0) + 1;
      const ironBefore = after.production.units[qa.aliases.storage].stock.iron ?? 0;
      await qa.inspect('wire');
      await inspector.getByRole('spinbutton', { name: 'Batches', exact: true }).fill('1');
      await qa.activate(inspector.getByTestId('queue-order'));
      const repeated = await qa.waitFor(state => (state.production.completed.craft_wire ?? 0) >= target, 90000);
      qa.check('factory-repeats-after-reload', repeated.production.units[qa.aliases.storage].stock.iron === ironBefore - 2 && repeated.production.units[qa.aliases.storage].stock.regolith === 5, { before: ironBefore, units: repeated.production.units, completed: repeated.production.completed });
      await qa.checkpoint('production-after-reload');

    },
  };
}
