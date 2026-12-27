import { chooseOption } from './ui-select.mjs';
import { gameplayActions } from './ui-actions.mjs';

/** Paid starter continuation: all mutations are normal UI; module reads inspect state. */
export async function runFreshAutomation(api, ids) {
  const { page, state, waitState, capture, inspect, closeMachine, report, priorReport, log,
    repeat = false, constructionProof = false, prepareService = false, atlasDiagnostic = false,
    expansionPoint = { x: -36, z: 18 } } = api;
  if (!Number.isFinite(expansionPoint.x) || !Number.isFinite(expansionPoint.z))
    throw Error('Expansion coordinates must be finite.');
  const previous = priorReport?.freshAutomation;
  const audit = report.freshAutomation = {
    version: 3, completed: false, ids: previous?.ids ?? ids,
    checks: repeat ? [] : (previous?.checks ?? []).filter((c) => c.result === 'pass'),
    veinId: previous?.veinId,
    expansionId: repeat ? undefined : previous?.expansionId,
    expansionPoint,
    serviceDepotId: previous?.serviceDepotId,
    atlasDiagnostic: repeat ? undefined : previous?.atlasDiagnostic,
    loopMode: repeat ? 'repeat from retained paid state' : 'fresh-save continuation',
    ...Object.fromEntries(['deliveryBaseline', 'refineBaseline', 'oreSpentBaseline', 'oreStockBaseline',
      'refinerStockBaseline', 'refinedStockBaseline'].map((key) => [key, repeat ? undefined : previous?.[key]])),
    authority: { input: 'ordinary keyboard/pointer/UI', clock: 'real time', grants: 0, costBypasses: 0 },
  };
  ids = audit.ids;
  const has = (id) => audit.checks.some((c) => c.id === id && c.result === 'pass');
  const check = (id, pass, observed) => {
    audit.checks.push({ id, result: pass ? 'pass' : 'fail', observed });
    if (!pass) throw Error(id + ': ' + JSON.stringify(observed));
  };
  const checkpoint = (name) => capture('fresh-automation-' + name);
  const { toggle, transfer } = gameplayActions(api);
  async function waitReal(name, predicate, timeout = 240000) {
    const start = Date.now(); let next = start + 30000, last;
    while (Date.now() - start < timeout) {
      if (api.pauseRequested && await api.pauseRequested())
        throw Error('Cooperative QA pause requested; exporting the current paid checkpoint.');
      last = await state(); if (predicate(last)) return last;
      if (Date.now() >= next) {
        log(name + '-waiting', { grid: last.grid, units: Object.fromEntries(
          Object.entries(last.production.units).map(([id, unit]) => [id, {
            stock: unit.stock, status: unit.status, progress: unit.progress,
            energyWh: unit.energyWh, cargo: unit.cargo, speed: unit.motion?.speed,
          }])) });
        await checkpoint(name + '-progress'); next = Date.now() + 30000;
      }
      await page.waitForTimeout(1000);
    }
    throw Error(name + ' timed out: ' + JSON.stringify(last.production.units));
  }
  async function observeAtlasCutting() {
    const sceneCounts = () => page.evaluate(() => {
      const scene = window.scene;
      return { meshes: scene.meshes.length, transforms: scene.transformNodes.length,
        materials: scene.materials.length, textures: scene.textures.length,
        volumeParents: scene.meshes.filter((m) => m.name.startsWith('volumetric-terrain:')).map((m) => ({
          id: m.uniqueId, name: m.name,
          activeDisposeObservers: m.onDisposeObservable.observers.filter((o) => !o._willBeUnregistered).length,
        })) };
    });
    const workCounts = (s) => ({
      ore: Object.fromEntries(Object.entries(s.production.ore.deposits).map(([id, d]) => [id, { spent: d.spent, capacity: d.capacity }])),
      uniqueCuts: new Set(Object.values(s.production.excavation.patches).flatMap((p) => p.cuts.map((c) => c.id))).size,
      removedVolume: s.production.excavation.removedVolume,
      miner: s.production.units[ids.miner],
    });
    const before = { scene: await sceneCounts(), work: workCounts(await state()) };
    await page.locator('#canvas').focus(); await page.keyboard.press('KeyM');
    await page.locator('.orbital-map').waitFor({ state: 'visible' });
    let raf;
    try {
      await page.evaluate(() => {
        const sample = window.__freshAtlasSample = { start: performance.now(), previous: null, gaps: [], frame: 0 };
        const frame = (time) => {
          if (sample.previous !== null) sample.gaps.push(time - sample.previous);
          sample.previous = time; sample.frame = requestAnimationFrame(frame);
        };
        sample.frame = requestAnimationFrame(frame);
      });
      await page.waitForTimeout(18000);
    } finally {
      raf = await page.evaluate(() => {
        const sample = window.__freshAtlasSample;
        if (!sample) return { durationMs: 0, gaps: [] };
        cancelAnimationFrame(sample.frame); delete window.__freshAtlasSample;
        return { durationMs: performance.now() - sample.start, gaps: sample.gaps };
      });
      await page.locator('.orbital-map .close-atlas').click();
      await page.locator('.orbital-map').waitFor({ state: 'hidden' });
    }
    const after = { scene: await sceneCounts(), work: workCounts(await state()) };
    const current = new Map(after.scene.volumeParents.map((p) => [p.id, p]));
    const sorted = [...raf.gaps].sort((a,b) => a-b);
    audit.atlasDiagnostic = { label: 'Uncalibrated concurrent diagnostic; normal M atlas; requested18s; no timing gate',
      before, after, raf: { ...raf, maxGapMs: Math.max(0, ...raf.gaps),
        p95GapMs: sorted[Math.floor((sorted.length - 1) * 0.95)] ?? 0 },
      unchangedParents: before.scene.volumeParents.filter((p) => current.has(p.id)).map((p) => ({
        ...p, afterActiveDisposeObservers: current.get(p.id).activeDisposeObservers,
        delta: current.get(p.id).activeDisposeObservers - p.activeDisposeObservers,
      })),
    };
    await checkpoint('atlas-cutting-diagnostic');
  }
  await toggle(ids.rover, false); await toggle(ids.miner, false);
  if ((await state()).production.units[ids.rover]?.cargo) {
    const rover = (await state()).production.units[ids.rover];
    if (!rover.sourceId || !rover.destinationId || !rover.itemId)
      throw Error('Retained cargo needs its original valid delivery route before this audit can continue.');
    await toggle(ids.rover, true);
    await api.walkTo({ x: -12, z: -8 });
    await waitReal('finish-retained-delivery', (s) => !s.production.units[ids.rover]?.cargo &&
      (s.production.units[rover.sourceId]?.stock[rover.itemId] ?? 0) === 0);
    await toggle(ids.rover, false);
    await checkpoint('retained-cargo-delivered');
  }
  if (prepareService && !has('funded-rover-charge') &&
      ((await state()).production.units[ids.rover]?.energyWh ?? 200) < 150) {
    let s = await state();
    audit.serviceDepotId ??= s.sites.find((site) => site.blueprintId === 'rover_pad_01')?.id;
    if (!audit.serviceDepotId) {
      // The retained08 save has eight paid ore units in B. Four timed batches
      // plus one stored Iron fund H; its Silicon is crafted through the normal hub.
      const have = (s.production.units[ids.processor]?.stock.iron ?? 0) +
        (s.production.units[ids.storage]?.stock.iron ?? 0) + (s.counts.Iron ?? 0);
      const batches = Math.max(0, 5 - have);
      if (batches) {
        if ((s.production.units[ids.processor]?.stock.iron_ore ?? 0) < batches * 2)
          throw Error('Funded depot preparation needs more raw ore in Terr-B.');
        const completed = s.production.completed.refine_iron_ore ?? 0;
        const active = s.production.units[ids.processor];
        if (active.recipeId !== 'refine_iron_ore' || active.batches !== batches) {
          await inspect(ids.processor);
          const panel = page.getByTestId('production-panel');
          await chooseOption(panel.getByRole('combobox', { name: 'Automatic recipe', exact: true }), 'refine_iron_ore');
          await panel.getByRole('spinbutton', { name: 'Batches (0 stops order)', exact: true }).fill(String(batches));
          await panel.getByRole('button', { name: 'Save batch order', exact: true }).click();
          await closeMachine();
        }
        await waitReal('depot-metals', (s) => (s.production.completed.refine_iron_ore ?? 0) >= completed + batches);
      }
      s = await state();
      const iron = s.production.units[ids.processor]?.stock.iron ?? 0;
      if (iron) await transfer(ids.processor, 'iron', iron, 'withdraw');
      audit.serviceDepotId = await api.build('rover_pad_01', { x: -42, z: -8 });
      await checkpoint('paid-service-depot');
    }
    await toggle(audit.serviceDepotId, true);
    const before = await state(), beforeRover = before.production.units[ids.rover];
    await inspect(ids.rover);
    const panel = page.getByTestId('production-panel');
    await chooseOption(panel.getByRole('combobox', { name: 'Pickup buffer', exact: true }), ids.miner);
    await chooseOption(panel.getByRole('combobox', { name: 'Drop-off buffer', exact: true }), ids.storage);
    await chooseOption(panel.getByRole('combobox', { name: 'Cargo resource', exact: true }), 'iron_ore');
    await panel.getByRole('button', { name: 'Save transport route', exact: true }).click();
    await waitState((s) => !s.productionBusy && s.production.units[ids.rover]?.sourceId === ids.miner, 15000);
    await closeMachine(); await toggle(ids.rover, true);
    await api.walkTo({ x: -12, z: -8 });
    // Depart normally toward the next, currently empty ore pickup. The existing
    // service controller diverts below its real 25% threshold; no charge command
    // or direct battery mutation is injected.
    s = await waitReal('powered-depot-charge', (s) =>
      (s.production.units[ids.rover]?.energyWh ?? 0) >= 190 &&
      (s.production.units[ids.rover]?.chargedWh ?? 0) > (beforeRover.chargedWh ?? 0) + 100 &&
      !s.production.units[ids.rover]?.service, 360000);
    await toggle(ids.rover, false);
    check('funded-rover-charge', s.production.units[ids.rover].motion.odometer > beforeRover.motion.odometer + 1,
      { depot: audit.serviceDepotId, before: beforeRover, after: s.production.units[ids.rover], grid: s.grid });
    await checkpoint('funded-rover-charge');
  }
  if (!has('targeted-powered-ore')) {
    const existing = (await state()).production.units[ids.miner]?.stock.regolith ?? 0;
    if (existing) await transfer(ids.miner, 'regolith', existing, 'withdraw');
    audit.veinId ??= await page.evaluate(async (id) => {
      const p = (await import('/src/stores/productionStore.ts')).useProductionStore();
      const sites = (await import('/src/stores/buildingStore.ts')).useBuildingStore().placedBuildings;
      const { oreToEngine } = await import('/src/models/terrain/OreCoordinates.ts');
      const miner = sites.find((s) => s.id === id);
      return Object.values(p.data.ore.deposits).filter((d) => d.itemId === 'iron_ore' && d.spent < d.capacity)
        .map((d) => ({ d, point: oreToEngine(d) })).filter(({point}) => point &&
          Math.hypot(point.x-miner.position.x,point.z-miner.position.z) >= 6 &&
          Math.hypot(point.x-miner.position.x,point.z-miner.position.z) <= 24)
        .sort((a,b) => Math.hypot(a.point.x-miner.position.x,a.point.z-miner.position.z) -
          Math.hypot(b.point.x-miner.position.x,b.point.z-miner.position.z))[0]?.d.id;
    }, ids.miner);
    if (!audit.veinId) throw Error('Starter Terr-C has no surveyed Iron Ore within 6–24 m; relocation is needed.');
    await inspect(ids.miner);
    await chooseOption(page.getByTestId('excavator-resource-target'), audit.veinId);
    await page.getByTestId('save-excavator-resource-target').click();
    await waitState((s) => !s.productionBusy && s.production.units[ids.miner]?.oreDepositId === audit.veinId, 15000);
    await closeMachine();
    const before = await state();
    audit.oreSpentBaseline ??= before.production.ore.deposits[audit.veinId].spent;
    audit.oreStockBaseline ??= before.production.units[ids.miner]?.stock.iron_ore ?? 0;
    await toggle(ids.miner, true);
    const s = await state();
    check('targeted-powered-ore', s.grid.efficiency > 0, { grid: s.grid, miner: s.production.units[ids.miner], veinId: audit.veinId });
    await checkpoint('targeted');
  }
  if (!has('finite-physical-extraction')) {
    const current = await state();
    audit.oreSpentBaseline ??= current.production.ore.deposits[audit.veinId].spent;
    audit.oreStockBaseline ??= current.production.units[ids.miner]?.stock.iron_ore ?? 0;
    await toggle(ids.miner, true);
    if (atlasDiagnostic && !audit.atlasDiagnostic) await observeAtlasCutting();
    const s = await waitReal('ore-extraction', (s) => (s.production.units[ids.miner]?.stock.iron_ore ?? 0) >= audit.oreStockBaseline + 6);
    await toggle(ids.miner, false);
    const d = s.production.ore.deposits[audit.veinId];
    check('finite-physical-extraction', d.spent >= audit.oreSpentBaseline + 6 && d.spent <= d.capacity &&
      Object.keys(s.production.excavation.patches ?? {}).length > 0,
      { deposit: d, miner: s.production.units[ids.miner], patches: Object.keys(s.production.excavation.patches ?? {}) });
    await checkpoint('mined');
  }
  if (!has('physical-ore-delivery')) {
    await inspect(ids.rover);
    const panel = page.getByTestId('production-panel');
    await chooseOption(panel.getByRole('combobox', { name: 'Pickup buffer', exact: true }), ids.miner);
    await chooseOption(panel.getByRole('combobox', { name: 'Drop-off buffer', exact: true }), ids.storage);
    await chooseOption(panel.getByRole('combobox', { name: 'Cargo resource', exact: true }), 'iron_ore');
    audit.deliveryBaseline ??= (await state()).production.ore.delivered.iron_ore ?? 0;
    await panel.getByRole('button', { name: 'Save transport route', exact: true }).click();
    await waitState((s) => !s.productionBusy && s.production.units[ids.rover]?.itemId === 'iron_ore', 15000);
    await closeMachine(); await toggle(ids.rover, true);
    await api.walkTo({ x: -12, z: -8 });
    const s = await waitReal('ore-haul', (s) => !s.production.units[ids.rover]?.cargo &&
      (s.production.units[ids.miner]?.stock.iron_ore ?? 0) === 0 &&
      (s.production.ore.delivered.iron_ore ?? 0) >= audit.deliveryBaseline + 4 &&
      (s.production.units[ids.storage]?.stock.iron_ore ?? 0) >= 4);
    await toggle(ids.rover, false);
    check('physical-ore-delivery', true, { delivered: s.production.ore.delivered, storage: s.production.units[ids.storage], rover: s.production.units[ids.rover] });
    await checkpoint('delivered');
  }
  if (!has('physical-refiner-feed')) {
    audit.refinerStockBaseline ??= (await state()).production.units[ids.processor]?.stock.iron_ore ?? 0;
    await inspect(ids.rover);
    const panel = page.getByTestId('production-panel');
    await chooseOption(panel.getByRole('combobox', { name: 'Pickup buffer', exact: true }), ids.storage);
    await chooseOption(panel.getByRole('combobox', { name: 'Drop-off buffer', exact: true }), ids.processor);
    await chooseOption(panel.getByRole('combobox', { name: 'Cargo resource', exact: true }), 'iron_ore');
    await panel.getByRole('button', { name: 'Save transport route', exact: true }).click();
    await waitState((s) => !s.productionBusy && s.production.units[ids.rover]?.destinationId === ids.processor, 15000);
    await closeMachine(); await toggle(ids.rover, true);
    await api.walkTo({ x: -12, z: -8 });
    const s = await waitReal('refiner-feed', (s) => !s.production.units[ids.rover]?.cargo &&
      (s.production.units[ids.storage]?.stock.iron_ore ?? 0) === 0 &&
      (s.production.units[ids.processor]?.stock.iron_ore ?? 0) >= audit.refinerStockBaseline + 4);
    await toggle(ids.rover, false);
    check('physical-refiner-feed', true, { processor: s.production.units[ids.processor],
      storage: s.production.units[ids.storage], rover: s.production.units[ids.rover] });
    await checkpoint('refiner-fed');
  }
  if (!has('powered-ore-refining')) {
    await inspect(ids.processor);
    const panel = page.getByTestId('production-panel');
    await chooseOption(panel.getByRole('combobox', { name: 'Automatic recipe', exact: true }), 'refine_iron_ore');
    await panel.getByRole('spinbutton', { name: 'Batches (0 stops order)', exact: true }).fill('1');
    audit.refineBaseline ??= (await state()).production.completed.refine_iron_ore ?? 0;
    audit.refinedStockBaseline ??= (await state()).production.units[ids.processor]?.stock.iron ?? 0;
    await panel.getByRole('button', { name: 'Save batch order', exact: true }).click();
    await closeMachine();
    const s = await waitReal('ore-refine', (s) => (s.production.completed.refine_iron_ore ?? 0) >= audit.refineBaseline + 1 &&
      (s.production.units[ids.processor]?.stock.iron ?? 0) >= audit.refinedStockBaseline + 1, 90000);
    check('powered-ore-refining', true, { grid: s.grid, unit: s.production.units[ids.processor], completed: s.production.completed.refine_iron_ore });
    await checkpoint('refined');
  }
  if (constructionProof && !has('storage-funded-expansion')) {
    const materials = await state();
    const shortfall = Math.max(0, 2 - (materials.production.units[ids.processor]?.stock.iron ?? 0) -
      (materials.production.units[ids.storage]?.stock.iron ?? 0) - (materials.counts.Iron ?? 0));
    if (shortfall) {
      if ((materials.production.units[ids.processor]?.stock.iron_ore ?? 0) < shortfall * 2)
        throw Error('Storage expansion needs additional paid ore inputs.');
      const completed = materials.production.completed.refine_iron_ore ?? 0;
      await inspect(ids.processor);
      const panel = page.getByTestId('production-panel');
      await chooseOption(panel.getByRole('combobox', { name: 'Automatic recipe', exact: true }), 'refine_iron_ore');
      await panel.getByRole('spinbutton', { name: 'Batches (0 stops order)', exact: true }).fill(String(shortfall));
      await panel.getByRole('button', { name: 'Save batch order', exact: true }).click();
      await closeMachine();
      await waitReal('expansion-metals', (s) => (s.production.completed.refine_iron_ore ?? 0) >= completed + shortfall);
    }
    await inspect(ids.rover);
    const panel = page.getByTestId('production-panel');
    await chooseOption(panel.getByRole('combobox', { name: 'Pickup buffer', exact: true }), ids.processor);
    await chooseOption(panel.getByRole('combobox', { name: 'Drop-off buffer', exact: true }), ids.storage);
    await chooseOption(panel.getByRole('combobox', { name: 'Cargo resource', exact: true }), 'iron');
    await panel.getByRole('button', { name: 'Save transport route', exact: true }).click();
    await waitState((s) => !s.productionBusy && s.production.units[ids.rover]?.itemId === 'iron', 15000);
    await closeMachine(); await toggle(ids.rover, true);
    await api.walkTo({ x: -12, z: -8 });
    await waitReal('construction-parts', (s) => !s.production.units[ids.rover]?.cargo &&
      (s.production.units[ids.processor]?.stock.iron ?? 0) === 0 &&
      (s.production.units[ids.storage]?.stock.iron ?? 0) >= 2);
    await toggle(ids.rover, false);
    let stock = await state();
    const missing = Math.max(0, 20 - (stock.production.units[ids.storage]?.stock.regolith ?? 0) - (stock.counts.Regolith ?? 0));
    if (missing) await api.gather(missing);
    const regolith = (await state()).counts.Regolith ?? 0;
    if (regolith) await transfer(ids.storage, 'regolith', regolith, 'deposit');
    const before = await state();
    if ((before.counts.Iron ?? 0) || (before.counts.Regolith ?? 0))
      throw Error('Storage-funded expansion must start without carried Iron or Regolith.');
    await checkpoint('construction-stock-ready');
    let confirmation;
    audit.expansionId = await api.build('storage_depot_01', expansionPoint, (snapshot) => {
      if ((snapshot.counts.Iron ?? 0) || (snapshot.counts.Regolith ?? 0))
        throw Error('Construction confirmation has carried inputs; store them before retrying.');
      confirmation = snapshot;
    });
    if (!confirmation)
      throw Error('Expansion footprint already contains a site; choose a new clear position.');
    await waitState((s) => !s.productionBusy && !!s.production.units[audit.expansionId], 15000);
    const after = await state(), site = after.sites.find((s) => s.id === audit.expansionId);
    const receipts = await page.evaluate(async () =>
      (await import('/src/stores/inventoryStore.ts')).useInventoryStore().readConstructionPayments());
    check('storage-funded-expansion', !!site && (after.counts.Iron ?? 0) === 0 &&
      confirmation.production.units[ids.storage].stock.iron - after.production.units[ids.storage].stock.iron === 2 &&
      confirmation.production.units[ids.storage].stock.regolith - after.production.units[ids.storage].stock.regolith === 2 + confirmation.earthworks.regolithNeeded &&
      Object.keys(receipts).length === 0,
      { site, beforePack: confirmation.counts, afterPack: after.counts, earthworks: confirmation.earthworks,
        beforeStock: confirmation.production.units[ids.storage].stock,
        afterStock: after.production.units[ids.storage].stock, receipts });
    await checkpoint('storage-funded-expansion');
  }
  if (!has('reload-conservation')) {
    await waitState((s) => !s.productionBusy && !s.production.units[ids.rover]?.motion?.stepTrace, 10000);
    const canonical = (value) => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value;
    const ledger = (s) => JSON.stringify(canonical({ ore: s.production.ore, excavation: s.production.excavation,
      completed: s.production.completed, groundSpent: s.production.groundSpent, counts: s.counts,
      units: Object.fromEntries(Object.entries(s.production.units).map(([id, value]) => {
        const unit = { ...value }; delete unit.status;
        return [id,unit];
      })) }));
    const before = await state();
    await page.reload(); await page.locator('.play .button').first().click();
    await page.waitForFunction(() => window.__GAME_DEBUG__?.getState().isPlayerSpawned, null, { timeout: 90000 });
    await waitState((s) => !s.app.isWorldLoading && !s.productionBusy, 90000); await api.observe();
    const after = await state();
    check('reload-conservation', ledger(before) === ledger(after) &&
      (!audit.expansionId || after.sites.some((s) => s.id === audit.expansionId)),
      { before: ledger(before), after: ledger(after), expansionId: audit.expansionId });
    await checkpoint('reloaded');
  }
  audit.completed = true; report.completed = true; await checkpoint('complete');
}
