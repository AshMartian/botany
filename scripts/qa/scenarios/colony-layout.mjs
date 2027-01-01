import { chooseOption } from '../ui-select.mjs';

// One variable changes between trials. Overrides let the same colony exercise other terrain.
export default function scenario(options = {}) {
  const variant = options.variant ?? 'compact';
  if (!['compact', 'spread'].includes(variant)) throw Error('Variant must be compact or spread');
  const spacing = variant === 'compact' ? 8 : 24;
  return {
    mode: 'fixture',
    hypothesis:
      'A ' +
      variant +
      ' colony can connect power and turn 2 buffered iron into 3 wire through player controls.',
    location: {
      latitude: Number(options.latitude ?? 16.875),
      longitude: Number(options.longitude ?? -106.875),
    },
    inventory: { iron: 2, wire: 20 },
    layout: [
      { name: 'power', blueprint: 'wind_turbine_01', x: spacing, z: -spacing },
      { name: 'pylon', blueprint: 'power_pylon_01', x: spacing, z: 0 },
      { name: 'processor', blueprint: 'replicator_01', x: spacing, z: spacing, yaw: 90 },
      { name: 'storage', blueprint: 'storage_depot_01', x: -spacing, z: spacing, yaw: 180 },
    ],
    async run(qa) {
      const { page, aliases, check, checkpoint, waitFor } = qa;
      await qa.view('overview');
      await checkpoint('overview');
      await qa.view('orbit');
      await checkpoint('oblique');
      const ui = await qa.world();
      await qa.view('overview');
      for (let i = 0; i < 3; i++)
        await ui.getByRole('button', { name: 'Zoom out', exact: true }).click();
      for (const [from, to] of [
        ['power', 'pylon'],
        ['pylon', 'processor'],
      ]) {
        await qa.tool('Wire');
        for (const endpoint of [from, to]) {
          // Idle labels stay hidden until the player aims at or focuses a port.
          const pin = ui.locator('[data-pin=' + JSON.stringify(aliases[endpoint]) + ']');
          await pin.focus();
          await qa.activate(pin);
        }
        await ui.getByTestId('world-connect').click();
        qa.log('connect-power', { from: aliases[from], to: aliases[to] });
      }
      await qa.inspect('processor');
      const inspector = page.getByTestId('building-inspector');
      await chooseOption(
        inspector.getByRole('combobox', { name: 'Building task', exact: true }),
        'orders'
      );
      await chooseOption(
        inspector.getByRole('combobox', { name: 'Automatic recipe', exact: true }),
        'craft_wire'
      );
      await inspector.getByRole('spinbutton', { name: 'Batches', exact: true }).fill('1');
      await inspector.getByTestId('queue-order').click();
      const starved = await waitFor(
        (s) => s.production.units[aliases.processor]?.status === 'Waiting for ingredients'
      );
      check(
        'missing-input-stops-production',
        !(starved.production.units[aliases.processor].stock.wire > 0),
        starved.production.units[aliases.processor]
      );
      await checkpoint('missing-input');
      // Allow earlier connection rewards to settle before measuring the transfer.
      await page.waitForTimeout(1000);
      const beforeLoad = await qa.state();
      await inspector.getByRole('button', { name: 'Load 2 Iron', exact: true }).click();
      const afterLoad = await waitFor(
        (s) => (s.inventory.find((item) => item.id === 'iron')?.quantity ?? 0) === 0
      );
      await page.waitForTimeout(1000);
      const settledLoad = await qa.state();
      check('buffer-load-does-not-award-xp', settledLoad.colony.xp === beforeLoad.colony.xp, {
        before: beforeLoad.colony.xp,
        after: settledLoad.colony.xp,
        inventory: afterLoad.inventory,
      });
      qa.log('queue-and-feed', { recipe: 'craft_wire', batches: 1, iron: 2 });
      await checkpoint('production-started');
      const before = await qa.state();
      await qa.walk();
      await qa.holdKey('KeyW', 700);
      const walked = await qa.state();
      check(
        'player-can-walk',
        Math.hypot(
          walked.game.playerPosition.x - before.game.playerPosition.x,
          walked.game.playerPosition.z - before.game.playerPosition.z
        ) > 0.1,
        { before: before.game.playerPosition, after: walked.game.playerPosition }
      );
      const finished = await waitFor(
        (s) => (s.production.units[aliases.processor]?.stock.wire ?? 0) >= 3,
        60_000
      );
      check(
        'real-time-production-delivers-wire',
        finished.production.units[aliases.processor].stock.wire === 3,
        finished.production.units[aliases.processor]
      );
      await checkpoint('ground-after-production');
      await qa.inspect('processor');
      await checkpoint('inspect-output');
      const packBefore = finished.inventory.find((i) => i.id === 'wire')?.quantity ?? 0;
      await inspector.getByRole('button', { name: 'Take 3 Wire to pack', exact: true }).click();
      const collected = await waitFor(
        (s) => (s.inventory.find((i) => i.id === 'wire')?.quantity ?? 0) === packBefore + 3
      );
      check('player-collects-output', !collected.production.units[aliases.processor].stock.wire, {
        inventory: collected.inventory,
        unit: collected.production.units[aliases.processor],
      });
      qa.note(
        'This proves prepared-colony controls and production at this spacing. Run a funded fresh-save trial before drawing economy or optimal-strategy conclusions.'
      );
    },
    async afterReload(qa, before, after) {
      const id = qa.aliases.processor;
      qa.check(
        'production-stock-survives-reload',
        JSON.stringify(before.production.units[id].stock) ===
          JSON.stringify(after.production.units[id].stock),
        { before: before.production.units[id].stock, after: after.production.units[id].stock }
      );
      qa.check(
        'paid-power-lines-survive-reload',
        after.production.lines?.length === 2 &&
          JSON.stringify(before.production.lines) === JSON.stringify(after.production.lines),
        after.production.lines
      );
      qa.check(
        'collected-inventory-survives-reload',
        JSON.stringify(before.inventory) === JSON.stringify(after.inventory),
        { before: before.inventory, after: after.inventory }
      );
      await qa.inspect('processor');
    },
  };
}
