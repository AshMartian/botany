import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STORAGE_VIEWPORTS } from './storage-score.mjs';
export function scoreOreUI(observations, unitReport, sourceCurrent = true) {
  const views = STORAGE_VIEWPORTS.map((name) => observations[name]);
  const each = (fn) => views.every(Boolean) && views.every(fn);
  const gates = [
    {
      id: 'OREUI01',
      name: 'Known-only projection, raw recovery/receipt milestones and bootstrap regressions',
      pass:
        unitReport?.success === true &&
        unitReport.numPassedTests >= 20 &&
        unitReport.numFailedTests === 0,
    },
    {
      id: 'OREUI02',
      name: 'Real survey records veins without inventory or delivery credits',
      pass: each(
        (v) =>
          v.knownAfterSurvey > 0 &&
          v.inventoryUnchanged &&
          v.deliveryReceiptsAfterSurvey?.iron_ore === 0 &&
          v.deliveryReceiptsAfterSurvey?.silica_ore === 0
      ),
    },
    {
      id: 'OREUI03',
      name: 'Saved assignment, full output and exhaustion remain explicit after reload',
      pass: each(
        (v) => v.assignmentSurvivedReload && v.outputRetained === 32 && v.fullAndExhaustedVisible
      ),
    },
    {
      id: 'OREUI04',
      name: 'Local-mode return preserves ore and projected shortcut navigation lands on the requested task',
      pass: each(
        (v) =>
          v.returnedLocalMode &&
          v.oreLedgerPreservedOnReturn &&
          v.waypointCorrect &&
          v.surveySectionFocused &&
          v.recipeCardFocused &&
          v.oneDialog &&
          v.mainGoals === 11
      ),
    },
    {
      id: 'OREUI05',
      name: 'Four-view reachability,44px controls, no clipping or browser errors',
      pass: each(
        (v) =>
          v.overflow <= 1 &&
          v.pageErrors?.length === 0 &&
          v.targets?.length > 0 &&
          v.targets.every(
            (r) =>
              r.hit &&
              r.height >= 43.9 &&
              r.left >= -1 &&
              r.right <= r.vw + 1 &&
              r.top >= -1 &&
              r.bottom <= r.vh + 1
          )
      ),
    },
    {
      id: 'OREUI06',
      name: 'All recorded interface sources match the working tree',
      pass: sourceCurrent && views.every(Boolean),
    },
  ];
  const passed = gates.filter((g) => g.pass).length;
  return {
    status: passed === gates.length ? 'assessed-gates-pass' : 'needs-attention',
    assessed: { passed, total: gates.length },
    gates,
    scope:
      'UI fixture: real survey/assignment/navigation with seeded full/depleted/other-region states. Not paid ore extraction, trade/economy pacing, terrain art, animation or physical travel evidence.',
    unmeasured: [
      'Paid ore pipeline',
      'Terrain/material visual quality',
      'Physical travel between charts',
      'Physical devices',
      'Novice comprehension',
      'Performance and high graphics quality',
    ],
  };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const directory = path.resolve(process.argv[2] || 'playtest-results/ore-ux');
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
  let unit;
  try {
    unit = JSON.parse(readFileSync(path.join(directory, 'unit-results.json'), 'utf8'));
  } catch {
    /* Missing evidence fails OREUI01. */
  }
  const sourceCurrent = STORAGE_VIEWPORTS.every((name) => {
    const hashes = observations[name]?.sourceHashes;
    return (
      hashes &&
      Object.keys(hashes).length >= 12 &&
      Object.entries(hashes).every(([file, hash]) => {
        try {
          return createHash('sha256').update(readFileSync(file)).digest('hex') === hash;
        } catch {
          return false;
        }
      })
    );
  });
  const report = {
    recordedAt: new Date().toISOString(),
    ...scoreOreUI(observations, unit, sourceCurrent),
  };
  writeFileSync(path.join(directory, 'quality.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (report.status !== 'assessed-gates-pass') process.exitCode = 1;
}
