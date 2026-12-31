import type { CDPSession, Page, TestInfo } from '@playwright/test';
import fs from 'node:fs';
const captures = new WeakMap<Page, CDPSession>();
/** Optional diagnostic. Does not mutate game authority or replace clocks. */
export async function startTerrainCpuProfile(page: Page) {
  if (!process.env.TERRAIN_PUBLICATION_PROFILE) return;
  const session = await page.context().newCDPSession(page);
  await session.send('Profiler.enable');
  await session.send('Profiler.setSamplingInterval', { interval: 1000 });
  await page.evaluate(() => {
    const w = window as any;
    const record = {
      start: performance.now(),
      longTasks: [] as unknown[],
      observer: undefined as PerformanceObserver | undefined,
    };
    record.observer = new PerformanceObserver((list) =>
      record.longTasks.push(
        ...list
          .getEntries()
          .map((e) => ({ start: e.startTime, duration: e.duration, name: e.name }))
      )
    );
    record.observer.observe({ entryTypes: ['longtask'] });
    w.__terrainPublicationCapture = record;
  });
  await session.send('Profiler.start');
  captures.set(page, session);
}
export async function stopTerrainCpuProfile(page: Page, info: TestInfo, label: string) {
  const session = captures.get(page);
  if (!session) return;
  captures.delete(page);
  const { profile } = await session.send('Profiler.stop');
  const observation = await page.evaluate(() => {
    const w = window as any,
      record = w.__terrainPublicationCapture;
    record.observer.disconnect();
    delete w.__terrainPublicationCapture;
    return { start: record.start, end: performance.now(), longTasks: record.longTasks };
  });
  fs.writeFileSync(info.outputPath(label + '.cpuprofile'), JSON.stringify(profile));
  fs.writeFileSync(
    info.outputPath(label + '-profile.json'),
    JSON.stringify(
      {
        ...observation,
        scope:
          'Declared source-bound engineering-fixture CPU attribution, not calibrated device timing',
      },
      null,
      2
    )
  );
  await session.detach();
}
