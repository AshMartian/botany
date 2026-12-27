import { createHash } from 'node:crypto';
export const SUITE_VERSION = 'terraform-bench-v1';
export const PROFILES = Object.freeze({
  desktop: {
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
    hasTouch: false,
    isMobile: false,
    quality: 'high',
    cpu: 'desktop',
    hardwareConcurrency: 8,
  },
  'mobile-mid': {
    viewport: { width: 393, height: 647 },
    deviceScaleFactor: 3,
    hasTouch: true,
    maxTouchPoints: 5,
    isMobile: true,
    quality: 'low',
    cpu: 'mobile-mid',
    hardwareConcurrency: 4,
  },
  'mobile-low': {
    viewport: { width: 393, height: 647 },
    deviceScaleFactor: 3,
    hasTouch: true,
    maxTouchPoints: 5,
    isMobile: true,
    quality: 'low',
    cpu: 'mobile-low',
    hardwareConcurrency: 4,
  },
});
export const PHASES = ['idle', 'traverse', 'atlas', 'survey', 'sustain'];
export function summarize(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const p = (fraction) => sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)];
  return {
    count: sorted.length,
    mean: sorted.reduce((a, b) => a + b, 0) / sorted.length,
    p50: p(0.5),
    p95: p(0.95),
    p99: p(0.99),
    max: sorted.at(-1),
  };
}
export function fingerprint(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
export function parseOptions(args) {
  const options = {
    profiles: ['desktop', 'mobile-mid', 'mobile-low'],
    scenarios: ['empty', 'starter', 'developed'],
    phases: ['idle', 'traverse', 'atlas', 'survey'],
    repeats: 3,
    seconds: 10,
    warmup: 8,
    stable: 2,
    maxWarmup: 60,
    minFrames: 30,
    seed: 42,
    soakSeconds: 30,
    output: 'benchmark-results',
    buildDir: 'dist',
    url: null,
    baseline: null,
    absoluteFps: null,
    mode: 'run',
    report: null,
    renderer: 'software',
  };
  const names = {
    '--profiles': 'profiles',
    '--scenarios': 'scenarios',
    '--phases': 'phases',
    '--repeats': 'repeats',
    '--seconds': 'seconds',
    '--warmup': 'warmup',
    '--stable': 'stable',
    '--max-warmup': 'maxWarmup',
    '--min-frames': 'minFrames',
    '--seed': 'seed',
    '--soak-seconds': 'soakSeconds',
    '--output': 'output',
    '--build-dir': 'buildDir',
    '--url': 'url',
    '--baseline': 'baseline',
    '--absolute-fps': 'absoluteFps',
    '--report': 'report',
    '--renderer': 'renderer',
  };
  if (['compare', 'accept-baseline'].includes(args[0])) options.mode = args.shift();
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--help') {
      options.help = true;
      continue;
    }
    const [flag, inline] = args[i].split(/=(.*)/s);
    const key = names[flag];
    if (!key) throw Error(`Unknown option: ${flag}`);
    const value = inline ?? args[++i];
    if (!value || value.startsWith('--')) throw Error(`Missing value for ${flag}`);
    options[key] = value;
  }
  for (const key of ['profiles', 'scenarios', 'phases'])
    options[key] = Array.isArray(options[key]) ? options[key] : options[key].split(',');
  for (const [key, choices] of [
    ['profiles', Object.keys(PROFILES)],
    ['scenarios', ['empty', 'starter', 'developed']],
    ['phases', PHASES],
  ]) {
    if (
      !options[key].length ||
      new Set(options[key]).size !== options[key].length ||
      options[key].some((x) => !choices.includes(x))
    )
      throw Error(`Invalid ${key}`);
  }
  for (const [key, min, max, integer] of [
    ['repeats', 1, 9, true],
    ['seconds', 3, 120, false],
    ['warmup', 0, 60, false],
    ['stable', 1, 15, false],
    ['maxWarmup', 3, 180, false],
    ['minFrames', 3, 2000, true],
    ['seed', 0, 2147483647, true],
    ['soakSeconds', 5, 300, false],
  ]) {
    const v = Number(options[key]);
    if (!Number.isFinite(v) || v < min || v > max || (integer && !Number.isInteger(v)))
      throw Error(`Invalid ${key}`);
    options[key] = v;
  }
  if (options.maxWarmup < options.warmup + options.stable)
    throw Error('max-warmup must cover warmup and stability window');
  if (options.absoluteFps !== null) {
    options.absoluteFps = Number(options.absoluteFps);
    if (![30, 60].includes(options.absoluteFps)) throw Error('absolute-fps must be 30 or 60');
  }
  if (!['software', 'hardware'].includes(options.renderer))
    throw Error('renderer must be software or hardware');
  if (options.absoluteFps !== null && options.renderer !== 'hardware')
    throw Error('Absolute FPS validation requires --renderer hardware');
  if (options.url && !['http:', 'https:'].includes(new URL(options.url).protocol))
    throw Error('Benchmark URL must be HTTP(S)');
  if (options.mode === 'compare' && (!options.baseline || !options.report))
    throw Error('compare requires --baseline and --report');
  if (options.mode === 'accept-baseline' && (!options.report || !options.baseline))
    throw Error('accept-baseline requires --report and an explicit --baseline destination');
  return options;
}
/** Runs at document creation. Keep a fixed calendar anchor but retain real elapsed gameplay time. */
export function installSeed({ seed, epochMs = 1797897600000 }) {
  let state = seed >>> 0;
  Math.random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const start = performance.now();
  Date.now = () => epochMs + Math.floor(performance.now() - start);
}
export function measurementMetrics(sample, loadMs) {
  const frame = summarize(sample.frames.map((x) => x.frameMs));
  const cpu = summarize(sample.frames.map((x) => x.cpuMs));
  const median = (field) => summarize(sample.frames.map((x) => x[field]))?.p50 ?? null;
  return {
    frameP50Ms: frame?.p50 ?? null,
    frameP95Ms: frame?.p95 ?? null,
    frameP99Ms: frame?.p99 ?? null,
    fps: frame ? 1000 / frame.mean : null,
    cpuP95Ms: cpu?.p95 ?? null,
    cpuP50Ms: cpu?.p50 ?? null,
    renderP95Ms: summarize(sample.frames.map((x) => x.renderMs))?.p95 ?? null,
    animationP95Ms: summarize(sample.frames.map((x) => x.animationMs))?.p95 ?? null,
    cameraAvgMs: sample.report?.snapshot?.zones?.['camera.occlusion']?.averageMs ?? null,
    interactionAvgMs: sample.report?.snapshot?.zones?.['interaction.pick']?.averageMs ?? null,
    surveyDrawAvgMs: sample.report?.snapshot?.zones?.['survey.draw']?.averageMs ?? null,
    drawCalls: median('drawCalls'),
    triangles: median('activeTriangles'),
    loadMs,
    longFramePercent: frame
      ? (sample.frames.filter((x) => x.frameMs > 50).length / sample.frames.length) * 100
      : null,
  };
}
/** GPU-dependent absolute budgets are never certified by software/unknown renderers. */
export function absoluteBudgetChecks(metrics, { rendererKind, targetFps }) {
  if (targetFps == null) return [];
  if (rendererKind !== 'hardware')
    return [
      {
        name: 'hardware-renderer-required-for-absolute-fps',
        passed: false,
        observed: rendererKind,
      },
    ];
  return [
    {
      name: `p95-within-${targetFps}fps-budget`,
      passed: Number.isFinite(metrics.frameP95Ms) && metrics.frameP95Ms <= 1000 / targetFps + 0.5,
      observed: metrics.frameP95Ms,
    },
  ];
}
export function comparisonPolicy(report) {
  const cases = {};
  const quantum = report.compatibility?.browser?.timerQuantumMs ?? 0;
  if (
    (report.compatibility?.protocol?.version >= 3 && quantum === 0) ||
    !Number.isFinite(quantum) ||
    quantum < 0 ||
    quantum > 0.25
  )
    throw Error('Unverified document timer precision');
  const hardware = report.compatibility?.renderer?.kind === 'hardware';
  for (const row of report.cases ?? []) {
    const phase = row.id.split('/').at(-1);
    const required =
      phase === 'restore'
        ? ['loadMs']
        : phase === 'survey'
          ? ['surveyDrawAvgMs', 'loadMs']
          : ['cpuP95Ms', 'drawCalls', 'triangles', 'loadMs'];
    if (['idle', 'traverse', 'sustain'].includes(phase))
      required.push('cameraAvgMs', 'interactionAvgMs');
    if (hardware && phase !== 'restore') required.push('frameP50Ms', 'frameP95Ms');
    cases[row.id] = { requiredMetrics: required };
  }
  return {
    cases,
    metrics: {
      surveyDrawAvgMs: { relative: 0.1, absolute: 0.2, noiseAbsolute: Math.max(0.1, quantum) },
      cameraAvgMs: { noiseAbsolute: Math.max(0.05, quantum) },
      interactionAvgMs: { noiseAbsolute: Math.max(0.05, quantum) },
    },
  };
}
