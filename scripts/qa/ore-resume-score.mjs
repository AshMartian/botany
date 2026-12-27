import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
export const ORE_RESUME_GATES = [
  'active-auger-and-production',
  'additional-real-silica-delivery',
  'physical-rover-energy',
  'actual-ore-cargo-visible',
  'paused-auger-and-stock',
  'bottled-water-recovery',
  'paid-replacement-water-output',
  'recovered-water-buffer-retained',
  'colony-remains-supported',
];
export function scoreOreResume(report, integrity) {
  const checks = report?.oreResume?.checks ?? [],
    boundary = report?.oreResume?.authorityBoundary;
  const gates = [
    { id: 'input-and-inherited-evidence', pass: integrity?.pass === true },
    {
      id: 'ordinary-input-no-grants',
      pass:
        report?.grants === 0 &&
        report?.costBypasses === 0 &&
        boundary?.resourceGrants === 0 &&
        boundary?.costBypasses === 0 &&
        boundary?.inputMode === 'normal keyboard/pointer/UI' &&
        boundary?.clockMode === 'real time; no injected ticks',
    },
    ...ORE_RESUME_GATES.map((id) => ({
      id,
      pass:
        checks.some((c) => c.id === id && c.result === 'pass') &&
        !checks.some((c) => c.id === id && c.result !== 'pass'),
    })),
    {
      id: 'complete-without-browser-errors',
      pass:
        report?.completed === true &&
        report?.oreResume?.completed === true &&
        !report?.failure &&
        Array.isArray(report?.errors) &&
        report.errors.length === 0,
    },
  ];
  return {
    status: gates.every((g) => g.pass) ? 'assessed-gates-pass' : 'needs-attention',
    assessed: { passed: gates.filter((g) => g.pass).length, total: gates.length },
    gates,
    integrity,
    scope:
      'Funded resumed ore work, visible cargo/auger, distance-based battery use, pause behavior and paid water recovery. Historical observations retain their original source; this is not one unchanged-source run, a fresh-save pacing score or a physical-device/aesthetic review.',
  };
}
export async function inspectResumeInput(directory) {
  const errors = [];
  try {
    const report = JSON.parse(await fs.readFile(path.join(directory, 'report.json'), 'utf8'));
    const provenance = JSON.parse(
      await fs.readFile(path.join(directory, 'provenance.json'), 'utf8')
    );
    const input = await fs.readFile(path.resolve(report.continuedFrom));
    if (crypto.createHash('sha256').update(input).digest('hex') !== provenance.inputSaveSha256)
      errors.push('Input-save bytes differ');
    const parentPath = report.continuationEvidence?.report;
    const parent = JSON.parse(await fs.readFile(parentPath, 'utf8'));
    const parentProvenance = JSON.parse(
      await fs.readFile(path.join(path.dirname(parentPath), 'provenance.json'), 'utf8')
    );
    if (path.resolve(report.continuedFrom) !== path.resolve(path.dirname(parentPath), 'save.json'))
      errors.push('Input is not the parent checkpoint');
    const inherited = (report.oreResume?.checks ?? []).filter((c) => c.inheritedFrom);
    for (const c of inherited) {
      const original = parent.oreResume?.checks?.find((p) => p.id === c.id && p.result === 'pass');
      if (
        c.inheritedFrom !== parent.label ||
        !original ||
        JSON.stringify(c.observed) !== JSON.stringify(original.observed)
      )
        errors.push('Unverifiable inherited check ' + c.id);
    }
    const changedRuntimeFiles = Object.keys(provenance.sourceHashes ?? {}).filter(
      (f) => provenance.sourceHashes[f] !== parentProvenance.sourceHashes?.[f]
    );
    if (!Object.keys(provenance.sourceHashes ?? {}).length)
      errors.push('Missing source fingerprints');
    return {
      pass: errors.length === 0,
      errors,
      parent: parent.label,
      inheritedChecks: inherited.map((c) => c.id),
      changedRuntimeFiles,
      scope:
        'Exact direct input hash and original parent observations. Earlier baseline economy/persistence has its own ore-loop quality record.',
    };
  } catch (error) {
    return { pass: false, errors: [String(error)] };
  }
}
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const directory = path.resolve(process.argv[2] || 'playtest-results/progression/ore-paid-10');
  const report = JSON.parse(await fs.readFile(path.join(directory, 'report.json'), 'utf8'));
  const score = {
    recordedAt: new Date().toISOString(),
    ...scoreOreResume(report, await inspectResumeInput(directory)),
  };
  await fs.writeFile(
    path.join(directory, 'ore-resume-quality.json'),
    JSON.stringify(score, null, 2)
  );
  console.log(JSON.stringify(score, null, 2));
  if (score.status !== 'assessed-gates-pass') process.exitCode = 1;
}
