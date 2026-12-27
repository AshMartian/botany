/** Separate owned test load. This does not emulate a slower GPU or alter water authority. */
function pressureWorkerMain() {
  let gl, canvas, program, texture, framebuffer, vertex, fragment, timer, ext;
  let stopped = false,
    pending = [],
    lastTick,
    nextDraws = 1,
    sequence = 0;
  const result = {
    available: false,
    targetGpuMs: null,
    gpuTimerSupported: false,
    framesIssued: 0,
    framesCompleted: 0,
    disjointSamples: 0,
    backpressureSkips: 0,
    tickIntervalsMs: [],
    passes: [],
    errors: [],
    contextEvents: [],
  };
  let config, started, lastReport;
  const emit = (type, extra = {}) => self.postMessage({ type, ...extra });
  const boundedPush = (array, item) => {
    if (array.length < 10000) array.push(item);
    else result.recordLimitReached = true;
  };
  function finish(reason = 'requested') {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    result.stopReason = reason;
    result.elapsedMs = started ? performance.now() - started : 0;
    result.pendingQueriesAtStop = pending.length;
    if (gl) {
      for (const item of pending) if (item.query) gl.deleteQuery(item.query);
      gl.deleteFramebuffer(framebuffer);
      gl.deleteTexture(texture);
      gl.deleteProgram(program);
      gl.deleteShader(vertex);
      gl.deleteShader(fragment);
      const lose = gl.getExtension('WEBGL_lose_context');
      result.contextLossRequested = !!lose;
      lose?.loseContext();
    }
    emit('stopped', { result });
  }
  function compile(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw Error(gl.getShaderInfoLog(shader) || 'Pressure shader compilation failed');
    return shader;
  }
  function poll() {
    const stillPending = [];
    for (const item of pending) {
      if (!gl.getQueryParameter(item.query, gl.QUERY_RESULT_AVAILABLE)) {
        stillPending.push(item);
        continue;
      }
      const disjoint = !!gl.getParameter(ext.GPU_DISJOINT_EXT);
      const gpuMs = disjoint
        ? null
        : Number(gl.getQueryParameter(item.query, gl.QUERY_RESULT)) / 1e6;
      if (disjoint) result.disjointSamples++;
      boundedPush(result.passes, {
        ...item.record,
        gpuMs,
        disjoint,
        resolvedAt: performance.now(),
      });
      result.framesCompleted++;
      gl.deleteQuery(item.query);
      if (gpuMs > 0) {
        const ratio = Math.max(0.5, Math.min(1.5, config.targetGpuMs / gpuMs));
        nextDraws = Math.max(1, Math.min(64, Math.round(item.record.draws * ratio)));
        if (gpuMs > 32) {
          nextDraws = 1;
          result.over32msCount = (result.over32msCount || 0) + 1;
        }
      }
    }
    pending = stillPending;
  }
  function tick() {
    if (stopped) return;
    const now = performance.now();
    if (now - started >= config.maxMs) {
      finish('time-limit');
      return;
    }
    if (lastTick !== undefined) boundedPush(result.tickIntervalsMs, now - lastTick);
    lastTick = now;
    try {
      if (ext) poll();
      if (pending.length < 2) {
        const query = ext ? gl.createQuery() : null;
        const record = { at: now, draws: ext ? nextDraws : 1 };
        if (query) gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
        gl.clear(gl.COLOR_BUFFER_BIT);
        for (let i = 0; i < record.draws; i++) {
          gl.uniform1f(gl.getUniformLocation(program, 'seed'), ++sequence);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
        if (query) {
          gl.endQuery(ext.TIME_ELAPSED_EXT);
          pending.push({ query, record });
        } else {
          boundedPush(result.passes, { ...record, gpuMs: null, disjoint: null });
          result.framesCompleted++;
        }
        gl.flush();
        result.framesIssued++;
      } else result.backpressureSkips++;
      if (now - lastReport >= 1000) {
        emit('progress', {
          elapsedMs: now - started,
          framesIssued: result.framesIssued,
          framesCompleted: result.framesCompleted,
          lastGpuMs: result.passes.at(-1)?.gpuMs ?? null,
        });
        lastReport = now;
      }
    } catch (error) {
      result.errors.push(String(error));
      finish('error');
      return;
    }
    timer = setTimeout(tick, ext ? 16 : 100);
  }
  function start(options) {
    config = options;
    try {
      if (typeof OffscreenCanvas === 'undefined') throw Error('OffscreenCanvas unsupported');
      canvas = new OffscreenCanvas(512, 512);
      gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: false });
      if (!gl) throw Error('Offscreen worker WebGL2 unavailable');
      canvas.addEventListener('webglcontextlost', () => {
        result.contextEvents.push({ type: 'lost', at: performance.now() });
        finish('context-lost');
      });
      const debug = gl.getExtension('WEBGL_debug_renderer_info');
      result.renderer = debug
        ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)
        : gl.getParameter(gl.RENDERER);
      result.vendor = debug
        ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL)
        : gl.getParameter(gl.VENDOR);
      if (!String(result.renderer).toLowerCase().includes(config.expectedRenderer.toLowerCase()))
        throw Error(`Pressure renderer mismatch: ${result.renderer}`);
      ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
      result.gpuTimerSupported = !!ext;
      result.targetGpuMs = ext ? config.targetGpuMs : null;
      vertex = compile(
        gl.VERTEX_SHADER,
        '#version 300 es\nvoid main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.0-1.0,0.0,1.0);}'
      );
      fragment = compile(
        gl.FRAGMENT_SHADER,
        '#version 300 es\nprecision highp float;uniform float seed;out vec4 color;void main(){vec2 v=gl_FragCoord.xy*0.001+seed*0.00001;for(int i=0;i<128;i++){v=fract(sin(v*vec2(12.9898,78.233)+float(i))*vec2(43758.5453,9631.417));}color=vec4(v,fract(v.x+v.y),0.01);}'
      );
      program = gl.createProgram();
      gl.attachShader(program, vertex);
      gl.attachShader(program, fragment);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS))
        throw Error(gl.getProgramInfoLog(program));
      gl.useProgram(program);
      texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 512, 512);
      framebuffer = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
        throw Error('Pressure framebuffer unavailable');
      gl.viewport(0, 0, 512, 512);
      gl.clearColor(0, 0, 0, 0);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      result.available = true;
      started = lastReport = performance.now();
      result.scope =
        'Owned worker GPU pressure; target8ms is adaptive observed pass cost, not GPU throttling, clock control, utilization or device emulation.';
      emit('ready', { result: { ...result, passes: undefined, tickIntervalsMs: undefined } });
      tick();
    } catch (error) {
      result.errors.push(String(error));
      emit('ready', { result });
      finish('unsupported-or-mismatch');
    }
  }
  self.onmessage = ({ data }) => {
    if (data.type === 'start') start(data.config);
    else if (data.type === 'stop') finish();
  };
}

export async function startLakeGpuPressure(
  page,
  { expectedRenderer, maxMs = 60000, targetGpuMs = 8 } = {}
) {
  if (!expectedRenderer)
    throw Error('GPU pressure requires an explicit expected hardware renderer');
  const initial = await page.evaluate(
    async ({ source, config }) => {
      const blob = new Blob([`(${source})()`], { type: 'text/javascript' });
      const url = URL.createObjectURL(blob),
        worker = new Worker(url, { name: 'Owned raised-lake GPU pressure' });
      const p = (window.__lakeGpuPressure = {
        worker,
        url,
        progress: [],
        visibility: [{ at: performance.now(), hidden: document.hidden }],
        stopped: null,
      });
      p.onVisibility = () =>
        p.visibility.push({
          at: performance.now(),
          hidden: document.hidden,
          source: 'visibilitychange',
        });
      document.addEventListener('visibilitychange', p.onVisibility);
      const removeVisibility = () =>
        document.removeEventListener('visibilitychange', p.onVisibility);
      let resolveStopped;
      p.stoppedPromise = new Promise((r) => {
        resolveStopped = r;
      });
      return await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          removeVisibility();
          worker.terminate();
          URL.revokeObjectURL(url);
          reject(Error('GPU pressure initialization timed out'));
        }, 10000);
        worker.onmessage = ({ data }) => {
          p.visibility.push({ at: performance.now(), hidden: document.hidden });
          if (data.type === 'ready') {
            clearTimeout(timeout);
            resolve(data.result);
          }
          if (data.type === 'progress') p.progress.push(data);
          if (data.type === 'stopped') {
            removeVisibility();
            p.stopped = data.result;
            worker.terminate();
            URL.revokeObjectURL(url);
            resolveStopped(data.result);
          }
        };
        worker.onerror = (event) => {
          removeVisibility();
          clearTimeout(timeout);
          worker.terminate();
          URL.revokeObjectURL(url);
          reject(Error(event.message));
        };
        worker.postMessage({ type: 'start', config });
      });
    },
    { source: pressureWorkerMain.toString(), config: { expectedRenderer, maxMs, targetGpuMs } }
  );
  return {
    initial,
    stop: async () => {
      const result = await page.evaluate(async () => {
        const p = window.__lakeGpuPressure;
        if (!p.stopped) p.worker.postMessage({ type: 'stop' });
        const result = await Promise.race([
          p.stoppedPromise,
          new Promise((resolve) => setTimeout(() => resolve({ cleanupTimedOut: true }), 2000)),
        ]);
        document.removeEventListener('visibilitychange', p.onVisibility);
        p.worker.terminate();
        URL.revokeObjectURL(p.url);
        return { ...result, progress: p.progress, labVisibility: p.visibility, terminated: true };
      });
      const gpu = (result.passes || [])
        .map((x) => x.gpuMs)
        .filter((x) => Number.isFinite(x) && x > 0)
        .sort((a, b) => a - b);
      const intervals = (result.tickIntervalsMs || [])
        .filter(Number.isFinite)
        .sort((a, b) => a - b);
      const quantile = (values, q) =>
        values.length
          ? values[Math.min(values.length - 1, Math.ceil(values.length * q) - 1)]
          : null;
      const median = quantile(gpu, 0.5),
        target = result.targetGpuMs;
      const hidden = (result.labVisibility || []).some((x) => x.hidden);
      const measured =
        !!result.gpuTimerSupported &&
        gpu.length > 0 &&
        !result.disjointSamples &&
        !(result.errors || []).length &&
        !result.cleanupTimedOut &&
        !hidden;
      result.pressureVerification = {
        measured,
        gpuTimerSupported: result.gpuTimerSupported ?? null,
        resolvedGpuSamples: gpu.length,
        disjointSamples: result.disjointSamples ?? null,
        labEverHidden: hidden,
        gpuMedianMs: median,
        gpuP95Ms: quantile(gpu, 0.95),
        gpuMaxMs: gpu.at(-1) ?? null,
        configuredTargetMs: target ?? null,
        medianToTargetRatio: median !== null && target ? median / target : null,
        targetAchievement:
          median === null || !target
            ? 'unsupported-or-unmeasured'
            : median < target * 0.75
              ? 'below-target'
              : median > target * 1.25
                ? 'above-target'
                : 'within25percent-descriptive-band',
        targetBandIsNotPerformanceAcceptance: true,
        workerTickCount: intervals.length,
        workerTickMedianMs: quantile(intervals, 0.5),
        workerTickP95Ms: quantile(intervals, 0.95),
        workerTickMaxMs: intervals.at(-1) ?? null,
        pressureAcceptance:
          measured &&
          median !== null &&
          target &&
          median >= target * 0.75 &&
          median <= target * 1.25
            ? 'measured-target-load'
            : 'unsupported-or-target-not-verified',
        scope:
          'Verification of the owned stress input only, not a performance/device pass. A configured8ms target is not evidence it was reached.',
      };
      return result;
    },
  };
}
