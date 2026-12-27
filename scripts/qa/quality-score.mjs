import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyLineage } from './lineage.mjs';
/** Missing evidence never becomes a pass; blockers cannot be averaged away. */
export const CRITERIA = [
  {
    id: 'LINEAGE',
    category: 'integrity',
    weight: 4,
    blocking: true,
    kind: 'automated',
    description:
      'Input save hashes and economy/authority source compatibility verified across continuation checkpoints',
  },
  ...[
    'water-finite-depletion',
    'water-replacement-fresh-cell',
    'trade-export-debit-before-flight',
    'trade-escrow-reload',
    'paid-repeat-trade-conservation',
    'no-unfunded-repeat',
    'funded-maintenance',
    'quarry-budget-exhausted',
    'physical-charger-approach',
    'charged-from-powered-depot',
    'colony-survived-replacements',
    'no-aid-or-developer-grants',
    'old-budgets-not-renewed',
    'quarry-replacement-fresh-cell',
    'replacement-quarry-hauling',
    'trade-remains-funded',
  ].map((id) => ({ id, category: 'gameplay', weight: 4, blocking: true, kind: 'automated' })),
  ...[
    ['C01', 'Terr-C active auger motion accompanies actual collection'],
    ['C02', 'Terr-C paused auger and production both stop'],
    ['C03', 'Exhausted enabled Terr-C stays idle without phantom output'],
    ['CHG02', 'A second real return reaches its physical dock with conserved cargo and energy'],
    [
      'POST01',
      'Four residents, recurring water output and unfunded trade waiting persist after review',
    ],
  ].map(([id, description]) => ({
    id,
    description,
    category: 'gameplay',
    weight: 2,
    blocking: true,
    kind: 'automated',
  })),
  {
    id: 'UX01',
    category: 'ux',
    weight: 6,
    blocking: true,
    kind: 'automated',
    description: 'No horizontal overflow; required actions reachable at all four audited viewports',
  },
  {
    id: 'UX02',
    category: 'ux',
    weight: 4,
    blocking: true,
    kind: 'automated',
    description: 'Keyboard focus remains usable across guide, build and console transitions',
  },
  {
    id: 'RV01',
    category: 'animation',
    weight: 4,
    blocking: true,
    kind: 'automated',
    description: 'All six wheel arc deltas match rendered odometer within 0.01 m',
  },
  {
    id: 'RV02',
    category: 'animation',
    weight: 4,
    blocking: true,
    kind: 'automated',
    description:
      'Straight frame travel ≤2.05 m/s; explicit resync and turn intervals excluded and counted',
  },
  {
    id: 'RV03',
    category: 'animation',
    weight: 4,
    blocking: true,
    kind: 'automated',
    description: 'No unexpected visual resync during continuous visible travel',
  },
  {
    id: 'RV04',
    category: 'visual',
    weight: 4,
    blocking: true,
    kind: 'automated',
    description: 'Wheel/terrain contact within documented grounding tolerances',
  },
  {
    id: 'RV05',
    category: 'visual',
    weight: 4,
    blocking: true,
    kind: 'automated',
    description:
      'Six wheels match exact rendered terrain triangles within0.08m at charging, departure and delivery samples',
  },
  {
    id: 'VIS01',
    category: 'visual',
    weight: 4,
    blocking: true,
    kind: 'review',
    description: 'Astra reviews representative model visibility, grounding and route footage',
  },
  {
    id: 'VIS02',
    category: 'ux',
    weight: 4,
    blocking: true,
    kind: 'review',
    description: 'Astra reviews recovery prompts and trade/service feedback in context',
  },
  {
    id: 'ANM01',
    category: 'animation',
    weight: 2,
    blocking: false,
    kind: 'review',
    description: 'Terr-C mechanism visibly communicates active, paused and exhausted idle states',
  },
  {
    id: 'OTH01',
    category: 'animation',
    weight: 2,
    blocking: false,
    kind: 'review',
    description: 'Operational motion and feedback across remaining machine mechanisms',
  },
  {
    id: 'CREW01',
    category: 'animation',
    weight: 2,
    blocking: false,
    kind: 'review',
    description: 'Live resident gait, work and rest reviewed throughout a settlement shift',
  },
  {
    id: 'HUM01',
    category: 'human',
    weight: 5,
    blocking: false,
    kind: 'human',
    description: 'Independent novice completes the route without developer coaching',
  },
  {
    id: 'DEV01',
    category: 'device',
    weight: 5,
    blocking: false,
    kind: 'device',
    description: 'Physical touch device gameplay and calibrated performance assessment',
  },
];
export function scoreQuality(observations, criteria = CRITERIA) {
  if (!Array.isArray(observations)) throw new Error('Observations must be an array');
  const known = new Set(criteria.map((c) => c.id)),
    seen = new Set();
  for (const c of criteria)
    if (!Number.isFinite(c.weight) || c.weight <= 0) throw new Error('Invalid weight');
  for (const o of observations) {
    if (!known.has(o.id) || seen.has(o.id))
      throw new Error('Unknown or duplicate criterion: ' + o.id);
    seen.add(o.id);
    if (!['pass', 'fail', 'unmeasured'].includes(o.result)) throw new Error('Invalid result');
    if (
      o.result !== 'unmeasured' &&
      (!Array.isArray(o.evidence) ||
        !o.evidence.length ||
        o.evidence.some((e) => typeof e !== 'string' || !e.trim()))
    )
      throw new Error('Measured results require evidence');
    if (o.score !== undefined && (!Number.isFinite(o.score) || o.score < 0 || o.score > 1))
      throw new Error('Invalid review score');
    const c = criteria.find((c) => c.id === o.id);
    if (o.result === 'pass' && c.kind === 'review' && (!o.reviewer || !o.notes))
      throw new Error('Review requires reviewer and notes');
  }
  const rows = criteria.map((c) => ({
    ...c,
    ...observations.find((o) => o.id === c.id),
    result: observations.find((o) => o.id === c.id)?.result ?? 'unmeasured',
  }));
  const total = rows.reduce((n, c) => n + c.weight, 0),
    assessed = rows.filter((c) => c.result !== 'unmeasured').reduce((n, c) => n + c.weight, 0),
    earned = rows
      .filter((c) => c.result === 'pass')
      .reduce((n, c) => n + c.weight * (c.score ?? 1), 0);
  const blockers = rows.filter((c) => c.blocking && c.result === 'fail').map((c) => c.id),
    missingRequired = rows.filter((c) => c.blocking && c.result === 'unmeasured').map((c) => c.id);
  return {
    version: 1,
    status: blockers.length
      ? 'blocked'
      : missingRequired.length
        ? 'incomplete'
        : 'assessed-gates-pass',
    earned,
    total,
    assessed,
    coveragePercent: Math.round((assessed / total) * 1000) / 10,
    scorePercent: Math.round((earned / total) * 1000) / 10,
    blockers,
    missingRequired,
    rows,
  };
}
export async function evaluateRun(dir, supplements = []) {
  const report = JSON.parse(await fs.readFile(path.join(dir, 'report.json'), 'utf8'));
  const observations = (report.lateGame?.checks ?? [])
    .filter((c) => CRITERIA.some((r) => r.id === c.id))
    .map((c) => ({
      id: c.id,
      result: c.result,
      evidence: ['report.json#lateGame.checks.' + c.id],
      notes: JSON.stringify(c.observed),
    }));
  const lineage = await verifyLineage(dir);
  await fs.writeFile(path.join(dir, 'lineage.json'), JSON.stringify(lineage, null, 2));
  observations.push({
    id: 'LINEAGE',
    result: lineage.result,
    evidence: ['lineage.json'],
    notes: lineage.scope,
  });
  for (const o of [...observations, ...supplements])
    for (const evidence of o.evidence ?? []) {
      const file = evidence.split('#')[0];
      if (!file || /^[a-z]+:\/\//i.test(file))
        throw new Error('Evidence must reference an inspectable local artifact: ' + evidence);
      const stat = await fs.stat(path.resolve(dir, file)).catch(() => null);
      if (!stat?.isFile()) throw new Error('Evidence file missing: ' + evidence);
    }
  const result = scoreQuality([...observations, ...supplements]);
  result.run = {
    label: report.label,
    completed: !!report.completed,
    errors: report.errors ?? [],
    failure: report.failure ?? null,
    video: report.video ?? null,
  };
  if (!result.run.completed || result.run.errors.length) {
    result.status = 'blocked';
    result.blockers.push(!result.run.completed ? 'run-incomplete' : 'browser-errors');
  }
  await fs.writeFile(path.join(dir, 'quality.json'), JSON.stringify(result, null, 2));
  const esc = (s) =>
    String(s ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('"', '&quot;');
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Terraform Together gameplay audit</title><style>body{font:16px system-ui;max-width:1100px;margin:2rem auto;padding:0 1rem;background:#101820;color:#e1edf0}a{color:#8de6ff}table{border-collapse:collapse;width:100%}td,th{padding:.7rem;border-bottom:1px solid #40515a;text-align:left;vertical-align:top;overflow-wrap:anywhere}code,pre{overflow-wrap:anywhere}pre{white-space:pre-wrap;font-size:13px}.wrap{overflow:auto}video{width:100%}.fail{color:#ffb0a0}.unmeasured{color:#f4ce8e}</style><h1>Gameplay quality evidence</h1><p>${esc(report.label)} · ${esc(result.status)} · ${result.earned}/${result.total} weighted points · ${result.coveragePercent}% assessed</p><p>Unmeasured checks earn no points. This score is specific to this evidence set; it is not a claim of novice usability or physical device readiness.</p>${report.video ? `<video controls preload="metadata" src="${esc(report.video)}"></video>` : ''}<p><a href="validation.json">Verification manifest</a> · <a href="lineage.json">Checkpoint lineage</a> · <a href="../late-game-11/clips/observed-rover-return.mp4">Observed rover approach</a> · <a href="../late-game-12/clips/observed-charge-departure.mp4">Charge departure</a></p><p><a href="report.json">Gameplay report</a> · <a href="quality.json">Machine-readable score</a> · <a href="provenance.json">Source and environment</a> · <a href="telemetry.json">Read-only telemetry</a></p><div class="wrap"><table><thead><tr><th>Check</th><th>Result</th><th>Evidence / scope</th></tr></thead><tbody>${result.rows.map((c) => `<tr><td><code>${esc(c.id)}</code><br>${esc(c.description ?? c.category)}</td><td class="${c.result}">${esc(c.result)} (${c.weight})</td><td>${(c.evidence ?? []).map((e) => `<a href="${esc(e)}">${esc(e)}</a>`).join('<br>')}<br>${esc(c.reviewer ?? '')} ${c.kind === 'automated' && (c.notes?.length ?? 0) > 240 ? `<details><summary>Observed values</summary><pre>${esc(c.notes)}</pre></details>` : esc(c.notes ?? '')}</td></tr>`).join('')}</tbody></table></div>`;
  await fs.writeFile(path.join(dir, 'quality.html'), html);
  return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const dir = path.resolve(process.argv[2] ?? '');
  const extra = process.argv[3] ? JSON.parse(await fs.readFile(process.argv[3], 'utf8')) : [];
  const r = await evaluateRun(dir, extra);
  console.log(
    JSON.stringify({
      status: r.status,
      earned: r.earned,
      total: r.total,
      coveragePercent: r.coveragePercent,
      blockers: r.blockers,
      missingRequired: r.missingRequired,
    })
  );
  if (r.status !== 'assessed-gates-pass') process.exitCode = 1;
}
