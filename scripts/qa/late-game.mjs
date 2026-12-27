import { chooseOption } from './ui-select.mjs';
import { gameplayActions } from './ui-actions.mjs';
import { chargingEvidence } from './charging-evidence.mjs';
/** Paid continuation: only normal UI/input actions change gameplay state. */
export async function runLateGame(api) {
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
    log,
    report,
  } = api;
  const initial = await state();
  const find = (type) => initial.sites.find((s) => s.blueprintId === type)?.id;
  const oldPump = find('water_extractor_01'),
    oldQuarry = find('excavator_01'),
    rover = find('hauler_01'),
    storage = find('storage_depot_01'),
    pad = find('landing_pad_01'),
    processor = find('replicator_01'),
    depot = find('rover_pad_01'),
    tank = find('water_tank_01');
  if (
    ![oldPump, oldQuarry, rover, storage, pad, processor, depot, tank].every(Boolean) ||
    initial.colony.settlers < 1
  )
    throw new Error(
      'Late-game continuation requires the funded first-resident save and complete pipeline.'
    );
  report.lateGame = {
    initialIds: { oldPump, oldQuarry, rover, storage, pad, processor, depot, tank },
    checks:
      api.priorReport?.lateGame?.checks
        .filter((c) => c.result === 'pass')
        .map((c) => ({
          ...c,
          inheritedFrom: api.priorReport.label,
        })) ?? [],
    previousAttempts: [
      ...(api.priorReport?.lateGame?.previousAttempts ?? []),
      ...(api.priorReport?.lateGame?.checks
        .filter((c) => c.result === 'fail')
        .map((c) => ({ ...c, sourceLabel: api.priorReport.label })) ?? []),
    ],
    events: [],
  };
  const has = (id) => report.lateGame.checks.some((c) => c.id === id && c.result === 'pass');
  const check = (id, pass, observed) => {
    report.lateGame.checks.push({ id, result: pass ? 'pass' : 'fail', observed });
    if (!pass) throw new Error(id + ': ' + JSON.stringify(observed));
  };
  const event = (name, details = {}) => {
    report.lateGame.events.push({ name, seconds: (Date.now() - api.started) / 1000, ...details });
    log(name, details);
  };
  const source = async (id) => (await state()).sources.find((s) => s.id === id);
  const { toggle, transfer, craft } = gameplayActions({ ...api, event });
  async function stockTransferWater() {
    await inspect(oldPump);
    for (let i = 0; i < 6; i++) {
      const cell = await source(oldPump);
      if (cell.left < 1) break;
      const before = (await state()).counts.Water ?? 0;
      await page.getByTestId('machine-action-extract-water').click();
      await waitState(
        (s) => !s.utilityBusy && !s.productionBusy && (s.counts.Water ?? 0) > before,
        5000
      );
    }
    await closeMachine();
    await inspect(tank);
    const utility = page.getByTestId('utility-panel');
    await utility.getByRole('spinbutton', { name: 'Litres' }).fill('3');
    await utility.getByRole('button', { name: 'Bottle tank water' }).click();
    await waitState((s) => !s.utilityBusy && !s.productionBusy, 5000);
    await closeMachine();
  }
  const previousBudget = api.priorReport?.lateGame?.checks.find(
    (c) => c.id === 'starting-source-budgets'
  )?.observed;
  const beforeWater = previousBudget?.water ?? (await source(oldPump)),
    beforeQuarry = previousBudget?.quarry ?? (await source(oldQuarry));
  if (!previousBudget)
    check('starting-source-budgets', beforeWater.left > 0 && beforeQuarry.left > 0, {
      water: beforeWater,
      quarry: beforeQuarry,
    });
  // Canisters consume the same finite lens, and the remaining fraction is pumped normally.
  if (api.startStage !== 'water-depleted') {
    await stockTransferWater();
    await waitState((s) => (s.sources.find((x) => x.id === oldPump)?.left ?? 1) <= 1e-6, 180000);
    await capture('water-source-depleted');
    const dry = await source(oldPump);
    check('water-finite-depletion', dry.key === beforeWater.key && dry.left <= 1e-6, {
      before: beforeWater,
      after: dry,
    });
    event('water-depletion-observed', { key: dry.key, capacity: dry.capacity });
  }
  const dry = await source(oldPump);
  if (dry.left > 1e-6)
    throw new Error('Resume checkpoint does not contain exhausted original water.');
  let newPump = api.priorReport?.lateGame?.newPump;
  if (!has('water-replacement-fresh-cell')) {
    await toggle(oldPump, false);
    const suggestion = (await state()).replacements.find((r) => r.source.id === oldPump)?.point;
    if (!suggestion)
      throw new Error('No replacement-water waypoint is offered for the paused depleted source.');
    const frame = (await state()).colony.waterFrame.origin;
    const target = { x: suggestion.x - frame.x, z: suggestion.z - frame.z };
    newPump = await build('water_extractor_01', target);
    report.lateGame.newPump = newPump;
    const current = await state(),
      newSite = current.sites.find((s) => s.id === newPump),
      tankSite = current.sites.find((s) => s.id === tank);
    if (
      Math.hypot(
        newSite.position.x - tankSite.position.x,
        newSite.position.z - tankSite.position.z
      ) > 18
    ) {
      const p = {
        x: newSite.position.x + (tankSite.position.x - newSite.position.x) / 3,
        z: newSite.position.z + (tankSite.position.z - newSite.position.z) / 3,
        local: true,
      };
      await build('pipe_joint_01', p);
    }
    await waitState((s) => (s.colony.waterProduced[newPump] ?? 0) > 0, 60000);
    await capture('replacement-water-producing');
    const renewed = await source(newPump);
    check(
      'water-replacement-fresh-cell',
      renewed.key !== dry.key && renewed.left > 0 && !(await state()).colony.shortage.active,
      { old: dry, new: renewed }
    );
  } else report.lateGame.newPump = newPump;
  // Fund real exports from collected feedstock; repeats must pay again.
  if (!has('no-unfunded-repeat')) {
    await craft('refine_iron', 6);
    await transfer(storage, 'iron', 6, 'deposit');
    await inspect(pad);
    const trade = page.getByTestId('trade-panel');
    await chooseOption(trade.getByRole('combobox', { name: 'Barter offer' }), 'silicon');
    await chooseOption(trade.getByRole('combobox', { name: 'Export Storage Zone' }), storage);
    await chooseOption(trade.getByRole('combobox', { name: 'Import Storage Zone' }), storage);
    await trade.getByRole('checkbox', { name: 'Repeat while exports are available' }).check();
    await trade.getByRole('button', { name: 'Save paid trade' }).click();
    await waitState((s) => s.production.trades?.[pad]?.phase === 'flying', 10000);
    await trade.getByRole('button', { name: 'Pause trade', exact: true }).click();
    await waitState((s) => s.production.trades?.[pad]?.enabled === false, 5000);
    const paused = await capture('paid-exports-reserved');
    const order = paused.production.trades[pad];
    check(
      'trade-export-debit-before-flight',
      order.escrow?.stock.iron === 3 && paused.production.units[storage].stock.iron === 3,
      { order, stock: paused.production.units[storage].stock }
    );
    await api.flushTelemetry();
    await page.reload();
    await page.locator('.play .button').first().click();
    await page.waitForFunction(() => window.__GAME_DEBUG__?.getState().isPlayerSpawned, null, {
      timeout: 90000,
    });
    await api.observe();
    const restored = await state();
    check(
      'trade-escrow-reload',
      restored.production.trades?.[pad]?.escrow?.stock.iron === 3 &&
        restored.production.trades[pad].enabled === false,
      { order: restored.production.trades?.[pad] }
    );
    await inspect(pad);
    await trade.getByRole('button', { name: 'Resume trade', exact: true }).click();
    await closeMachine();
    await waitState((s) => (s.production.trades?.[pad]?.completed ?? 0) >= 2, 160000);
    const delivered = await capture('paid-repeat-trade-delivered');
    const completed = delivered.production.trades[pad].completed,
      imports = delivered.production.units[storage].stock.silicon ?? 0;
    check(
      'paid-repeat-trade-conservation',
      completed === 2 &&
        imports === 4 &&
        (delivered.production.units[storage].stock.iron ?? 0) === 0,
      { completed, imports, order: delivered.production.trades[pad] }
    );
    await page.waitForTimeout(5000);
    check('no-unfunded-repeat', (await state()).production.trades[pad].completed === 2, {
      order: (await state()).production.trades[pad],
    });
  }
  // Automatic kit production and depot repair use the same paid pipeline.
  if (!has('funded-maintenance')) {
    await craft('refine_iron', 3);
    await craft('craft_wire', 1);
    await transfer(processor, 'iron', 1, 'deposit');
    await transfer(processor, 'wire', 1, 'deposit');
    await inspect(processor);
    const panel = page.getByTestId('production-panel');
    await chooseOption(panel
      .getByRole('combobox', { name: 'Automatic recipe' }), 'craft_maintenance_kit');
    await panel.getByRole('spinbutton', { name: 'Batches (0 stops order)' }).fill('1');
    await panel.getByRole('button', { name: 'Save batch order' }).click();
    await closeMachine();
    await waitState((s) => (s.production.units[processor]?.stock.maintenance_kit ?? 0) >= 1, 45000);
    await transfer(processor, 'maintenance_kit', 1, 'withdraw');
    const condition = (await state()).production.units[oldQuarry].condition;
    await transfer(depot, 'maintenance_kit', 1, 'deposit');
    await waitState((s) => (s.production.units[oldQuarry].condition ?? 0) > condition + 20, 45000);
    await capture('manufactured-kit-repair');
    check(
      'funded-maintenance',
      ((await state()).production.completed.craft_maintenance_kit ?? 0) > 0 &&
        (await state()).production.units[depot].stock.maintenance_kit === 0,
      {
        beforeCondition: condition,
        afterCondition: (await state()).production.units[oldQuarry].condition,
      }
    );
  }
  // Let actual automatic collection exhaust the pinned quarry, with no simulated tick injection.
  if (!has('quarry-budget-exhausted')) {
    await waitState((s) => (s.sources.find((x) => x.id === oldQuarry)?.left ?? 1) === 0, 900000);
    await capture('quarry-source-depleted');
    const depleted = await source(oldQuarry);
    check(
      'quarry-budget-exhausted',
      depleted.capacity === beforeQuarry.capacity &&
        depleted.key === beforeQuarry.key &&
        depleted.left === 0,
      { before: beforeQuarry, after: depleted }
    );
  }
  await toggle(oldQuarry, false);
  const now = await state(),
    old = now.sites.find((s) => s.id === oldQuarry),
    f = now.colony.waterFrame.origin;
  const origin = now.origin;
  const newQuarry =
    api.priorReport?.lateGame?.newQuarry ??
    (await build('excavator_01', {
      x: old.position.x + origin.x - f.x + 24,
      z: old.position.z + origin.z - f.z + 24,
    }));
  report.lateGame.newQuarry = newQuarry;
  if (!has('quarry-replacement-fresh-cell')) {
    await waitState((s) => (s.production.units[newQuarry]?.produced?.regolith ?? 0) > 0, 15000);
    await aimPoint((await state()).sites.find((s) => s.id === newQuarry).position, 1);
    await capture('replacement-quarry-producing');
    const freshQuarry = await source(newQuarry);
    check(
      'quarry-replacement-fresh-cell',
      freshQuarry.key !== beforeQuarry.key && freshQuarry.left > 0,
      { new: freshQuarry, old: await source(oldQuarry) }
    );
  }
  const currentRoute = (await state()).production.units[rover];
  if (currentRoute.sourceId !== newQuarry || currentRoute.destinationId !== storage) {
    await waitState((s) => !s.production.units[rover]?.cargo, 60000);
    await inspect(rover);
    const panel = page.getByTestId('production-panel');
    await chooseOption(panel
      .getByRole('combobox', { name: 'Pickup buffer', exact: true }), newQuarry);
    await chooseOption(panel
      .getByRole('combobox', { name: 'Drop-off buffer', exact: true }), storage);
    await chooseOption(panel
      .getByRole('combobox', { name: 'Cargo resource', exact: true }), 'regolith');
    await panel.getByRole('button', { name: 'Save transport route' }).click();
    await closeMachine();
    await capture('replacement-quarry-route');
  }
  const approachBefore =
    api.priorReport?.milestones?.find((m) => m.name === 'replacement-quarry-route') ??
    report.milestones.find((m) => m.name === 'replacement-quarry-route');
  if (!has('charged-from-powered-depot')) {
    const delivery = (await state()).production.units[storage].stock;
    const capacity = await page.evaluate(async () =>
      (await import('/src/models/machines/Production.ts')).bufferCapacity('storage_depot_01')
    );
    const free = capacity - Object.values(delivery).reduce((n, q) => n + q, 0);
    if (free < 40) {
      const batches = Math.ceil((40 - free) / 3);
      await craft('refine_iron', batches);
      event('paid-storage-room', {
        batches,
        reason:
          'Keep delivery room for a complete battery cycle; Iron stays in personal inventory.',
      });
    }

    const h = (await state()).sites.find((s) => s.id === depot);
    await walkTo({ x: h.position.x, y: h.position.y, z: h.position.z - 12, local: true });
    await aimPoint({ x: h.position.x, y: h.position.y, z: h.position.z, local: true }, 1);
    await waitState((s) => !!s.production.units[rover]?.service, 900000);
    const returning = await capture('rover-service-return');
    const cargo = returning.production.units[rover].cargo;
    event('service-state-observed', {
      cargo,
      phase: returning.production.units[rover].service?.phase,
    });
    await waitState((s) => s.production.units[rover]?.service?.phase === 'charging', 180000);
    const charging = await capture('rover-docked-charging');
    const padSite = charging.sites.find((s) => s.id === depot);
    const padRadius = await page.evaluate(
      async () =>
        (await import('/src/models/building/BuildRegistry.ts')).BuildRegistry.getById(
          'rover_pad_01'
        ).footprintRadius
    );
    if (!approachBefore) throw new Error('Recorded pre-service approach checkpoint is required.');
    const approach = chargingEvidence(
      approachBefore.production.units[rover],
      charging.production.units[rover],
      {
        x: padSite.position.x + charging.origin.x,
        z: padSite.position.z + charging.origin.z,
        radius: padRadius,
      }
    );
    check('physical-charger-approach', approach.pass, {
      ...approach,
      beforeEvidence: api.priorReport?.label ?? report.label,
      before: approachBefore.production.units[rover],
      charging: charging.production.units[rover],
    });
    await waitState(
      (s) =>
        !s.production.units[rover]?.service && (s.production.units[rover]?.chargedWh ?? 0) > 100,
      240000
    );
    await capture('rover-charge-complete');
    const charged = (await state()).production.units[rover];
    check('charged-from-powered-depot', charged.energyWh > 190 && charged.chargedWh > 100, {
      unit: charged,
    });
  }
  const hauled = (await state()).production.hauled;
  await waitState((s) => s.production.hauled > hauled, 180000);
  const final = await capture('sustained-pipeline-restored');
  check(
    'replacement-quarry-hauling',
    final.production.units[rover].sourceId === newQuarry && final.production.hauled > hauled,
    {
      source: final.production.units[rover].sourceId,
      hauledBefore: hauled,
      hauledAfter: final.production.hauled,
    }
  );
  check(
    'trade-remains-funded',
    final.production.trades[pad].completed === 2 &&
      !final.production.trades[pad].escrow &&
      final.production.trades[pad].phase === 'waiting',
    { order: final.production.trades[pad] }
  );
  check(
    'colony-survived-replacements',
    final.colony.settlers >= initial.colony.settlers && !final.colony.shortage.active,
    {
      settlers: final.colony.settlers,
      shortage: final.colony.shortage,
      evacuated: final.colony.shortage.evacuated,
    }
  );
  check(
    'no-aid-or-developer-grants',
    final.colony.aidState === 'available' && report.grants === 0 && report.costBypasses === 0,
    { aid: final.colony.aidState }
  );
  check(
    'old-budgets-not-renewed',
    (final.sources.find((x) => x.id === oldQuarry)?.left ?? -1) === 0 &&
      (final.sources.find((x) => x.id === oldPump)?.left ?? -1) === 0,
    { sources: final.sources }
  );
  event('late-game-complete');
  report.completed = true;
}
