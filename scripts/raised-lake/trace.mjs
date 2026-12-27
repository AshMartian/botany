import { writeFile } from 'node:fs/promises';
import path from 'node:path';

const CATEGORIES = [
  'toplevel',
  'devtools.timeline',
  'disabled-by-default-devtools.timeline',
  'v8',
  'blink.user_timing',
  'gpu',
];
export async function startLakeTrace({ browser, page, cdp, output, stem, maxMs = 60000 }) {
  const session = await browser.newBrowserCDPSession();
  const record = {
    mode: 'attribution-only',
    sampledStackIntervalUs: 2000,
    maxMs,
    scope:
      'Intrusive attribution trace, excluded from normal timing acceptance. Page CPU slowdown does not establish worker or GPU slowdown.',
    errors: [],
    bufferUsage: [],
    workerIdentity: [],
    startedAt: new Date().toISOString(),
  };
  const deadline = async (name, fn, ms = 5000) => {
    let timeout;
    try {
      return await Promise.race([
        fn(),
        new Promise((_, reject) => {
          timeout = setTimeout(() => reject(Error(`${name} exceeded ${ms} ms`)), ms);
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
  };
  const safe = async (name, fn) => {
    try {
      return await deadline(name, fn);
    } catch (e) {
      record.errors.push({ name, error: String(e) });
      return null;
    }
  };
  record.pageTarget = await safe('pageTarget', () => cdp.send('Target.getTargetInfo'));
  record.targetsBefore = await safe('targetsBefore', () => session.send('Target.getTargets'));
  record.processesBefore = await safe('processesBefore', () =>
    session.send('SystemInfo.getProcessInfo')
  );
  const info = await safe('systemInfo', () => session.send('SystemInfo.getInfo'));
  record.systemGPU = info?.gpu ?? null;
  record.browserModel = info
    ? {
        modelName: info.modelName,
        modelVersion: info.modelVersion,
        commandLineAvailable: !!info.commandLine,
      }
    : null;
  for (const worker of page.workers()) {
    const identity = await safe('workerIdentity', () =>
      worker.evaluate(() => ({
        url: self.location.href,
        globalType: self.constructor.name,
        timeOrigin: performance.timeOrigin,
        now: performance.now(),
      }))
    );
    record.workerIdentity.push({
      ...identity,
      throttleScope:
        'Dedicated worker identified; no worker CPU throttle command applied; effective slowdown unverified.',
    });
  }
  record.pageClock = await page.evaluate(() => ({
    timeOrigin: performance.timeOrigin,
    now: performance.now(),
    wallMs: Date.now(),
  }));
  const available = await safe('categories', () => session.send('Tracing.getCategories'));
  record.categories = available?.categories?.length
    ? CATEGORIES.filter((x) => available.categories.includes(x))
    : CATEGORIES;
  record.unavailableCategories = available
    ? CATEGORIES.filter((x) => !available.categories.includes(x))
    : null;
  session.on('Tracing.bufferUsage', (e) => {
    if (record.bufferUsage.length < 240) record.bufferUsage.push(e);
  });
  let completeResolve;
  const completed = new Promise((resolve) => {
    completeResolve = resolve;
  });
  session.on('Tracing.tracingComplete', (event) => completeResolve(event));
  try {
    await deadline(
      'traceStart',
      () =>
        session.send('Tracing.start', {
          transferMode: 'ReturnAsStream',
          streamFormat: 'json',
          streamCompression: 'gzip',
          bufferUsageReportingInterval: 1000,
          traceConfig: {
            recordMode: 'recordContinuously',
            traceBufferSizeInKb: 32768,
            includedCategories: record.categories,
          },
        }),
      10000
    );
    await deadline('profilerEnable', () => cdp.send('Profiler.enable'));
    await deadline('profilerInterval', () =>
      cdp.send('Profiler.setSamplingInterval', { interval: 2000 })
    );
    await deadline('profilerStart', () => cdp.send('Profiler.start'));
    await deadline('traceStartMark', () =>
      page.evaluate(() => performance.mark('lake-harness:trace:start'))
    );
    await safe('clockSync', () =>
      session.send('Tracing.recordClockSyncMarker', { syncId: `lake-${stem}` })
    );
  } catch (error) {
    record.setupFailure = String(error);
    await safe('setupProfilerStop', () => cdp.send('Profiler.stop'));
    await safe('setupTraceEnd', () => session.send('Tracing.end'));
    await safe('setupSessionDetach', () => session.detach());
    await writeFile(
      path.join(output, `${stem}.trace-metadata.json`),
      JSON.stringify(record, null, 2)
    );
    throw error;
  }
  let stopPromise;
  const stop = () =>
    (stopPromise ||= (async () => {
      clearTimeout(timer);
      await safe('traceEndMark', () =>
        page.evaluate(() => performance.mark('lake-harness:trace:end'))
      );
      const cpu = await safe('cpuProfile', () => cdp.send('Profiler.stop'));
      if (cpu) {
        record.cpuProfileFile = `${stem}.main.cpuprofile`;
        await writeFile(path.join(output, record.cpuProfileFile), JSON.stringify(cpu.profile));
      }
      await safe('traceEnd', () => session.send('Tracing.end'));
      let completionTimeout;
      const event = await Promise.race([
        completed,
        new Promise((resolve) => {
          completionTimeout = setTimeout(() => resolve(null), 15000);
        }),
      ]);
      clearTimeout(completionTimeout);
      if (event?.stream) {
        const chunks = [];
        let total = 0;
        const downloadStart = Date.now();
        for (;;) {
          if (Date.now() - downloadStart > 15000) {
            record.truncated = true;
            record.errors.push({
              name: 'traceDownload',
              error: 'Trace download exceeded 15 seconds',
            });
            break;
          }
          const chunk = await deadline('traceRead', () =>
            session.send('IO.read', { handle: event.stream, size: 262144 })
          );
          const bytes = Buffer.from(chunk.data, chunk.base64Encoded ? 'base64' : 'utf8');
          chunks.push(bytes);
          total += bytes.length;
          if (total > 64 * 1024 * 1024) {
            record.truncated = true;
            break;
          }
          if (chunk.eof) break;
        }
        await safe('closeTraceStream', () => session.send('IO.close', { handle: event.stream }));
        record.traceFile = `${stem}.trace.json.gz`;
        record.traceBytes = total;
        record.dataLossOccurred = event.dataLossOccurred ?? false;
        await writeFile(path.join(output, record.traceFile), Buffer.concat(chunks));
      } else
        record.errors.push({
          name: 'traceComplete',
          error: 'No trace stream received within 15 seconds.',
        });
      record.processesAfter = await safe('processesAfter', () =>
        session.send('SystemInfo.getProcessInfo')
      );
      record.targetsAfter = await safe('targetsAfter', () => session.send('Target.getTargets'));
      record.stoppedAt = new Date().toISOString();
      await safe('profilerDisable', () => cdp.send('Profiler.disable'));
      await session.detach();
      await writeFile(
        path.join(output, `${stem}.trace-metadata.json`),
        JSON.stringify(record, null, 2)
      );
      return record;
    })());
  const timer = setTimeout(() => {
    record.watchdogExpired = true;
    void stop().catch((e) => record.errors.push({ name: 'watchdogStop', error: String(e) }));
  }, maxMs);
  return { stop, record };
}
