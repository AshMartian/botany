import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render, waitFor } from '@testing-library/vue';
import OrbitalMap from '@/views/gui/OrbitalMap.vue';
import { useTerrainStore } from '@/stores/terrainStore';
import { useAppStore } from '@/stores/appStore';

const renderer = vi.hoisted(() => ({
  ready: undefined as Promise<boolean> | undefined,
  focus: vi.fn(),
  setSites: vi.fn(),
  dispose: vi.fn(),
  getGroundView: vi.fn(),
  setGroundView: vi.fn(),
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
      return renderer.getGroundView();
    }
    setGroundView(...args: unknown[]) {
      renderer.setGroundView(...args);
    }
  },
}));
vi.mock('@/views/gui/SurfaceSurvey.vue', () => ({
  default: {
    mounted() {
      (this as any).$emit('ready');
    },
    methods: {
      prepareView: () => Promise.resolve(),
      getSpan: () => 64,
      getViewCenter: () => ({ x: 0, z: 0 }),
    },
    template: '<div data-testid="fallback-surface" />',
  },
}));
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  useAppStore().setMapOpen(true);
  vi.spyOn(useTerrainStore(), 'loadAtlasPatches').mockResolvedValue();
  renderer.focus.mockClear();
  renderer.setSites.mockClear();
  renderer.dispose.mockClear();
  renderer.getGroundView.mockReset();
  renderer.getGroundView.mockReturnValue({ point: { x: 0, z: 0 }, span: 768 });
  renderer.setGroundView.mockReset();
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

it('disarms a failed renderer so the 2D fallback and close/reopen do not touch disposed camera state', async () => {
  let reject!: (error: Error) => void;
  renderer.ready = new Promise((_resolve, r) => {
    reject = r;
  });
  const view = render(OrbitalMap);
  renderer.getGroundView.mockImplementation(() => {
    throw new Error('Disposed camera');
  });
  renderer.setGroundView.mockImplementation(() => {
    throw new Error('Disposed camera');
  });
  reject(new Error('Deferred allocation failed'));
  await waitFor(() => expect(view.getByRole('alert')).toBeTruthy());
  expect(view.container.querySelector('.planet-canvas')?.classList.contains('is-active')).toBe(
    false
  );
  expect(view.queryByText('One planet. Every place you build.')).toBeNull();
  expect(view.container.querySelector('.planet-canvas')?.getAttribute('aria-hidden')).toBe('true');
  expect(view.container.querySelector('.planet-canvas')?.getAttribute('tabindex')).toBe('-1');
  await fireEvent.click(view.getByRole('button', { name: 'Open surface survey' }));
  await waitFor(() =>
    expect(view.getByTestId('fallback-surface').getAttribute('aria-hidden')).toBe('false')
  );
  expect(view.queryByRole('alert')).toBeNull();
  expect(renderer.getGroundView).not.toHaveBeenCalled();
  expect(renderer.setGroundView).not.toHaveBeenCalled();
  view.unmount();
  renderer.ready = Promise.resolve(true);
  renderer.getGroundView.mockReturnValue({ point: { x: 0, z: 0 }, span: 768 });
  renderer.setGroundView.mockReset();
  const reopened = render(OrbitalMap);
  await waitFor(() => expect(renderer.focus).toHaveBeenCalledOnce());
  expect(reopened.queryByRole('alert')).toBeNull();
  reopened.unmount();
});
