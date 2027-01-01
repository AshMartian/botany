import { expect, type Page, type TestInfo } from '@playwright/test';
import { writeFileSync } from 'node:fs';

/** Read-only, actual-input to after-render publication timing. Starts on the
 * trusted Bore click/F, not on fixture setup, screenshot or UI settling. */
export async function beginTerrainLatency(
  page: Page,
  action: 'Bore' | 'Dig' | 'Raise' | 'Flatten' | 'Smooth' = 'Bore',
  counter: 'removedVolume' | 'filledVolume' = 'removedVolume'
) {
  await page.evaluate(
    ({ action, counter }) => {
      const w = window as any,
        scene = w.scene;
      const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
        .$pinia._s;
      const before = stores.get('production').data.excavation?.[counter] ?? 0;
      const ids = new Set((scene.metadata.excavationSurfaces ?? []).map((m: any) => m.uniqueId));
      const record = {
        inputAt: undefined as number | undefined,
        committedAt: undefined as number | undefined,
        visibleAt: undefined as number | undefined,
        frames: 0,
        lastFrameAt: undefined as number | undefined,
        maxFrameGapMs: 0,
      };
      const input = (e: Event) => {
        const key = e as KeyboardEvent,
          target = (e.target as Element)?.closest?.('button');
        if (
          record.inputAt === undefined &&
          e.isTrusted &&
          ((e.type === 'keydown' && key.code === 'KeyF') ||
            ((e.type === 'pointerup' || e.type === 'click') &&
              new RegExp('^' + action + '\\b').test(
                target?.getAttribute('aria-label') ?? target?.textContent?.trim() ?? ''
              )))
        )
          record.inputAt = performance.now();
      };
      document.addEventListener('keydown', input, true);
      document.addEventListener('pointerup', input, true);
      document.addEventListener('click', input, true);
      const observer = scene.onAfterRenderObservable.add(() => {
        if (record.inputAt === undefined) return;
        const now = performance.now();
        if (record.lastFrameAt !== undefined)
          record.maxFrameGapMs = Math.max(record.maxFrameGapMs, now - record.lastFrameAt);
        record.lastFrameAt = now;
        record.frames++;
        const state = stores.get('production').data.excavation;
        if ((state?.[counter] ?? 0) <= before) return;
        record.committedAt ??= performance.now();
        const surfaces = scene.metadata.excavationSurfaces ?? [];
        if (
          scene.metadata.excavationViewPending ||
          scene.metadata.excavationWorker?.pendingJobs ||
          !surfaces.some((m: any) => !ids.has(m.uniqueId)) ||
          surfaces.some((m: any) => m.isDisposed() || !m.isReady(true))
        )
          return;
        record.visibleAt = performance.now();
        scene.onAfterRenderObservable.remove(observer);
        document.removeEventListener('keydown', input, true);
        document.removeEventListener('pointerup', input, true);
        document.removeEventListener('click', input, true);
      });
      w.__terrainLatency = record;
    },
    { action, counter }
  );
}
export async function finishTerrainLatency(page: Page, info: TestInfo, label: string) {
  await expect
    .poll(() => page.evaluate(() => !!(window as any).__terrainLatency?.visibleAt))
    .toBe(true);
  const result = await page.evaluate(() => {
    const r = (window as any).__terrainLatency;
    return {
      commitAfterInputMs: r.committedAt - r.inputAt,
      visibleAfterInputMs: r.visibleAt - r.inputAt,
      publicationAfterCommitMs: r.visibleAt - r.committedAt,
      renderedFrames: r.frames,
      maxFrameGapMs: r.maxFrameGapMs,
      scope:
        'Trusted gameplay input to after-render updated mesh, not calibrated FPS or physical-device evidence.',
    };
  });
  writeFileSync(info.outputPath(label + '-latency.json'), JSON.stringify(result, null, 2));
  return result;
}
