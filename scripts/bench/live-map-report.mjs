import { summarize } from './protocol.mjs';
import { validHostQuietEvidence } from './host-quiet.mjs';

export const LIVE_MAP_PROTOCOL = Object.freeze({
  id: 'live-map-fixed-input-v2',
  initialWaterMode: 'dry; both artifacts must open with inundation unchecked',
  repeats: 3,
  rates: [1, 4.2],
  phases: {
    'cold-globe': 2000,
    'zoom-in': 5000,
    dwell: 5000,
    pan: 4000,
    'water-preview': 3000,
    'zoom-roundtrip': 4000,
  },
  profiles: [
    {
      id: 'desktop',
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1,
      hasTouch: false,
      isMobile: false,
      hardwareConcurrency: 8,
    },
    {
      id: 'tablet',
      viewport: { width: 1024, height: 768 },
      deviceScaleFactor: 2,
      hasTouch: true,
      isMobile: true,
      maxTouchPoints: 5,
      hardwareConcurrency: 4,
    },
  ],
  maxReferenceDrift: 0.1,
  maxCrossBuildReferenceDrift: 0.03,
  maxFrameGapMs: 250,
  maxPhaseDurationDrift: 0.05,
  maxP95Ratio: 1.15,
  p95AllowanceMs: 1,
});

export function liveMapCases() {
  return [
    ...LIVE_MAP_PROTOCOL.profiles.flatMap((profile) =>
      LIVE_MAP_PROTOCOL.rates.map((rate) => ({ profile, rate, scenario: 'starter' }))
    ),
    { profile: LIVE_MAP_PROTOCOL.profiles[1], rate: 4.2, scenario: 'developed' },
  ];
}

export function planLiveMapTrials(repeats = LIVE_MAP_PROTOCOL.repeats) {
  if (!Number.isInteger(repeats) || repeats < 1 || repeats > 5) throw Error('Repeats must be 1..5');
  const trials = [];
  for (const { profile, rate, scenario } of liveMapCases())
    for (let repeat = 1; repeat <= repeats; repeat++)
      for (const artifact of repeat % 2 ? ['control', 'candidate'] : ['candidate', 'control'])
        trials.push({
          id: `${profile.id}-${scenario}-${rate}-${repeat}-${artifact}`,
          profile,
          scenario,
          rate,
          repeat,
          artifact,
        });
  return trials;
}

export function summarizeLiveMapCapture(capture) {
  return Object.fromEntries(
    Object.entries(capture.phases).map(([name, phase]) => {
      const frames = capture.frames.filter((row) => row.phase === name).map((row) => row.ms);
      const tasks = capture.tasks.filter((row) => row.at >= phase.start && row.at < phase.end);
      return [
        name,
        {
          durationMs: phase.end - phase.start,
          expectedDurationMs: LIVE_MAP_PROTOCOL.phases[name],
          frameMs: summarize(frames),
          longTaskMs: summarize(tasks.map((row) => row.ms)),
          longTasks: tasks.length,
          framesOver50ms: frames.filter((ms) => ms > 50).length,
          inputLatenessMs: summarize(phase.inputs.map((row) => row.lateMs)),
        },
      ];
    })
  );
}
const canonical = (value) =>
  JSON.stringify(value, (_key, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
      : item
  );
export const LIVE_MAP_PHASE_INPUT_COUNTS = Object.freeze({
  'cold-globe': 1,
  'zoom-in': 30,
  dwell: 0,
  pan: 8,
  'water-preview': 8,
  'zoom-roundtrip': 24,
});
/** Shared with the actual runner; no browser imports or authority hooks. */
export function liveMapWaterPreviewActions(checkbox, slider) {
  return [
    () => checkbox.check(),
    () => slider.click(),
    ...Array.from({ length: 6 }, () => () => slider.press('ArrowRight')),
  ];
}
const closeNumber = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 0.01;
function validCaptureWindow(row) {
  try {
    const window = row.hostWindow,
      capture = row.capture;
    const names = Object.keys(LIVE_MAP_PROTOCOL.phases);
    const minimum = Object.values(LIVE_MAP_PROTOCOL.phases).reduce((sum, ms) => sum + ms, 0);
    if (
      !window ||
      ![window.start, window.end].every(Number.isFinite) ||
      window.end - window.start < minimum ||
      !capture?.phases ||
      canonical(Object.keys(capture.phases).sort()) !== canonical([...names].sort()) ||
      !Array.isArray(capture.frames)
    )
      return false;
    let previousEnd = -Infinity,
      firstStart;
    const recomputed = summarizeLiveMapCapture({ ...capture, tasks: capture.tasks ?? [] });
    for (const name of names) {
      const phase = capture.phases[name],
        metric = row.metrics?.[name];
      if (
        !phase ||
        ![phase.start, phase.end].every(Number.isFinite) ||
        phase.start < 0 ||
        phase.end <= phase.start ||
        phase.start < previousEnd ||
        !Array.isArray(phase.inputs) ||
        phase.inputs.length !== LIVE_MAP_PHASE_INPUT_COUNTS[name] ||
        phase.inputs.some(
          (input, index) =>
            input?.index !== index ||
            !Number.isFinite(input.lateMs) ||
            !Number.isFinite(input.dispatchMs) ||
            input.dispatchMs < 0
        ) ||
        !closeNumber(phase.end - phase.start, metric?.durationMs)
      )
        return false;
      if (firstStart === undefined) firstStart = phase.start;
      previousEnd = phase.end;
      const frames = capture.frames.filter((frame) => frame.phase === name);
      let at = -Infinity,
        sum = 0,
        maximum = 0;
      for (const frame of frames) {
        if (
          ![frame.ms, frame.at].every(Number.isFinite) ||
          frame.ms <= 0 ||
          frame.at < 0 ||
          (frame.at < phase.start && (at !== -Infinity || phase.start - frame.at > frame.ms)) ||
          frame.at > phase.end ||
          frame.at <= at ||
          (at !== -Infinity && !closeNumber(frame.at - at, frame.ms))
        )
          return false;
        at = frame.at;
        sum += frame.ms;
        maximum = Math.max(maximum, frame.ms);
      }
      if (
        !frames.length ||
        Math.abs(sum - (phase.end - phase.start)) > 2 * maximum + 1 ||
        !['count', 'p95', 'max'].every((key) =>
          closeNumber(metric?.frameMs?.[key], recomputed[name].frameMs?.[key])
        )
      )
        return false;
    }
    return (
      capture.frames.every((frame) => names.includes(frame.phase)) &&
      previousEnd - firstStart <= window.end - window.start + 1
    );
  } catch {
    return false;
  }
}

export function liveMapComparison(
  trials,
  { repeats = 3, planned = planLiveMapTrials(repeats), hostQuiet } = {}
) {
  const findings = [];
  const canonicalPlan = planLiveMapTrials(repeats);
  if (canonical(planned) !== canonical(canonicalPlan))
    findings.push('Declared plan differs from canonical fixed-input plan');
  if (
    !validHostQuietEvidence(
      hostQuiet,
      trials.map((row) => row?.hostWindow)
    )
  )
    findings.push('Missing or invalid continuous host-quiet evidence; pair is not comparable');
  if (repeats < 3) findings.push('Fewer than three repeats: smoke only');
  const expected = new Set(planned.map((row) => row.id));
  if (
    trials.length !== planned.length ||
    new Set(trials.map((row) => row.id)).size !== planned.length ||
    trials.some((row) => !expected.has(row?.id))
  )
    findings.push('Missing or duplicate planned trials');
  let previousWindowEnd = -Infinity;
  for (const [index, row] of trials.entries()) {
    if (!row || typeof row !== 'object') {
      findings.push('Malformed trial row');
      continue;
    }
    const expectedRow = canonicalPlan[index];
    if (
      !expectedRow ||
      !['id', 'artifact', 'profile', 'scenario', 'rate', 'repeat'].every(
        (key) => canonical(row[key]) === canonical(expectedRow[key])
      )
    )
      findings.push(`${row.id}: trial fields or order do not match the planned workload`);
    if (!validCaptureWindow(row) || row.hostWindow?.start < previousWindowEnd)
      findings.push(`${row.id}: invalid, overlapping or inconsistent capture/window evidence`);
    previousWindowEnd = row.hostWindow?.end ?? Infinity;
    if (
      row.cleanup?.contextClosed !== true ||
      row.cleanup?.browserClosed !== true ||
      row.cleanup?.processesClosed !== true ||
      row.cleanup?.serverClosed !== true ||
      row.cleanup.processesClosedAt !== hostQuiet?.closures?.[index]?.time
    )
      findings.push(`${row.id}: trial cleanup/process closure was not verified`);
    if (
      !row.complete ||
      row.error ||
      row.errors?.length ||
      !row.reference?.valid ||
      !row.verification?.valid
    )
      findings.push(`${row.id}: incomplete, runtime error or invalid CPU reference`);
    if (row.renderer?.kind !== 'hardware')
      findings.push(`${row.id}: hardware renderer not verified`);
    if (row.quietConfirmed !== true)
      findings.push(`${row.id}: quiet host window was not confirmed`);
    if (
      JSON.stringify(Object.keys(row.metrics ?? {}).sort()) !==
      JSON.stringify(Object.keys(LIVE_MAP_PROTOCOL.phases).sort())
    )
      findings.push(`${row.id}: missing or unexpected measurement phases`);
    for (const [name, phase] of Object.entries(row.metrics ?? {})) {
      if (
        !phase.frameMs?.count ||
        ![phase.frameMs.p95, phase.frameMs.max].every(
          (value) => Number.isFinite(value) && value > 0
        )
      )
        findings.push(`${row.id}/${name}: missing or invalid frame samples`);
      if (
        phase.expectedDurationMs !== LIVE_MAP_PROTOCOL.phases[name] ||
        !Number.isFinite(phase.durationMs) ||
        Math.abs(phase.durationMs / LIVE_MAP_PROTOCOL.phases[name] - 1) >
          LIVE_MAP_PROTOCOL.maxPhaseDurationDrift
      )
        findings.push(`${row.id}/${name}: fixed input duration overran`);
    }
  }
  const groups = [],
    performanceFindings = [];
  for (const { profile, rate, scenario } of liveMapCases()) {
    const control = trials.filter(
      (row) =>
        row?.artifact === 'control' &&
        row.profile?.id === profile.id &&
        row.rate === rate &&
        row.scenario === scenario
    );
    const candidate = trials.filter(
      (row) =>
        row?.artifact === 'candidate' &&
        row.profile?.id === profile.id &&
        row.rate === rate &&
        row.scenario === scenario
    );
    const med = (values) => summarize(values)?.p50 ?? null;
    const a = med(control.map((row) => row.reference?.unthrottledScore).filter(Number.isFinite));
    const b = med(candidate.map((row) => row.reference?.unthrottledScore).filter(Number.isFinite));
    if (!a || !b || Math.abs(a / b - 1) > LIVE_MAP_PROTOCOL.maxCrossBuildReferenceDrift)
      findings.push(
        `${profile.id}/${scenario}/${rate}: host CPU references differ by more than 3% across builds`
      );
    for (const phase of Object.keys(LIVE_MAP_PROTOCOL.phases)) {
      const prior = med(
        control.map((row) => row.metrics?.[phase]?.frameMs?.p95).filter(Number.isFinite)
      );
      const next = med(
        candidate.map((row) => row.metrics?.[phase]?.frameMs?.p95).filter(Number.isFinite)
      );
      const maxima = candidate
        .map((row) => row.metrics?.[phase]?.frameMs?.max)
        .filter(Number.isFinite);
      groups.push({
        profile: profile.id,
        scenario,
        rate,
        phase,
        controlP95Ms: prior,
        candidateP95Ms: next,
        ratio: prior && next ? next / prior : null,
        candidateMaxMs: maxima.length ? Math.max(...maxima) : null,
      });
      if (
        prior &&
        next &&
        next > prior * LIVE_MAP_PROTOCOL.maxP95Ratio + LIVE_MAP_PROTOCOL.p95AllowanceMs
      )
        performanceFindings.push(
          `${profile.id}/${scenario}/${rate}/${phase}: candidate p95 exceeded the declared relative budget`
        );
      if (maxima.some((value) => value > LIVE_MAP_PROTOCOL.maxFrameGapMs))
        performanceFindings.push(
          `${profile.id}/${scenario}/${rate}/${phase}: candidate frame gap exceeded 250 ms`
        );
    }
  }
  return {
    comparable: !findings.length,
    findings,
    groups,
    performancePass: !findings.length && !performanceFindings.length,
    performanceFindings,
    calibratedToDevice: false,
    baselinePromotion: false,
    scope:
      'Repeated host comparison. CPU rate applies to the page; worker CPU and GPU are not normalized to a mobile device.',
  };
}
