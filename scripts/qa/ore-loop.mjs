import { chooseOption } from './ui-select.mjs';
import { gameplayActions } from './ui-actions.mjs';

/** Paid continuation. All writes are ordinary UI actions; module access is read-only. */
export async function runOreLoop(api) {
  const {
    page,
    state,
    waitState,
    capture,
    build,
    walkTo,
    aimPoint,
    inspect,
    closeMachine,
    report,
    priorReport,
    log,
  } = api;
  const initial = await state(),
    previous = priorReport?.oreLoop;
  const find = (type) => initial.sites.find((site) => site.blueprintId === type)?.id;
  const ids = previous?.initialIds ?? {
    storage: find('storage_depot_01'),
    processor: find('replicator_01'),
    rover: find('hauler_01'),
    landingPad: find('landing_pad_01'),
    oldMiners: initial.sites.filter((s) => s.blueprintId === 'excavator_01').map((s) => s.id),
  };
  if (
    !ids.storage ||
    !ids.processor ||
    !ids.rover ||
    !ids.landingPad ||
    initial.colony.settlers < 4
  )
    throw Error('Ore loop requires the funded four-resident colony, Terr-B/C/D/H and storage.');
  report.oreLoop = {
    ...previous,
    version: 1,
    completed: false,
    initialIds: ids,
    checks: (previous?.checks ?? [])
      .filter((c) => c.result === 'pass')
      .map((c) => ({ ...c, inheritedFrom: priorReport.label })),
    previousAttempts: [
      ...(previous?.previousAttempts ?? []),
      ...(previous?.checks ?? [])
        .filter((c) => c.result === 'fail')
        .map((c) => ({ ...c, sourceLabel: priorReport.label })),
    ],
    checkpoints: { ...(previous?.checkpoints ?? {}) },
    miners: { ...(previous?.miners ?? {}) },
    veins: { ...(previous?.veins ?? {}) },
    sites: { ...(previous?.sites ?? {}) },
    deliveryBaselines: { ...(previous?.deliveryBaselines ?? {}) },
    refining: { ...(previous?.refining ?? {}) },
    events: [],
    authorityBoundary: {
      reason:
        'Finite underground ore is a new authority feature. This continuation retains the paid colony save and starts a new feature-validation boundary; it does not claim unchanged source compatibility with the earlier late-game run.',
      sourceSave: report.continuedFrom,
      sourceLabel: priorReport?.label ?? null,
      inputMode: 'normal keyboard/pointer/UI',
      clockMode: 'real time; no injected ticks',
      resourceGrants: 0,
      costBypasses: 0,
    },
  };
  const loop = report.oreLoop;
  for (const id of Object.values(loop.miners))
    if (!initial.sites.some((s) => s.id === id))
      throw Error('Ore report/save mismatch: missing paid miner ' + id);
  for (const id of Object.values(loop.veins))
    if (!initial.production.ore?.deposits[id])
      throw Error('Ore report/save mismatch: missing saved vein ' + id);
  const has = (id) => loop.checks.some((c) => c.id === id && c.result === 'pass');
  const event = (name, details = {}) => {
    const e = { name, seconds: (Date.now() - (api.started ?? Date.now())) / 1000, ...details };
    loop.events.push(e);
    log(name, details);
  };
  const check = (id, pass, observed) => {
    loop.checks.push({ id, result: pass ? 'pass' : 'fail', observed });
    if (!pass) throw Error(id + ': ' + JSON.stringify(observed));
  };
  const checkpoint = async (name) => {
    loop.checkpoints[name] = { at: new Date().toISOString(), label: report.label };
    return capture('ore-' + name);
  };
  const { toggle, transfer, craft } = gameplayActions({ ...api, event });
  const close = async () => {
    if (await page.getByTestId('machine-menu-overlay').isVisible()) await closeMachine();
  };
  const rawCount = (s) => ({
    inventory: { iron: s.counts['Iron Ore'] ?? 0, silica: s.counts['Silica Ore'] ?? 0 },
    buffered: Object.values(s.production.units).reduce(
      (n, u) =>
        n +
        (u.stock.iron_ore ?? 0) +
        (u.stock.silica_ore ?? 0) +
        (u.cargo && ['iron_ore', 'silica_ore'].includes(u.cargo.itemId) ? u.cargo.quantity : 0),
      0
    ),
    spent: Object.values(s.production.ore?.deposits ?? {}).reduce((n, d) => n + d.spent, 0),
    delivered: s.production.ore?.delivered ?? { iron_ore: 0, silica_ore: 0 },
  });
  const canonical = (value) => JSON.stringify(sort(value));
  function sort(value) {
    if (Array.isArray(value)) return value.map(sort);
    if (value && typeof value === 'object')
      return Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((k) => [k, sort(value[k])])
      );
    return value;
  }
  async function waitReal(name, predicate, timeout = 420000) {
    const start = Date.now();
    let progress = start + 30000,
      last;
    while (Date.now() - start < timeout) {
      last = await state();
      if (predicate(last)) return last;
      if (Date.now() >= progress) {
        event(name + '-waiting', {
          elapsedSeconds: Math.round((Date.now() - start) / 1000),
          ore: rawCount(last),
          grid: last.grid,
          rover: last.production.units[ids.rover]?.status,
          minerStatus: Object.fromEntries(
            Object.entries(loop.miners).map(([kind, id]) => [
              kind,
              last.production.units[id]?.status,
            ])
          ),
        });
        await checkpoint(name + '-progress-' + Math.round((Date.now() - start) / 1000));
        progress = Date.now() + 30000;
      }
      await page.waitForTimeout(1000);
    }
    throw Error(
      name +
        ' timed out after real ' +
        timeout / 1000 +
        's: ' +
        JSON.stringify({
          ore: rawCount(last),
          units: last.production.units,
          grid: last.grid,
          shortage: last.colony.shortage,
        })
    );
  }
  async function openSurvey() {
    await close();
    await page.keyboard.press('KeyT');
    await page.getByTestId('ore-survey-panel').waitFor({ state: 'visible' });
  }
  if (!has('survey-no-ore-grant')) {
    const before = rawCount(await state());
    await openSurvey();
    await page.getByTestId('ore-survey-button').click();
    await waitState(
      (s) => !s.productionBusy && Object.keys(s.production.ore?.deposits ?? {}).length > 0,
      15000
    );
    const after = await state();
    check('survey-no-ore-grant', canonical(before) === canonical(rawCount(after)), {
      before,
      after: rawCount(after),
      known: Object.keys(after.production.ore.deposits).length,
    });
    await checkpoint('surveyed-without-resource-grants');
    await close();
  }
  for (const id of ids.oldMiners) await toggle(id, false);
  if (!has('legacy-collectors-paused')) {
    const paused = await state();
    check(
      'legacy-collectors-paused',
      ids.oldMiners.every((id) => paused.colony.disabled[id] === true),
      { ids: ids.oldMiners }
    );
    await checkpoint('legacy-collectors-paused');
  }
  async function candidate(itemId) {
    return page.evaluate(
      async ({ itemId, storageId }) => {
        const production = (await import('/src/stores/productionStore.ts')).useProductionStore(),
          buildings = (await import('/src/stores/buildingStore.ts')).useBuildingStore();
        const { oreToEngine, engineToOre } = await import('/src/models/terrain/OreCoordinates.ts'),
          { BuildRegistry } = await import('/src/models/building/BuildRegistry.ts'),
          { isExcavatedSector } = await import('/src/models/terrain/ExcavationSupport.ts');
        const storage = buildings.placedBuildings.find((s) => s.id === storageId),
          radius = BuildRegistry.getById('excavator_01').footprintRadius ?? 2;
        const options = [];
        for (const vein of Object.values(production.data.ore?.deposits ?? {})) {
          if (vein.itemId !== itemId || vein.spent >= vein.capacity) continue;
          const center = oreToEngine(vein);
          if (
            !center ||
            Math.hypot(center.x - storage.position.x, center.z - storage.position.z) > 50
          )
            continue;
          for (let angle = 0; angle < 32; angle++) {
            const a = (angle * Math.PI) / 16,
              p = { x: center.x + Math.cos(a) * 9, z: center.z + Math.sin(a) * 9 };
            if (Math.hypot(p.x - storage.position.x, p.z - storage.position.z) >= 68) continue;
            const ground = window.terrainManager?.sampleHeightAtEngine(p.x, p.z);
            if (!ground) continue;
            const metric = engineToOre({ x: p.x, y: ground.y, z: p.z });
            if (
              isExcavatedSector(
                production.data.excavation,
                metric.x,
                metric.z,
                Math.max(6, radius + 3.6)
              )
            )
              continue;
            if (
              buildings.placedBuildings.some(
                (s) =>
                  s.blueprintId !== 'hauler_01' &&
                  Math.hypot(s.position.x - p.x, s.position.z - p.z) <
                    radius + (BuildRegistry.getById(s.blueprintId)?.footprintRadius ?? 2) + 1.15
              )
            )
              continue;
            if (Math.hypot(p.x - center.x, p.z - center.z) < vein.radius + radius + 0.7) continue;
            const samples = [
              [radius, 0],
              [-radius, 0],
              [0, radius],
              [0, -radius],
            ].map(([x, z]) => window.terrainManager.sampleHeightAtEngine(p.x + x, p.z + z)?.y);
            if (samples.some((y) => y === undefined)) continue;
            const slope = Math.max(...samples) - Math.min(...samples);
            options.push({
              veinId: vein.id,
              point: { ...p, y: ground.y, local: true },
              score: Math.hypot(p.x - storage.position.x, p.z - storage.position.z) + slope * 10,
              vein: {
                itemId: vein.itemId,
                center: { x: center.x, y: center.y, z: center.z },
                radius: vein.radius,
                capacity: vein.capacity,
                spent: vein.spent,
              },
            });
          }
        }
        options.sort((a, b) => a.score - b.score);
        return options[0] ?? null;
      },
      { itemId, storageId: ids.storage }
    );
  }
  async function ensureSecondMinerIron() {
    const s = await state(),
      needed = await page.evaluate(
        async () =>
          (await import('/src/models/building/BuildRegistry.ts')).BuildRegistry.getById(
            'excavator_01'
          ).resourceCost.Iron ?? 0
      );
    const missing = Math.max(
      0,
      needed - (s.counts.Iron ?? 0) - (s.production.units[ids.storage]?.stock.iron ?? 0)
    );
    if (!missing) return;
    const collect = Math.max(0, missing * 2 - (s.counts['Iron Ore'] ?? 0));
    if (collect) {
      await waitReal(
        'second-miner-feedstock',
        (x) => (x.production.units[ids.storage]?.stock.iron_ore ?? 0) >= collect,
        90000
      );
      await transfer(ids.storage, 'iron_ore', collect, 'withdraw');
    }
    await craft('refine_iron_ore', missing);
    event('second-miner-paid-ore-funding', { raw: missing * 2, iron: missing });
  }
  async function prepareMiner(kind, itemId) {
    if (!loop.veins[kind]) {
      const chosen = await candidate(itemId);
      if (!chosen)
        throw Error(
          'No safe loaded ' +
            itemId +
            ' vein beside the funded storage. Survey more ground through the UI.'
        );
      loop.veins[kind] = chosen.veinId;
      loop.sites[kind] = chosen;
      await checkpoint(kind + '-site-planned');
    }
    let miner = loop.miners[kind];
    if (!miner) {
      const matching = (await state()).sites.find(
        (site) =>
          site.blueprintId === 'excavator_01' &&
          Math.hypot(
            site.position.x - loop.sites[kind].point.x,
            site.position.z - loop.sites[kind].point.z
          ) < 3
      );
      if (matching) miner = matching.id;
      else {
        if (kind === 'silica') await ensureSecondMinerIron();
        miner = await build('excavator_01', loop.sites[kind].point);
      }
      loop.miners[kind] = miner;
      check(kind + '-paid-miner-built', !!(await state()).sites.find((s) => s.id === miner), {
        id: miner,
        vein: loop.veins[kind],
        planned: loop.sites[kind],
      });
      await checkpoint(kind + '-paid-miner-built');
    }
    if (!has(kind + '-target-saved')) {
      await inspect(miner);
      await chooseOption(page.getByTestId('excavator-resource-target'), itemId);
      const saved = await waitState(
        (s) => !s.productionBusy && s.production.units[miner]?.oreDepositId === loop.veins[kind],
        10000
      );
      check(
        kind + '-target-saved',
        saved.production.units[miner].oreDepositId === loop.veins[kind],
        { id: miner, veinId: loop.veins[kind], unit: saved.production.units[miner] }
      );
      await checkpoint(kind + '-target-saved');
      await close();
    }
    await toggle(miner, true);
    return miner;
  }
  async function routeRover(kind, itemId, miner) {
    if (has(kind + '-actual-rover-delivery')) return;
    await toggle(ids.rover, false);
    await inspect(ids.rover);
    const current = await state();
    if (current.production.units[ids.rover]?.cargo) {
      await page
        .getByRole('button', { name: 'Recover onboard cargo to inventory', exact: true })
        .click();
      await waitState((s) => !s.productionBusy && !s.production.units[ids.rover]?.cargo, 10000);
      event('recovered-onboard-cargo', { cargo: current.production.units[ids.rover].cargo });
    }
    const panel = page.getByTestId('production-panel');
    await chooseOption(panel.getByRole('combobox', { name: 'Pickup buffer', exact: true }), miner);
    await chooseOption(panel
      .getByRole('combobox', { name: 'Drop-off buffer', exact: true }), ids.storage);
    await chooseOption(panel.getByRole('combobox', { name: 'Cargo resource', exact: true }), itemId);
    if (loop.deliveryBaselines[itemId] === undefined)
      loop.deliveryBaselines[itemId] = (await state()).production.ore?.delivered[itemId] ?? 0;
    await panel.getByRole('button', { name: 'Save transport route', exact: true }).click();
    await waitState(
      (s) =>
        !s.productionBusy &&
        s.production.units[ids.rover]?.sourceId === miner &&
        s.production.units[ids.rover]?.destinationId === ids.storage &&
        s.production.units[ids.rover]?.itemId === itemId,
      10000
    );
    await close();
    await toggle(miner, true);
    await toggle(ids.rover, true);
    await checkpoint(kind + '-paid-rover-route');
    const delivered = await waitReal(
      kind + '-rover-delivery',
      (s) =>
        (s.production.ore?.delivered[itemId] ?? 0) >= loop.deliveryBaselines[itemId] + 4 &&
        (s.production.units[ids.storage]?.stock[itemId] ?? 0) >= 2
    );
    check(
      kind + '-actual-rover-delivery',
      delivered.production.ore.delivered[itemId] >= loop.deliveryBaselines[itemId] + 4,
      {
        before: loop.deliveryBaselines[itemId],
        after: delivered.production.ore.delivered[itemId],
        storage: delivered.production.units[ids.storage].stock,
        rover: delivered.production.units[ids.rover],
      }
    );
    await checkpoint(kind + '-actual-rover-delivery');
  }
  async function collectRefinedOutput(kind, output) {
    const order = loop.refining[kind];
    if (!order || order.outputCollected) return;
    const snapshot = await state();
    if ((snapshot.production.units[ids.processor]?.stock[output] ?? 0) >= 1) {
      await transfer(ids.processor, output, 1, 'withdraw');
      order.outputCollected = true;
      await checkpoint(kind + '-refined-output-collected');
    }
  }
  async function refine(kind, itemId, recipeId, output) {
    const key = kind + '-automatic-refining';
    if (has(key)) {
      await collectRefinedOutput(kind, output);
      return;
    }
    let order = loop.refining[kind];
    if (!order) {
      order = {
        baselineCompleted: (await state()).production.completed[recipeId] ?? 0,
        inputLoaded: false,
      };
      loop.refining[kind] = order;
      await checkpoint(kind + '-processor-order-planned');
    }
    let current = await state();
    if ((current.production.completed[recipeId] ?? 0) <= order.baselineCompleted) {
      const missing = Math.max(
        0,
        2 - (current.production.units[ids.processor]?.stock[itemId] ?? 0)
      );
      if (missing) {
        const name = itemId === 'iron_ore' ? 'Iron Ore' : 'Silica Ore',
          inPack = current.counts[name] ?? 0;
        // Reconcile real custody after interruption: already collected input stays
        // in the pack; already loaded input stays in Terr-B. Never debit twice.
        if (inPack < missing) await transfer(ids.storage, itemId, missing - inPack, 'withdraw');
        await transfer(ids.processor, itemId, missing, 'deposit');
      }
      order.inputLoaded = true;
      await checkpoint(kind + '-processor-fed');
      current = await state();
      if ((current.production.completed[recipeId] ?? 0) <= order.baselineCompleted) {
        if ((current.production.units[ids.processor]?.stock[itemId] ?? 0) < 2)
          throw Error('Processor input transfer was not accepted for ' + kind);
        await inspect(ids.processor);
        const panel = page.getByTestId('production-panel');
        await chooseOption(panel
          .getByRole('combobox', { name: 'Automatic recipe', exact: true }), recipeId);
        await panel
          .getByRole('spinbutton', { name: 'Batches (0 stops order)', exact: true })
          .fill('1');
        await panel.getByRole('button', { name: 'Save batch order', exact: true }).click();
        await close();
        await toggle(ids.processor, true);
        await checkpoint(kind + '-automatic-batch-ordered');
        await waitReal(
          kind + '-automatic-batch',
          (snapshot) => (snapshot.production.completed[recipeId] ?? 0) > order.baselineCompleted,
          90000
        );
      }
    }
    const finished = await state();
    check(
      key,
      (finished.production.completed[recipeId] ?? 0) > order.baselineCompleted &&
        finished.production.units[ids.processor]?.recipeId === recipeId &&
        finished.production.units[ids.processor]?.batches === 0,
      {
        recipeId,
        before: order.baselineCompleted,
        after: finished.production.completed[recipeId],
        processor: finished.production.units[ids.processor],
      }
    );
    await checkpoint(kind + '-automatic-refining');
    await collectRefinedOutput(kind, output);
  }
  if (!has('iron-finite-depletion')) {
    const miner = await prepareMiner('iron', 'iron_ore');
    await routeRover('iron', 'iron_ore', miner);
    await refine('iron', 'iron_ore', 'refine_iron_ore', 'iron');
    const exhausted = await waitReal(
      'iron-finite-depletion',
      (s) => s.production.ore?.deposits[loop.veins.iron]?.spent === 48
    );
    check(
      'iron-finite-depletion',
      exhausted.production.ore.deposits[loop.veins.iron].spent === 48,
      {
        vein: exhausted.production.ore.deposits[loop.veins.iron],
        unit: exhausted.production.units[miner],
      }
    );
    await checkpoint('iron-vein-exhausted');
  }
  if (!has('iron-depletion-no-extra-output')) {
    const before = await state(),
      ore = before.production.ore.deposits[loop.veins.iron],
      produced = before.production.units[loop.miners.iron]?.produced?.iron_ore ?? 0,
      removed = before.production.excavation?.removedVolume ?? 0;
    await page.waitForTimeout(6500);
    const after = await state();
    check(
      'iron-depletion-no-extra-output',
      after.production.ore.deposits[loop.veins.iron].spent === 48 &&
        (after.production.units[loop.miners.iron]?.produced?.iron_ore ?? 0) === produced &&
        (after.production.excavation?.removedVolume ?? 0) === removed,
      {
        before: { ore, produced, removed },
        after: {
          ore: after.production.ore.deposits[loop.veins.iron],
          produced: after.production.units[loop.miners.iron]?.produced,
          removed: after.production.excavation?.removedVolume,
        },
      }
    );
    await checkpoint('iron-exhaustion-stable');
  }
  await collectRefinedOutput('iron', 'iron');
  await toggle(loop.miners.iron, false);
  if (!has('silica-automatic-refining')) {
    const miner = await prepareMiner('silica', 'silica_ore');
    await routeRover('silica', 'silica_ore', miner);
    await refine('silica', 'silica_ore', 'refine_silica_ore', 'silicon');
  }
  await collectRefinedOutput('silica', 'silicon');
  for (const id of [...ids.oldMiners, ...Object.values(loop.miners), ids.rover])
    await toggle(id, false);
  if (!loop.frozenOre) {
    await waitState((snapshot) => !snapshot.productionBusy && !snapshot.utilityBusy, 10000);
    // Let an already queued paid transaction finish after the normal power toggles.
    await page.waitForTimeout(1250);
    await waitState((snapshot) => !snapshot.productionBusy && !snapshot.utilityBusy, 10000);
    loop.frozenOre = (await state()).production.ore;
    loop.frozenOreJSON = canonical(loop.frozenOre);
    await checkpoint('ledger-frozen-for-travel');
  }
  async function prototypeTransfer() {
    const receiptsBefore = await page.evaluate(
      () => window.__lateAudit?.trustedAtlasTransfers?.length ?? 0
    );
    const map = page.locator('.orbital-map');
    await map.waitFor({ state: 'visible' });
    const risk = map.locator('.prototype-section input[type="checkbox"]');
    if (await risk.isVisible()) await risk.check();
    await map.getByRole('button', { name: 'Fly shuttle to destination', exact: true }).click();
    await Promise.race([
      map.waitFor({ state: 'hidden', timeout: 90000 }),
      map
        .locator('.prototype-section [role="alert"]')
        .waitFor({ state: 'visible', timeout: 90000 })
        .then(async () => {
          throw Error(
            'Shuttle flight: ' +
              (await map.locator('.prototype-section [role="alert"]').innerText())
          );
        }),
    ]);
    // Closing the atlas begins departure; only the flight overlay ending means landed.
    await page.locator('.arrival').waitFor({ state: 'hidden', timeout: 90000 });
    await waitState((s) => !s.app.isWorldLoading, 90000);
    const proof = await page.evaluate(() => ({
      transfers: window.__lateAudit?.trustedAtlasTransfers ?? [],
      forbidden: window.__lateAudit?.forbiddenCalls ?? ['missing travel guard'],
    }));
    const receipt = proof.transfers.at(-1);
    if (
      proof.transfers.length !== receiptsBefore + 1 ||
      !receipt?.trusted ||
      receipt.outcome !== 'succeeded' ||
      proof.forbidden.length
    )
      throw Error('Travel did not pass the trusted UI-only audit: ' + JSON.stringify(proof));
    return { receipt, forbiddenCalls: proof.forbidden.length };
  }
  if (!has('travel-out-ore-persistence')) {
    await openSurvey();
    const showAll = page.getByRole('button', { name: /^Show all \d+ known veins$/ });
    if (await showAll.isVisible()) await showAll.click();
    await page
      .getByTestId('ore-vein-' + loop.veins.iron)
      .getByRole('button', { name: 'Mark surface waypoint', exact: true })
      .click();
    await close();
    await page.keyboard.press('KeyM');
    const originBefore = (await state()).origin;
    // Use the real survey controls to leave the mined terrain sectors, not just rebase
    // a few metres to the vein marker. No destination or avatar state is injected.
    await page.getByRole('button', { name: 'Inspect surface ↗', exact: true }).click();
    const surface = page.locator('.surface-survey');
    await surface.waitFor({ state: 'visible' });
    await page
      .locator('.orbital-map[data-view="surface"][data-transitioning="false"]')
      .waitFor({ state: 'visible' });
    for (
      let zoom = 0;
      zoom < 30 && Number(await surface.getAttribute('data-detail-span')) > 256;
      zoom++
    )
      await page.getByLabel('Zoom in on surface', { exact: true }).click();
    const detailSpan = Number(await surface.getAttribute('data-detail-span'));
    if (!(detailSpan >= 96 && detailSpan <= 256))
      throw Error('Unexpected local survey scale: ' + detailSpan);
    const canvas = page.getByLabel(
      'Surface survey. Drag to pan, scroll to zoom, click to select a destination.',
      { exact: true }
    );
    const rect = await canvas.boundingBox();
    if (!rect) throw Error('No surface survey canvas');
    for (let pan = 0; pan < 3; pan++) {
      await page.mouse.move(rect.x + rect.width * 0.82, rect.y + rect.height * 0.45);
      await page.mouse.down();
      await page.mouse.move(rect.x + rect.width * 0.18, rect.y + rect.height * 0.45, { steps: 20 });
      await page.mouse.up();
      await page.waitForTimeout(750);
    }
    await canvas.click({ position: { x: rect.width * 0.5, y: rect.height * 0.45 } });
    event('distant-ore-travel-destination-selected', {
      originBefore,
      detailSpan,
      coordinates: await page.locator('.orbital-map .coords').innerText(),
    });
    await checkpoint('distant-destination-selected');
    const trustedTravel = await prototypeTransfer();
    const after = await state();
    const dx = Math.abs(after.origin.x - originBefore.x);
    const distance = Math.hypot(Math.min(dx, 18432 - dx), after.origin.z - originBefore.z);
    check(
      'travel-out-ore-persistence',
      distance >= 128 && canonical(after.production.ore) === loop.frozenOreJSON,
      {
        trustedTravel,
        originBefore,
        origin: after.origin,
        distance,
        ore: after.production.ore,
      }
    );
    await checkpoint('ore-ledger-after-outbound-travel');
  }
  if (!has('travel-return-ore-persistence')) {
    await page.keyboard.press('KeyM');
    const map = page.locator('.orbital-map');
    await map.waitFor({ state: 'visible' });
    const landingName = await page.evaluate(
      async () =>
        (await import('/src/models/building/BuildRegistry.ts')).BuildRegistry.getById(
          'landing_pad_01'
        ).name
    );
    await map
      .locator('.site-list')
      .getByRole('button')
      .filter({ hasText: landingName })
      .first()
      .click();
    const trustedTravel = await prototypeTransfer();
    const after = await state();
    check('travel-return-ore-persistence', canonical(after.production.ore) === loop.frozenOreJSON, {
      trustedTravel,
      origin: after.origin,
      ore: after.production.ore,
    });
    await checkpoint('ore-ledger-after-return-travel');
  }
  if (!has('reload-ore-persistence')) {
    await page.reload();
    await page.locator('.play .button').first().click();
    await page.waitForFunction(() => window.__GAME_DEBUG__?.getState().isPlayerSpawned, null, {
      timeout: 90000,
    });
    await waitState((s) => !s.app.isWorldLoading && !s.productionBusy, 90000);
    await api.observe?.();
    const restored = await state();
    check('reload-ore-persistence', canonical(restored.production.ore) === loop.frozenOreJSON, {
      ore: restored.production.ore,
      quests: restored.quests,
    });
    await checkpoint('ore-ledger-after-reload');
  }
  const final = await state(),
    questIDs = ['ore-survey', 'ore-extraction', 'ore-logistics', 'ore-refining'];
  check(
    'ore-quest-chain',
    questIDs.every((id) => final.quests.some((q) => q.id === id && q.complete)),
    {
      quests: final.quests.filter((q) => questIDs.includes(q.id)),
      delivered: final.production.ore.delivered,
      completed: final.production.completed,
    }
  );
  check(
    'paid-colony-remains-supported',
    final.colony.settlers >= 4 && !final.colony.shortage.active,
    { settlers: final.colony.settlers, shortage: final.colony.shortage, grid: final.grid }
  );
  loop.completed = true;
  report.completed = true;
  await checkpoint('paid-loop-complete');
  event('paid-ore-loop-complete', { veins: loop.veins, miners: loop.miners });
}
