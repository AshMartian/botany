import { summarize } from './protocol.mjs';

export const LIVE_MAP_PROTOCOL = Object.freeze({
  id: 'live-map-fixed-input-v2',
  initialWaterMode: 'dry; both artifacts must open with inundation unchecked',
  repeats: 3,
  rates: [1, 4.2],
  phases: { 'cold-globe': 2000, 'zoom-in': 5000, dwell: 5000, pan: 4000, 'water-preview': 3000, 'zoom-roundtrip': 4000 },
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

export function liveMapComparison(
  trials,
  { repeats = 3, planned = planLiveMapTrials(repeats) } = {}
) {
  const findings = [];
  if (repeats < 3) findings.push('Fewer than three repeats: smoke only');
  const expected = new Set(planned.map((row) => row.id));
  if (
    trials.length !== planned.length ||
    new Set(trials.map((row) => row.id)).size !== planned.length ||
    trials.some((row) => !expected.has(row.id))
  )
    findings.push('Missing or duplicate planned trials');
  for (const row of trials) {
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
        row.artifact === 'control' &&
        row.profile.id === profile.id &&
        row.rate === rate &&
        row.scenario === scenario
    );
    const candidate = trials.filter(
      (row) =>
        row.artifact === 'candidate' &&
        row.profile.id === profile.id &&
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
