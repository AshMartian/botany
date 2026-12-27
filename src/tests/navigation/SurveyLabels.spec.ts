import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { render } from '@testing-library/vue';
import { createPinia, setActivePinia } from 'pinia';
import SurfaceSurvey from '@/views/gui/SurfaceSurvey.vue';
import { useTerrainStore } from '@/stores/terrainStore';

const fillText = vi.fn();
const textWidth = (name: string) => name.length * 7;
beforeEach(() => {
  setActivePinia(createPinia());
  fillText.mockClear();
  vi.spyOn(useTerrainStore(), 'loadPersistedChunk').mockResolvedValue(null);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300);
  const ctx = new Proxy(
    {},
    {
      get: (_target, key) =>
        key === 'fillText'
          ? fillText
          : key === 'measureText'
            ? (name: string) => ({ width: textWidth(name) })
            : () => undefined,
      set: () => true,
    }
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    ctx as CanvasRenderingContext2D
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {
        return undefined;
      }
      disconnect() {
        return undefined;
      }
    }
  );
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('No network in label tests')));
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function site(name: string, x: number, z: number) {
  return { id: name, name, position: { x, z }, radius: 2.2, yaw: 0 };
}
function draw(
  focus: { x: number; z: number },
  sites: ReturnType<typeof site>[],
  span: number,
  selected = focus
) {
  const view = render(SurfaceSurvey, {
    props: {
      focus,
      selected,
      sites,
      initialSpan: span,
      level: 0,
      water: false,
      patches: false,
      structures: true,
      globeAvailable: true,
    },
  });
  const names = new Set(sites.map((s) => s.name));
  const labels = fillText.mock.calls
    .filter(([name]) => names.has(name))
    .map(([name, x, y]) => ({ name, x, y, width: textWidth(name) }));
  view.unmount();
  return labels;
}

test('a polar structure label stays near its narrow footprint and inside the viewport', () => {
  const labels = draw({ x: 52, z: 78 }, [site('Replicator', 52, 78)], 1.5);
  expect(labels).toHaveLength(1);
  expect(labels[0].x).toBeGreaterThan(200);
  expect(labels[0].x - 200).toBeLessThan(70);
  expect(labels[0].x + labels[0].width).toBeLessThan(400);
  expect(labels[0].y).toBeGreaterThan(0);
  expect(labels[0].y).toBeLessThan(300);
});

test('dense structure labels preserve the selected name without overlapping', () => {
  const labels = draw(
    { x: 800, z: 4608 },
    [site('Wind Turbine', 802, 4608), site('Replicator', 800, 4608)],
    80
  );
  expect(labels.some((label) => label.name === 'Replicator')).toBe(true);
  for (let i = 0; i < labels.length; i++)
    for (let j = i + 1; j < labels.length; j++) {
      const a = labels[i],
        b = labels[j];
      expect(a.x + a.width <= b.x || b.x + b.width <= a.x || Math.abs(a.y - b.y) >= 16).toBe(true);
    }
});

test('a label beside the right edge remains visible near its structure', () => {
  const labels = draw({ x: 800, z: 4608 }, [site('Replicator', 839, 4608)], 80, {
    x: 839,
    z: 4608,
  });
  expect(labels).toHaveLength(1);
  expect(labels[0].x).toBeGreaterThanOrEqual(0);
  expect(labels[0].x + labels[0].width).toBeLessThanOrEqual(400);
  expect(Math.abs(labels[0].x - 395)).toBeLessThan(100);
});
