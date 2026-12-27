import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const ORE_GAMEPLAY_GATES = [
  'survey-no-ore-grant',
  'legacy-collectors-paused',
  ...['iron', 'silica'].flatMap((kind) => [
    kind + '-paid-miner-built',
    kind + '-target-saved',
    kind + '-actual-rover-delivery',
    kind + '-automatic-refining',
  ]),
  'iron-finite-depletion',
  'iron-depletion-no-extra-output',
  'travel-out-ore-persistence',
  'travel-return-ore-persistence',
  'reload-ore-persistence',
  'ore-quest-chain',
  'paid-colony-remains-supported',
];
export function scoreOreLoop(report, integrity) {
  const checks = report?.oreLoop?.checks ?? [];
  const gates = [
    { id: 'paid-save-lineage', pass: integrity?.pass === true },
    {
      id: 'ordinary-input-no-grants',
      pass:
        report?.grants === 0 &&
        report?.costBypasses === 0 &&
        report?.oreLoop?.authorityBoundary?.resourceGrants === 0 &&
        report?.oreLoop?.authorityBoundary?.costBypasses === 0 &&
        report?.oreLoop?.authorityBoundary?.inputMode === 'normal keyboard/pointer/UI' &&
        report?.oreLoop?.authorityBoundary?.clockMode === 'real time; no injected ticks',
    },
    ...ORE_GAMEPLAY_GATES.map((id) => ({
      id,
      pass:
        checks.some((c) => c.id === id && c.result === 'pass') &&
        !checks.some((c) => c.id === id && c.result !== 'pass'),
    })),
    {
      id: 'completed-without-browser-errors',
      pass:
        report?.completed === true &&
        report?.oreLoop?.completed === true &&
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
      'Paid colony continuation, ordinary inputs and real time. Inherited observations belong to their original source snapshots; source changes are reported, not represented as one unchanged build. This measures the stated scenarios, not overall game quality.',
    unmeasured: [
      'Paid polar-chart ore extraction',
      'Physical devices',
      'Novice comprehension',
      'High-graphics performance',
      'Large-colony ore throughput',
    ],
  };
}
/** Exact input bytes and inherited observations; runtime compatibility is reported separately. */
export async function inspectOreLineage(directory) {
  const errors = [],
    nodes = [],
    seen = new Set();
  let current = path.resolve(directory),
    child;
  while (current) {
    if (seen.has(current)) {
      errors.push('Cyclic evidence ancestry');
      break;
    }
    seen.add(current);
    try {
      const report = JSON.parse(await fs.readFile(path.join(current, 'report.json'), 'utf8'));
      const provenance = JSON.parse(
        await fs.readFile(path.join(current, 'provenance.json'), 'utf8')
      );
      if (!report.oreLoop) break;
      if (report.grants !== 0 || report.costBypasses !== 0)
        errors.push(report.label + ': grants or cost bypasses');
      if (!report.continuedFrom || !provenance.inputSaveSha256)
        errors.push(report.label + ': missing input hash');
      else {
        const bytes = await fs.readFile(path.resolve(report.continuedFrom));
        if (crypto.createHash('sha256').update(bytes).digest('hex') !== provenance.inputSaveSha256)
          errors.push(report.label + ': input save hash mismatch');
      }
      if (child) {
        if (path.resolve(child.report.continuedFrom) !== path.join(current, 'save.json'))
          errors.push(child.report.label + ': input does not match parent checkpoint');
        for (const c of child.report.oreLoop.checks.filter((c) => c.inheritedFrom)) {
          const original = report.oreLoop.checks.find((p) => p.id === c.id && p.result === 'pass');
          if (
            c.inheritedFrom !== report.label ||
            !original ||
            JSON.stringify(original.observed) !== JSON.stringify(c.observed)
          )
            errors.push(child.report.label + ': unverifiable inherited check ' + c.id);
        }
      }
      const hashes = provenance.sourceHashes ?? {};
      const changedSinceChild = child
        ? Object.keys(child.provenance.sourceHashes ?? {}).filter(
            (f) => child.provenance.sourceHashes[f] !== hashes[f]
          )
        : [];
      nodes.push({
        label: report.label,
        report: path.join(current, 'report.json'),
        inputSave: report.continuedFrom,
        changedSinceChild,
        ownChecks: report.oreLoop.checks.filter((c) => !c.inheritedFrom).map((c) => c.id),
        failure: report.failure ?? null,
      });
      if (!Object.keys(hashes).length) errors.push(report.label + ': missing runtime fingerprints');
      child = { report, provenance };
      const parent = report.continuationEvidence?.report;
      current = parent ? path.dirname(path.resolve(parent)) : null;
    } catch (e) {
      errors.push('Missing evidence: ' + current + ': ' + e.message);
      break;
    }
  }
  if (!nodes.length) errors.push('No ore gameplay evidence');
  return {
    pass: errors.length === 0,
    nodes,
    errors,
    scope:
      'Exact save bytes and inherited observations within the ore feature boundary; runtime differences are explicit. Baseline economy quality and unchanged-source compatibility are not asserted.',
  };
}
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const directory = path.resolve(process.argv[2] || 'playtest-results/progression/ore-paid-final');
  const report = JSON.parse(await fs.readFile(path.join(directory, 'report.json'), 'utf8'));
  const result = {
    recordedAt: new Date().toISOString(),
    ...scoreOreLoop(report, await inspectOreLineage(directory)),
  };
  await fs.writeFile(path.join(directory, 'ore-quality.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  if (result.status !== 'assessed-gates-pass') process.exitCode = 1;
}
