/** A short normal-input presentation follow-up on the actual completed paid save. */
export async function runUiFollowup(api) {
  const {
    page,
    state,
    capture,
    inspect,
    closeMachine,
    openHub,
    closeHub,
    report,
    priorReport,
    log,
  } = api;
  if (!priorReport?.completed) throw Error('Completed paid input required');
  report.uiOnly = true;
  report.lateGame = JSON.parse(JSON.stringify(priorReport.lateGame));
  for (const c of report.lateGame.checks) c.inheritedFrom = priorReport.label;
  report.inheritedEvidence = {
    gameplay: priorReport.inheritedEvidence?.gameplay ?? report.continuationEvidence.report,
    motion: priorReport.inheritedEvidence?.motion ?? '../' + priorReport.label + '/telemetry.json',
    renderedTerrain:
      priorReport.inheritedEvidence?.renderedTerrain ??
      '../' + priorReport.label + '/report.json#renderedContacts',
  };
  await inspect(report.lateGame.initialIds.pad);
  await capture('paid-trade-status-first');
  await closeMachine();
  await openHub();
  await page.getByTestId('tab-build').click();
  for (const [term, id, name] of [
    ['Terr-C', 'excavator_01', 'terr-c-model-icon'],
    ['Terr-D', 'hauler_01', 'terr-d-model-icon'],
    ['Terr-E', 'polar_harvester_01', 'terr-e-model-icon'],
  ]) {
    await page.getByRole('searchbox').fill(term);
    await page
      .getByTestId('blueprint-card-' + id)
      .locator('.card-header-with-icon')
      .scrollIntoViewIfNeeded();
    await capture(name);
  }
  await closeHub();
  await openHub();
  await capture('current-colony-guide');
  await closeHub();
  await capture('current-ui-complete');
  report.completed = true;
  log('ui-followup-complete');
}
