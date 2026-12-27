import { comparePolarMigration, stablePolarJSON } from './polar-ore-contracts.mjs';
const stock = (value) => Object.fromEntries(Object.entries(value ?? {}).filter(([, q]) => q !== 0));
const same = (a, b) => stablePolarJSON(a) === stablePolarJSON(b);
/** Migration qualification is observation only. Never repairs or edits the save. */
export function assessPolarBaseline(before, after) {
  const checks = [],
    add = (id, pass, observed) => checks.push({ id, result: pass ? 'pass' : 'fail', observed });
  const finite = comparePolarMigration(before, after);
  add('finite-history-retained', finite.pass, finite);
  add(
    'projected-cap-loaded',
    after.spatial?.projected === true && ['north', 'south'].includes(after.spatial?.chart),
    after.spatial
  );
  add('carried-inventory-unchanged', same(stock(before.counts), stock(after.counts)), {
    before: before.counts,
    after: after.counts,
  });
  add('whole-archived-ore-unchanged', same(before.production.ore, after.production.ore), {
    before: before.production.ore,
    after: after.production.ore,
  });
  add(
    'whole-archived-excavation-unchanged',
    same(before.production.excavation, after.production.excavation),
    {
      beforePatches: Object.keys(before.production.excavation?.patches ?? {}),
      afterPatches: Object.keys(after.production.excavation?.patches ?? {}),
    }
  );
  const units = [];
  for (const [id, old] of Object.entries(before.production.units ?? {})) {
    const next = after.production.units[id];
    const fields = [
      'stock',
      'produced',
      'cargo',
      'oreDepositId',
      'oreCursor',
      'sourceId',
      'destinationId',
      'itemId',
      'energyWh',
      'chargedWh',
      'condition',
      'service',
    ];
    const changed = next
      ? fields.filter(
          (f) =>
            !same(
              f === 'stock' || f === 'produced' ? stock(old[f]) : old[f],
              f === 'stock' || f === 'produced' ? stock(next[f]) : next[f]
            )
        )
      : ['missing unit'];
    if (old.motion && (!next?.motion || old.motion.odometer !== next.motion.odometer))
      changed.push('odometer');
    if (changed.length) units.push({ id, changed });
  }
  add('buffers-and-mobile-custody-retained', !units.length, units);
  const pumpChanges = [];
  for (const old of before.sources ?? []) {
    if (old.blueprintId !== 'water_extractor_01') continue;
    const next = after.sources?.find((s) => s.id === old.id);
    const output =
      (after.colony.waterProduced[old.id] ?? 0) - (before.colony.waterProduced[old.id] ?? 0);
    const expected = Math.max(0, old.left - output);
    if (
      !next ||
      next.key !== old.key ||
      next.capacity !== old.capacity ||
      output < -1e-7 ||
      Math.abs(next.left - expected) > 1e-6
    )
      pumpChanges.push({ id: old.id, before: old, after: next, output, expected });
  }
  add('water-pump-field-identities-retained', !pumpChanges.length, pumpChanges);
  const quarryChanges = [];
  for (const old of (before.sources ?? []).filter((s) => s.kind === 'Regolith')) {
    const next = after.sources?.find((s) => s.id === old.id);
    if (!next || next.capacity !== old.capacity || next.left !== old.left)
      quarryChanges.push({ id: old.id, before: old, after: next });
  }
  add('regolith-capacities-and-reserves-retained', !quarryChanges.length, quarryChanges);
  add('surface-ice-history-retained', same(before.surfaceIceSpent, after.surfaceIceSpent), {
    before: before.surfaceIceSpent,
    after: after.surfaceIceSpent,
  });
  add(
    'paid-production-and-haul-receipts-retained',
    same(before.production.completed, after.production.completed) &&
      before.production.hauled === after.production.hauled,
    {
      before: { completed: before.production.completed, hauled: before.production.hauled },
      after: { completed: after.production.completed, hauled: after.production.hauled },
    }
  );
  const oldSites = before.sites.map((s) => [s.id, s.blueprintId]).sort(),
    newSites = after.sites.map((s) => [s.id, s.blueprintId]).sort();
  add('paid-structures-retained', same(oldSites, newSites), { before: oldSites, after: newSites });
  add(
    'four-resident-colony-supported',
    after.colony.settlers >= before.colony.settlers && !after.colony.shortage.active,
    {
      settlers: after.colony.settlers,
      shortage: after.colony.shortage,
      reasons: after.colony.shortageReasons,
    }
  );
  return { pass: checks.every((c) => c.result === 'pass'), checks };
}
export async function runPolarQualification(api) {
  const { report, priorReport, state, capture, inputSave, inputSaveSha256 } = api;
  if (!priorReport?.completed || !priorReport.milestones?.length)
    throw Error('A completed funded source report is required.');
  const before = structuredClone(priorReport.milestones.at(-1));
  if (before.surfaceIceSpent === undefined) {
    const records = inputSave?.origins
      ?.flatMap((o) => o.indexedDB ?? [])
      .filter((d) => d.name === 'game-inventory')
      .flatMap((d) => d.stores ?? [])
      .filter((s) => s.name === 'polar-deposits')
      .flatMap((s) => s.records ?? []);
    if (!records || records.length)
      throw Error('Original surface-ice ledger needs explicit evidence.');
    before.surfaceIceSpent = {};
  }
  const after = await state(),
    result = assessPolarBaseline(before, after);
  report.polarQualification = {
    version: 1,
    completed: result.pass,
    inputSaveSha256,
    targetFrame: after.spatial?.chart,
    before,
    after,
    checks: result.checks,
    authorityBoundary: {
      sourceLabel: priorReport.label,
      sourceSave: report.continuedFrom,
      inputMode: 'normal keyboard/pointer/UI',
      clockMode: 'real time; no injected ticks',
      resourceGrants: 0,
      costBypasses: 0,
      reason:
        'Observe versioned cap migration while retaining old raster ore and CSG histories; no remesh or resource grants.',
    },
  };
  if (!result.pass)
    throw Error(
      'Polar baseline qualification failed: ' +
        result.checks
          .filter((c) => c.result !== 'pass')
          .map((c) => c.id)
          .join(', ')
    );
  report.completed = true;
  await capture('qualified-paid-polar-baseline');
}
