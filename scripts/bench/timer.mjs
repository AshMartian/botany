/* global globalThis */
/** Measure document clock quantization before timed captures. */
export function sampleClock(readNow = () => performance.now()) {
  let previous = readNow();
  const changes = [];
  for (let iteration = 0; iteration < 100000 && changes.length < 32; iteration++) {
    const now = readNow();
    if (now > previous) changes.push(now - previous);
    previous = now;
  }
  return {
    quantumMs: changes.length ? Math.round(Math.min(...changes) * 1e6) / 1e6 : null,
    samples: changes.length,
    crossOriginIsolated: globalThis.crossOriginIsolated === true,
  };
}
export async function measureTimerQuantum(page) {
  const result = await page.evaluate(sampleClock);
  if (
    !Number.isFinite(result?.quantumMs) ||
    result.quantumMs <= 0 ||
    result.quantumMs > 0.25 ||
    result.samples < 16
  )
    throw Error('Document timer is too coarse or unverified for these performance budgets');
  return result;
}
