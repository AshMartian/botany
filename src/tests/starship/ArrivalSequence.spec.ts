import type { Scene } from '@babylonjs/core';
import { render } from '@testing-library/vue';
import ArrivalOverlay from '@/views/gui/ArrivalOverlay.vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  arrivalSegment,
  confirmArrivalLanding,
  skipArrivalSequence,
  startArrivalSequence,
  stopArrivalSequence,
} from '@/services/ArrivalSequence';
import type { ArrivalCinematicOptions } from '@/services/ArrivalCinematic';

const mocks = vi.hoisted(() => ({
  state: {
    arrivalSeen: false,
    replacementPending: false,
    cinematic: false,
    selectingLanding: false,
    markArrivalSeen: vi.fn(async () => true),
  },
  app: { cinematicActive: false, setMapOpen: vi.fn() },
  play: vi.fn(async (_engine: unknown, _options: ArrivalCinematicOptions) => {}),
}));
vi.mock('@/services/ArrivalCinematic', () => ({ playArrivalCinematic: mocks.play }));
vi.mock('@/services/PersonalStarship', () => ({ getPersonalStarship: () => null }));
vi.mock('@/stores/starshipStore', () => ({ useStarshipStore: () => mocks.state }));
vi.mock('@/stores/appStore', () => ({ useAppStore: () => mocks.app }));
vi.mock('@/stores/performanceStore', () => ({ usePerformanceStore: () => ({ quality: 'low' }) }));

beforeEach(() => {
  mocks.state.replacementPending = false;
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.clearAllMocks();
});
afterEach(() => {
  stopArrivalSequence();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function launch() {
  const scene = { getEngine: () => ({}), metadata: {} };
  const arriveAt = vi.fn(async (_site: unknown, _lifetime: AbortSignal, _skip: AbortSignal) => true);
  const ship = { current: () => true, arriveAt };
  const complete = startArrivalSequence(
    scene as Scene,
    ship as unknown as Parameters<typeof startArrivalSequence>[1],
    true
  );
  return { complete, arriveAt };
}

it.each([
  { replacement: false, title: '1986 · A new frontier', heading: '1986 · A new frontier' },
  { replacement: true, title: 'PIONEER / 1986', heading: 'Shuttle lost' },
  { replacement: true, title: '1986 · A new frontier', heading: 'Shuttle lost' },
  { replacement: true, title: 'S-IC separation', heading: 'S-IC separation' },
])('labels $title during launch (replacement $replacement)', ({ replacement, title, heading }) => {
  arrivalSegment.value = 'launch';
  Object.assign(mocks.state, { replacementPending: replacement, title, detail: 'Flight details' });
  const view = render(ArrivalOverlay);
  expect(view.getByRole('heading', { name: heading })).toBeTruthy();
  expect(view.getByText(replacement ? 'Replacement launch' : 'TERRA / PIONEER PROGRAM')).toBeTruthy();
  expect(view.getByText(
    heading === 'Shuttle lost' ? 'Choose a landing site for the new shuttle.' : 'Flight details'
  )).toBeTruthy();
  expect(view.getAllByRole('button')).toHaveLength(1);
  expect(view.getByRole('button', { name: /Choose landing site/ })).toBeTruthy();
  view.unmount();
});

it.each(['normal', 'skip launch', 'skip entry', 'reduced motion', 'graphics failure'])(
  'requires one site confirmation before deorbit, keeping terrain loading alive on %s',
  async (mode) => {
    if (mode === 'reduced motion') vi.stubGlobal('matchMedia', () => ({ matches: true }));
    if (mode === 'graphics failure') {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      mocks.play.mockRejectedValueOnce(new Error('WebGL unavailable'));
    }
    if (mode === 'skip entry') {
      mocks.play.mockResolvedValueOnce(undefined).mockImplementationOnce(async () => {
        expect(arrivalSegment.value).toBe('entry');
        skipArrivalSequence();
      });
    }
    const { arriveAt, complete } = launch();
    if (mode === 'skip launch') {
      expect(arrivalSegment.value).toBe('launch');
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    }
    await vi.waitFor(() => expect(mocks.state.selectingLanding).toBe(true));
    expect(mocks.app.setMapOpen).toHaveBeenLastCalledWith(true);
    expect(arriveAt).not.toHaveBeenCalled();
    expect(mocks.play.mock.calls.map(([, options]) => options.segment)).toEqual(
      mode === 'reduced motion' ? [] : ['launch']
    );
    confirmArrivalLanding({ x: NaN, z: 0 });
    expect(mocks.state.selectingLanding).toBe(true);
    confirmArrivalLanding({ x: 10, z: 20 });
    confirmArrivalLanding({ x: 30, z: 40 });
    await complete;
    expect(arriveAt).toHaveBeenCalledTimes(1);
    const [site, lifetime, skip] = arriveAt.mock.calls[0];
    expect(site).toEqual({ x: 10, z: 20 });
    expect(lifetime.aborted).toBe(false);
    expect(skip.aborted).toBe(['skip launch', 'skip entry', 'reduced motion'].includes(mode));
    expect(mocks.state.markArrivalSeen).toHaveBeenCalledOnce();
    expect(mocks.app.setMapOpen).toHaveBeenLastCalledWith(false);
    expect(mocks.state.cinematic).toBe(false);
    expect(arrivalSegment.value).toBeNull();
  }
);

it('stops mid-survey without a landing, receipt or stale acceptance callback', async () => {
  const { complete, arriveAt } = launch();
  await vi.waitFor(() => expect(mocks.state.selectingLanding).toBe(true));
  stopArrivalSequence();
  confirmArrivalLanding({ x: 5, z: 6 });
  await complete;
  expect(arriveAt).not.toHaveBeenCalled();
  expect(mocks.state.markArrivalSeen).not.toHaveBeenCalled();
  expect(mocks.app.cinematicActive).toBe(false);
  expect(mocks.state.selectingLanding).toBe(false);
});
