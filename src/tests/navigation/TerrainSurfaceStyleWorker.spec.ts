import { afterEach, expect, it, vi } from 'vitest';
import { LiveMapExecutor } from '@/models/navigation/LiveMapExecutor';
import type { LiveMapJob, LiveMapTile } from '@/models/navigation/LiveMapTypes';
afterEach(() => vi.unstubAllGlobals());
it('forwards bounded worker style memory without resolving jobs, and ignores a disposed worker', async () => {
  const workers: MemoryWorker[] = [];
  const style = {
    styleCacheBytes: 0,
    styleCacheMaxBytes: 87381,
    styleScratchBytes: 589824,
    styleScratchMaxBytes: 589824,
    styleGenerating: true,
    styleGenerations: 1,
  };
  class MemoryWorker {
    onmessage: ((event: { data: any }) => void) | null = null;
    onerror: (() => void) | null = null;
    request = 0;
    terminate = vi.fn();
    constructor() {
      workers.push(this);
    }
    postMessage(message: { kind: string; id?: number }) {
      if (message.kind === 'render') {
        this.request = message.id ?? 0;
        this.onmessage?.({ data: { kind: 'style-memory', style } });
      }
    }
    complete(tile: LiveMapTile) {
      this.onmessage?.({
        data: {
          id: this.request,
          tile,
          style: { ...style, styleCacheBytes: 87381, styleScratchBytes: 0, styleGenerating: false },
        },
      });
    }
  }
  vi.stubGlobal('Worker', MemoryWorker);
  const executor = new LiveMapExecutor(true);
  const job: LiveMapJob = {
    key: 'style',
    chart: 'raster',
    x: 0,
    z: 0,
    lod: 0,
    width: 1,
    height: 1,
    bounds: { x: 0, z: 0, width: 128, height: 128 },
    revision: 1,
    paint: false,
    geographic: false,
    native: [],
    edits: [],
  };
  const task = executor.run(job, null, new AbortController().signal);
  expect(executor.diagnostics()).toMatchObject({
    workerAvailable: true,
    styleScratchBytes: 589824,
    styleGenerating: true,
  });
  const tile: LiveMapTile = {
    ...job,
    rgba: new Uint8ClampedArray(4),
    heights: new Float32Array(1),
    coverage: { native: 0, overview: 1, missing: 0 },
    waterMode: 'none',
  };
  const active = workers[0];
  if (!active) throw new Error('Missing worker');
  active.complete(tile);
  expect(await task).toBe(tile);
  expect(executor.diagnostics()).toMatchObject({
    styleCacheBytes: 87381,
    styleScratchBytes: 0,
    styleGenerating: false,
  });
  executor.dispose();
  expect(active.terminate).toHaveBeenCalledOnce();
  active.onmessage?.({ data: { kind: 'style-memory', style } });
  expect(executor.diagnostics()).toMatchObject({
    workerAvailable: false,
    styleScratchBytes: 0,
    styleCacheBytes: 0,
  });
});
