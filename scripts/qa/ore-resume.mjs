import { gameplayActions } from './ui-actions.mjs';

/** Funded navigation/animation continuation. Store and scene reads never write gameplay state. */
export async function runOreResume(api) {
  const { page, state, waitState, capture, inspect, closeMachine, report, priorReport, log } = api;
  const source = priorReport?.oreLoop;
  const physicalGates = [
    'active-auger-and-production',
    'additional-real-silica-delivery',
    'physical-rover-energy',
    'actual-ore-cargo-visible',
    'paused-auger-and-stock',
  ];
  const physicalAlreadyPassed = physicalGates.every((id) =>
    priorReport?.oreResume?.checks?.some((c) => c.id === id && c.result === 'pass')
  );
  if (!source?.completed || (!priorReport.completed && !priorReport.oreResume))
    throw Error(
      'Ore motion continuation requires a completed paid ore-loop report and its matching save.'
    );
  const ids = {
    miner: source.miners?.silica,
    rover: source.initialIds?.rover,
    storage: source.initialIds?.storage,
    vein: source.veins?.silica,
  };
  const initial = await state();
  if (
    Object.values(ids).some((id) => !id) ||
    !initial.sites.some((s) => s.id === ids.miner) ||
    !initial.sites.some((s) => s.id === ids.rover)
  )
    throw Error('The paid silica miner/rover IDs are missing from this save.');
  const miner = initial.production.units[ids.miner],
    rover = initial.production.units[ids.rover],
    vein = initial.production.ore?.deposits[ids.vein];
  if (
    miner?.oreDepositId !== ids.vein ||
    !vein ||
    vein.itemId !== 'silica_ore' ||
    rover?.sourceId !== ids.miner ||
    rover?.destinationId !== ids.storage ||
    rover?.itemId !== 'silica_ore'
  )
    throw Error(
      'The saved paid silica collection target or rover route does not match its ore-loop report.'
    );
  if (
    !physicalAlreadyPassed &&
    !priorReport.oreResume?.completed &&
    vein.capacity -
      vein.spent +
      (miner.stock.silica_ore ?? 0) +
      (rover.cargo?.itemId === 'silica_ore' ? rover.cargo.quantity : 0) <
      4
  )
    throw Error('Fewer than four funded silica units remain for the additional delivery check.');
  const used = Object.values(initial.production.units[ids.storage]?.stock ?? {}).reduce(
    (n, q) => n + q,
    0
  );
  if (!physicalAlreadyPassed && used > 236)
    throw Error('The saved Storage Zone needs four free slots for this paid continuation.');
  report.oreLoop = structuredClone(source);
  for (const check of report.oreLoop.checks) check.inheritedFrom = priorReport.label;
  const previous = priorReport?.oreResume;
  report.oreResume = {
    ...previous,
    version: 1,
    completed: false,
    ids,
    inheritedOreLoop: {
      label: priorReport.label,
      report: `../${priorReport.label}/report.json`,
      completed: source.completed,
      veins: source.veins,
      miners: source.miners,
    },
    authorityBoundary: {
      ...source.authorityBoundary,
      continuationReason:
        'Additional paid navigation and visible ore-mechanism acceptance on the latest frozen runtime; prior ore-loop receipts remain historical evidence.',
      sourceSave: report.continuedFrom,
      sourceLabel: priorReport.label,
      inputMode: 'normal keyboard/pointer/UI',
      clockMode: 'real time; no injected ticks',
      resourceGrants: 0,
      costBypasses: 0,
    },
    checks: (previous?.checks ?? [])
      .filter((c) => c.result === 'pass')
      .map((c) => ({ ...c, inheritedFrom: priorReport.label })),
    previousAttempts: [
      ...(previous?.previousAttempts ?? []),
      ...(previous?.checks ?? [])
        .filter((c) => c.result === 'fail')
        .map((c) => ({ ...c, sourceLabel: priorReport.label })),
    ],
    windows: [...(previous?.windows ?? [])],
    events: [],
  };
  const audit = report.oreResume;
  const has = (id) => audit.checks.some((c) => c.id === id && c.result === 'pass');
  const check = (id, pass, observed) => {
    audit.checks.push({ id, result: pass ? 'pass' : 'fail', observed });
    if (!pass) throw Error(id + ': ' + JSON.stringify(observed));
  };
  const event = (name, details = {}) => {
    audit.events.push({
      name,
      seconds: (Date.now() - (api.started ?? Date.now())) / 1000,
      ...details,
    });
    log(name, details);
  };
  const checkpoint = async (name) => capture('ore-resume-' + name);
  const { toggle } = gameplayActions({ ...api, event });
  const raw = (s) => ({
    produced: s.production.units[ids.miner]?.produced?.silica_ore ?? 0,
    spent: s.production.ore?.deposits[ids.vein]?.spent ?? 0,
    delivered: s.production.ore?.delivered.silica_ore ?? 0,
    stock: s.production.units[ids.storage]?.stock.silica_ore ?? 0,
    minerStock: s.production.units[ids.miner]?.stock.silica_ore ?? 0,
    odometer: s.production.units[ids.rover]?.motion?.odometer ?? 0,
    energyWh: s.production.units[ids.rover]?.energyWh,
    chargedWh: s.production.units[ids.rover]?.chargedWh ?? 0,
  });
  async function recoverWater() {
    const stored = Object.values(initial.colony.stored ?? {}).reduce((n, q) => n + q, 0);
    const dryEnabled = (initial.sources ?? []).filter(
      (source) =>
        source.blueprintId === 'water_extractor_01' &&
        source.left <= 1e-6 &&
        !initial.colony.disabled[source.id]
    );
    if (
      !audit.waterRecovery &&
      !initial.colony.shortage.active &&
      !(dryEnabled.length && stored < 2)
    )
      return;
    audit.waterRecovery ??= {
      startedAt: new Date().toISOString(),
      tank: initial.sites.find((site) => site.blueprintId === 'water_tank_01')?.id,
      originalPump: initial.sites.find((site) => site.blueprintId === 'water_extractor_01')?.id,
      depletedKeys: initial.sources
        .filter((source) => source.blueprintId === 'water_extractor_01' && source.left <= 1e-6)
        .map((source) => source.key),
      shortageBefore: structuredClone(initial.colony.shortage),
      pausedPumps: [],
    };
    const recovery = audit.waterRecovery;
    if (!recovery.tank || !recovery.originalPump)
      throw Error('Paid water recovery requires the existing utility tank and original extractor.');
    // Urgent first action: the saved09 colony has21seconds left. No captures or
    // distant pump walks happen until its owned bottles cancel the shortage.
    let current = initial;
    if (current.colony.shortage.active || (current.colony.stored[recovery.tank] ?? 0) <= 0) {
      const litres = Math.min(9, Math.floor(current.counts.Water ?? 0));
      if (litres < 1) throw Error('No owned bottled Water remains for urgent recovery.');
      await inspect(recovery.tank);
      const utility = page.getByTestId('utility-panel');
      await utility.getByRole('spinbutton', { name: 'Litres', exact: true }).fill(String(litres));
      await utility.getByRole('button', { name: 'Refill from bottles', exact: true }).click();
      current = await waitState(
        (snapshot) =>
          !snapshot.utilityBusy &&
          (snapshot.colony.stored[recovery.tank] ?? 0) > 0 &&
          !snapshot.colony.shortage.active,
        10000
      );
      recovery.bottledLitres = (recovery.bottledLitres ?? 0) + litres;
      recovery.bottlesAfter = current.counts.Water ?? 0;
      check(
        'bottled-water-recovery',
        current.colony.settlers >= 4 &&
          !current.colony.shortage.active &&
          (current.colony.stored[recovery.tank] ?? 0) > 0,
        {
          litres,
          bottlesBefore: initial.counts.Water ?? 0,
          bottlesAfter: current.counts.Water ?? 0,
          stored: current.colony.stored[recovery.tank],
          shortage: current.colony.shortage,
          settlers: current.colony.settlers,
        }
      );
      await closeMachine();
      await checkpoint('urgent-bottled-water-restored');
    } else if (!has('bottled-water-recovery')) {
      check(
        'bottled-water-recovery',
        !current.colony.shortage.active && (current.colony.stored[recovery.tank] ?? 0) > 0,
        {
          scope: 'Previously restored paid utility buffer retained on continuation',
          stored: current.colony.stored[recovery.tank],
        }
      );
    }
    if (!has('paid-replacement-water-output')) {
      current = await state();
      for (const pump of current.sources.filter(
        (source) =>
          source.blueprintId === 'water_extractor_01' &&
          source.left <= 1e-6 &&
          !current.colony.disabled[source.id]
      )) {
        await toggle(pump.id, false);
        if (!recovery.pausedPumps.includes(pump.id)) recovery.pausedPumps.push(pump.id);
      }
      current = await state();
      const suggestion = current.replacements.find(
        (row) => row.source.id === recovery.originalPump
      )?.point;
      if (!suggestion)
        throw Error('The original exhausted pump has no fresh paid replacement waypoint.');
      const frame = current.colony.waterFrame?.origin;
      if (!frame) throw Error('The persistent water frame is unavailable.');
      recovery.suggestion = { ...suggestion };
      if (!recovery.newPump) {
        if (!api.build) throw Error('Water recovery needs the ordinary paid build helper.');
        recovery.newPump = await api.build('water_extractor_01', {
          x: suggestion.x - frame.x,
          z: suggestion.z - frame.z,
        });
        await checkpoint('paid-replacement-pump-built');
      }
      await toggle(recovery.newPump, true);
      const renewed = await waitState(
        (snapshot) =>
          (snapshot.colony.waterProduced[recovery.newPump] ?? 0) > 0 &&
          (snapshot.colony.stored[recovery.tank] ?? 0) > 0 &&
          !snapshot.colony.shortage.active,
        60000
      );
      const fresh = renewed.sources.find((source) => source.id === recovery.newPump);
      check(
        'paid-replacement-water-output',
        !!fresh &&
          fresh.left > 0 &&
          !recovery.depletedKeys.includes(fresh.key) &&
          (renewed.colony.waterProduced[recovery.newPump] ?? 0) > 0 &&
          renewed.colony.settlers >= 4 &&
          !renewed.colony.shortage.active,
        {
          newPump: recovery.newPump,
          source: fresh,
          depletedKeys: recovery.depletedKeys,
          waterProduced: renewed.colony.waterProduced[recovery.newPump],
          stored: renewed.colony.stored[recovery.tank],
          grid: renewed.grid,
          pausedPumps: recovery.pausedPumps,
        }
      );
      await checkpoint('paid-replacement-water-producing');
    }
    await page.waitForTimeout(2000);
    const held = await state();
    check(
      'recovered-water-buffer-retained',
      (held.colony.stored[recovery.tank] ?? 0) > 0 &&
        !held.colony.shortage.active &&
        held.colony.settlers >= 4,
      {
        stored: held.colony.stored[recovery.tank],
        shortage: held.colony.shortage,
        settlers: held.colony.settlers,
        waterProduced: held.colony.waterProduced[recovery.newPump],
      }
    );
    await checkpoint('recovered-water-buffer-retained');
  }
  async function mechanism() {
    return page.evaluate((id) => {
      const drive = window.scene.getTransformNodeByName(`placed_${id}_auger_drive`);
      if (!drive) throw Error('Missing ore auger drive ' + id);
      const meshes = drive.getChildMeshes();
      return {
        phase: drive.metadata?.mechanismPhase,
        activity: drive.metadata?.mechanismActivity,
        rate: drive.metadata?.mechanismRate,
        renderPhase: drive.rotation.y,
        visible: meshes.some(
          (m) => m.isVisible && m.isEnabled() && m.isInFrustum(window.scene.frustumPlanes)
        ),
        meshCount: meshes.length,
      };
    }, ids.miner);
  }
  async function viewMiner() {
    await inspect(ids.miner);
    await closeMachine();
    if (api.aimPoint) {
      const site = (await state()).sites.find((s) => s.id === ids.miner);
      await api.aimPoint({ ...site.position, local: true }, 1);
    }
  }
  async function window(name) {
    const before = {
      mechanism: await mechanism(),
      counters: raw(await state()),
      at: new Date().toISOString(),
    };
    await page.waitForTimeout(2000);
    const after = {
      mechanism: await mechanism(),
      counters: raw(await state()),
      at: new Date().toISOString(),
    };
    const result = { name, seconds: 2, before, after };
    audit.windows.push(result);
    await checkpoint(name);
    return result;
  }
  const required = [
    'active-auger-and-production',
    'additional-real-silica-delivery',
    'physical-rover-energy',
    'actual-ore-cargo-visible',
    'paused-auger-and-stock',
    'colony-remains-supported',
  ];
  await recoverWater();
  if (physicalGates.every(has) && !(previous?.completed && required.every(has))) {
    // The paid09 physical evidence is already complete. Recovery must not start
    // another ore cycle or spend rover energy merely to repeat those receipts.
    const final = await state();
    check('colony-remains-supported', final.colony.settlers >= 4 && !final.colony.shortage.active, {
      settlers: final.colony.settlers,
      shortage: final.colony.shortage,
      grid: final.grid,
      waterRecovery: audit.waterRecovery,
    });
    audit.completed = required.every(has);
    report.completed = audit.completed;
    event('preserved-paid-physical-ore-gates', { sourceLabel: priorReport.label, physicalGates });
    await checkpoint('water-recovery-complete');
    return;
  }
  if (previous?.completed && required.every(has)) {
    check(
      'completed-resume-remains-paused',
      initial.colony.disabled[ids.miner] === true &&
        initial.colony.disabled[ids.rover] === true &&
        initial.colony.settlers >= 4 &&
        !initial.colony.shortage.active,
      { miner: initial.colony.disabled[ids.miner], rover: initial.colony.disabled[ids.rover] }
    );
    audit.completed = true;
    report.completed = true;
    await checkpoint('already-complete');
    return;
  }
  if (!audit.baseline) {
    audit.baseline = {
      ...raw(initial),
      at: new Date().toISOString(),
      minerUnit: structuredClone(miner),
      roverUnit: structuredClone(rover),
    };
    await checkpoint('paid-paused-baseline');
  }
  await toggle(ids.miner, true);
  await toggle(ids.rover, true);
  await viewMiner();
  if (!has('active-auger-and-production')) {
    await page.waitForFunction(
      (id) =>
        window.scene.getTransformNodeByName(`placed_${id}_auger_drive`)?.metadata
          ?.mechanismActivity === 'active',
      ids.miner,
      { timeout: 30000 }
    );
    const active = await window('active-auger-2s');
    // A two-second phase window can fall between five-second production cycles.
    // Require the next real accepted unit too, instead of mistaking spinning for work.
    const receipt = await waitState(
      (s) =>
        (s.production.units[ids.miner]?.produced?.silica_ore ?? 0) >
        active.before.counters.produced,
      20000
    );
    const proof = raw(receipt);
    check(
      'active-auger-and-production',
      Number.isFinite(active.before.mechanism.phase) &&
        Number.isFinite(active.after.mechanism.phase) &&
        active.before.mechanism.activity === 'active' &&
        active.after.mechanism.activity === 'active' &&
        active.before.mechanism.rate > 0 &&
        active.after.mechanism.rate > 0 &&
        active.after.mechanism.phase - active.before.mechanism.phase > 0.1 &&
        active.after.mechanism.renderPhase - active.before.mechanism.renderPhase > 0.1 &&
        Math.abs(active.before.mechanism.phase - active.before.mechanism.renderPhase) < 1e-6 &&
        Math.abs(active.after.mechanism.phase - active.after.mechanism.renderPhase) < 1e-6 &&
        active.before.mechanism.visible &&
        active.after.mechanism.visible &&
        proof.produced > active.before.counters.produced &&
        proof.spent > active.before.counters.spent,
      {
        phaseWindow: active,
        acceptedProductionReceipt: proof,
        scope:
          'Visible two-second mechanism window plus the next accepted unit; output cadence is five powered seconds.',
      }
    );
    await checkpoint('accepted-active-production');
  }
  const limit = Date.now() + 240000;
  let nextLog = Date.now() + 30000,
    delivered;
  while (Date.now() < limit) {
    const current = await state(),
      counts = raw(current),
      cargo = current.production.units[ids.rover]?.cargo;
    if (!has('actual-ore-cargo-visible') && cargo?.itemId === 'silica_ore' && cargo.quantity > 0) {
      // Ordinary aiming may follow the rover; no mesh or avatar pose is assigned.
      const target = await page.evaluate((id) => {
        const root = window.scene.getTransformNodeByName(`placed_${id}_root`);
        if (!root) return null;
        const p = root.getAbsolutePosition();
        return { x: p.x, y: p.y, z: p.z, local: true };
      }, ids.rover);
      if (target && api.aimPoint) await api.aimPoint(target, 1.05);
      await page.waitForTimeout(350);
      const visible = await page.evaluate((id) => {
        const root = window.scene.getTransformNodeByName(`placed_${id}_root_ore_cargo`);
        if (!root) return null;
        const meshes = root.getChildMeshes();
        return {
          quantity: root.metadata?.quantity,
          itemId: root.metadata?.itemId,
          models: root.getChildren().filter((n) => n.metadata?.oreItemId === 'silica_ore').length,
          visible: meshes.some(
            (m) => m.isVisible && m.isEnabled() && m.isInFrustum(window.scene.frustumPlanes)
          ),
        };
      }, ids.rover);
      const live = await state(),
        held = live.production.units[ids.rover]?.cargo;
      if (
        visible &&
        held?.itemId === 'silica_ore' &&
        visible.quantity === held.quantity &&
        visible.models === held.quantity &&
        visible.visible
      ) {
        check('actual-ore-cargo-visible', true, {
          cargo: held,
          presentation: visible,
          rover: raw(live),
        });
        await checkpoint('actual-silica-cargo');
      }
      if (api.aimPoint) {
        const site = (await state()).sites.find((s) => s.id === ids.miner);
        await api.aimPoint({ ...site.position, local: true }, 1);
      }
    }
    if (
      counts.delivered >= audit.baseline.delivered + 4 &&
      counts.produced > audit.baseline.produced &&
      counts.odometer > audit.baseline.odometer &&
      has('actual-ore-cargo-visible')
    ) {
      delivered = current;
      break;
    }
    if (Date.now() >= nextLog) {
      event('waiting-for-real-silica-delivery', {
        baseline: audit.baseline,
        now: counts,
        minerStatus: current.production.units[ids.miner]?.status,
        roverStatus: current.production.units[ids.rover]?.status,
      });
      await checkpoint('delivery-progress-' + Math.round((240000 - (limit - Date.now())) / 1000));
      nextLog = Date.now() + 30000;
    }
    await page.waitForTimeout(250);
  }
  if (!delivered)
    throw Error(
      'Additional silica delivery/visible cargo timed out after real240s: ' +
        JSON.stringify({ baseline: audit.baseline, now: raw(await state()) })
    );
  const end = raw(delivered),
    distance = end.odometer - audit.baseline.odometer,
    charged = end.chargedWh - audit.baseline.chargedWh,
    expectedEnergy = audit.baseline.energyWh - (distance * 2000) / (3600 * 2) + charged,
    energyError = Math.abs(end.energyWh - expectedEnergy);
  check(
    'additional-real-silica-delivery',
    end.delivered >= audit.baseline.delivered + 4 &&
      end.produced > audit.baseline.produced &&
      end.spent - audit.baseline.spent === end.produced - audit.baseline.produced,
    {
      before: audit.baseline,
      after: end,
      scope: 'Real Terr-D unload receipts; no manual transfer or cargo recovery in this scenario.',
    }
  );
  check(
    'physical-rover-energy',
    Number.isFinite(distance) &&
      distance > 1 &&
      Number.isFinite(energyError) &&
      energyError <= 0.02 &&
      charged >= 0 &&
      end.energyWh >= 0 &&
      end.energyWh <= 200,
    {
      distance,
      chargedWh: charged,
      energyBefore: audit.baseline.energyWh,
      energyAfter: end.energyWh,
      expectedEnergy,
      energyError,
      tractionW: 2000,
      driveSpeedMps: 2,
    }
  );
  await checkpoint('additional-paid-delivery');
  await toggle(ids.miner, false);
  await toggle(ids.rover, false);
  await waitState((s) => !s.productionBusy && !s.utilityBusy, 10000);
  await page.waitForTimeout(1250);
  await waitState((s) => !s.productionBusy, 10000);
  await viewMiner();
  await page.waitForFunction(
    (id) =>
      window.scene.getTransformNodeByName(`placed_${id}_auger_drive`)?.metadata
        ?.mechanismActivity === 'paused',
    ids.miner,
    { timeout: 10000 }
  );
  const paused = await window('paused-auger-2s');
  check(
    'paused-auger-and-stock',
    paused.before.mechanism.activity === 'paused' &&
      paused.after.mechanism.activity === 'paused' &&
      paused.before.mechanism.visible &&
      paused.after.mechanism.visible &&
      paused.before.mechanism.rate === 0 &&
      paused.after.mechanism.rate === 0 &&
      Math.abs(paused.after.mechanism.phase - paused.before.mechanism.phase) < 1e-6 &&
      Math.abs(paused.after.mechanism.renderPhase - paused.before.mechanism.renderPhase) < 1e-6 &&
      paused.after.counters.produced === paused.before.counters.produced &&
      paused.after.counters.spent === paused.before.counters.spent &&
      paused.after.counters.delivered === paused.before.counters.delivered,
    { window: paused }
  );
  const final = await state();
  check('colony-remains-supported', final.colony.settlers >= 4 && !final.colony.shortage.active, {
    settlers: final.colony.settlers,
    shortage: final.colony.shortage,
    grid: final.grid,
  });
  audit.completed = required.every(has);
  report.completed = audit.completed;
  if (!audit.completed) throw Error('Missing ore motion acceptance gate');
  await checkpoint('complete');
  event('paid-ore-resume-complete', { before: audit.baseline, after: raw(final) });
}
