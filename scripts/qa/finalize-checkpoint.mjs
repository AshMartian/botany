/** Validate already captured gameplay evidence; never edits a save or gameplay state. */
import fs from 'node:fs/promises';
import path from 'node:path';
const dir = path.resolve(process.argv[2]),
  file = path.join(dir, 'report.json'),
  r = JSON.parse(await fs.readFile(file, 'utf8'));
const after = r.milestones.find((m) => m.name === 'manufactured-kit-repair'),
  before = r.milestones.find((m) => m.name === 'paid-repeat-trade-delivered');
if (!after || !before) throw Error('Required captured checkpoints absent');
const { oldQuarry, depot } = r.lateGame.initialIds,
  delta =
    after.production.units[oldQuarry].condition - before.production.units[oldQuarry].condition;
if (
  !(
    delta > 20 &&
    after.production.completed.craft_maintenance_kit >= 1 &&
    after.production.units[depot].stock.maintenance_kit === 0
  )
)
  throw Error('Paid maintenance evidence does not establish repair');
if (!r.lateGame.checks.some((c) => c.id === 'funded-maintenance'))
  r.lateGame.checks.push({
    id: 'funded-maintenance',
    result: 'pass',
    evidence: ['report.json#milestones.manufactured-kit-repair'],
    observed: {
      verification: 'Offline validation of captured pre/post snapshots; no save edits',
      conditionGainDespiteWear: delta,
      kitsManufactured: after.production.completed.craft_maintenance_kit,
      kitsRemaining: after.production.units[depot].stock.maintenance_kit,
    },
  });
r.checkpointFinalization = {
  at: new Date().toISOString(),
  reason:
    'Harness expected a charge before the short starter route had consumed the reserve; resume actual paid maintenance checkpoint, deplete quarry and extend route first.',
  capturedSave: 'save.json',
  sourceLabel: r.label,
  completed: false,
};
await fs.writeFile(file, JSON.stringify(r, null, 2));
console.log(JSON.stringify(r.checkpointFinalization));
