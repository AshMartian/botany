export async function metric(qa, label, action) {
  await qa.page.evaluate((label) => {
    window.__visualAudit = {
      label,
      start: performance.now(),
      timeOrigin: performance.timeOrigin,
      gaps: [],
      tasks: [],
      longTasksSupported: typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes?.includes('longtask'),
      visibility: [],
      last: null,
      running: true,
    };
    const a = window.__visualAudit;
    a.before = {
      dom: document.querySelectorAll('*').length,
      meshes: scene.meshes.length,
      textures: scene.textures.length,
      observers: scene.onBeforeRenderObservable.observers.length,
      loading: terrainManager.debugStatus(),
    };
    a.observer = new PerformanceObserver((l) => {
      for (const e of l.getEntries()) a.tasks.push({ start: e.startTime, duration: e.duration });
    });
    if (PerformanceObserver.supportedEntryTypes?.includes('longtask'))
      a.observer.observe({ type: 'longtask' });
    a.onvisibility = () =>
      a.visibility.push({ at: performance.now(), state: document.visibilityState });
    document.addEventListener('visibilitychange', a.onvisibility);
    function tick(t) {
      if (a.last !== null) a.gaps.push({ at: t, ms: t - a.last });
      a.last = t;
      if (a.running) a.raf = requestAnimationFrame(tick);
    }
    a.raf = requestAnimationFrame(tick);
  }, label);
  let actionError;
  try {
    if (action) await action();
    await qa.page.evaluate(() => {
      window.__visualAudit.inputComplete = performance.now();
    });
    await qa.page.waitForTimeout(6000);
  } catch (error) {
    actionError = error;
  } finally {
    const sample = await qa.page.evaluate(() => {
      const a = window.__visualAudit;
      a.running = false;
      cancelAnimationFrame(a.raf);
      a.end = performance.now();
      for (const e of a.observer.takeRecords())
        a.tasks.push({ start: e.startTime, duration: e.duration });
      a.observer.disconnect();
      document.removeEventListener('visibilitychange', a.onvisibility);
      const sorted = a.gaps.map((g) => g.ms).sort((x, y) => x - y),
        q = (n) => sorted[Math.min(sorted.length - 1, Math.floor(n * sorted.length))];
      const gl = scene.getEngine()._gl,
        ext = gl?.getExtension('WEBGL_debug_renderer_info');
      return {
        label: a.label,
        start: a.start,
        end: a.end,
        timeOrigin: a.timeOrigin,
        minimumPostInputDuration: 6000,
        inputComplete: a.inputComplete,
        rawRaf: a.gaps,
        before: a.before,
        after: {
          dom: document.querySelectorAll('*').length,
          meshes: scene.meshes.length,
          textures: scene.textures.length,
          observers: scene.onBeforeRenderObservable.observers.length,
          loading: terrainManager.debugStatus(),
        },
        gaps: {
          n: sorted.length,
          p50: q(0.5),
          p95: q(0.95),
          p99: q(0.99),
          max: q(1),
          over50: sorted.filter((x) => x > 50).length,
          over100: sorted.filter((x) => x > 100).length,
          over250: sorted.filter((x) => x >= 250).length,
        },
        longTasksSupported: !!a.longTasksSupported,
        longtasks: a.tasks.filter((t) => t.start >= a.start && t.start < a.end),
        visibility: a.visibility,
        renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null,
        userAgent: navigator.userAgent,
        viewport: { w: innerWidth, h: innerHeight },
        dpr: devicePixelRatio,
      };
    });
    qa.log('passive-metrics', sample);
    if (actionError) throw actionError;
    return sample;
  }
}
