import { CALIBRATION_LIMITS } from './trial-calibration.mjs';
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const positive = (value) => Number.isFinite(value) && value > 0;

/** Recompute linkage and score bounds; a top-level success flag is insufficient. */
export function referenceEvidence(report) {
  const findings = [],
    profiles = {};
  const protocol = report.compatibility?.protocol;
  if (protocol?.version < 4)
    return { valid: false, findings: [{ message: 'Per-trial CPU evidence required' }], profiles };
  const planned = [];
  for (const profile of Object.keys(report.compatibility?.profiles ?? {}))
    for (const scenario of protocol?.scenarioIds ?? [])
      for (let repeat = 1; repeat <= protocol.repeats; repeat++)
        planned.push(`${profile}/${scenario}/${repeat}`);
  if (!planned.length) findings.push({ message: 'No planned CPU reference trials' });
  for (const group of ['calibrations', 'verifications'])
    if (
      JSON.stringify(Object.keys(report[group] ?? {}).sort()) !==
      JSON.stringify([...planned].sort())
    )
      findings.push({ message: `Missing or unexpected ${group}` });
  for (const id of planned) {
    const c = report.calibrations?.[id],
      v = report.verifications?.[id],
      profile = id.split('/')[0];
    const target = report.compatibility.profiles[profile].cpuTarget;
    const values = [
      c?.unthrottledScore,
      c?.achievedScore,
      v?.unthrottled?.median,
      v?.throttled?.median,
    ];
    if (
      !c?.valid ||
      !v?.valid ||
      c.profile !== profile ||
      c.targetScore !== target ||
      !values.every(positive) ||
      !positive(c.rate) ||
      c.rate < 1 ||
      c.rate > 100 ||
      v.throttled.rate !== c.rate ||
      (target === null && c.rate !== 1)
    ) {
      findings.push({ message: `${id}: missing or inconsistent CPU evidence` });
      continue;
    }
    if (
      Math.abs(values[2] / values[0] - 1) > CALIBRATION_LIMITS.maxDrift ||
      Math.abs(values[3] / values[1] - 1) > CALIBRATION_LIMITS.maxDrift ||
      (target !== null &&
        [values[1], values[3]].some(
          (value) => Math.abs(value / target - 1) > CALIBRATION_LIMITS.targetTolerance
        ))
    )
      findings.push({ message: `${id}: CPU score drift or target mismatch` });
    const row = profiles[profile] ?? { native: [], achieved: [], target };
    profiles[profile] = row;
    row.native.push(values[0], values[2]);
    row.achieved.push(values[1], values[3]);
  }
  for (const row of report.cases ?? [])
    row.trials.forEach((trial, index) => {
      const expected = `${row.id.split('/').slice(0, -1).join('/')}/${index + 1}`;
      if (trial.calibrationId !== expected || !report.verifications?.[expected]?.valid)
        findings.push({ message: `${row.id}: phase is not linked to a verified trial` });
    });
  for (const [name, row] of Object.entries(profiles)) {
    row.nativeMedian = median(row.native);
    row.achievedMedian = median(row.achieved);
    // GPU workers and I/O are not normalized by CDP. Retain a host-stability safety envelope.
    if (
      (Math.max(...row.native) - Math.min(...row.native)) / row.nativeMedian >
      CALIBRATION_LIMITS.maxDrift
    )
      findings.push({ message: `${name}: native host CPU changed too much across trials` });
  }
  return { valid: findings.length === 0, findings, profiles };
}

export function matchingReferences(baseline, candidate) {
  const left = referenceEvidence(baseline),
    right = referenceEvidence(candidate);
  if (!left.valid || !right.valid) return false;
  return Object.keys(left.profiles).every((name) => {
    const a = left.profiles[name],
      b = right.profiles[name];
    return (
      b && ['nativeMedian', 'achievedMedian'].every((key) => Math.abs(b[key] / a[key] - 1) <= 0.03)
    );
  });
}
