import { ensureCSupply } from './conveyor-cycle.mjs';
import { connectionQuote, verifyConnectionPayment } from './conveyor-common.mjs';
// Prepared colony: inventory/layout assistance ends before run().
export default function scenario(options = {}) {
  if (options.readout === 'true')
    throw Error(
      'Use conveyor-ui.mjs with the exact resulting save/report for the dedicated readout phase'
    );
  const pilot = options.pilot === 'true';
  return {
    mode: 'fixture',
    touch: options.touch === 'true',
    timeout: 540000,
    hypothesis:
      'Finite ore moves C → physical D → Storage → conveyor → Refinery → conveyor → Terr-B Wire, with clear controls and paused reload custody.',
    location: { latitude: 16.875, longitude: -106.875 },
    inventory: { wire: 100, iron: 20, scanner: 1, auger: 1 },
    equip: ['auger', 'scanner'],
    paused: ['miner', 'rover', 'refinery', 'processor'],
    layout: [
      { name: 'windA', blueprint: 'wind_turbine_01', x: -20, z: -15, yaw: 30 },
      { name: 'windB', blueprint: 'wind_turbine_01', x: 20, z: -15, yaw: 120 },
      { name: 'pylon', blueprint: 'power_pylon_01', x: 0, z: -16 },
      { name: 'miner', blueprint: 'excavator_01', x: 12, z: 4, yaw: 90 },
      { name: 'rover', blueprint: 'hauler_01', x: -4, z: 16 },
      { name: 'storage', blueprint: 'storage_depot_01', x: -12, z: 12, yaw: 180 },
      { name: 'refinery', blueprint: 'refinery_01', x: -12, z: -4, yaw: 90 },
      { name: 'processor', blueprint: 'replicator_01', x: 4, z: -12, yaw: 270 },
    ],
    async run(qa) {
      const { page, activate: a, aliases: id, check, checkpoint: cap, waitFor, state } = qa;
      const inspector = page.getByTestId('building-inspector');
      const choose = async (control, value) => {
        await a(control);
        const list = page.locator('#' + (await control.getAttribute('aria-controls')));
        const option = list.locator('[role=option][data-value=' + JSON.stringify(value) + ']');
        await option.waitFor({ state: 'visible' });
        if ((await option.getAttribute('aria-disabled')) === 'true')
          throw Error('Option disabled: ' + value);
        await a(option);
      };
      const enable = async (name, on) => {
        await qa.inspect(name);
        const button = inspector.getByRole('button', {
          name: on ? 'Resume building' : 'Pause building',
          exact: true,
        });
        if (await button.isVisible()) await a(button);
      };
      async function audit(label) {
        const result = await inspector.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const actions = [
            ...el.querySelectorAll(
              ':scope > header button,:scope > nav > [role=tab],:scope > footer button'
            ),
          ]
            .filter((b) => b.getBoundingClientRect().width > 0)
            .map((b) => {
              const t = b.getBoundingClientRect();
              return {
                name: b.getAttribute('aria-label') || b.textContent.trim(),
                width: t.width,
                height: t.height,
                inside: t.x >= 0 && t.y >= 0 && t.right <= innerWidth && t.bottom <= innerHeight,
                hit:
                  document
                    .elementFromPoint(t.x + t.width / 2, t.y + t.height / 2)
                    ?.closest('button') === b,
              };
            });
          return {
            bounds: { x: r.x, y: r.y, width: r.width, height: r.height },
            overflow: el.scrollWidth - el.clientWidth,
            actions,
          };
        });
        check(
          'clear-' + label,
          result.bounds.x >= 0 &&
            result.bounds.y >= 0 &&
            result.bounds.x + result.bounds.width <= (await page.evaluate(() => innerWidth)) &&
            result.bounds.y + result.bounds.height <= (await page.evaluate(() => innerHeight)) &&
            result.overflow <= 1 &&
            result.actions.every((b) => b.inside && b.hit),
          result
        );
        await cap(label);
      }
      if (!qa.resumed || !(await state()).production.units[id.miner]?.oreDepositId) {
        await qa.view('overview');
        await cap('overview');
        await qa.view('orbit');
        await cap('oblique');
        await qa.view('ground');
        await cap('ground');
        const scannerSlot = await page.evaluate(
          () => window.__colonyStores().get('inventory').getItemById('scanner').position.index
        );
        await a(
          page.locator(
            '.hotbar-slot[data-inventory-index=' + JSON.stringify(String(scannerSlot)) + ']'
          )
        );
        const title = page.locator('.tool-title');
        if ((await title.getAttribute('aria-expanded')) === 'false') await a(title);
        await a(page.locator('.tool-overlay').getByRole('button', { name: 'Scan', exact: true }));
        const surveyed = await waitFor(
          (s) => Object.keys(s.production.ore?.deposits ?? {}).length > 0,
          30000
        );
        check(
          'ordinary-scan-discovers-finite-ore',
          Object.keys(surveyed.production.ore.deposits).length > 0,
          surveyed.production.ore
        );
        await cap('surveyed');
        await qa.inspect('miner');
        await choose(inspector.getByTestId('excavator-resource-target'), 'iron_ore');
        await waitFor((s) => !!s.production.units[id.miner]?.oreDepositId, 15000);
        await audit('miner-target');
      } else {
        const retained = await state();
        check(
          'retained-ore-target-before-continuation',
          !!retained.production.units[id.miner]?.oreDepositId,
          { miner: retained.production.units[id.miner], ore: retained.production.ore }
        );
        await qa.view('overview');
        await cap('continued-overview');
      }
      if (pilot) {
        qa.note('Pilot only: scan and target, no extraction/haul claim.');
        return;
      }
      qa.note(
        'Current rules require dedicated Refinery before Terr-B. Fixture Iron funds connections; no ore/output is granted.'
      );
      for (const [from, to] of [
        ['windA', 'pylon'],
        ['windB', 'pylon'],
        ['pylon', 'miner'],
        ['pylon', 'refinery'],
        ['pylon', 'processor'],
      ]) {
        if (from === 'pylon' && to === 'miner') {
          await ensureCSupply(qa);
          continue;
        }
        if (
          ((await state()).production.lines ?? []).some(
            (l) => l.kind === 'wire' && l.from === id[from] && l.to === id[to]
          )
        ) {
          qa.log('retain-paid-wire', { from, to });
          continue;
        }
        const ui = await qa.world();
        await qa.tool('Wire');
        await choose(ui.getByRole('combobox', { name: 'Line source', exact: true }), id[from]);
        await choose(ui.getByRole('combobox', { name: 'Line destination', exact: true }), id[to]);
        const connect = ui.getByTestId('world-connect');
        const payment = await connectionQuote(qa, ui, 'wire', id[from], id[to]);
        await a(connect);
        await verifyConnectionPayment(qa, payment);
        qa.log('paid-wire', { from, to });
      }
      const connectBelt = async (from, to) => {
        if (
          ((await state()).production.lines ?? []).some(
            (l) => l.kind === 'belt' && l.from === id[from] && l.to === id[to]
          )
        ) {
          qa.log('retain-paid-auto-belt', { from, to });
          return;
        }
        const ui = await qa.world();
        await qa.tool('Conveyor');
        await choose(ui.getByRole('combobox', { name: 'Line source', exact: true }), id[from]);
        await choose(ui.getByRole('combobox', { name: 'Line destination', exact: true }), id[to]);
        const payment = await connectionQuote(qa, ui, 'belt', id[from], id[to]);
        await a(ui.getByTestId('world-connect'));
        await verifyConnectionPayment(qa, payment);
        qa.log('paid-auto-belt', { from, to });
      };
      await connectBelt('storage', 'refinery');
      await connectBelt('refinery', 'processor');
      await qa.inspect('processor');
      await choose(
        inspector.getByRole('combobox', { name: 'Automatic recipe', exact: true }),
        'craft_wire'
      );
      if (!((await state()).production.units[id.processor]?.batches > 0)) {
        await inspector.getByRole('spinbutton', { name: 'Batches', exact: true }).fill('1');
        await a(inspector.getByTestId('queue-order'));
      } else qa.log('retain-existing-wire-order');
      await enable('processor', true);
      const starved = await waitFor(
        (s) => /ingredient|input|Iron/i.test(s.production.units[id.processor]?.status ?? ''),
        30000
      );
      check(
        'missing-input-recovery-start',
        !(starved.production.units[id.processor]?.stock.wire > 0),
        starved.production.units[id.processor]
      );
      await audit('waiting-for-iron');
      qa.note(
        'Busy readout clearance is a separate retained-state gate; no claim from this material-flow trial.'
      );
      await qa.inspect('refinery');
      await a(inspector.getByRole('button', { name: 'Batches', exact: true }));
      await a(inspector.getByRole('button', { name: 'Iron', exact: true }));
      await inspector.getByRole('spinbutton', { name: 'Batches', exact: true }).fill('2');
      await a(inspector.getByTestId('queue-order'));
      await enable('refinery', true);
      await audit('refinery-order');
      await enable('miner', true);
      const beforeMine = await state(),
        deposit = beforeMine.production.units[id.miner].oreDepositId;
      await waitFor((s) => (s.production.units[id.miner]?.stock.iron_ore ?? 0) >= 4, 180000);
      await enable('miner', false);
      const mined = await state();
      check(
        'finite-physical-mining',
        mined.production.ore.deposits[deposit].spent >= 4 &&
          mined.production.excavation.removedVolume > 0,
        {
          before: beforeMine.production.ore.deposits[deposit],
          after: mined.production.ore.deposits[deposit],
          miner: mined.production.units[id.miner],
          volume: mined.production.excavation.removedVolume,
        }
      );
      await cap('mined');
      await qa.inspect('rover');
      await a(inspector.getByRole('button', { name: 'Set route', exact: true }));
      const ui = page.getByTestId('world-build-view');
      await choose(ui.getByRole('combobox', { name: 'Pickup', exact: true }), id.miner);
      await choose(ui.getByRole('combobox', { name: 'Delivery', exact: true }), id.storage);
      await choose(ui.getByRole('combobox', { name: 'Rover cargo', exact: true }), 'iron_ore');
      await a(ui.getByRole('button', { name: 'Save route', exact: true }));
      await enable('rover', true);
      await cap('route-started');
      const cargo = await waitFor(
        (s) => (s.production.units[id.rover]?.cargo?.quantity ?? 0) > 0,
        90000
      );
      check(
        'physical-rover-cargo',
        cargo.production.units[id.rover].motion.odometer > 0,
        cargo.production.units[id.rover]
      );
      await qa.view('orbit');
      if (await inspector.getByRole('button', { name: 'Fit route', exact: true }).isVisible())
        await a(inspector.getByRole('button', { name: 'Fit route', exact: true }));
      await cap('rover-loaded-oblique');
      const made = await waitFor(
        (s) => (s.production.units[id.processor]?.stock.wire ?? 0) >= 3,
        180000
      );
      check(
        'ore-haul-conveyor-refine-fabricate',
        made.production.ore.delivered.iron_ore >= 4 &&
          (made.production.completed.refine_iron_ore ?? 0) >= 2 &&
          (made.production.completed.craft_wire ?? 0) >= 1,
        {
          delivered: made.production.ore.delivered,
          completed: made.production.completed,
          units: made.production.units,
        }
      );
      await qa.inspect('processor');
      await audit('wire-produced');
      const packedBefore = (await state()).inventory
        .filter((i) => i.id === 'wire')
        .reduce((n, i) => n + i.quantity, 0);
      const bufferedBefore = (await state()).production.units[id.processor].stock.wire;
      await a(inspector.getByRole('button', { name: 'Take 3 Wire to pack', exact: true }));
      const collected = await waitFor(
        (s) =>
          s.inventory.filter((i) => i.id === 'wire').reduce((n, i) => n + i.quantity, 0) ===
          packedBefore + 3
      );
      check(
        'normal-output-collection',
        collected.production.units[id.processor].stock.wire === bufferedBefore - 3,
        {
          packedBefore,
          packedAfter: collected.inventory
            .filter((i) => i.id === 'wire')
            .reduce((n, i) => n + i.quantity, 0),
          bufferedBefore,
          bufferedAfter: collected.production.units[id.processor].stock.wire,
        }
      );
      await cap('wire-collected');
      await enable('rover', false);
      await enable('refinery', false);
      await enable('processor', false);
      await qa.view('ground');
      await cap('ground-finished');
      qa.note(
        'Prepared-colony acceptance only; not fresh-save economy, placement validity, strategy, physical-device or calibrated performance evidence.'
      );
    },
    async afterReload(qa, before, after) {
      if (pilot) return;
      const ids = qa.aliases;
      const custody = (s) => ({
        inventory: s.inventory,
        ore: s.production.ore,
        excavation: s.production.excavation,
        completed: s.production.completed,
        lines: s.production.lines,
        units: Object.fromEntries(
          ['miner', 'rover', 'storage', 'refinery', 'processor'].map((n) => {
            const u = s.production.units[ids[n]];
            return [
              n,
              {
                stock: u?.stock,
                cargo: u?.cargo,
                sourceId: u?.sourceId,
                destinationId: u?.destinationId,
                recipeId: u?.recipeId,
                batches: u?.batches,
                oreDepositId: u?.oreDepositId,
                drill: u?.drill,
                oreCursor: u?.oreCursor,
                oreCursorFrame: u?.oreCursorFrame,
                oreCursors: u?.oreCursors,
                produced: u?.produced,
              },
            ];
          })
        ),
      });
      qa.check(
        'paused-custody-survives-reload',
        JSON.stringify(custody(before)) === JSON.stringify(custody(after)),
        { before: custody(before), after: custody(after) }
      );
      await qa.inspect('processor');
      await qa.checkpoint('reloaded-processor');
    },
  };
}
