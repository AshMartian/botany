import { readRenderedContacts } from './rendered-contacts.mjs';
import { gameplayActions } from './ui-actions.mjs';
import { chargingEvidence } from './charging-evidence.mjs';
export async function runLateReview(api) {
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
    openHub,
    closeHub,
    report,
    priorReport,
    log,
  } = api;
  if (!priorReport?.completed)
    throw Error('Visual continuation requires a completed paid late-game checkpoint');
  report.lateGame = JSON.parse(JSON.stringify(priorReport.lateGame));
  for (const c of report.lateGame.checks) c.inheritedFrom = priorReport.label;
  report.review = { checks: [], windows: [] };
  const { oldQuarry, rover, depot, storage, pad, processor, tank } = report.lateGame.initialIds,
    newQuarry = report.lateGame.newQuarry;
  const { toggle, craft } = gameplayActions(api);
  const check = (id, pass, observed) => {
    const c = { id, result: pass ? 'pass' : 'fail', observed };
    report.review.checks.push(c);
    report.lateGame.checks.push(c);
    if (!pass) throw Error(id + ': ' + JSON.stringify(observed));
  };
  async function mech(id) {
    return page.evaluate((id) => {
      const n = window.scene.getTransformNodeByName(`placed_${id}_auger_drive`);
      if (!n) throw Error('Missing auger drive');
      return {
        phase: n.metadata.mechanismPhase,
        activity: n.metadata.mechanismActivity,
        rate: n.metadata.mechanismRate,
        visible: n
          .getChildMeshes()
          .some((m) => m.isVisible && m.isEnabled() && m.isInFrustum(window.scene.frustumPlanes)),
      };
    }, id);
  }
  async function view(id) {
    const s = await state(),
      site = s.sites.find((x) => x.id === id);
    await walkTo({ x: site.position.x, z: site.position.z + 7, local: true });
    await aimPoint(site.position, 1);
  }
  async function window(name, id, seconds = 12) {
    const before = { mechanism: await mech(id), snapshot: await state() };
    const start = (Date.now() - api.started) / 1000;
    await page.waitForTimeout(seconds * 1000);
    const after = { mechanism: await mech(id), snapshot: await capture(name) };
    report.review.windows.push({
      name,
      start,
      end: (Date.now() - api.started) / 1000,
      id,
      before,
      after,
    });
    return { before, after };
  }
  await craft('refine_iron', 9); // Paid feedstock use creates room for a complete second rover cycle.
  await view(newQuarry);
  await page.waitForFunction(
    (id) =>
      window.scene.getTransformNodeByName(`placed_${id}_auger_drive`)?.metadata
        .mechanismActivity === 'active',
    newQuarry,
    { timeout: 90000 }
  );
  const active = await window('excavator-active', newQuarry);
  check(
    'C01',
    active.after.mechanism.phase - active.before.mechanism.phase > 0.5 &&
      active.before.mechanism.visible &&
      active.after.snapshot.production.units[newQuarry].produced.regolith >
        active.before.snapshot.production.units[newQuarry].produced.regolith,
    { before: active.before.mechanism, after: active.after.mechanism }
  );
  await toggle(newQuarry, false);
  await view(newQuarry);
  const paused = await window('excavator-paused', newQuarry);
  check(
    'C02',
    paused.before.mechanism.activity === 'paused' &&
      paused.after.mechanism.activity === 'paused' &&
      Math.abs(paused.after.mechanism.phase - paused.before.mechanism.phase) < 1e-6 &&
      paused.after.snapshot.production.units[newQuarry].produced.regolith ===
        paused.before.snapshot.production.units[newQuarry].produced.regolith,
    { before: paused.before.mechanism, after: paused.after.mechanism }
  );
  await toggle(oldQuarry, true);
  await view(oldQuarry);
  const idle = await window('excavator-exhausted-idle', oldQuarry);
  check(
    'C03',
    idle.before.mechanism.activity === 'idle' &&
      idle.after.mechanism.activity === 'idle' &&
      Math.abs(idle.after.mechanism.phase - idle.before.mechanism.phase) < 1e-6 &&
      idle.after.snapshot.sources.find((s) => s.id === oldQuarry).left === 0,
    { before: idle.before.mechanism, after: idle.after.mechanism }
  );
  await toggle(oldQuarry, false);
  await toggle(newQuarry, true);
  // Continue another ordinary water outpost before waiting through a second battery cycle.
  const currentPump = report.lateGame.newPump;
  await toggle(currentPump, false);
  const replacement = (await state()).replacements.find((r) => r.source.id === currentPump)?.point;
  if (!replacement) throw Error('No next water outpost suggestion');
  const frame = (await state()).colony.waterFrame.origin;
  const thirdPump = await build('water_extractor_01', {
    x: replacement.x - frame.x,
    z: replacement.z - frame.z,
  });
  report.review.thirdPump = thirdPump;
  const s = await state(),
    pumpSite = s.sites.find((x) => x.id === thirdPump),
    tankSite = s.sites.find((x) => x.id === tank);
  if (
    !s.sites.some(
      (site) =>
        ['pipe_joint_01', 'water_tank_01'].includes(site.blueprintId) &&
        Math.hypot(site.position.x - pumpSite.position.x, site.position.z - pumpSite.position.z) <=
          18
    )
  )
    await build('pipe_joint_01', {
      x: pumpSite.position.x + (tankSite.position.x - pumpSite.position.x) / 3,
      z: pumpSite.position.z + (tankSite.position.z - pumpSite.position.z) / 3,
      local: true,
    });
  await waitState((x) => (x.colony.waterProduced[thirdPump] ?? 0) > 0, 60000);
  await capture('recurring-water-outpost');
  const h = (await state()).sites.find((x) => x.id === depot);
  await walkTo({ x: h.position.x, z: h.position.z - 12, local: true });
  await aimPoint(h.position, 1);
  const returning = await waitState(
    (x) => x.production.units[rover]?.service?.phase === 'to-pad',
    900000
  );
  await capture('observed-rover-return');
  const charging = await waitState(
    (x) => x.production.units[rover]?.service?.phase === 'charging',
    180000
  );
  await capture('observed-rover-docking');
  report.renderedContacts = [];
  const probe = async (name) => {
    const reading = await readRenderedContacts(page);
    report.renderedContacts.push({ name, ...reading });
  };
  await probe('docked');
  const radius = await page.evaluate(
    async () =>
      (await import('/src/models/building/BuildRegistry.ts')).BuildRegistry.getById('rover_pad_01')
        .footprintRadius
  );
  const approach = chargingEvidence(
    returning.production.units[rover],
    charging.production.units[rover],
    { x: h.position.x + charging.origin.x, z: h.position.z + charging.origin.z, radius }
  );
  check(
    'CHG02',
    approach.pass &&
      JSON.stringify(returning.production.units[rover].cargo) ===
        JSON.stringify(charging.production.units[rover].cargo),
    approach
  );
  await inspect(rover);
  await capture('live-charging-console');
  await closeMachine();
  await aimPoint(h.position, 1);
  const chargedAtStart = charging.production.units[rover].chargedWh;
  await waitState(
    (x) =>
      !x.production.units[rover].service && x.production.units[rover].chargedWh > chargedAtStart,
    240000
  );
  await capture('observed-charge-departure');
  await probe('departure');
  const hauled = (await state()).production.hauled;
  await waitState((x) => x.production.hauled > hauled, 180000);
  await capture('second-cycle-delivery');
  await probe('delivery');
  check(
    'RV05',
    report.renderedContacts.length === 3 &&
      report.renderedContacts.every((o) => o.summary.result === 'pass'),
    report.renderedContacts.map((o) => ({ name: o.name, ...o.summary }))
  );
  await inspect(processor);
  await closeMachine();
  await aimPoint((await state()).sites.find((x) => x.id === processor).position, 1);
  await page.waitForTimeout(3000);
  await capture('terr-b-world-model');
  await inspect(pad);
  await capture('unfunded-trade-feedback');
  await closeMachine();
  await openHub();
  await capture('late-colony-guide');
  await closeHub();
  const final = await state();
  check(
    'POST01',
    final.colony.settlers >= 4 &&
      !final.colony.shortage.active &&
      final.production.trades[pad].completed === 2 &&
      !final.production.trades[pad].escrow &&
      final.production.trades[pad].phase === 'waiting' &&
      final.colony.aidState === 'available' &&
      (final.colony.waterProduced[thirdPump] ?? 0) > 0,
    {
      settlers: final.colony.settlers,
      shortage: final.colony.shortage,
      trade: final.production.trades[pad],
      waterProduced: final.colony.waterProduced[thirdPump],
    }
  );
  await capture('review-complete');
  report.completed = true;
  log('late-review-complete');
}
