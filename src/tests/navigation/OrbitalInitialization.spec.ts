import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { render, waitFor } from '@testing-library/vue';
import OrbitalMap from '@/views/gui/OrbitalMap.vue';
import { useTerrainStore } from '@/stores/terrainStore';
import { useAppStore } from '@/stores/appStore';

const renderer = vi.hoisted(() => ({
  ready: undefined as Promise<boolean> | undefined,
  focus: vi.fn(),
  setSites: vi.fn(),
  dispose: vi.fn(),
}));
vi.mock('@/models/navigation/PlanetRenderer', () => ({
  default: class {
    readonly ready = renderer.ready;
    focus(...args: unknown[]) {
      renderer.focus(...args);
    }
    setSites(...args: unknown[]) {
      renderer.setSites(...args);
    }
    setDestination() {
      return undefined;
    }
    setEntrances() {
      return undefined;
    }
    setWaterLevel() {
      return undefined;
    }
    dispose() {
      renderer.dispose();
    }
    getGroundView() {
      return { point: { x: 0, z: 0 }, span: 768 };
    }
  },
}));
vi.mock('@/views/gui/SurfaceSurvey.vue', () => ({ default: { template: '<div />' } }));
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  useAppStore().setMapOpen(true);
  vi.spyOn(useTerrainStore(), 'loadAtlasPatches').mockResolvedValue();
  renderer.focus.mockClear();
  renderer.setSites.mockClear();
  renderer.dispose.mockClear();
});
afterEach(() => {
  renderer.ready = undefined;
  vi.restoreAllMocks();
});
it('awaits readiness before focusing or publishing sites while preserving undefined-ready renderer compatibility', async () => {
  let resolve!: (ready: boolean) => void;
  renderer.ready = new Promise((r) => {
    resolve = r;
  });
  const view = render(OrbitalMap);
  expect(renderer.focus).not.toHaveBeenCalled();
  expect(renderer.setSites).not.toHaveBeenCalled();
  expect(useTerrainStore().loadAtlasPatches).not.toHaveBeenCalled();
  resolve(true);
  await waitFor(() => expect(renderer.focus).toHaveBeenCalledOnce());
  expect(renderer.setSites).toHaveBeenCalled();
  view.unmount();
  renderer.ready = undefined;
  render(OrbitalMap);
  await waitFor(() => expect(renderer.focus).toHaveBeenCalledTimes(2));
});
it('closing while initialization is pending never resumes site setup or terrain loading after readiness settles', async () => {
  let resolve!: (ready: boolean) => void;
  renderer.ready = new Promise((r) => {
    resolve = r;
  });
  const view = render(OrbitalMap);
  view.unmount();
  expect(renderer.dispose).toHaveBeenCalledOnce();
  resolve(false);
  await Promise.resolve();
  await Promise.resolve();
  expect(renderer.focus).not.toHaveBeenCalled();
  expect(renderer.setSites).not.toHaveBeenCalled();
  expect(useTerrainStore().loadAtlasPatches).not.toHaveBeenCalled();
});
it('reports a live deferred initialization failure, but not a failure after close', async () => {
  let reject!: (error: Error) => void;
  renderer.ready = new Promise((_resolve, r) => {
    reject = r;
  });
  const view = render(OrbitalMap);
  reject(new Error('fixture allocation failed'));
  await waitFor(() =>
    expect(view.getByText('The 3D globe could not start on this device.')).toBeTruthy()
  );
  expect(renderer.focus).not.toHaveBeenCalled();
  view.unmount();
  renderer.ready = new Promise((_resolve, r) => {
    reject = r;
  });
  const closed = render(OrbitalMap);
  closed.unmount();
  reject(new Error('fixture closed failure'));
  await Promise.resolve();
  await Promise.resolve();
  expect(renderer.dispose).toHaveBeenCalledTimes(2);
});
