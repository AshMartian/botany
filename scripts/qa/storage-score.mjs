import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
export const STORAGE_VIEWPORTS = ['desktop', 'touch', 'compact', 'landscape'];
const nearly = (a, b) => Number.isFinite(a) && Math.abs(a - b) <= 1e-8;
/** Mechanical evidence only: no aesthetic, novice or device claims are inferred. */
export function scoreStorageEvidence(observations, unitReport, sourceCurrent = true) {
  const views = STORAGE_VIEWPORTS.map((name) => observations[name]);
  const complete = views.every(Boolean);
  const each = (fn) => complete && views.every(fn);
  const gauges = (fn) => each((view) => view.gauges?.length === 3 && view.gauges.every(fn));
  const gates = [
    {
      id: 'ST01',
      name: 'Read-only ledger, custody and render unit checks',
      pass:
        unitReport?.numPassedTests >= 6 &&
        unitReport?.numFailedTests === 0 &&
        unitReport?.success === true,
    },
    {
      id: 'ST02',
      name: 'Shared item capacity and group conservation',
      pass: gauges(
        (g) =>
          g.capacity === 240 &&
          g.used + g.free === 240 &&
          g.groups.reduce((n, group) => n + group.quantity, 0) === g.used
      ),
    },
    {
      id: 'ST03',
      name: 'Empty/mixed/full gauges on both faces',
      pass: each((view) =>
        [0, 136, 240].every((used, index) => {
          const g = view.gauges[index];
          return (
            g.used === used &&
            nearly(g.fill, used / 240) &&
            g.gauges.length === 8 &&
            [-1, 1].every((side) =>
              ['capacity', 'minerals', 'volatiles', 'components'].every(
                (group) =>
                  g.gauges.filter((bar) => bar.side === side && bar.group === group).length === 1
              )
            ) &&
            g.gauges.every((bar) => {
              const value =
                bar.group === 'capacity'
                  ? used
                  : g.groups.find((group) => group.id === bar.group)?.quantity;
              return (
                nearly(bar.fraction, Math.max(0.0001, value / 240)) && bar.enabled === value > 0
              );
            })
          );
        })
      ),
    },
    {
      id: 'ST04',
      name: 'Full stock and four external manifests survive reload',
      pass: each(
        (view) =>
          view.reloadUsed === 240 &&
          view.custodyText?.includes('4 manifests') &&
          view.custodyText?.includes('Reserved export') &&
          view.custodyText?.includes('Import held')
      ),
    },
    {
      id: 'ST05',
      name: 'Four-view reachability, 44px targets and clipping',
      pass: each(
        (view) =>
          view.horizontalOverflow <= 1 &&
          view.padOverflow <= 1 &&
          (view.viewport?.height < 500 || view.firstItemVisibleAtOpen === true) &&
          view.reachability?.length > 0 &&
          view.reachability.every(
            (r) =>
              r.hit &&
              r.left >= -1 &&
              r.right <= r.width + 1 &&
              r.top >= -1 &&
              r.bottom <= r.height + 1 &&
              (!r.isControl || r.targetHeight >= 43.9)
          )
      ),
    },
    {
      id: 'ST06',
      name: 'Inventory transfer conservation, limits and stable focus',
      pass: each(
        (view) =>
          view.focusRetained &&
          view.gauges[0].collectDisabled &&
          view.gauges[2].loadDisabled &&
          JSON.stringify(view.transferProof) ===
            JSON.stringify([
              { buffered: 90, carried: 3 },
              { buffered: 93, carried: 0 },
              { buffered: 90, carried: 3 },
            ])
      ),
    },
    {
      id: 'ST07',
      name: 'No browser errors and current storage source',
      pass:
        each((view) => Array.isArray(view.pageErrors) && view.pageErrors.length === 0) &&
        sourceCurrent,
    },
  ];
  const passed = gates.filter((g) => g.pass).length;
  return {
    status: passed === gates.length ? 'assessed-gates-pass' : 'needs-attention',
    assessed: { passed, total: gates.length },
    viewports: complete
      ? STORAGE_VIEWPORTS
      : STORAGE_VIEWPORTS.filter((name) => observations[name]),
    gates,
    unmeasured: [
      'Novice comprehension',
      'Physical touch devices',
      'Color-vision testing',
      'High-quality lighting/shadows',
      'Large-colony frame-rate cost',
      'Physical loose-item stockpile simulation',
    ],
    scope:
      'Seeded presentation fixture. Not paid progression, economy pacing, or an aesthetic quality score.',
  };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const directory = path.resolve(process.argv[2] || 'playtest-results/storage-audit');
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
    /* Missing evidence fails ST01. */
  }
  const sourceCurrent = STORAGE_VIEWPORTS.every((name) => {
    const hashes = observations[name]?.sourceHashes;
    return (
      hashes &&
      [
        'src/models/machines/StoragePresentation.ts',
        'src/services/StoragePresentationService.ts',
        'src/views/gui/ProductionPanel.vue',
        'src/views/gui/MachineMenu.vue',
      ].every((file) => typeof hashes[file] === 'string') &&
      Object.entries(hashes).every(
        ([file, hash]) => createHash('sha256').update(readFileSync(file)).digest('hex') === hash
      )
    );
  });
  const report = {
    recordedAt: new Date().toISOString(),
    ...scoreStorageEvidence(observations, unitReport, sourceCurrent),
  };
  writeFileSync(path.join(directory, 'quality.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (report.status !== 'assessed-gates-pass') process.exitCode = 1;
}
