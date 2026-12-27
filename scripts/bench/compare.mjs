/**
 * Strict comparison core for terraform-bench-v1. No baseline creation or promotion.
 * Metrics are per-trial summaries: compare repeated medians, report raw MAD, and
 * reject excessive/ambiguous noise. These guards are heuristics, not confidence intervals.
 * Result exitCode: 0 pass, 1 confirmed regression/QA failure, 2 invalid/incompatible.
 */
const SUITE = 'terraform-bench-v1';
const COMPATIBILITY_KEYS = [
  'host',
  'browser',
  'renderer',
  'profiles',
  'protocol',
  'seed',
  'fixtureVersion',
];
const metric = (absolute, noiseAbsolute) => ({
  relative: 0.1,
  absolute,
  noiseAbsolute,
  direction: 'lower',
});
export const DEFAULT_POLICY = Object.freeze({
  minTrials: 3,
  maxRelativeMad: 0.1,
  madMultiplier: 3,
  requiredMetrics: Object.freeze([
    'frameP50Ms',
    'frameP95Ms',
    'cpuP95Ms',
    'cameraAvgMs',
    'interactionAvgMs',
    'drawCalls',
    'triangles',
    'loadMs',
  ]),
  metrics: Object.freeze({
    frameP50Ms: Object.freeze(metric(1, 0.5)),
    frameP95Ms: Object.freeze(metric(2, 1)),
    cpuP95Ms: Object.freeze(metric(0.5, 0.25)),
    cameraAvgMs: Object.freeze(metric(0.1, 0.05)),
    interactionAvgMs: Object.freeze(metric(0.1, 0.05)),
    drawCalls: Object.freeze(metric(2, 1)),
    triangles: Object.freeze(metric(500, 100)),
    loadMs: Object.freeze(metric(100, 50)),
  }),
});
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonnegative = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
function numericSummary(values) {
  const center = median(values);
  return {
    count: values.length,
    median: center,
    mad: center === null ? null : median(values.map((value) => Math.abs(value - center))),
  };
}
function issue(code, message, details = {}) {
  return { code, message, ...details };
}

/** Summary keeps missing/null counters unavailable; it never drops a failed trial. */
export function summarizeCase(trials) {
  const summary = {
    status: 'pass',
    trialCount: Array.isArray(trials) ? trials.length : 0,
    passedTrials: 0,
    failedTrials: 0,
    invalidTrials: 0,
    qaFailures: [],
    issues: [],
    metrics: {},
  };
  if (!Array.isArray(trials) || !trials.length) {
    summary.issues.push(issue('missing-trials', 'Provide a nonempty trial array.'));
    summary.status = 'invalid';
    return summary;
  }
  const metricValues = new Map();
  trials.forEach((trial, trialIndex) => {
    if (!record(trial) || !['passed', 'failed', 'invalid'].includes(trial.status)) {
      summary.invalidTrials++;
      summary.issues.push(
        issue('invalid-trial', 'Trial status must be passed, failed, or invalid.', { trialIndex })
      );
      return;
    }
    if (trial.status === 'passed') summary.passedTrials++;
    if (trial.status === 'invalid') {
      summary.invalidTrials++;
      summary.issues.push(
        issue('invalid-trial', 'Runner marked this measurement invalid; rerun it.', { trialIndex })
      );
    }
    if (trial.status === 'failed') {
      summary.failedTrials++;
      summary.qaFailures.push(
        issue('qa-failed', 'Runner marked this trial failed.', { trialIndex })
      );
    }
    if (!Array.isArray(trial.checks) || !trial.checks.length)
      summary.issues.push(
        issue('missing-checks', 'Every trial needs at least one named QA check.', { trialIndex })
      );
    else {
      const names = new Set();
      for (const check of trial.checks) {
        if (
          !record(check) ||
          typeof check.name !== 'string' ||
          !check.name.trim() ||
          typeof check.passed !== 'boolean'
        ) {
          summary.issues.push(
            issue('invalid-check', 'QA checks need a name and a boolean passed result.', {
              trialIndex,
            })
          );
          continue;
        }
        if (names.has(check.name))
          summary.issues.push(
            issue('duplicate-check', `Duplicate QA check ${check.name}.`, { trialIndex })
          );
        names.add(check.name);
        if (!check.passed)
          summary.qaFailures.push(
            issue('qa-failed', `QA check failed: ${check.name}.`, { trialIndex, check: check.name })
          );
      }
    }
    if (trial.status !== 'passed') return;
    if (!record(trial.metrics)) {
      summary.issues.push(
        issue('missing-metrics', 'Passed trials need a metrics object.', { trialIndex })
      );
      return;
    }
    for (const [name, value] of Object.entries(trial.metrics)) {
      if (!metricValues.has(name)) metricValues.set(name, []);
      if (value === null || value === undefined) continue;
      if (!nonnegative(value)) {
        summary.issues.push(
          issue('invalid-metric', `${name} must be a finite nonnegative number or null.`, {
            trialIndex,
            metric: name,
          })
        );
        continue;
      }
      metricValues.get(name).push(value);
    }
  });
  summary.metrics = Object.fromEntries(
    [...metricValues].map(([name, values]) => [name, numericSummary(values)])
  );
  summary.status = summary.qaFailures.length
    ? 'regression'
    : summary.issues.length
      ? 'invalid'
      : 'pass';
  return summary;
}

function canonical(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean')
    return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (record(value))
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(',')}}`;
  throw new Error('Compatibility must contain JSON values with finite numbers.');
}
function hasIdentity(value) {
  return (
    value !== undefined &&
    value !== null &&
    value !== '' &&
    (!Array.isArray(value) || value.length > 0) &&
    (!record(value) || Object.keys(value).length > 0)
  );
}
function validateDataset(value, side) {
  const findings = [];
  if (!record(value))
    return [
      issue(
        side === 'baseline' ? 'missing-baseline' : 'missing-candidate',
        `Provide an explicit ${side} dataset; none is accepted automatically.`,
        { side }
      ),
    ];
  if (value.schemaVersion !== 1)
    findings.push(issue('invalid-schema', 'Dataset schemaVersion must be 1.', { side }));
  if (typeof value.suiteVersion !== 'string' || !value.suiteVersion)
    findings.push(issue('missing-suite', 'Dataset suiteVersion is required.', { side }));
  if (!record(value.compatibility))
    findings.push(
      issue('missing-compatibility', 'An explicit compatibility fingerprint is required.', { side })
    );
  else {
    for (const key of COMPATIBILITY_KEYS)
      if (!own(value.compatibility, key) || !hasIdentity(value.compatibility[key]))
        findings.push(
          issue('missing-compatibility-field', `compatibility.${key} is required.`, {
            side,
            field: key,
          })
        );
    try {
      canonical(value.compatibility);
    } catch (error) {
      findings.push(issue('invalid-compatibility', error.message, { side }));
    }
  }
  if (!Array.isArray(value.cases) || !value.cases.length)
    findings.push(
      issue('missing-cases', 'A dataset needs at least one explicit benchmark case.', { side })
    );
  else {
    const ids = new Set();
    for (const current of value.cases) {
      if (!record(current) || typeof current.id !== 'string' || !current.id.trim()) {
        findings.push(issue('invalid-case', 'Every case needs a nonempty id.', { side }));
        continue;
      }
      if (ids.has(current.id))
        findings.push(
          issue('duplicate-case', `Duplicate case ${current.id}.`, { side, caseId: current.id })
        );
      ids.add(current.id);
    }
  }
  return findings;
}
function applyPolicy(base, input, label, allowCases = false) {
  if (!record(input)) throw new Error(`${label} must be an object.`);
  const allowed = new Set([
    'minTrials',
    'maxRelativeMad',
    'madMultiplier',
    'requiredMetrics',
    'metrics',
    ...(allowCases ? ['cases'] : []),
  ]);
  for (const key of Object.keys(input))
    if (!allowed.has(key)) throw new Error(`Unknown ${label} option ${key}.`);
  const result = {
    ...base,
    metrics: { ...base.metrics },
    requiredMetrics: [...base.requiredMetrics],
  };
  for (const key of ['minTrials', 'maxRelativeMad', 'madMultiplier'])
    if (own(input, key)) result[key] = input[key];
  if (!Number.isSafeInteger(result.minTrials) || result.minTrials < 3)
    throw new Error(`${label}.minTrials must be an integer of at least 3.`);
  if (!nonnegative(result.maxRelativeMad) || result.maxRelativeMad > 1)
    throw new Error(`${label}.maxRelativeMad must be between 0 and 1.`);
  if (!nonnegative(result.madMultiplier))
    throw new Error(`${label}.madMultiplier must be finite and nonnegative.`);
  if (own(input, 'requiredMetrics')) result.requiredMetrics = input.requiredMetrics;
  if (
    !Array.isArray(result.requiredMetrics) ||
    !result.requiredMetrics.length ||
    result.requiredMetrics.some((name) => typeof name !== 'string' || !name.trim()) ||
    new Set(result.requiredMetrics).size !== result.requiredMetrics.length
  )
    throw new Error(`${label}.requiredMetrics must be a nonempty list of unique metric names.`);
  if (own(input, 'metrics')) {
    if (!record(input.metrics)) throw new Error(`${label}.metrics must be an object.`);
    for (const [name, override] of Object.entries(input.metrics)) {
      if (!record(override)) throw new Error(`${label}.metrics.${name} must be an object.`);
      for (const key of Object.keys(override))
        if (!['relative', 'absolute', 'noiseAbsolute', 'direction'].includes(key))
          throw new Error(`Unknown ${label}.metrics.${name} option ${key}.`);
      const rule = {
        relative: 0.1,
        absolute: 0,
        noiseAbsolute: 0,
        direction: 'lower',
        ...result.metrics[name],
        ...override,
      };
      if (
        ![rule.relative, rule.absolute, rule.noiseAbsolute].every(nonnegative) ||
        !['lower', 'higher'].includes(rule.direction)
      )
        throw new Error(
          `${label}.metrics.${name} needs finite nonnegative thresholds and lower/higher direction.`
        );
      result.metrics[name] = rule;
    }
  }
  for (const name of result.requiredMetrics)
    if (!own(result.metrics, name))
      throw new Error(`${label} has no threshold policy for required metric ${name}.`);
  return result;
}
function resolvePolicy(input = {}) {
  const global = applyPolicy(DEFAULT_POLICY, input, 'policy', true);
  const cases = Object.create(null);
  if (own(input, 'cases')) {
    if (!record(input.cases)) throw new Error('policy.cases must be an object.');
    for (const [id, rule] of Object.entries(input.cases))
      cases[id] = applyPolicy(global, rule, `policy.cases.${id}`);
  }
  return { ...global, cases };
}
function finish(status, findings, cases = []) {
  return {
    schemaVersion: 1,
    suiteVersion: SUITE,
    status,
    exitCode: status === 'pass' ? 0 : status === 'regression' ? 1 : 2,
    findings,
    cases,
  };
}

/**
 * policy: { minTrials=3, maxRelativeMad=.1, madMultiplier=3,
 *   requiredMetrics:[...], metrics:{name:{relative,absolute,noiseAbsolute,direction}},
 *   cases:{caseId:{...same overrides except cases}} }.
 * Compatibility is canonical strict equality; build/URL/time metadata belongs outside it.
 */
export function compareBenchmarks(baseline, candidate, policy) {
  const findings = [
    ...validateDataset(baseline, 'baseline'),
    ...validateDataset(candidate, 'candidate'),
  ];
  if (findings.length) return finish('invalid', findings);
  if (baseline.suiteVersion !== SUITE || candidate.suiteVersion !== SUITE)
    return finish('incompatible', [issue('suite-mismatch', `Both datasets must use ${SUITE}.`)]);
  if (canonical(baseline.compatibility) !== canonical(candidate.compatibility)) {
    const keys = [
      ...new Set([...Object.keys(baseline.compatibility), ...Object.keys(candidate.compatibility)]),
    ].sort();
    const fields = keys.filter(
      (key) =>
        !own(baseline.compatibility, key) ||
        !own(candidate.compatibility, key) ||
        canonical(baseline.compatibility[key]) !== canonical(candidate.compatibility[key])
    );
    return finish('incompatible', [
      issue(
        'compatibility-mismatch',
        `Refusing mixed compatibility fields: ${fields.join(', ')}.`,
        { fields }
      ),
    ]);
  }
  const baselineCases = new Map(baseline.cases.map((current) => [current.id, current]));
  const candidateCases = new Map(candidate.cases.map((current) => [current.id, current]));
  if (canonical([...baselineCases.keys()].sort()) !== canonical([...candidateCases.keys()].sort()))
    return finish('incompatible', [
      issue('case-set-mismatch', 'Baseline and candidate must contain exactly the same case IDs.'),
    ]);
  let rules;
  try {
    rules = resolvePolicy(policy);
    for (const id of Object.keys(rules.cases))
      if (!baselineCases.has(id)) throw new Error(`Policy refers to unknown case ${id}.`);
  } catch (error) {
    return finish('invalid', [issue('invalid-policy', error.message)]);
  }
  const cases = [];
  let baselineInvalid = false;
  let candidateInvalid = false;
  let qaFailed = false;
  let regressed = false;
  for (const [id, prior] of baselineCases) {
    const next = candidateCases.get(id);
    const currentPolicy = rules.cases[id] ?? rules;
    const before = summarizeCase(prior.trials);
    const after = summarizeCase(next.trials);
    const current = {
      id,
      status: 'pass',
      baseline: before,
      candidate: after,
      metrics: Object.create(null),
    };
    const local = [];
    let badBaseline = false;
    let badCandidate = false;
    let caseRegression = false;
    for (const [side, summary] of [
      ['baseline', before],
      ['candidate', after],
    ]) {
      for (const finding of [...summary.issues, ...summary.qaFailures])
        local.push({ ...finding, side, caseId: id });
      if (summary.passedTrials < currentPolicy.minTrials)
        local.push(
          issue(
            'insufficient-trials',
            `Need ${currentPolicy.minTrials} passed trials; ${side} has ${summary.passedTrials}.`,
            { caseId: id, side }
          )
        );
      const invalid =
        summary.issues.length > 0 ||
        summary.invalidTrials > 0 ||
        summary.passedTrials < currentPolicy.minTrials;
      if (side === 'baseline') badBaseline = invalid || summary.qaFailures.length > 0;
      else {
        badCandidate = invalid;
        if (summary.qaFailures.length) qaFailed = true;
      }
    }
    for (const name of currentPolicy.requiredMetrics) {
      const left = before.metrics[name];
      const right = after.metrics[name];
      const rule = currentPolicy.metrics[name];
      let missing = false;
      for (const [side, stats, summary] of [
        ['baseline', left, before],
        ['candidate', right, after],
      ]) {
        if (!stats || stats.count !== summary.passedTrials || stats.median === null) {
          local.push(
            issue(
              'missing-required-metric',
              `Every passed ${side} trial needs numeric ${name}; missing/null values are unavailable, not zero.`,
              { caseId: id, side, metric: name }
            )
          );
          if (side === 'baseline') badBaseline = true;
          else badCandidate = true;
          missing = true;
        }
      }
      if (missing) continue;
      const delta = right.median - left.median;
      const worsening = rule.direction === 'higher' ? -delta : delta;
      const threshold = Math.max(rule.absolute, Math.abs(left.median) * rule.relative);
      const noiseGuard = currentPolicy.madMultiplier * (left.mad + right.mad);
      const comparison = {
        baselineMedian: left.median,
        candidateMedian: right.median,
        baselineMad: left.mad,
        candidateMad: right.mad,
        delta,
        relativeDelta: left.median === 0 ? null : delta / left.median,
        threshold,
        noiseGuard,
        direction: rule.direction,
        status: 'pass',
      };
      for (const [side, stats] of [
        ['baseline', left],
        ['candidate', right],
      ]) {
        const limit = Math.max(
          rule.noiseAbsolute,
          Math.abs(stats.median) * currentPolicy.maxRelativeMad
        );
        if (stats.mad > limit) {
          local.push(
            issue(
              'noisy-metric',
              `${side} ${name} MAD ${stats.mad} exceeds ${limit}; repeat under stable conditions.`,
              { caseId: id, side, metric: name, median: stats.median, mad: stats.mad, limit }
            )
          );
          comparison.status = 'invalid';
          if (side === 'baseline') badBaseline = true;
          else badCandidate = true;
        }
      }
      if (comparison.status !== 'invalid' && worsening > threshold) {
        if (worsening > noiseGuard) {
          comparison.status = 'regression';
          caseRegression = true;
          local.push(
            issue(
              'metric-regression',
              `${name} worsened by ${worsening}, over policy ${threshold} and noise guard ${noiseGuard}.`,
              { caseId: id, metric: name, worsening, threshold, noiseGuard }
            )
          );
        } else {
          comparison.status = 'invalid';
          badCandidate = true;
          local.push(
            issue(
              'ambiguous-regression',
              `${name} exceeds the policy limit but remains within repeated-trial noise; collect more stable trials.`,
              { caseId: id, metric: name, worsening, threshold, noiseGuard }
            )
          );
        }
      }
      current.metrics[name] = comparison;
    }
    baselineInvalid = baselineInvalid || badBaseline;
    candidateInvalid = candidateInvalid || badCandidate;
    regressed = regressed || caseRegression;
    current.status = after.qaFailures.length
      ? 'regression'
      : badBaseline || badCandidate
        ? 'invalid'
        : caseRegression
          ? 'regression'
          : 'pass';
    findings.push(...local);
    cases.push(current);
  }
  if (baselineInvalid) return finish('invalid', findings, cases);
  if (qaFailed) return finish('regression', findings, cases);
  if (candidateInvalid) return finish('invalid', findings, cases);
  return finish(regressed ? 'regression' : 'pass', findings, cases);
}
