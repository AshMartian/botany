import { connectionQuote, verifyConnectionPayment } from './conveyor-common.mjs';
const count = (s, key) =>
  s.inventory.filter((i) => i.id === key).reduce((sum, i) => sum + i.quantity, 0);
export default function (options) {
  const touch = options.profile === 'touch';
  const market = options.variant === 'market';
  const layout = [
    ['garden', 'hydroponics', -10, 6],
    ['depot', 'storage_depot', -2, 6],
    ['chest', 'freezer', 6, 6],
    ['diner', 'restaurant', 15, 6, 180],
    ['home', 'habitat_dome', 15, -11],
    ['market', 'grocery', 23, 4, 180],
    ['bio', 'digester', -10, -4],
    ['soil', 'soil_reclaimer', -1, -4],
    ['well', 'water_extractor', 3, 13],
    ['tank', 'water_tank', -5, 14],
    ['pad', 'landing_pad', -21, 0],
    ['commons', 'commons', -18, 13],
    ...[-22, -14, -6, 2, 10, 18].map((x, i) => ['wind' + i, 'wind_turbine', x, -20]),
  ].map(([name, blueprint, x, z, yaw]) => ({ name, blueprint: blueprint + '_01', x, z, yaw }));
  return {
    mode: 'fixture',
    touch,
    timeout: 720000,
    hypothesis: market
      ? 'Pack surplus soy and deliver to the grocery. Verify a resident takes the ration home before eating.'
      : 'Soy supplies a neighborhood via paid storage belts. Digest organic material, reclaim soil and verify residents eat only once across reload.',
    layout,
    location: { latitude: 16.875, longitude: -106.875 },
    inventory: {
      iron: 28,
      wire: 26,
      regolith: 6,
      water: 5,
      ...(touch && !market ? { food: 3, spoiled_food: 1 } : {}),
    },
    async run(q) {
      const { check, page, waitFor, checkpoint, aliases: id, activate: a } = q;
      page.setDefaultTimeout(45000);
      const panel = page.getByTestId('building-inspector');
      await page.evaluate(() => {
        window.foodClicks = [];
        document.addEventListener(
          'click',
          (e) => {
            if (!e.isTrusted) return;
            const b = e.target.closest('button,[role=option]');
            window.foodClicks.push(
              b?.getAttribute('aria-label') || b?.innerText || e.target.tagName
            );
          },
          true
        );
      });
      const click = async (name) => {
        await a(panel.getByRole('button', { name }));
        q.log('press', { name: String(name) });
      };
      const audit = async (name) => {
        const evidence = await panel.evaluate((el) => ({
          clicks: window.foodClicks.splice(0),
          overflow: el.scrollWidth - el.clientWidth,
          controls: [...el.querySelectorAll('button,summary')]
            .filter((b) => b.offsetWidth)
            .map((b) => ({
              name: b.getAttribute('aria-label') || b.innerText,
              w: b.offsetWidth,
              h: b.offsetHeight,
              visible: b.getBoundingClientRect().bottom <= innerHeight,
            })),
        }));
        q.log('audit', { name, ...evidence });
        check(name + '-fits', evidence.overflow < 2, evidence.overflow);
        return checkpoint(name);
      };
      const stock = (s, key, item) => s.production.units[id[key]]?.stock?.[item] ?? 0;
      const inspect = async (key) => {
        if (touch) {
          const ui = await q.world();
          if (await panel.isVisible()) await click('Close building inspector');
          await a(ui.getByRole('button', { name: 'Manage', exact: true }));
          // Tap the projected 3D model since the crowded overview suppresses labels.
          await page.waitForTimeout(500);
          const point = await page.evaluate((key) => {
            const site = window
              .__colonyStores()
              .get('building')
              .placedBuildings.find((s) => s.id === key);
            const scene = window.scene,
              c = scene.activeCamera,
              V = c.position.constructor,
              M = scene.getTransformMatrix().constructor;
            const p = V.Project(
              new V(site.position.x, site.position.y + 0.7, site.position.z),
              M.Identity(),
              c.getTransformationMatrix(),
              c.viewport.toGlobal(innerWidth, innerHeight)
            );
            return { x: p.x, y: p.y };
          }, id[key]);
          if (point.x > 0 && point.y > 0 && point.x < 390 && point.y < 540) {
            await page.touchscreen.tap(point.x, point.y);
            await page.waitForTimeout(450);
          }
          if (!(await panel.isVisible())) {
            const pin = ui.locator('[data-pin=' + JSON.stringify(id[key]) + ']');
            await pin.focus();
            await pin.press('Enter');
            q.note('Keyboard activation to reach offscreen pin ' + key);
          }
          await panel.waitFor({ state: 'visible' });
          q.log('inspect', { name: key, id: id[key] });
        } else await q.inspect(key);
        await page.waitForTimeout(200);
      };
      const choose = async (ui, name, value) => {
        const control = ui.getByRole('combobox', { name, exact: true });
        if ((await control.getAttribute('data-value')) === value) return;
        await a(control);
        const list = page.locator('#' + (await control.getAttribute('aria-controls')));
        await a(list.locator('[role=option][data-value=' + JSON.stringify(value) + ']'));
      };
      const belt = async (from, to) => {
        const ui = await q.world();
        if (!(await ui.getByRole('combobox', { name: 'Line source', exact: true }).isVisible()))
          await q.tool('Conveyor');
        await choose(ui, 'Line source', id[from]);
        await choose(ui, 'Line destination', id[to]);
        const connect = ui.getByTestId('world-connect');
        if (await connect.isDisabled()) {
          await checkpoint('blocked-' + from);
          throw Error('Blocked ' + from + ' ' + (await ui.innerText()));
        }
        const payment = await connectionQuote(q, ui, 'belt', id[from], id[to]);
        await a(connect);
        await verifyConnectionPayment(q, payment);
      };
      await q.view('overview');
      await checkpoint('layout');
      await inspect('garden');
      await audit('empty');
      await click(/Load soil.*sow 14/);
      await waitFor((s) => s.production.soy[id.garden]?.planted === 14);
      await audit('sown');
      if (!touch && !market) {
        const world = await q.world();
        for (let i = 0; i < 5; i++)
          await a(world.getByRole('button', { name: 'Zoom in', exact: true }));
        await page.waitForFunction(
          () =>
            window.scene.meshes.some((m) => m.name.endsWith('_harvester_rotor') && m.isEnabled()),
          null,
          { timeout: 100000 }
        );
        await page.waitForTimeout(1050);
        await audit('picking');
        await waitFor((s) => s.production.soy[id.garden]?.harvests >= 1);
        for (let i = 0; i < 5; i++)
          await a(world.getByRole('button', { name: 'Zoom out', exact: true }));
      }
      if (market) {
        await waitFor((s) => stock(s, 'garden', 'food') > 0, 500000);
        await audit('surplus');
        await click(/Take 1 food/);
        await waitFor((s) => count(s, 'food') === 1);
        await inspect('market');
        await click('Load 1 food');
        await audit('delivery');
        const pickup = await waitFor(
          (s) => s.colony.residents.some((r) => r.meal?.site === id.market && r.meal.served),
          300000
        );
        const guest = pickup.colony.residents.find(
          (r) => r.meal?.site === id.market && r.meal.served
        );
        check(
          'one-takeaway',
          guest.meal.takeaway && stock(pickup, 'market', 'food') === 0 && guest.mealSeconds === 300,
          guest
        );
        await audit('pickup');
        await waitFor(
          (s) =>
            s.colony.residents.some(
              (r) => r.id === guest.id && r.mealSeconds > 0 && r.mealSeconds < 300
            ),
          80000
        );
        await audit('eating');
        await q.walk();
        return;
      }
      if (touch) {
        await inspect('market');
        await click('Load 1 food');
        await waitFor((s) => stock(s, 'market', 'food') === 1);
        await audit('market');
        await inspect('chest');
        await click('Load 1 food');
        await waitFor((s) => stock(s, 'chest', 'food') === 1);
        const age = (s) =>
          Math.max(...Object.keys(s.production.units[id.chest].foodAges ?? {}).map(Number));
        const cold = await audit('chest');
        const paused = await waitFor((s) => s.colony.clock >= cold.colony.clock + 2);
        check('frozen-age-paused', Number.isFinite(age(cold)) && age(cold) === age(paused), [
          age(cold),
          age(paused),
        ]);
        await click('Pause building');
        await waitFor((s) => age(s) > age(paused));
        await audit('thawing');
        await click('Resume building');
        await waitFor((s) => !s.colony.disabled[id.chest]);
        const restored = await audit('refrozen');
        const latest = await waitFor((s) => s.colony.clock >= restored.colony.clock + 2);
        check('refrozen-no-reset', age(restored) > age(paused) && age(restored) === age(latest), [
          age(paused),
          age(restored),
          age(latest),
        ]);
        await click('Take 1 food');
        const packed = await waitFor((s) => stock(s, 'chest', 'food') === 0);
        check(
          'single-edible-stack',
          packed.inventory.filter((i) => i.id === 'food').length === 1 &&
            count(packed, 'food') === 2,
          packed.inventory
        );
        await inspect('diner');
        await click('Load 1 food');
        await waitFor((s) => stock(s, 'diner', 'food') === 1);
        await audit('restaurant');
        await inspect('bio');
        await audit('bio-empty');
        await click('Load 1 water');
        await click('Load 1 spoiled food');
        await waitFor((s) => s.production.units[id.bio].progress > 0);
        await audit('digesting');
        await waitFor((s) => stock(s, 'bio', 'nutrients') === 1, 100000);
        const done = await audit('ready');
        check(
          'spent-waste-kept-edible',
          count(done, 'food') === 1 &&
            count(done, 'spoiled_food') === 0 &&
            stock(done, 'bio', 'methane') === 1,
          done.inventory
        );
        await click('Take 1 nutrients');
        await click('Take 1 methane');
        await audit('outputs');
        await inspect('soil');
        await click('Load 1 nutrients');
        await click('Load 1 regolith');
        await waitFor((s) => stock(s, 'soil', 'enriched_soil') === 2, 60000);
        await audit('soil');
        await click('Take 1 enriched soil');
        await waitFor((s) => count(s, 'enriched_soil') === 1);
        await inspect('garden');
        await click(/Enrich.*25%/);
        await waitFor((s) => count(s, 'enriched_soil') === 0);
        await audit('enriched-tray');
        await q.walk();
        return;
      }
      await belt('garden', 'depot');
      await belt('depot', 'chest');
      await belt('chest', 'diner');
      await checkpoint('belt-route');
      await belt('bio', 'soil');
      await inspect('soil');
      await click('Load 1 regolith');
      await inspect('garden');
      await waitFor((s) => s.production.soy[id.garden]?.biomass >= 1, 90000);
      await audit('harvest');
      await click(/Collect .*biomass/);
      await waitFor((s) => count(s, 'biomass') > 0);
      await inspect('bio');
      await click('Load 1 water');
      await click('Load 1 biomass');
      await waitFor((s) => s.production.units[id.bio].progress > 0);
      await audit('digesting');
      await waitFor((s) => stock(s, 'bio', 'methane') === 1, 90000);
      await click('Take 1 methane');
      await inspect('soil');
      await waitFor((s) => stock(s, 'soil', 'enriched_soil') === 2, 60000);
      await audit('enriched');
      await click('Take 1 enriched soil');
      await waitFor((s) => count(s, 'enriched_soil') === 1);
      await q.view('orbit');
      await inspect('diner');
      await audit('restaurant');
      const fed = await waitFor((s) => s.colony.residents.some((r) => r.mealSeconds > 0), 500000);
      check(
        'soy-through-three-belts-to-resident',
        fed.production.soy[id.garden].packed >= 1 &&
          count(fed, 'methane') === 1 &&
          count(fed, 'enriched_soil') === 1,
        { residents: fed.colony.residents }
      );
      await audit('meal');
      await q.walk();
    },
    async afterReload(q) {
      const s = await q.state();
      if (market) {
        q.check(
          'retained-grocery-meal',
          s.colony.residents.some((r) => r.mealSeconds > 0) &&
            !s.production.units[q.aliases.market]?.stock?.food,
          s.colony.residents
        );
        await q.checkpoint('restored');
        return;
      }
      q.check(
        'retained-soil-and-methane',
        (touch
          ? s.production.soy[q.aliases.garden].enrichedPots > 0 ||
            s.production.soy[q.aliases.garden].bonusFood > 0 ||
            s.production.units[q.aliases.garden].stock.enriched_soil > 0
          : count(s, 'enriched_soil') === 1) && count(s, 'methane') === 1,
        s.inventory
      );
      if (!touch)
        q.check(
          'retained-food-route',
          s.production.lines.filter((l) => l.kind === 'belt').length === 4 &&
            s.colony.residents.some((r) => r.mealSeconds > 0),
          s.colony.residents
        );
      await q.checkpoint('restored');
    },
  };
}
