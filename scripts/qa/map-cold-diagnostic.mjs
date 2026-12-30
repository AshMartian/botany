/** Functional diagnostic only. Never substitutes for v2 host/clock/closure qualification. */
export async function installMapColdDiagnostic(page) {
  await page.evaluate(() => {
    if (window.__MAP_COLD_DIAGNOSTIC__) throw Error('Diagnostic already installed');
    const samples = [],
      frames = [],
      tasks = [],
      measures = [],
      phases = [];
    let phase = 'cold',
      previous,
      running = true,
      raf;
    const mark = (name) => {
      phase = name;
      phases.push({ name, at: performance.now() });
    };
    mark('cold');
    const observer = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if (e.entryType === 'longtask' && tasks.length < 512)
          tasks.push({ phase, at: e.startTime, ms: e.duration });
        if (/map|atlas|overview|tile|context/i.test(e.name) && measures.length < 512)
          measures.push({ name: e.name, at: e.startTime, ms: e.duration });
      }
    });
    const supported = PerformanceObserver.supportedEntryTypes;
    for (const type of ['longtask', 'measure'])
      if (supported.includes(type)) observer.observe({ type, buffered: false });
    const tick = (now) => {
      if (!running) return;
      if (previous !== undefined && frames.length < 8192)
        frames.push({ phase, at: now, ms: now - previous });
      previous = now;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const timer = setInterval(() => {
      if (samples.length >= 512) return;
      const read = (selector) => {
        const e = document.querySelector(selector),
          g = e?.liveMapDiagnostics;
        return typeof g === 'function' ? g() : (g ?? null);
      };
      samples.push({
        phase,
        at: performance.now(),
        globe: read('.planet-canvas'),
        surface: read('.surface-survey canvas'),
      });
    }, 250);
    window.__MAP_COLD_DIAGNOSTIC__ = {
      mark,
      stop: () => {
        running = false;
        cancelAnimationFrame(raf);
        clearInterval(timer);
        observer.disconnect();
        delete window.__MAP_COLD_DIAGNOSTIC__;
        return {
          scope:
            'Uncalibrated functional diagnostic; no timed screenshots, device certification or baseline promotion',
          phases,
          frames,
          tasks,
          measures,
          samples,
          measureSupport: supported.includes('measure'),
        };
      },
    };
  });
}
export const markMapColdPhase = (page, name) =>
  page.evaluate((name) => window.__MAP_COLD_DIAGNOSTIC__.mark(name), name);
export const finishMapColdDiagnostic = (page) =>
  page.evaluate(() => window.__MAP_COLD_DIAGNOSTIC__?.stop() ?? null);
