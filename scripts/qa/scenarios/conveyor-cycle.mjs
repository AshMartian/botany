import {
  requireContinuation,
  actualEntry,
  nativeReady,
  settlePlayerSave,
  reloadVerifier,
  connectionQuote,
  verifyConnectionPayment,
  paidLineConfig,
} from './conveyor-common.mjs';
// Snapshot-only preflight: prove the existing chain before any order, mining or payment.
export function cycleRouteContract(snapshot, aliases) {
  const rover = snapshot.production?.units?.[aliases.rover];
  const paths = [
    [aliases.storage, aliases.refinery],
    [aliases.refinery, aliases.processor],
  ];
  const belts = paths.map(([from, to]) =>
    (snapshot.production?.lines ?? []).filter(
      (l) => l.kind === 'belt' && l.from === from && l.to === to && l.auto === true && !l.paused
    )
  );
  const names = ['miner', 'rover', 'storage', 'refinery', 'processor'];
  const valid =
    names.every((name) => !!aliases[name]) &&
    rover?.sourceId === aliases.miner &&
    rover?.destinationId === aliases.storage &&
    rover?.itemId === 'iron_ore' &&
    belts.every((matches) => matches.length > 0);
  return {
    valid,
    expected: { source: aliases.miner, destination: aliases.storage, item: 'iron_ore', paths },
    rover: rover && {
      sourceId: rover.sourceId,
      destinationId: rover.destinationId,
      itemId: rover.itemId,
    },
    belts,
  };
}
export async function ensureCSupply(qa) {
  const { page, activate: a, aliases: id } = qa;
  const choose = async (control, value) => {
    await a(control);
    await a(
      page
        .locator('#' + (await control.getAttribute('aria-controls')))
        .locator('[role=option][data-value=' + JSON.stringify(value) + ']')
    );
  };
  const hasC = (s) =>
    (s.production.lines ?? []).some(
      (l) => l.kind === 'wire' && l.from === id.pylon && l.to === id.miner
    );
  if (!hasC(await qa.state())) {
    const before = await qa.state(),
      ui = await qa.world();
    await qa.tool('Wire');
    await choose(ui.getByRole('combobox', { name: 'Line source', exact: true }), id.windA);
    await choose(ui.getByRole('combobox', { name: 'Line destination', exact: true }), id.miner);
    const outsideQuote = ui.getByTestId('world-connect');
    qa.check('outside-wire-range-refused', !(await outsideQuote.isEnabled()), {
      quote: await ui.innerText(),
      inventory: (await qa.state()).inventory,
    });
    await qa.checkpoint('outside-wire-range');
    qa.check(
      'refused-wire-costs-nothing',
      JSON.stringify(before.inventory) === JSON.stringify((await qa.state()).inventory) &&
        before.production.lines.length === (await qa.state()).production.lines.length,
      {}
    );
    await choose(ui.getByRole('combobox', { name: 'Line source', exact: true }), id.pylon);
    await choose(ui.getByRole('combobox', { name: 'Line destination', exact: true }), id.miner);
    const connect = ui.getByTestId('world-connect');
    if (!(await connect.isEnabled())) {
      let previousCamera,
        stable = 0;
      const cameraTrace = [];
      for (let n = 0; n < 35 && stable < 3; n++) {
        const camera = await page.evaluate(() => {
          const c = window.scene.activeCamera;
          return [c.position.x, c.position.y, c.position.z, ...c.getTransformationMatrix().m];
        });
        const change = previousCamera
          ? Math.max(...camera.map((v, i) => Math.abs(v - previousCamera[i])))
          : Infinity;
        stable = change < 0.000001 ? stable + 1 : 0;
        cameraTrace.push({ n, change, stable });
        previousCamera = camera;
        if (stable < 3) await page.waitForTimeout(150);
      }
      qa.check('native-framing-settled', stable >= 3, cameraTrace);
      let candidate;
      for (let attempt = 0; attempt < 8; attempt++) {
        candidate = await page.evaluate((pylon) => {
          const sc = window.scene,
            c = sc.activeCamera,
            V = c.position.constructor,
            M = sc.getTransformMatrix().constructor,
            sites = window.__colonyStores().get('building').placedBuildings,
            p = sites.find((s) => s.id === pylon).position;
          const list = [];
          for (const dz of [8])
            for (const dx of [2]) {
              const x = p.x + dx,
                z = p.z + dz,
                g = window.terrainManager.sampleHeightAtEngine(x, z);
              if (!g) continue;
              const v = V.Project(
                new V(x, g.y, z),
                M.Identity(),
                c.getTransformationMatrix(),
                c.viewport.toGlobal(innerWidth, innerHeight)
              );
              const dom = document.elementFromPoint(v.x, v.y),
                hit = sc.pickWithRay(
                  sc.createPickingRay(v.x, v.y, M.Identity(), c),
                  (m) =>
                    m.isEnabled() &&
                    m.isVisible &&
                    !!(m.metadata?.buildingId || m.metadata?.siteLineId)
                );
              list.push({
                x: v.x,
                y: v.y,
                local: { dx, dz },
                groundDOM:
                  !!dom?.closest('[data-testid="world-ground"]') &&
                  !dom.closest(
                    'button,input,select,textarea,[data-pin],[data-route],[role=dialog],header,nav,.world-toolbar,.line-panel'
                  ),
                domTag: dom?.tagName,
                domPin: dom?.closest('[data-pin]')?.getAttribute('data-pin'),
                pickedBuilding: hit?.pickedMesh?.metadata?.buildingId,
                pickedMesh: hit?.pickedMesh?.name,
              });
            }
          return { chosen: list.find((p) => p.groundDOM && !p.pickedBuilding), observed: list };
        }, id.pylon);
        qa.log('native-bend-framing', { attempt, candidate });
        if (candidate.chosen) break;
        await a(ui.getByRole('button', { name: 'Zoom in', exact: true }));
        await page.waitForTimeout(350);
      }
      qa.check('actual-clear-bend-pick', !!candidate.chosen, candidate);
      const q = candidate.chosen;
      if (qa.touch) await page.touchscreen.tap(q.x, q.y);
      else await page.mouse.click(q.x, q.y);
      qa.check(
        'draft-destination-remains-C',
        (await ui
          .getByRole('combobox', { name: 'Line destination', exact: true })
          .getAttribute('data-value')) === id.miner,
        {
          destination: await ui
            .getByRole('combobox', { name: 'Line destination', exact: true })
            .getAttribute('data-value'),
        }
      );
      qa.check(
        'corrected-C-wire-funded-and-in-range',
        await connect.isEnabled(),
        await ui.innerText()
      );
    }
    const costText = await ui
        .getByTestId('line-materials')
        .locator('[data-material="wire"] b')
        .innerText(),
      cost = Number(costText.match(/\/(\d+)/)?.[1]);
    qa.check('wire-quote-positive', cost > 0, { costText, cost });
    await qa.checkpoint('C-wire-quote');
    const quotedPayment = await connectionQuote(qa, ui, 'wire', id.pylon, id.miner);
    await a(connect);
    await verifyConnectionPayment(qa, quotedPayment);
    const paid = await qa.waitFor(hasC),
      wire = (s) => s.inventory.filter((i) => i.id === 'wire').reduce((n, i) => n + i.quantity, 0);
    qa.check(
      'C-wire-persisted-and-paid-once',
      paid.production.lines.length === before.production.lines.length + 1 &&
        wire(before) - wire(paid) === cost &&
        before.production.lines.every((l) => paid.production.lines.some((n) => n.id === l.id)),
      {
        beforeLines: before.production.lines,
        afterLines: paid.production.lines,
        wireBefore: wire(before),
        wireAfter: wire(paid),
        cost,
      }
    );
  }
  qa.check('actual-pylon-C-supply', hasC(await qa.state()), (await qa.state()).production.lines);
}

export default function (options = {}) {
  requireContinuation(options);
  return {
    mode: 'fixture',
    touch: options.touch === 'true',
    timeout: 720000,
    hypothesis:
      'Four further raw units reach recovered Wire through physical Terr-D, Storage, two Auto conveyors and powered refining, preserving finite and paid history on reload.',
    async run(qa) {
      await actualEntry(qa, 'actual-entry-before-material');
      await nativeReady(qa);
      const { page, activate: a, aliases: id } = qa,
        panel = page.getByTestId('building-inspector');
      const choose = async (control, value) => {
        await a(control);
        await a(
          page
            .locator('#' + (await control.getAttribute('aria-controls')))
            .locator('[role=option][data-value=' + JSON.stringify(value) + ']')
        );
      };
      const enable = async (name, on) => {
        await qa.inspect(name);
        const b = panel.getByRole('button', {
          name: on ? 'Resume building' : 'Pause building',
          exact: true,
        });
        if (await b.isVisible()) await a(b);
      };
      const route = cycleRouteContract(await qa.state(), id);
      qa.check('retained-cycle-route-and-Auto-belts', route.valid, route);
      await ensureCSupply(qa);
      const start = await qa.state(),
        old = start.production.units[id.miner],
        depositId = old.oreDepositId;
      const baseline = {
        produced: old.produced?.iron_ore ?? 0,
        spent: start.production.ore.deposits[depositId].spent,
        held: old.drill?.item === 'iron_ore' ? 1 : 0,
        iron: start.production.completed.refine_iron_ore ?? 0,
        wire: start.production.completed.craft_wire ?? 0,
        packWire: start.inventory
          .filter((i) => i.id === 'wire')
          .reduce((n, i) => n + i.quantity, 0),
        odometer: start.production.units[id.rover].motion?.odometer ?? 0,
        wireOrder: {
          recipeId: start.production.units[id.processor].recipeId,
          batches: start.production.units[id.processor].batches,
          progress: start.production.units[id.processor].progress,
        },
        refineryOrder: {
          recipeId: start.production.units[id.refinery].recipeId,
          batches: start.production.units[id.refinery].batches,
        },
      };
      const config = (s) => paidLineConfig(s.production.lines);
      qa.log('additional-cycle-baseline', baseline);
      await qa.inspect('processor');
      await choose(
        panel.getByRole('combobox', { name: 'Automatic recipe', exact: true }),
        'craft_wire'
      );
      if (!((await qa.state()).production.units[id.processor].batches > 0)) {
        await panel.getByRole('spinbutton', { name: 'Batches', exact: true }).fill('1');
        await a(panel.getByTestId('queue-order'));
      }
      await enable('processor', true);
      await qa.inspect('refinery');
      await a(panel.getByRole('button', { name: 'Batches', exact: true }));
      await a(panel.getByRole('button', { name: 'Iron', exact: true }));
      await panel.getByRole('spinbutton', { name: 'Batches', exact: true }).fill('2');
      await a(panel.getByTestId('queue-order'));
      await enable('refinery', true);
      await enable('miner', true);
      await qa.waitFor(
        (s) =>
          (s.production.units[id.miner].stock.iron_ore ?? 0) >= 4 &&
          (s.production.units[id.miner].produced?.iron_ore ?? 0) >= baseline.produced + 4,
        240000
      );
      await enable('miner', false);
      const mined = await qa.state(),
        m = mined.production.units[id.miner],
        spent = mined.production.ore.deposits[depositId].spent,
        produced = m.produced.iron_ore,
        held = m.drill?.item === 'iron_ore' ? 1 : 0;
      qa.check(
        'new-finite-cycle-conservation',
        spent - baseline.spent === produced - baseline.produced + held - baseline.held,
        {
          baseline,
          spent,
          produced,
          held,
          drill: m.drill,
          cursor: m.oreCursor,
          capacity: mined.production.ore.deposits[depositId].capacity,
        }
      );
      await qa.checkpoint('additional-physical-mining');
      const gap = (s) =>
        Math.hypot(
          s.geographicPlayer.x - s.production.units[id.rover].motion.position.x,
          s.geographicPlayer.z - s.production.units[id.rover].motion.position.z
        );
      const actorBefore = await qa.state();
      const initialGap = gap(actorBefore);
      qa.log('loading-apron-clearance', { initialGap });
      let current = actorBefore,
        direction = 0;
      const keys = ['KeyW', 'KeyS', 'KeyD', 'KeyA'];
      if (initialGap < 6) {
        if (await panel.isVisible())
          await a(panel.getByRole('button', { name: 'Close building inspector', exact: true }));
        await qa.walk();
        for (let n = 0; n < 8 && gap(current) < 6; n++) {
          const before = gap(current);
          if (!qa.touch) await qa.holdKey(keys[direction], 650);
          else {
            const box = await page.locator('#controller_box_move').boundingBox(),
              x = box.x + box.width / 2,
              y = box.y + box.height / 2,
              delta = [
                [0, -45],
                [0, 45],
                [45, 0],
                [-45, 0],
              ][direction],
              session = await page.context().newCDPSession(page);
            try {
              await session.send('Input.dispatchTouchEvent', {
                type: 'touchStart',
                touchPoints: [{ x, y, id: 4 }],
              });
              await session.send('Input.dispatchTouchEvent', {
                type: 'touchMove',
                touchPoints: [{ x: x + delta[0], y: y + delta[1], id: 4 }],
              });
              await page.waitForTimeout(650);
              await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            } finally {
              await session.detach();
            }
          }
          current = await qa.state();
          qa.log('normal-player-egress', {
            n,
            key: keys[direction],
            before,
            after: gap(current),
            player: current.geographicPlayer,
          });
          if (gap(current) <= before + 0.05) direction = (direction + 1) % 4;
        }
        qa.check(
          'ordinary-player-egress',
          gap(current) >= 6 &&
            Math.hypot(
              current.geographicPlayer.x - actorBefore.geographicPlayer.x,
              current.geographicPlayer.z - actorBefore.geographicPlayer.z
            ) > 0.1,
          {
            initialGap,
            finalGap: gap(current),
            before: actorBefore.geographicPlayer,
            after: current.geographicPlayer,
          }
        );
        await qa.checkpoint('player-clear-of-loading-apron');
      }
      await enable('rover', true);
      const cargo = await qa.waitFor(
        (s) => (s.production.units[id.rover]?.cargo?.quantity ?? 0) > 0,
        90000
      );
      qa.check('additional-cargo-loaded', cargo.production.units[id.rover].cargo.quantity >= 4, {
        rover: cargo.production.units[id.rover],
        baseline,
      });
      await qa.checkpoint('additional-rover-cargo');
      const moving = await qa.waitFor(
        (s) => s.production.units[id.rover].motion.odometer > baseline.odometer + 0.01,
        90000
      );
      qa.check('additional-physical-haul', true, {
        rover: moving.production.units[id.rover],
        baseline,
      });
      const fit = panel.getByRole('button', { name: 'Fit route', exact: true });
      if (await fit.isVisible()) await a(fit);
      await a(panel.getByRole('button', { name: 'Close building inspector', exact: true }));
      await qa.checkpoint('additional-rover-moving-route');
      const made = await qa.waitFor(
        (s) =>
          (s.production.units[id.processor].stock.wire ?? 0) >= 3 &&
          (s.production.completed.refine_iron_ore ?? 0) >= baseline.iron + 2 &&
          (s.production.completed.craft_wire ?? 0) >= baseline.wire + 1,
        180000
      );
      qa.check(
        'physical-delivery-mileage',
        made.production.units[id.rover].motion.odometer - baseline.odometer >= 10,
        { before: baseline.odometer, after: made.production.units[id.rover].motion.odometer }
      );
      qa.check('additional-conveyor-refine-fabricate', true, {
        completed: made.production.completed,
        delivered: made.production.ore.delivered,
        baseline,
      });
      await qa.inspect('processor');
      await qa.checkpoint('additional-wire-produced');
      await a(panel.getByRole('button', { name: 'Take 3 Wire to pack', exact: true }));
      const collected = await qa.waitFor(
        (s) =>
          s.inventory.filter((i) => i.id === 'wire').reduce((n, i) => n + i.quantity, 0) ===
          baseline.packWire + 3
      );
      qa.check(
        'additional-output-collected',
        (collected.production.units[id.processor].stock.wire ?? 0) === 0,
        {
          baseline,
          pack: collected.inventory,
          buffer: collected.production.units[id.processor].stock,
        }
      );
      const nonWire = (s) => s.inventory.filter((i) => i.id !== 'wire');
      qa.check(
        'haul-cycle-does-not-use-fixture-pack-inputs',
        JSON.stringify(nonWire(start)) === JSON.stringify(nonWire(collected)),
        { before: nonWire(start), after: nonWire(collected) }
      );
      for (const name of ['rover', 'refinery', 'processor']) await enable(name, false);
      await qa.waitFor((s) =>
        ['miner', 'rover', 'refinery', 'processor'].every((name) =>
          /Paused/.test(s.production.units[id[name]].status)
        )
      );
      const final = await qa.state();
      qa.check(
        'existing-paid-connections-reused',
        JSON.stringify(config(start)) === JSON.stringify(config(final)),
        { before: config(start), after: config(final) }
      );
      await a(panel.getByRole('button', { name: 'Close building inspector', exact: true }));
      await qa.walk();
      await settlePlayerSave(qa);
      await qa.checkpoint('material-only-collected-and-paused');
      qa.note(
        'Material-only exact continuation, not a fresh-save economy trial. Run conveyor-ui separately for final UI/readout/map evidence.'
      );
    },
    afterReload: reloadVerifier({ ...options, 'material-only': 'true' }),
  };
}
