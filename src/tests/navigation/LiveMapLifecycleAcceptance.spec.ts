import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Observable } from '@babylonjs/core';
const sources = vi.hoisted(() => ({ created: 0, disposed: 0, unsubscribed: 0 }));
vi.mock('@/stores/appStore', () => ({ useAppStore: () => ({ isMobile: false }) }));
vi.mock('@/stores/performanceStore', () => ({ usePerformanceStore: () => ({ quality: 'low' }) }));
vi.mock('@/models/navigation/LiveMapBrowserSource', () => ({ LiveMapBrowserSource: class {
  constructor() { sources.created++; }
  subscribe() { return () => { sources.unsubscribed++; }; }
  dispose() { sources.disposed++; }
  async overview() { return null; }
  async native() { return null; }
  async edits() { return []; }
} }));
import { getLiveMapTileAdapter, resetLiveMapTileAdapter } from '@/models/navigation/LiveMapTileAdapter';
const original = globalThis.scene;
beforeEach(() => { resetLiveMapTileAdapter(); sources.created = sources.disposed = sources.unsubscribed = 0; });
afterEach(() => { resetLiveMapTileAdapter(); globalThis.scene = original; });
it('reuses one live shared adapter for atlas views without adding scene observers on every getter', () => {
  const dispose = new Observable<any>(); globalThis.scene = { onDisposeObservable: dispose } as any;
  const first = getLiveMapTileAdapter();
  for (let i = 0; i < 20; i++) expect(getLiveMapTileAdapter()).toBe(first);
  expect(sources.created).toBe(1); expect(dispose.observers).toHaveLength(1);
  resetLiveMapTileAdapter(); expect(dispose.hasObservers()).toBe(false);
  expect(sources.disposed).toBe(1); expect(sources.unsubscribed).toBe(1);
});
it('never returns an explicitly disposed singleton or caches from its old scene/save', () => {
  globalThis.scene = { onDisposeObservable: new Observable<any>() } as any;
  const first = getLiveMapTileAdapter(); first.dispose(); const next = getLiveMapTileAdapter();
  expect(next).not.toBe(first); expect(next.diagnostics()).toMatchObject({ disposed: false, residentBytes: 0, sourceBytes: 0, editBytes: 0, pending: 0 });
  expect(sources.created).toBe(2); expect(sources.disposed).toBe(1);
});
it('scene destruction releases source listeners and starts a fresh cache for the next game', () => {
  const oldScene = new Observable<any>(); globalThis.scene = { onDisposeObservable: oldScene } as any;
  const first = getLiveMapTileAdapter(); oldScene.notifyObservers({});
  expect(first.diagnostics().disposed).toBe(true); expect(sources.unsubscribed).toBe(1);
  globalThis.scene = { onDisposeObservable: new Observable<any>() } as any;
  expect(getLiveMapTileAdapter()).not.toBe(first); expect(sources.created).toBe(2);
});
