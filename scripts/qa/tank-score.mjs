import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STORAGE_VIEWPORTS } from './storage-score.mjs';
export function scoreTankEvidence(observations, unitReport, sourceCurrent = true) {
  const views = STORAGE_VIEWPORTS.map((name) => observations[name]);
  const each = (predicate) => views.every(Boolean) && views.every(predicate);
  const gates = [
    {
      id: 'TK01',
      name: 'Available/reserved ledger, geometry and console unit checks',
      pass:
        unitReport?.success === true &&
        unitReport.numPassedTests >= 4 &&
        unitReport.numFailedTests === 0,
    },
    {
      id: 'TK02',
      name: 'Empty/half/full liquid agrees on both sight gauges',
      pass: each(
        (view) =>
          view.measured?.length === 3 &&
          [0, 12, 24].every((amount, index) => {
            const m = view.measured[index];
            return (
              m.availableLitres === amount &&
              m.capacityLitres === 24 &&
              Math.abs(m.fill - amount / 24) <= 1e-8 &&
              m.bars?.length === 2 &&
              [-1, 1].every((side) => m.bars.filter((b) => b.side === side).length === 1) &&
              m.bars.every(
                (b) =>
                  b.enabled === amount > 0 &&
                  Math.abs(b.fill - Math.max(0.0001, amount / 24)) <= 1e-8 &&
                  (!amount || Math.abs(b.bottom - 0.63) <= 1e-8)
              )
            );
          })
      ),
    },
    {
      id: 'TK03',
      name: 'Four-view controls reachable with 44px targets and no browser errors',
      pass: each(
        (view) =>
          view.pageErrors?.length === 0 &&
          view.targets?.length > 0 &&
          view.targets.every(
            (r) =>
              r.hit &&
              r.height >= 43.9 &&
              r.left >= -1 &&
              r.top >= -1 &&
              r.right <= r.vw + 1 &&
              r.bottom <= r.vh + 1
          )
      ),
    },
    {
      id: 'TK04',
      name: '24L survives reload and tank presentation source is current',
      pass: each((view) => view.reloadLitres === 24) && sourceCurrent,
    },
  ];
  const passed = gates.filter((g) => g.pass).length;
  return {
    status: passed === gates.length ? 'assessed-gates-pass' : 'needs-attention',
    assessed: { passed, total: gates.length },
    gates,
    scope:
      'Seeded utility presentation only; not paid progression, physical liquid simulation or an aesthetic score.',
    unmeasured: [
      'Physical devices',
      'Novice comprehension',
      'High-quality lighting/shadows',
      'Large-colony frame-rate cost',
      'Visual review of back-face sight gauge',
    ],
  };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const directory = path.resolve(process.argv[2] || 'playtest-results/tank-audit');
  const observations = Object.fromEntries(
    STORAGE_VIEWPORTS.map((name) => {
      try {
        return [
          name,
          JSON.parse(readFileSync(path.join(directory, name + '-measurements.json'), 'utf8')),
        ];
      } catch {
        return [name, undefined];
      }
    })
  );
  let unitReport;
  try {
    unitReport = JSON.parse(readFileSync(path.join(directory, 'unit-results.json'), 'utf8'));
  } catch {
    /* Missing unit evidence fails TK01. */
  }
  const files = [
    'src/models/machines/TankPresentation.ts',
    'src/services/TankPresentationService.ts',
    'src/views/gui/UtilityPanel.vue',
  ];
  const sourceCurrent = STORAGE_VIEWPORTS.every((name) =>
    files.every((file) => {
      try {
        return (
          observations[name]?.sourceHashes?.[file] ===
          createHash('sha256').update(readFileSync(file)).digest('hex')
        );
      } catch {
        return false;
      }
    })
  );
  const report = {
    recordedAt: new Date().toISOString(),
    ...scoreTankEvidence(observations, unitReport, sourceCurrent),
  };
  writeFileSync(path.join(directory, 'quality.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (report.status !== 'assessed-gates-pass') process.exitCode = 1;
}
