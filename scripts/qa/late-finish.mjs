import { readRenderedContacts } from './rendered-contacts.mjs';
import { chargingEvidence } from './charging-evidence.mjs';
export async function runLateFinish(api) {
  const {
    page,
    state,
    waitState,
    capture,
    aimPoint,
    inspect,
    closeMachine,
    openHub,
    closeHub,
    report,
    priorReport,
    log,
  } = api;
  if (
    !priorReport?.review ||
    !['C01', 'C02', 'C03'].every((id) =>
      priorReport.review.checks.some((c) => c.id === id && c.result === 'pass')
    )
  )
    throw Error('Requires captured actual C review');
  report.lateGame = JSON.parse(JSON.stringify(priorReport.lateGame));
  report.lateGame.previousAttempts.push(
    ...report.lateGame.checks
      .filter((c) => c.result === 'fail')
      .map((c) => ({ ...c, sourceLabel: priorReport.label }))
  );
  report.lateGame.checks = report.lateGame.checks
    .filter((c) => c.result === 'pass')
    .map((c) => ({ ...c, inheritedFrom: priorReport.label }));
  report.review = {
    ...priorReport.review,
    checks: priorReport.review.checks.filter((c) => c.result === 'pass'),
  };
  const { rover, depot, pad, processor } = report.lateGame.initialIds;
  const check = (id, pass, observed) => {
    const row = { id, result: pass ? 'pass' : 'fail', observed };
    report.review.checks.push(row);
    report.lateGame.checks.push(row);
    if (!pass) throw Error(id + ': ' + JSON.stringify(observed));
  };
  report.renderedContacts = [];
  const probe = async (name) => {
    const reading = await readRenderedContacts(page);
    report.renderedContacts.push({ name, ...reading });
    return reading;
  };
  await probe('stationary-charging');
  const start = await state(),
    h = start.sites.find((s) => s.id === depot),
    radius = await page.evaluate(
      async () =>
        (await import('/src/models/building/BuildRegistry.ts')).BuildRegistry.getById(
          'rover_pad_01'
        ).footprintRadius
    );
  const before = priorReport.milestones[0].production.units[rover],
    current = start.production.units[rover];
  const proof = chargingEvidence(before, current, {
    x: h.position.x + start.origin.x,
    z: h.position.z + start.origin.z,
    radius,
  });
  check('CHG02', proof.pass, {
    ...proof,
    beforeEvidence: `../${priorReport.label}/report.json#milestones.resumed-fresh-save`,
    scope:
      'Cumulative paid driving and second dock/charge; continuous approach footage is in parent recording',
    before,
    current,
  });
  await inspect(rover);
  await capture('live-charging-console');
  await closeMachine();
  await aimPoint(h.position, 1);
  await waitState(
    (x) => !x.production.units[rover].service && x.production.units[rover].energyWh > 190,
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
  const thirdPump = priorReport.review.thirdPump,
    final = await state();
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
