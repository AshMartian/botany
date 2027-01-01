import { expect } from '@playwright/test';
import { uiAuditHelper } from '../ui-audit-helper.mjs';

async function inspectSite(q, name) {
  if (q.touch) {
    const world = await q.world(),
      inspector = q.page.getByTestId('building-inspector');
    if (await inspector.isVisible())
      await q.activate(
        inspector.getByRole('button', { name: 'Close building inspector', exact: true })
      );
    await q.activate(world.getByRole('button', { name: 'Manage', exact: true }));
    for (let step = 0; step < 8; step++) {
      const pan = await q.page.evaluate((id) => {
        const site = window
            .__colonyStores()
            .get('building')
            .placedBuildings.find((s) => s.id === id),
          c = window.scene.activeCamera,
          V = c.position.constructor,
          M = window.scene.getTransformMatrix().constructor,
          point = V.Project(
            new V(site.position.x, site.position.y + 1, site.position.z),
            M.Identity(),
            c.getTransformationMatrix(),
            c.viewport.toGlobal(innerWidth, innerHeight)
          ),
          toolbar = document.querySelector('.primary-toolbar').getBoundingClientRect(),
          panel = document.querySelector('.colony-overview').getBoundingClientRect(),
          portrait = panel.width > innerWidth * 0.7,
          x = portrait ? innerWidth / 2 : panel.left / 2,
          y = portrait ? (toolbar.bottom + panel.top) / 2 : innerHeight * 0.55;
        return {
          x,
          y,
          dx: Math.max(-140, Math.min(140, x - point.x)),
          dy: Math.max(-140, Math.min(140, y - point.y)),
          error: Math.hypot(x - point.x, y - point.y),
          clear: !!document.elementFromPoint(x, y)?.closest('[data-testid="world-ground"]'),
        };
      }, q.aliases[name]);
      if (pan.error < 35) break;
      if (!pan.clear) throw Error('Touch site approach has no clear ground gesture');
      await q.drag(pan.x, pan.y, pan.dx, pan.dy, true);
    }
    const point = await q.page.evaluate((id) => {
      const site = window
          .__colonyStores()
          .get('building')
          .placedBuildings.find((s) => s.id === id),
        c = window.scene.activeCamera,
        V = c.position.constructor,
        M = window.scene.getTransformMatrix().constructor,
        p = V.Project(
          new V(site.position.x, site.position.y + 0.7, site.position.z),
          M.Identity(),
          c.getTransformationMatrix(),
          c.viewport.toGlobal(innerWidth, innerHeight)
        ),
        hit = document.elementFromPoint(p.x, p.y);
      return {
        x: p.x,
        y: p.y,
        clear:
          !!hit?.closest('[data-testid="world-ground"]') ||
          hit?.closest('[data-pin]')?.getAttribute('data-pin') === id,
      };
    }, q.aliases[name]);
    if (!point.clear) throw Error('Touch model tap is covered or outside the viewport');
    await q.page.touchscreen.tap(point.x, point.y);
    await expect(inspector).toBeVisible();
    await expect(
      world.locator('[data-pin=' + JSON.stringify(q.aliases[name]) + '].chosen')
    ).toHaveCount(1);
    q.log('touch-inspection', { name, input: 'two-finger pan then trusted model tap' });
    return world;
  }
  return q.inspect(name);
}

// Prepared UI/production trial, not an earned-resource or optimal-layout claim.
// No grants, teleports, clock changes or store writes occur after runner setup.
export default function scenario(options = {}) {
  const variant = options.variant ?? 'compact';
  if (!['compact', 'staggered', 'spread'].includes(variant)) throw Error('Unknown layout');
  const spacing = variant === 'spread' ? 24 : 8;
  const shift = variant === 'staggered' ? 4 : 0;
  return {
    mode: 'fixture',
    touch: options.profile !== 'desktop',
    timeout: 480000,
    hypothesis:
      'Five single resource rows accurately show stored gas/crop stock and positive, balanced and negative cycle outlooks, support touch/hover details without commands, and retain paused stock across reload.',
    location: { latitude: 16.875, longitude: -106.875 },
    inventory: { water: 12, methane: 4, oxygen: 8, biomass: 5, regolith: 2, wire: 8 },
    layout: [
      { name: 'moxie', blueprint: 'moxie_01', x: -spacing, z: -8, yaw: 90 },
      { name: 'sabatier', blueprint: 'sabatier_01', x: spacing, z: -8, yaw: 180 },
      { name: 'generator', blueprint: 'methane_generator_01', x: spacing + shift, z: 3, yaw: 270 },
      { name: 'digester', blueprint: 'digester_01', x: -spacing - shift, z: 3 },
      { name: 'garden', blueprint: 'hydroponics_01', x: -6, z: 7, yaw: 90 },
      { name: 'well', blueprint: 'water_extractor_01', x: 3, z: 9 },
      { name: 'reclaimer', blueprint: 'soil_reclaimer_01', x: -18, z: 3 },
      { name: 'bank', blueprint: 'powerpack_01', x: 5, z: -15 },
      { name: 'tank', blueprint: 'water_tank_01', x: 0, z: 15 },
      { name: 'home', blueprint: 'habitat_dome_01', x: 20, z: 8 },
      { name: 'commons', blueprint: 'commons_01', x: -20, z: 15 },
      { name: 'landing', blueprint: 'landing_pad_01', x: 30, z: 15 },
      ...[-25, -15, -5, 5, 15, 25].map((x, n) => ({
        name: 'wind' + n,
        blueprint: 'wind_turbine_01',
        x,
        z: -23,
        yaw: n * 30,
      })),
      ...[-15, 0, 15].map((x, n) => ({
        name: 'solar' + n,
        blueprint: 'solar_array_01',
        x,
        z: 22,
        yaw: n * 45,
      })),
    ],
    async run(q) {
      const { page, aliases: id, activate: act, check, waitFor, checkpoint } = q;
      page.setDefaultTimeout(15000);
      const { countUiClicks } = await uiAuditHelper();
      const inspector = page.getByTestId('building-inspector');
      const button = (name) => act(inspector.getByRole('button', { name, exact: true }));
      const close = () => button('Close building inspector');
      const overview = async () => {
        const world = await q.world();
        if (await inspector.isVisible()) await close();
        await act(world.getByRole('button', { name: 'Manage', exact: true }));
        await expect(page.getByTestId('factory-grid').locator('[data-resource]')).toHaveCount(5);
        return world;
      };
      const row = (resource) =>
        page.getByTestId('factory-grid').locator('[data-resource=' + resource + ']');
      const net = async (resource) => Number(await row(resource).getAttribute('data-net'));
      const pause = async (name, enabled) => {
        await inspectSite(q, name);
        await button(enabled ? 'Resume building' : 'Pause building');
        await waitFor((s) => !!s.colony.disabled[id[name]] === !enabled);
        await close();
      };
      const loadAll = async (name, item) => {
        await inspectSite(q, name);
        await act(inspector.getByRole('tab', { name: 'Inventory', exact: true }));
        const tile = page.getByTestId('stock-pack-' + item);
        await act(tile);
        await act(inspector.getByRole('button', { name: /^Store [\d.]+ / }));
        await waitFor((s) => (s.production.units[id[name]]?.stock[item] ?? 0) > 0);
        await close();
      };
      const detailAudit = async (resource, label) => {
        const trigger =
          resource === 'help'
            ? page.getByRole('button', { name: 'How to read colony balances', exact: true })
            : row(resource).getByRole('button');
        const opening = await countUiClicks(page, q.touch);
        await act(trigger);
        const openInputs = await opening.count();
        await opening.stop();
        check(label + '-one-open-input', openInputs === 1, openInputs);
        const tooltip = page.getByRole('tooltip');
        await expect(tooltip).toBeVisible();
        const bounds = await tooltip.boundingBox(),
          viewport = page.viewportSize();
        const anchorHit = await trigger.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        });
        check(
          label + '-fits-and-leaves-trigger',
          bounds.x >= 0 &&
            bounds.y >= 0 &&
            bounds.x + bounds.width <= viewport.width + 1 &&
            bounds.y + bounds.height <= viewport.height + 1 &&
            anchorHit,
          { bounds, viewport, anchorHit }
        );
        const hud = await page.evaluate(() =>
          [
            ...document.querySelectorAll(
              '.world .primary-toolbar button, .world > .navigation button'
            ),
          ].flatMap((button) => {
            const r = button.getBoundingClientRect(),
              style = getComputedStyle(button);
            if (!r.width || !r.height || style.visibility === 'hidden' || style.display === 'none')
              return [];
            return [
              {
                label: button.getAttribute('aria-label') || button.textContent.trim(),
                clear: button.contains(
                  document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
                ),
              },
            ];
          })
        );
        check(
          label + '-keeps-world-commands-clear',
          hud.every((b) => b.clear),
          hud
        );
        const scroll = await tooltip.evaluate((el) => ({
          height: el.clientHeight,
          content: el.scrollHeight,
        }));
        if (scroll.content > scroll.height + 1) {
          if (options['keyboard-check'] === 'true') {
            const before = (await q.state()).camera.position;
            await page.keyboard.press('PageDown');
            check(
              label + '-keyboard-scrolls-detail',
              await tooltip.evaluate((el) => el.scrollTop > 0),
              scroll
            );
            const after = (await q.state()).camera.position;
            check(
              label + '-keyboard-keeps-camera-still',
              Math.hypot(after.x - before.x, after.y - before.y, after.z - before.z) < 0.01,
              { before, after }
            );
            await page.keyboard.press('PageUp');
            check(
              label + '-keyboard-scrolls-back',
              await tooltip.evaluate((el) => el.scrollTop < 1),
              scroll
            );
            q.log('supplemental-keyboard-input', { resource, PageDown: 1, PageUp: 1 });
          }
          if (options.profile === 'desktop') await page.keyboard.press('PageDown');
          else
            await q.drag(
              bounds.x + bounds.width * 0.7,
              bounds.y + bounds.height * 0.8,
              0,
              -Math.min(100, bounds.height * 0.5)
            );
          check(
            label + '-details-scroll',
            await tooltip.evaluate((el) => el.scrollTop > 0),
            scroll
          );
        }
        await checkpoint(label);
        const closing = await countUiClicks(page, q.touch);
        await act(trigger);
        const closeInputs = await closing.count();
        await closing.stop();
        check(label + '-one-close-input', closeInputs === 1, closeInputs);
        await expect(tooltip).toHaveCount(0);
        q.log('detail-input-count', {
          resource,
          open: openInputs,
          close: closeInputs,
          scroll: scroll.content > scroll.height + 1 ? 1 : 0,
          mode: options.profile === 'desktop' ? 'mouse' : 'trusted-touch',
        });
      };
      const rowGeometry = async () => {
        const dimensions = await page.getByTestId('factory-grid').evaluate((el) => ({
          viewport: { width: innerWidth, height: innerHeight },
          panel: el.getBoundingClientRect().toJSON(),
          rows: [...el.querySelectorAll('[data-resource]')].map((r) => {
            const button = r.querySelector('button'),
              b = button.getBoundingClientRect(),
              hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
            return {
              id: r.dataset.resource,
              ...b.toJSON(),
              overflow: button.scrollWidth - button.clientWidth,
              hit: button.contains(hit),
              net: r.dataset.net,
            };
          }),
        }));
        check(
          'five-single-visible-touch-rows',
          dimensions.rows.length === 5 &&
            dimensions.rows.every(
              (r) =>
                r.height >= 44 &&
                r.height <= 46 &&
                r.overflow < 2 &&
                r.hit &&
                r.top >= 0 &&
                r.bottom <= dimensions.viewport.height
            ),
          dimensions
        );
      };
      await q.view('overview');
      await checkpoint('empty-overview');
      await q.view('orbit');
      await checkpoint('oblique-layout');
      await q.view('overview');
      if (options['details-only'] === 'true') {
        if (!q.resumed) throw Error('Details-only trial requires a retained colony');
        await overview();
        const before = await q.state();
        const sizes =
          q.touch && options.profile === 'touch'
            ? [
                { width: 390, height: 844 },
                { width: 320, height: 568 },
              ]
            : [page.viewportSize()];
        const original = page.viewportSize();
        for (const size of sizes) {
          await page.setViewportSize(size);
          await rowGeometry();
          await detailAudit('help', 'balance-help-' + size.width);
          await detailAudit('power', 'power-reserve-' + size.width);
          await detailAudit('oxygen', 'oxygen-detail-' + size.width);
        }
        await page.setViewportSize(original);
        const after = await q.state();
        check(
          'details-preserve-enable-state',
          JSON.stringify(before.colony.disabled) === JSON.stringify(after.colony.disabled),
          after.colony.disabled
        );
        q.note(
          'Retained charged colony from the completed desktop trial; this continuation verifies touch details, bounds, dismissals and reload, not fresh production funding.'
        );
        await q.view('ground');
        await checkpoint('touch-details-ground');
        return;
      }
      await inspectSite(q, 'digester');
      for (let n = 0; n < 3; n++) await button('Load 1 water');
      for (let n = 0; n < 3; n++) await button('Load 1 biomass');
      await waitFor((s) => s.production.units[id.digester]?.progress > 0);
      await close();
      await loadAll('generator', 'methane');
      await loadAll('generator', 'oxygen');
      await loadAll('sabatier', 'water');
      await inspectSite(q, 'garden');
      await act(inspector.getByRole('button', { name: /Load soil.*sow 14/ }));
      await waitFor((s) => s.production.soy[id.garden]?.progress > 0);
      await close();
      // A paid connection gives the power tooltip a real charging reserve.
      await inspectSite(q, 'bank');
      await close();
      await q.tool('Wire');
      const world = await q.world();
      const beforeWire = await q.state();
      for (const alias of ['wind3', 'bank']) {
        const pin = world.locator('[data-pin=' + JSON.stringify(id[alias]) + ']');
        await pin.focus();
        await act(pin);
      }
      await act(world.getByTestId('world-connect'));
      const wired = await waitFor((s) =>
        s.production.lines?.some((line) => line.kind === 'wire' && line.to === id.bank)
      );
      const wire = (s) =>
        s.inventory.filter((item) => item.id === 'wire').reduce((n, item) => n + item.quantity, 0);
      check('reserve-wire-paid', wire(wired) < wire(beforeWire), {
        before: wire(beforeWire),
        after: wire(wired),
        lines: wired.production.lines,
      });
      await waitFor((s) => s.production.units[id.bank]?.reserveKwh > 0);
      await overview();
      await expect.poll(() => net('food')).toBeGreaterThan(0);
      await expect.poll(() => net('oxygen')).toBeCloseTo(1, 4);
      await rowGeometry();
      await checkpoint('running-balance');
      const originalViewport = page.viewportSize();
      const sizes =
        options.profile === 'touch'
          ? [
              { width: 390, height: 844 },
              { width: 320, height: 568 },
            ]
          : [originalViewport];
      for (const size of sizes) {
        await page.setViewportSize(size);
        await rowGeometry();
        await detailAudit('help', 'balance-help-' + size.width);
        await detailAudit('power', 'power-reserve-' + size.width);
        await detailAudit('oxygen', 'oxygen-detail-' + size.width);
      }
      await page.setViewportSize(originalViewport);
      // This automatic consumer has no recipeId, but must affect biomass demand.
      await inspectSite(q, 'reclaimer');
      for (let n = 0; n < 2; n++) await button('Load 1 regolith');
      for (let n = 0; n < 2; n++) await button('Load 1 biomass');
      await close();
      await overview();
      await expect.poll(() => net('biomass')).toBeLessThan(-5);
      await checkpoint('reclaimer-biomass-demand');
      await pause('reclaimer', false);
      const pausedReclaimer = (await q.state()).production.units[id.reclaimer];
      check(
        'reclaimer-paused-with-feed-retained',
        pausedReclaimer.stock.biomass > 0 && pausedReclaimer.stock.regolith > 0,
        pausedReclaimer
      );
      await overview();
      await expect.poll(() => net('biomass')).toBeCloseTo(0, 4);
      await pause('reclaimer', true);
      await waitFor((s) => s.production.units[id.reclaimer]?.stock.soil === 1, 30000);
      await overview();
      const beforeDetails = await q.state();
      const food = row('food').getByRole('button');
      await act(food);
      await expect(page.getByRole('tooltip')).toContainText('Enabled demand');
      await checkpoint('food-details');
      await act(food);
      await expect(page.getByRole('tooltip')).toHaveCount(0);
      const oxygen = row('oxygen').getByRole('button');
      if (options.profile === 'desktop') {
        await oxygen.hover();
        await expect(page.getByRole('tooltip')).toContainText('Canisters only');
        await page.keyboard.press('Escape');
        q.note('Desktop hover opens with zero clicks; Escape is one keyboard input.');
      } else {
        await act(oxygen);
        await expect(page.getByRole('tooltip')).toContainText('Canisters only');
        await act(oxygen);
        await expect(page.getByRole('tooltip')).toHaveCount(0);
        q.note('Resource details open and dismiss with one trusted touch each.');
      }
      const afterDetails = await q.state();
      check(
        'details-preserve-enable-state',
        JSON.stringify(beforeDetails.colony.disabled) ===
          JSON.stringify(afterDetails.colony.disabled),
        afterDetails.colony.disabled
      );
      await pause('moxie', false);
      await overview();
      await expect.poll(() => net('oxygen')).toBeCloseTo(0, 5);
      await expect(row('oxygen').locator('circle.zero')).toHaveCount(1);
      await checkpoint('balanced-zero');
      await pause('sabatier', false);
      await overview();
      await expect.poll(() => net('oxygen')).toBeCloseTo(-2, 5);
      await act(row('oxygen').getByRole('button'));
      const tip = page.getByRole('tooltip');
      await expect(tip).toContainText('−2');
      const tipBounds = await tip.boundingBox(),
        viewport = page.viewportSize();
      check(
        'deficit-detail-fits',
        tipBounds.x >= 0 &&
          tipBounds.y >= 0 &&
          tipBounds.x + tipBounds.width <= viewport.width &&
          tipBounds.y + tipBounds.height <= viewport.height,
        tipBounds
      );
      await checkpoint('oxygen-deficit-detail');
      await act(row('oxygen').getByRole('button'));
      await pause('moxie', true);
      await pause('sabatier', true);
      await overview();
      await expect.poll(() => net('oxygen')).toBeCloseTo(1, 4);
      const made = await waitFor(
        (s) =>
          s.production.units[id.moxie]?.atmosphere?.cycles >= 1 &&
          s.production.units[id.sabatier]?.atmosphere?.cycles >= 1 &&
          s.production.soy[id.garden]?.harvests >= 1,
        120000
      );
      check(
        'real-time-crop-and-gas-production',
        made.colony.food > 0 &&
          made.production.units[id.moxie].stock.oxygen > 0 &&
          made.production.units[id.sabatier].stock.methane > 0,
        {
          tray: made.production.soy[id.garden],
          moxie: made.production.units[id.moxie],
          sabatier: made.production.units[id.sabatier],
        }
      );
      const fed = await waitFor((s) => s.colony.settlers >= 1, 180000);
      await overview();
      await act(row('food').getByRole('button'));
      await expect(page.getByRole('tooltip')).toContainText('Residents');
      await expect(page.getByRole('tooltip')).toContainText('Enabled demand');
      await checkpoint('resident-food-demand');
      await act(row('food').getByRole('button'));
      check('live-residents-have-food-demand', fed.colony.settlers > 0, {
        settlers: fed.colony.settlers,
        food: fed.colony.food,
      });
      await checkpoint('produced-stock');
      // Freeze gas processes through normal controls before measuring collection.
      await pause('generator', false);
      await pause('moxie', false);
      await pause('sabatier', false);
      const pre = await q.state(),
        amount = pre.production.units[id.moxie].stock.oxygen;
      const gas = (s) =>
        Object.values(s.production.units).reduce((n, u) => n + (u.stock.oxygen ?? 0), 0);
      await inspectSite(q, 'moxie');
      await act(inspector.getByRole('tab', { name: 'Inventory', exact: true }));
      await act(page.getByTestId('stock-here-oxygen'));
      await act(inspector.getByRole('button', { name: /^Take [\d.]+ Oxygen to pack$/ }));
      const collected = await waitFor((s) => !s.production.units[id.moxie].stock.oxygen);
      check('collection-removes-stored-oxygen-once', gas(pre) - gas(collected) === amount, {
        before: gas(pre),
        after: gas(collected),
        amount,
      });
      await close();
      await overview();
      await expect(row('oxygen').getByRole('button')).toHaveAccessibleName(
        new RegExp('^Oxygen balance; ' + gas(collected) + ' stored;')
      );
      await checkpoint('collected-reserves');
      await q.walk();
      await checkpoint('ground-after-production');
      q.note(
        'Fixture location/buildings/input grants bypass construction costs. No funded strategy, placement spacing/range or physical-device performance claim. Site inspection uses diagnostic focus to expose crowded pins, then trusted pointer activation. Each resource detail costs one tap to open and one to dismiss; hover adds zero clicks.'
      );
    },
    async afterReload(q, before, after) {
      if (options['details-only'] === 'true') {
        q.check(
          'touch-detail-enable-state-reloads',
          JSON.stringify(before.colony.disabled) === JSON.stringify(after.colony.disabled),
          { before: before.colony.disabled, after: after.colony.disabled }
        );
        const world = await q.world(),
          inspector = q.page.getByTestId('building-inspector');
        await q.activate(world.getByRole('button', { name: 'Manage', exact: true }));
        await expect(q.page.getByTestId('factory-grid').locator('[data-resource]')).toHaveCount(5);
        await q.checkpoint('touch-reloaded-overview');
        await inspectSite(q, 'moxie');
        await q.activate(inspector.getByRole('button', { name: 'Pause building', exact: true }));
        await q.waitFor((s) => !!s.colony.disabled[q.aliases.moxie]);
        await q.checkpoint('touch-paused-after-reload');
        await q.activate(
          inspector.getByRole('button', { name: 'Close building inspector', exact: true })
        );
        await q.activate(world.getByRole('button', { name: 'Manage', exact: true }));
        await expect
          .poll(async () =>
            Number(await q.page.locator('[data-resource=oxygen]').getAttribute('data-net'))
          )
          .toBeCloseTo(0, 4);
        await q.checkpoint('touch-zero-after-reload');
        await inspectSite(q, 'sabatier');
        await q.activate(inspector.getByRole('button', { name: 'Pause building', exact: true }));
        await q.waitFor((s) => !!s.colony.disabled[q.aliases.sabatier]);
        await q.activate(
          inspector.getByRole('button', { name: 'Close building inspector', exact: true })
        );
        await q.activate(world.getByRole('button', { name: 'Manage', exact: true }));
        await expect
          .poll(async () =>
            Number(await q.page.locator('[data-resource=oxygen]').getAttribute('data-net'))
          )
          .toBeLessThan(0);
        await q.checkpoint('touch-deficit-after-reload');
        for (const name of ['moxie', 'sabatier']) {
          await inspectSite(q, name);
          await q.activate(inspector.getByRole('button', { name: 'Resume building', exact: true }));
          await q.waitFor(
            (s) =>
              !s.colony.disabled[q.aliases[name]] &&
              s.production.units[q.aliases[name]].progress > 0
          );
          await q.activate(
            inspector.getByRole('button', { name: 'Close building inspector', exact: true })
          );
        }
        await q.activate(world.getByRole('button', { name: 'Manage', exact: true }));
        await expect
          .poll(async () =>
            Number(await q.page.locator('[data-resource=oxygen]').getAttribute('data-net'))
          )
          .toBeGreaterThan(0);
        await q.checkpoint('touch-positive-after-reload');
        return;
      }
      const gas = (s) =>
        Object.fromEntries(
          ['moxie', 'sabatier', 'generator'].map((key) => [
            key,
            s.production.units[q.aliases[key]].stock,
          ])
        );
      q.check(
        'paused-gas-stock-reloads-exactly',
        JSON.stringify(gas(before)) === JSON.stringify(gas(after)),
        { before: gas(before), after: gas(after) }
      );
      q.check(
        'gas-pauses-reload',
        ['moxie', 'sabatier', 'generator'].every((name) => after.colony.disabled[q.aliases[name]]),
        after.colony.disabled
      );
      const world = await q.world(),
        inspector = q.page.getByTestId('building-inspector');
      if (await inspector.isVisible())
        await q.activate(
          inspector.getByRole('button', { name: 'Close building inspector', exact: true })
        );
      await q.activate(world.getByRole('button', { name: 'Manage', exact: true }));
      await expect(q.page.getByTestId('factory-grid').locator('[data-resource]')).toHaveCount(5);
      await q.checkpoint('reloaded-overview');
      await inspectSite(q, 'moxie');
      await q.activate(inspector.getByRole('button', { name: 'Resume building', exact: true }));
      await q.waitFor(
        (s) =>
          !s.colony.disabled[q.aliases.moxie] && s.production.units[q.aliases.moxie].progress > 0
      );
      await q.checkpoint('resumed-after-reload');
      await q.activate(
        inspector.getByRole('button', { name: 'Close building inspector', exact: true })
      );
      await q.activate(world.getByRole('button', { name: 'Manage', exact: true }));
      await expect
        .poll(async () =>
          Number(await q.page.locator('[data-resource=oxygen]').getAttribute('data-net'))
        )
        .toBeGreaterThan(0);
      await q.checkpoint('positive-overview-after-reload');
    },
  };
}
