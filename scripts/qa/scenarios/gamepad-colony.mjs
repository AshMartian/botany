// Funded SIM acceptance, not a fresh-save economy or unlimited-resource claim.
// Every structure is paid for through the normal build UI. No seeded structures,
// production ticks, clock changes, teleports or post-setup grants are permitted.
export default function (options = {}) {
  const catalogOnly = options.until === 'catalog';
  const fromServices = options.from === 'services';
  const fromHaul = options.from === 'haul' || fromServices;
  return {
    mode: 'fixture',
    input: 'gamepad',
    // Full video and numbered PNGs retain the scene; avoid duplicate raw frames.
    traceScreenshots: false,
    timeout: 2_700_000,
    controller: options.controller ?? 'xbox',
    hypothesis: catalogOnly
      ? 'A controller can browse and repeat paid catalog construction with visible action mappings at a constrained viewport, then inspect and reload the buildings.'
      : 'A controller alone can construct, connect and operate a paid base, recover interrupted water service and sustain residents for 300 simulation seconds across reload.',
    location: { latitude: 16.875, longitude: -106.875 },
    inventory: {
      iron: 120,
      silicon: 60,
      regolith: 150,
      water: 20,
      wire: 100,
      solar_cell: 8,
      rotor_blade: 6,
      alternator: 2,
      soil: 2,
      soy_seed: 28,
      iron_ore: 4,
      battery: 12,
      aluminium: 12,
      power_core: 1,
    },
    async run(qa) {
      const { page, pad } = qa;
      if (fromHaul && !qa.resumed)
        throw Error('Operational continuation requires an exact saved colony');
      const ui = page.getByTestId('world-build-view');
      const inspector = page.getByTestId('building-inspector');
      const arrival = (await qa.state()).game.playerPosition;
      let origin = arrival;
      if (qa.resumed) {
        const rep = (await qa.state()).sites.find((s) => s.id === qa.aliases.replicator);
        if (rep) origin = { x: rep.position.x + 8, y: arrival.y, z: rep.position.z - 8 };
        qa.note(
          'Exact-save continuation: existing paid sites and finite stocks retained; no new grants. A clean full replay remains the acceptance gate.'
        );
      }
      const offset = (x, z) => ({ x: x + origin.x - arrival.x, z: z + origin.z - arrival.z });
      const placements = [
        ['replicator', 'replicator_01', -8, 8],
        ['refinery', 'refinery_01', -8, 16],
        ['storage', 'storage_depot_01', -16, 8, 1],
        ['solar1', 'solar_array_01', 0, -10],
        ['solar2', 'solar_array_01', 8, -10],
        ['solar3', 'solar_array_01', 16, -10],
        ['solar4', 'solar_array_01', 24, -10],
        ['wind1', 'wind_turbine_01', -18, -8],
        ['wind2', 'wind_turbine_01', -10, -10],
        ['reserve', 'powerpack_01', 0, 10],
        ['excavator', 'excavator_01', 8, 20],
        ['hauler', 'hauler_01', 16, 8],
      ];
      await qa.view('overview');
      for (const [name, blueprint, x, z, turns = 0] of catalogOnly
        ? placements.slice(0, 3)
        : placements) {
        if (!qa.aliases[name]) await qa.place(blueprint, { name, ...offset(x, z), turns });
        const site = (await qa.state()).sites.find((s) => s.id === qa.aliases[name]);
        qa.check(
          'paid-' + name,
          Object.values(site.paidMaterials ?? {}).some((n) => n > 0),
          site.paidMaterials
        );
      }
      if (catalogOnly) {
        await qa.view('orbit');
        await qa.checkpoint('catalog-built-oblique');
        await qa.walk();
        await qa.checkpoint('catalog-built-ground');
        qa.note('Catalog-only controller regression. This run does not claim a sustained colony.');
        return;
      }
      await qa.checkpoint('paid-production-and-power');
      // A paid wire run verifies endpoints, range, confirmation and persisted stock.
      for (const [from, to] of [
        ['solar1', 'reserve'],
        ['reserve', 'replicator'],
      ]) {
        if (
          ((await qa.state()).production.lines ?? []).some(
            (l) =>
              l.kind === 'wire' &&
              ((l.from === qa.aliases[from] && l.to === qa.aliases[to]) ||
                (l.from === qa.aliases[to] && l.to === qa.aliases[from]))
          )
        )
          continue;
        await qa.tool('Wire');
        await pad.choose(
          ui.getByRole('combobox', { name: 'Line source', exact: true }),
          qa.aliases[from]
        );
        await pad.choose(
          ui.getByRole('combobox', { name: 'Line destination', exact: true }),
          qa.aliases[to]
        );
        await pad.activate(ui.getByTestId('world-connect'));
        await qa.waitFor((s) =>
          (s.production.lines ?? []).some(
            (l) => l.from === qa.aliases[from] && l.to === qa.aliases[to]
          )
        );
      }
      if (fromHaul) {
        const saved = await qa.state();
        qa.check(
          'operational-continuation-prerequisites',
          saved.production.units[qa.aliases.replicator]?.produced?.wire >= 3 &&
            saved.production.units[qa.aliases.refinery]?.produced?.iron >= 1 &&
            saved.inventory.some((i) => i.id === 'shovel' && i.quantity >= 1)
        );
        qa.note(
          'Exact-save diagnostic continuation. Earlier operational phases are skipped; consult the prior report for verified coverage. Paid work and finite stocks are retained; the clean full replay still runs every phase.'
        );
      } else {
        await qa.inspect('replicator');
        await pad.choose(
          inspector.getByRole('combobox', { name: 'Building task', exact: true }),
          'orders'
        );
        await pad.choose(
          inspector.getByRole('combobox', { name: 'Automatic recipe', exact: true }),
          'craft_wire'
        );
        const quantity = inspector.getByRole('spinbutton', { name: 'Batches', exact: true });
        await pad.focus(quantity);
        await pad.tap(15);
        await pad.tap(14);
        qa.check('controller-quantity-commits', (await quantity.inputValue()) === '1');
        await pad.activate(inspector.getByTestId('queue-order'));
        await qa.waitFor(
          (s) => s.production.units[qa.aliases.replicator]?.status === 'Waiting for ingredients'
        );
        await qa.checkpoint('recipe-missing-input');
        await pad.activate(inspector.getByRole('button', { name: 'Load 2 Iron', exact: true }));
        await qa.waitFor(
          (s) => (s.production.units[qa.aliases.replicator]?.stock.wire ?? 0) >= 3,
          90_000
        );
        const packCount = (s, id) =>
          s.inventory.filter((i) => i.id === id).reduce((n, i) => n + i.quantity, 0);
        const beforeWire = packCount(await qa.state(), 'wire');
        await pad.activate(
          inspector.getByRole('button', { name: 'Take 3 Wire to pack', exact: true })
        );
        await qa.waitFor(
          (s) =>
            !s.production.units[qa.aliases.replicator].stock.wire &&
            packCount(s, 'wire') === beforeWire + 3
        );
        qa.check(
          'component-crafted-and-collected',
          !(await qa.state()).production.units[qa.aliases.replicator].stock.wire
        );
        await pad.choose(
          inspector.getByRole('combobox', { name: 'Automatic recipe', exact: true }),
          'craft_shovel'
        );
        await pad.activate(inspector.getByTestId('queue-order'));
        await pad.activate(inspector.getByRole('button', { name: 'Load 2 Iron', exact: true }));
        await qa.waitFor(
          (s) => (s.production.units[qa.aliases.replicator]?.stock.shovel ?? 0) >= 1,
          90_000
        );
        await pad.activate(
          inspector.getByRole('button', { name: 'Take 1 Survey Shovel to pack', exact: true })
        );
        await qa.waitFor(
          (s) =>
            !s.production.units[qa.aliases.replicator].stock.shovel && packCount(s, 'shovel') >= 1
        );
        await qa.walk();
        await pad.tap(8);
        const shovel = page.getByRole('button', { name: 'Survey Shovel', exact: true });
        const pages = page.locator('.inventory-panel .pages button');
        for (let i = 0; i < (await pages.count()) && !(await shovel.isVisible()); i++)
          await pad.activate(pages.nth(i));
        await pad.activate(shovel);
        await pad.activate(page.getByRole('button', { name: 'Wield', exact: true }));
        await page.waitForFunction(
          () => window.__colonyStores().get('inventory').loadout.hand?.id === 'shovel'
        );
        await qa.checkpoint('controller-equipped-shovel');
        await pad.tap(8);
        // Leave the paid machine footprints before testing a ground tool.
        await pad.walkTo({ x: origin.x + 30, z: origin.z + 8 }, 1.5);
        await pad.axes(0, -0.7, 0, 1);
        await page.waitForTimeout(750);
        await pad.axes();
        await page.waitForFunction(() =>
          window
            .__colonyStores()
            .get('player')
            .interactions.some(
              (a) => a.key === 'F' && a.resourceItemId === 'regolith' && !a.disabled
            )
        );
        const feedstock = (await qa.state()).inventory
          .filter((i) => i.id === 'regolith')
          .reduce((n, i) => n + i.quantity, 0);
        await qa.checkpoint('controller-shovel-action');
        let mined = false;
        for (let attempt = 1; attempt <= 5 && !mined; attempt++) {
          qa.log('controller-dig-hold', { attempt, limitMs: 9000 });
          await pad.button(7, true);
          try {
            await qa.waitFor(
              (s) =>
                s.inventory.filter((i) => i.id === 'regolith').reduce((n, i) => n + i.quantity, 0) >
                feedstock,
              9000
            );
            mined = true;
          } catch (error) {
            if (!String(error).includes('Gameplay condition timed out')) throw error;
          } finally {
            await pad.button(7, false);
            await pad.frames();
          }
        }
        qa.check('controller-crafts-equips-and-digs', mined, {
          before: feedstock,
          after: (await qa.state()).inventory
            .filter((i) => i.id === 'regolith')
            .reduce((n, i) => n + i.quantity, 0),
        });
        await qa.inspect('refinery');
        await pad.choose(
          inspector.getByRole('combobox', { name: 'Building task', exact: true }),
          'orders'
        );
        const refinery = inspector.getByTestId('refinery-panel');
        await pad.activate(refinery.getByRole('button', { name: 'Batches', exact: true }));
        await pad.activate(refinery.getByRole('button', { name: 'Iron', exact: true }));
        const wetRecovery = refinery.getByRole('checkbox');
        if (await wetRecovery.isChecked()) await pad.activate(wetRecovery);
        await pad.activate(refinery.getByTestId('queue-order'));
        await pad.activate(inspector.getByRole('button', { name: /Load 2 Iron Ore/ }));
        await qa.waitFor(
          (s) => (s.production.units[qa.aliases.refinery]?.stock.iron ?? 0) >= 1,
          90_000
        );
        const beforeIron = packCount(await qa.state(), 'iron');
        await pad.activate(refinery.getByRole('button', { name: 'Collect Iron', exact: true }));
        await qa.waitFor(
          (s) =>
            !s.production.units[qa.aliases.refinery].stock.iron && packCount(s, 'iron') > beforeIron
        );
        qa.check(
          'ore-refined-and-collected',
          !(await qa.state()).production.units[qa.aliases.refinery].stock.iron
        );
      }
      if (fromServices) {
        const saved = await qa.state();
        qa.check(
          'logistics-continuation-prerequisites',
          saved.production.hauled > 0 &&
            saved.production.units[qa.aliases.storage]?.stock.regolith > 0
        );
      } else {
        await qa.inspect('hauler');
        await pad.activate(inspector.getByRole('button', { name: /^(Set|Edit) route$/ }));
        const haul = ui.locator('.haul-editor');
        await pad.choose(
          haul.getByRole('combobox', { name: 'Pickup', exact: true }),
          qa.aliases.excavator
        );
        await pad.choose(
          haul.getByRole('combobox', { name: 'Delivery', exact: true }),
          qa.aliases.storage
        );
        await pad.choose(
          haul.getByRole('combobox', { name: 'Rover cargo', exact: true }),
          'regolith'
        );
        await pad.activate(haul.getByRole('button', { name: 'Save route', exact: true }));
        await qa.waitFor(
          (s) => (s.production.units[qa.aliases.storage]?.stock.regolith ?? 0) > 0,
          120_000
        );
        qa.check('physical-extraction-and-hauling', (await qa.state()).production.hauled > 0);
        await qa.checkpoint('working-production-and-logistics');
      }
      // Completed industry is available for later use, but its idle draw must
      // not consume the settlement's night reserve. These are real controls.
      for (const name of ['replicator', 'refinery', 'excavator']) {
        if (!(await qa.state()).colony.disabled[qa.aliases[name]]) {
          await qa.inspect(name);
          await pad.activate(
            inspector.getByRole('button', { name: 'Pause building', exact: true })
          );
          await qa.waitFor((s) => s.colony.disabled[qa.aliases[name]]);
        }
      }
      const managedPower = await qa.state();
      qa.check(
        'idle-industry-paused',
        ['replicator', 'refinery', 'excavator'].every(
          (name) => managedPower.colony.disabled[qa.aliases[name]]
        ),
        managedPower.colony.disabled
      );
      await qa.inspect('reserve');
      await qa.checkpoint('power-reserve-charging');
      const chargeStart = await qa.state();
      qa.log('wait-for-generated-reserve', { requiredKwh: 5, timeoutMs: 1_200_000 });
      const charged = await qa.waitFor(
        (s) => (s.production.units[qa.aliases.reserve]?.reserveKwh ?? 0) >= 5,
        1_200_000
      );
      qa.check(
        'power-reserve-charged-from-generation',
        charged.production.units[qa.aliases.reserve].reserveKwh >= 5,
        {
          beforeKwh: chargeStart.production.units[qa.aliases.reserve]?.reserveKwh ?? 0,
          afterKwh: charged.production.units[qa.aliases.reserve].reserveKwh,
          startClock: chargeStart.colony.clock,
          endClock: charged.colony.clock,
        }
      );
      await qa.checkpoint('charged-colony-reserve');
      // Natural ice is observed only; picking, payment and connections remain pad inputs.
      const pump = (await qa.state()).sites.find((s) => s.id === qa.aliases.pump);
      const ice = pump
        ? { x: pump.position.x - origin.x, z: pump.position.z - origin.z }
        : await page.evaluate((origin) => {
            const c = window.__colonyStores().get('colony'),
              found = [];
            for (let x = 4; x <= 32; x += 8)
              for (let z = 40; z <= 64; z += 8) {
                const s = c.surveyWater({ x: origin.x + x, z: origin.z + z });
                if (s.left >= 36) found.push({ x, z, left: s.left });
              }
            return found.sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z))[0];
          }, origin);
      if (!ice) throw Error('No natural ice for the bounded sustained-colony trial');
      qa.log('natural-ice-selected', ice);
      for (const [name, blueprint, x, z] of [
        ['pump', 'water_extractor_01', ice.x, ice.z],
        ['tank', 'water_tank_01', ice.x + 6, ice.z],
        ['garden1', 'hydroponics_01', ice.x + 6, ice.z + 8],
        ['garden2', 'hydroponics_01', ice.x + 13, ice.z + 8],
        ['home', 'habitat_dome_01', -18, 23],
        ['commons', 'commons_01', -28, 23],
        ['landing', 'landing_pad_01', -4, 44],
      ])
        if (!qa.aliases[name]) await qa.place(blueprint, { name, ...offset(x, z) });
      await qa.checkpoint('base-constructed');
      const paidBase = await qa.state();
      qa.check(
        'all-base-buildings-paid',
        Object.values(qa.aliases).every(
          (id) =>
            Object.keys(paidBase.sites.find((s) => s.id === id)?.paidMaterials ?? {}).length > 0
        ),
        { built: Object.keys(qa.aliases).length, seeded: 0 }
      );
      for (const [from, to] of [
        ['pump', 'tank'],
        ['tank', 'garden1'],
        ['tank', 'garden2'],
      ]) {
        if (
          ((await qa.state()).production.lines ?? []).some(
            (l) => l.kind === 'pipe' && l.from === qa.aliases[from] && l.to === qa.aliases[to]
          )
        )
          continue;
        await qa.tool('Pipe');
        await pad.choose(
          ui.getByRole('combobox', { name: 'Line source', exact: true }),
          qa.aliases[from]
        );
        await pad.choose(
          ui.getByRole('combobox', { name: 'Line destination', exact: true }),
          qa.aliases[to]
        );
        await pad.activate(ui.getByTestId('world-connect'));
        await qa.waitFor((s) =>
          (s.production.lines ?? []).some(
            (l) => l.from === qa.aliases[from] && l.to === qa.aliases[to]
          )
        );
      }
      for (const name of ['garden1', 'garden2']) {
        await qa.inspect(name);
        await pad.activate(
          inspector.getByRole('button', { name: 'Load soil & sow 14', exact: true })
        );
        await qa.waitFor((s) => s.production.soy[qa.aliases[name]]?.planted === 14);
        qa.check(
          name + '-sown',
          (await qa.state()).production.soy[qa.aliases[name]].planted === 14
        );
      }
      // Fill the tank, then use its real reserve while the landing pad draws
      // arrival power. After arrivals stop, the pump replaces that load.
      await qa.waitFor((s) => (s.colony.stored[qa.aliases.tank] ?? 0) >= 15, 180_000);
      await qa.inspect('pump');
      const beforePause = await qa.state();
      await pad.activate(inspector.getByRole('button', { name: 'Pause building', exact: true }));
      const clock = beforePause.colony.clock;
      const paused = await qa.waitFor((s) => s.colony.clock >= clock + 10, 30_000);
      qa.check(
        'water-reserve-covers-interruption',
        paused.colony.stored[qa.aliases.tank] > 0 && !paused.colony.shortageReasons.length,
        paused.colony
      );
      await qa.waitFor((s) => s.colony.settlers >= 4, 240_000);
      await qa.checkpoint('resident-arrival');
      const supplied = await qa.state();
      qa.check(
        'water-reserve-covers-arrivals',
        supplied.colony.stored[qa.aliases.tank] > 0 && !supplied.colony.shortageReasons.length,
        { water: supplied.colony.stored[qa.aliases.tank], settlers: supplied.colony.settlers }
      );
      // Disable arrivals while measuring a stable cohort, without removing jobs.
      await qa.inspect('landing');
      await pad.activate(inspector.getByRole('button', { name: 'Pause building', exact: true }));
      await qa.inspect('pump');
      await pad.activate(inspector.getByRole('button', { name: 'Resume building', exact: true }));
      await qa.waitFor(
        (s) =>
          s.colony.waterProduced[qa.aliases.pump] > paused.colony.waterProduced[qa.aliases.pump],
        30_000
      );
      await qa.walk();
      const centre = (await qa.state()).sites.find((s) => s.id === qa.aliases.replicator).position;
      await pad.walkTo({ x: centre.x + 8, z: centre.z + 12 }, 2);
      await qa.view('overview');
      for (let i = 0; i < 2; i++)
        await pad.activate(ui.getByRole('button', { name: 'Zoom out', exact: true }));
      await qa.checkpoint('colony-overview');
      await qa.view('orbit');
      await qa.checkpoint('colony-oblique');
      await qa.walk();
      // Restore a useful ground view after the shovel's downward aim, using
      // only right-stick hardware samples and observation of the live camera.
      try {
        for (let i = 0; i < 80; i++) {
          const pitch = await page.evaluate(() => window.scene.activeCamera.rotation.x);
          const error = 0.12 - pitch;
          if (Math.abs(error) < 0.08) break;
          await pad.axes(
            0,
            0,
            0,
            Math.sign(error) * (0.22 + 0.78 * Math.min(0.6, Math.abs(error)))
          );
          await page.waitForTimeout(80);
        }
      } finally {
        await pad.axes();
      }
      qa.log('controller-ground-look', {
        pitch: await page.evaluate(() => window.scene.activeCamera.rotation.x),
      });
      await pad.axes(0, -1);
      await page.waitForTimeout(500);
      await pad.axes();
      await qa.checkpoint('colony-ground');
      const start = await qa.state();
      let minFood = start.colony.food,
        minWater = Infinity,
        minReserveKwh = start.production.units[qa.aliases.reserve].reserveKwh,
        samples = 0,
        lastClock = -Infinity;
      await qa.waitFor((s) => {
        const water = s.colony.stored[qa.aliases.tank] ?? 0;
        minFood = Math.min(minFood, s.colony.food);
        minWater = Math.min(minWater, water);
        minReserveKwh = Math.min(minReserveKwh, s.production.units[qa.aliases.reserve].reserveKwh);
        samples++;
        if (s.colony.clock >= lastClock + 5) {
          lastClock = s.colony.clock;
          qa.check(
            'sustained-sample-' + samples,
            s.colony.settlers >= start.colony.settlers &&
              !s.colony.shortageReasons.length &&
              s.colony.food > 0 &&
              water > 0,
            {
              clock: s.colony.clock,
              settlers: s.colony.settlers,
              food: s.colony.food,
              water,
              reasons: s.colony.shortageReasons,
            }
          );
        }
        return s.colony.clock >= start.colony.clock + 300;
      }, 420_000);
      const end = await qa.state();
      qa.check(
        'renewable-food-and-water',
        ['garden1', 'garden2'].every(
          (n) =>
            end.production.soy[qa.aliases[n]].harvests >
            start.production.soy[qa.aliases[n]].harvests
        ) &&
          end.colony.waterProduced[qa.aliases.pump] > start.colony.waterProduced[qa.aliases.pump],
        {
          startClock: start.colony.clock,
          endClock: end.colony.clock,
          minFood,
          minWater,
          minReserveKwh,
          samples,
          settlers: end.colony.settlers,
        }
      );
      await qa.checkpoint('sustained-colony');
      await page.setViewportSize({ width: 390, height: 844 });
      await pad.reconnect('playstation');
      await qa.world();
      await pad.activate(ui.getByRole('button', { name: 'Structures', exact: true }));
      await pad.activate(ui.getByTestId('blueprint-replicator_01'));
      const build = ui.getByTestId('build-blueprint-replicator_01');
      await pad.focus(build);
      qa.check(
        'playstation-build-mapping-390',
        (await build.locator('.input-binding-hint').getAttribute('data-label')) === 'Cross'
      );
      await qa.checkpoint('controller-playstation-build-390');
      await pad.reconnect('xbox');
      await pad.tap(5); // Reacquire controller ownership after a neutral reconnect.
      await pad.tap(1);
      await qa.walk();
      await page.setViewportSize({ width: 1280, height: 800 });
      qa.note(
        'Funded SIM input acceptance: all buildings paid by controller; finite natural ice; 300 simulation seconds (one ration interval) of stable-cohort service, not indefinite sustainability or fresh-save funding.'
      );
    },
    async afterReload(qa, before, after) {
      if (catalogOnly) {
        await qa.inspect('storage');
        return;
      }
      qa.check(
        'resident-services-reload',
        after.colony.settlers === before.colony.settlers &&
          !after.colony.shortageReasons.length &&
          after.colony.food > 0,
        after.colony
      );
      qa.check(
        'connections-reload',
        JSON.stringify(after.production.lines) === JSON.stringify(before.production.lines),
        after.production.lines
      );
      for (const name of ['garden1', 'garden2'])
        qa.check(
          name + '-auto-sow-reload',
          after.production.soy[qa.aliases[name]].auto &&
            after.production.soy[qa.aliases[name]].planted === 14
        );
      await qa.inspect('tank');
      await qa.pad.activate(
        qa.page
          .getByTestId('building-inspector')
          .getByRole('tab', { name: 'Inventory', exact: true })
      );
      await qa.waitFor((s) => s.colony.stored[qa.aliases.tank] >= 1);
      const carriedWater = (s) =>
        s.inventory.filter((i) => i.id === 'water').reduce((n, i) => n + i.quantity, 0);
      const beforeBottle = carriedWater(await qa.state());
      await qa.pad.activate(qa.page.getByTestId('building-inspector').getByTestId('water-bottle'));
      const bottled = await qa.waitFor((s) => carriedWater(s) > beforeBottle);
      qa.check('tank-water-collected-after-reload', carriedWater(bottled) > beforeBottle, {
        before: beforeBottle,
        after: carriedWater(bottled),
      });
      await qa.walk();
    },
  };
}
