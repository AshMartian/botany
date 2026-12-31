import { exerciseExpandedMove } from './factory-move.mjs';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { chooseOption } from '../ui-select.mjs';

export default function scenario(options = {}) {
  const variant = options.variant ?? 'compact';
  const yaw = variant === 'rotated' ? 90 : 0;
  return {
    mode: 'fixture',
    timeout: 300000,
    hypothesis:
      'A paid ' +
      variant +
      ' factory can widen twice, install in the new section, produce wire and reload while showing only immediate hover connections.',
    location: { latitude: 16.875, longitude: -106.875 },
    inventory: { iron: 32, wire: 24, power_core: 3, iron_ore: 4, regolith: 64 },
    layout: [
      { name: 'factory', blueprint: 'industrial_factory_01', x: 0, z: 18, yaw },
      { name: 'power', blueprint: 'wind_turbine_01', x: variant === 'spread' ? 28 : 0, z: -2 },
      ...(variant === 'spread'
        ? [{ name: 'pylon', blueprint: 'power_pylon_01', x: 14, z: 8 }]
        : []),
    ],
    async run(qa) {
      const { page, aliases } = qa;
      const touch = options.profile === 'touch';
      const press = async (control) => (touch ? control.tap() : control.click());
      const source = await readFile(
        new URL('../../../tests/e2e/helpers/uiAudit.ts', import.meta.url),
        'utf8'
      );
      const { code } = await transform(source, { loader: 'ts', format: 'esm' });
      const { countUiClicks } = await import(
        'data:text/javascript;base64,' + Buffer.from(code).toString('base64')
      );
      const qty = (s, id) =>
        s.inventory.filter((i) => i.id === id).reduce((n, i) => n + i.quantity, 0);
      await qa.view('overview');
      await qa.checkpoint('colony-overview');
      await qa.view('orbit');
      await qa.checkpoint('colony-oblique');
      await qa.view('overview');
      const ui = await qa.world();
      const powerLinks =
        variant === 'spread'
          ? [
              ['power', 'pylon'],
              ['pylon', 'factory'],
            ]
          : [['power', 'factory']];
      for (const pair of powerLinks) {
        await qa.tool('Wire');
        for (const name of pair) {
          const pin = ui.locator('[data-pin=' + JSON.stringify(aliases[name]) + ']');
          await pin.focus();
          await press(pin);
        }
        await press(ui.getByTestId('world-connect'));
      }
      await qa.inspect('factory');
      const starter = page.getByTestId('factory-starter');
      if (!(await starter.evaluate((el) => el.open))) await starter.locator('summary').click();
      await page.getByTestId('install-line').click();
      await page.getByTestId('factory-load-iron_ore').click();
      await page.getByTestId('factory-floor-toggle').click();
      const money = await qa.state();
      await page.getByTestId('factory-expand').click();
      await qa.waitFor((s) => s.production.units[aliases.factory]?.bays?.length === 8);
      await page.getByTestId('factory-expand').click();
      const grown = await qa.waitFor(
        (s) => s.production.units[aliases.factory]?.bays?.length === 16
      );
      qa.check(
        'modules-charge-once',
        qty(money, 'iron') - qty(grown, 'iron') === 12 &&
          qty(money, 'wire') - qty(grown, 'wire') === 6 &&
          qty(money, 'power_core') - qty(grown, 'power_core') === 2,
        { before: money.inventory, after: grown.inventory }
      );
      await page.getByTestId('factory-bay-8').click();
      await page.getByTestId('factory-kind-press').click();
      await page.getByTestId('factory-install').click();
      if (variant !== 'compact') {
        const board = page.getByTestId('factory-floor');
        const rect = await board.boundingBox();
        const pose = variant === 'spread' ? { x: -7.5, z: -3.3 } : { x: -6.6, z: 1.2 };
        await board.click({
          position: { x: rect.width * (0.5 + pose.x / 20), y: rect.height * (0.5 + pose.z / 10.8) },
        });
        if (variant === 'rotated') await page.getByTestId('factory-rotate').click();
        await page.getByTestId('factory-move').click();
      }
      const built = await qa.waitFor(
        (s) => s.production.units[aliases.factory]?.bays?.[8]?.kind === 'press'
      );
      qa.check(
        'two-paid-modules-and-new-bay',
        built.production.units[aliases.factory].bays[8]?.kind === 'press',
        built.production.units[aliases.factory]
      );
      // A bad central-aisle draft is rejected; Reset returns to the saved pose.
      const board = page.getByTestId('factory-floor');
      const box = await board.boundingBox();
      await board.click({ position: { x: box.width / 2, y: box.height / 2 } });
      qa.check(
        'invalid-position-cannot-save',
        await page.getByTestId('factory-move').isDisabled(),
        await board.textContent()
      );
      await page.getByRole('button', { name: 'Reset', exact: true }).click();
      await qa.checkpoint('expanded-floor');
      const entryClicks = await countUiClicks(page, touch);
      await press(ui.getByTestId('open-factory-routing'));
      await page.getByTestId('factory-routing').waitFor();
      qa.check(
        'layout-toolbar-one-action',
        (await entryClicks.count()) === 1,
        await entryClicks.count()
      );
      await entryClicks.stop();
      await page.mouse.move(2, 200);
      await page.waitForTimeout(300);
      qa.check(
        'callouts-hidden-at-rest',
        (await ui.locator('[data-floor-port]').count()) === 0 &&
          (await ui.locator('[data-floor-belt]').count()) === 0,
        { ports: await ui.locator('[data-floor-port]').count() }
      );
      const hit = ui.locator('[data-machine-hit="0"]');
      if (touch) {
        await press(page.getByTestId('factory-streams').locator('details summary').first());
        await press(page.getByTestId('factory-streams').locator('.route').first());
      } else await hit.hover();
      qa.check(
        touch ? 'tap-shows-one-hop' : 'hover-shows-one-hop',
        (await ui.locator('[data-floor-port]').count()) === 2 &&
          (await ui.locator('[data-floor-belt]').count()) === 1,
        {
          ports: await ui.locator('[data-floor-port]').count(),
          belts: await ui.locator('[data-floor-belt]').count(),
        }
      );
      await qa.checkpoint('immediate-connections');
      const visibleNewBay = await page.evaluate(() =>
        window.scene.meshes
          .filter((m) => m.metadata?.factoryBay === 8 && m.isVisible && m.isEnabled())
          .map((m) => ({ name: m.name, position: m.getAbsolutePosition().asArray() }))
      );
      qa.check('new-bay-visible-in-3d', visibleNewBay.length > 0, visibleNewBay);
      if (!touch) {
        await ui.locator('[data-machine-hit="8"]').hover();
        await qa.checkpoint('new-section-machine');
      }
      qa.check(
        'streams-lead-with-wire',
        await page
          .getByTestId('factory-streams')
          .textContent()
          .then((t) => t.includes('Wire')),
        await page.getByTestId('factory-streams').textContent()
      );
      await page.mouse.move(2, 200);
      // Task picker: cancel, same value and reopen have no construction side effects.
      const picker = page.getByRole('combobox', { name: 'Factory task', exact: true });
      await press(picker);
      await qa.checkpoint('task-picker-open');
      await page.keyboard.press('Escape');
      qa.check(
        'picker-cancel-keeps-view',
        (await picker.getAttribute('data-value')) === 'streams',
        await picker.getAttribute('data-value')
      );
      await chooseOption(picker, 'streams');
      const beforeTask = await qa.state();
      const pickerClicks = await countUiClicks(page);
      await chooseOption(picker, 'layout');
      qa.check(
        'task-choice-two-actions',
        (await pickerClicks.count()) === 2,
        await pickerClicks.count()
      );
      await pickerClicks.stop();
      await qa.checkpoint('floor-task-expanded-price');
      // Feed/Send use the existing exterior conveyor editor, preserving cargo and return path.
      for (const [action, item] of [
        ['feed', 'iron'],
        ['send', 'wire'],
      ]) {
        await page.getByTestId('factory-' + action + '-' + item).click();
        await page.getByTestId('factory-routing').waitFor({ state: 'hidden' });
        const cargo = ui.getByRole('combobox', { name: 'Cargo', exact: true });
        await cargo.waitFor();
        qa.check(
          action + '-starts-conveyor',
          (await cargo.getAttribute('data-value')) === item,
          await cargo.getAttribute('data-value')
        );
        await ui.getByTestId('connection-back').click();
        await page.getByTestId('factory-routing').waitFor();
        await chooseOption(
          page.getByRole('combobox', { name: 'Factory task', exact: true }),
          'layout'
        );
      }
      await chooseOption(
        page.getByRole('combobox', { name: 'Factory task', exact: true }),
        'streams'
      );
      const afterTask = await qa.state();
      qa.check(
        'task-browsing-does-not-spend',
        qty(beforeTask, 'iron') === qty(afterTask, 'iron') &&
          qty(beforeTask, 'wire') === qty(afterTask, 'wire'),
        { before: beforeTask.inventory, after: afterTask.inventory }
      );
      await page.keyboard.press('Escape');
      // Sparse expanded floors show fitted rows and one vacant disclosure.
      await page.getByTestId('factory-floor-toggle').click();
      qa.check(
        'sparse-production-list',
        (await page.getByTestId('factory-fitted').getByRole('button').count()) === 3 &&
          !(await page.getByTestId('factory-vacant').evaluate((el) => el.open)),
        await page.getByTestId('factory-fitted').textContent()
      );
      await qa.checkpoint('sparse-expanded-production');
      await ui.locator('[data-pin=' + JSON.stringify(aliases.factory) + ']').dblclick();
      await page.getByTestId('factory-routing').waitFor();
      qa.check(
        'double-click-opens-layout',
        await page.getByTestId('factory-routing').isVisible(),
        true
      );
      await qa.checkpoint('desktop-streams');
      await page.setViewportSize({ width: 844, height: 390 });
      await qa.checkpoint('landscape-streams');
      await page.setViewportSize({ width: 390, height: 844 });
      await qa.checkpoint('portrait-streams');
      qa.check(
        'phone-layout-icon-visible',
        await ui.getByTestId('open-factory-routing').locator('svg').isVisible(),
        true
      );
      // Exercise a trusted touchscreen tap, even in the desktop trial's constrained view.
      if (touch) {
        await ui.getByTestId('open-factory-routing').tap();
        await page.getByTestId('factory-routing').waitFor({ state: 'hidden' });
        await ui.getByTestId('open-factory-routing').tap();
        await page.getByTestId('factory-routing').waitFor();
        qa.check('phone-layout-real-tap', true, true);
      }
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.keyboard.press('Escape');
      await qa.walk();
      await qa.checkpoint('ground-production');
      const produced = await qa.waitFor(
        (s) => (s.production.units[aliases.factory]?.stock.wire ?? 0) >= 3,
        110000
      );
      qa.check(
        'wire-produced-in-real-time',
        produced.production.units[aliases.factory].stock.wire === 3,
        produced.production.units[aliases.factory]
      );
      await qa.inspect('factory');
      await page.getByTestId('factory-bay-3').click();
      await page.getByTestId('factory-collect-wire').click();
      await qa.waitFor((s) => s.production.units[aliases.factory].stock.wire === 0);
      await qa.checkpoint('collected-wire');
      if (variant === 'rotated') await exerciseExpandedMove(qa);
      qa.note(
        'Prepared funding and shell placement. Module and machine costs, production, invalid move recovery and collection used ordinary controls. No fresh-save strategy claim.'
      );
    },
    async afterReload(qa, before, after) {
      const id = qa.aliases.factory;
      qa.check(
        'floor-and-production-survive-reload',
        after.production.units[id].expanded === 2 &&
          after.production.units[id].bays.length === 16 &&
          after.production.units[id].bays[8]?.kind === 'press' &&
          after.production.units[id].stock.wire === 0,
        after.production.units[id]
      );
      await qa.inspect('factory');
      await qa.page.getByTestId('open-factory-routing').click();
      await qa.page.getByTestId('factory-routing').waitFor();
      await qa.checkpoint('reloaded-layout');
    },
  };
}
