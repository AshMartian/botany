import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render } from '@testing-library/vue';
import OrbitalMap from '@/views/gui/OrbitalMap.vue';
import { useTerrainStore } from '@/stores/terrainStore';
import performanceService from '@/services/PerformanceService';
const renderer = vi.hoisted(() => ({
  detail: null as null | ((view: { point: { x: number; z: number }; span: number }) => void),
  visibility: vi.fn(),
  ground: vi.fn(),
}));
vi.mock('@/models/navigation/PlanetRenderer', () => ({
  default: class {
    constructor(_canvas: unknown, _select: unknown, detail: typeof renderer.detail) {
      renderer.detail = detail;
    }
    focus() {
      return undefined;
    }
    setDestination() {
      return undefined;
    }
    setSites() {
      return undefined;
    }
    setWaterLevel() {
      return undefined;
    }
    dispose() {
      return undefined;
    }
    setVisible(value: boolean) {
      renderer.visibility(value);
    }
    setGroundView(point: { x: number; z: number }, span: number) {
      renderer.ground(point, span);
    }
    getGroundView() {
      return { point: { x: 800, z: 900 }, span: 700 };
    }
    projectedPick() {
      return null;
    }
  },
}));
// The surface renderer's coverage calculation is tested separately; exercise its parent lifecycle contract here.
vi.mock('@/views/gui/SurfaceSurvey.vue', async () => {
  const { defineComponent } = await import('vue');
  return {
    default: defineComponent({
      props: ['focus', 'entrySpan'],
      emits: ['ready', 'viewchange'],
      mounted() {
        this.$emit('ready');
      },
      methods: {
        getSpan() {
          return 700;
        },
        prepareView() {
          return Promise.resolve();
        },
        getViewCenter() {
          return this.focus;
        },
      },
      template: `<div class="surface-survey"><button @click="$emit('viewchange', {point:focus,span:entrySpan,covered:true})">Opaque</button><button @click="$emit('viewchange', {point:focus,span:entrySpan,covered:false})">Uncovered</button><button @click="$emit('viewchange', {point:{x:5000,z:4500},span:1200,covered:false})">Pan signal</button></div>`,
    }),
  };
});
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  setActivePinia(createPinia());
  renderer.visibility.mockClear();
  renderer.ground.mockClear();
  vi.spyOn(useTerrainStore(), 'loadAtlasPatches').mockResolvedValue();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
    setTimeout(() => callback(performance.now()), 16)
  );
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
test('the live backdrop pauses only after full-detail coverage fades and resumes immediately on a gap', async () => {
  const attribution = vi.spyOn(performanceService, 'setSurveyBackdrop');
  const view = render(OrbitalMap);
  renderer.detail?.({ point: { x: 800, z: 900 }, span: 700 });
  await vi.advanceTimersByTimeAsync(500);
  expect(view.getByLabelText(/Mars globe/).classList.contains('is-backdrop')).toBe(true);
  expect(attribution).toHaveBeenLastCalledWith(true);
  await fireEvent.click(view.getByRole('button', { name: 'Opaque' }));
  await vi.advanceTimersByTimeAsync(200);
  expect(renderer.visibility).not.toHaveBeenCalledWith(false);
  await vi.advanceTimersByTimeAsync(230);
  expect(renderer.visibility).toHaveBeenLastCalledWith(false);
  expect(attribution).toHaveBeenLastCalledWith(false);
  await fireEvent.click(view.getByRole('button', { name: 'Pan signal' }));
  expect(renderer.ground).toHaveBeenLastCalledWith({ x: 5000, z: 4500 }, 1200);
  expect(renderer.visibility).toHaveBeenLastCalledWith(true);
  expect(attribution).toHaveBeenLastCalledWith(true);
  view.unmount();
  expect(attribution).toHaveBeenLastCalledWith(false);
});
