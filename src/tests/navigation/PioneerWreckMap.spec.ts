import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render, screen, waitFor } from '@testing-library/vue';
import OrbitalMap from '@/views/gui/OrbitalMap.vue';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useTerrainStore } from '@/stores/terrainStore';
import { useStarshipStore } from '@/stores/starshipStore';
import { nextTick } from 'vue';
import type { PioneerWrecks } from '@/models/starship/WreckInventory';
import { PIONEER_WRECKS_CHANGED, PIONEER_WRECKS_LOADED } from '@/models/starship/WreckEvents';
import { gameSaves, saveClientGeneration, setGameSaveClient } from '@/services/GameSaves';
import { createTestGameClient } from '../persistence/testTransport';
import * as tiles from '@/models/navigation/LiveMapTileAdapter';
import * as landingSites from '@/models/navigation/LandingSites';

const renderer = vi.hoisted(() => ({
  focus: vi.fn(),
  setDestination: vi.fn(),
  setWrecks: vi.fn(),
}));
vi.mock('@/models/navigation/PlanetRenderer', () => ({
  default: class {
    focus = renderer.focus;
    setDestination = renderer.setDestination;
    setWrecks = renderer.setWrecks;
    setSites() {}
    setWaterLevel() {}
    setGroundView() {}
    getGroundView() {
      return { point: { x: 0, z: 0 }, span: 768 };
    }
    setVisible() {}
    dispose() {}
  },
}));
vi.mock('@/views/gui/SurfaceSurvey.vue', () => ({
  default: {
    props: ['selected'],
    emits: ['height', 'ready'],
    mounted(this: { $emit: (event: 'ready') => void }) {
      this.$emit('ready');
    },
    methods: {
      prepareView() {
        return Promise.resolve();
      },
    },
    template: `<div><button data-testid="survey-low" @click="$emit('height', selected, -10, 'test')">Low</button><button data-testid="survey-low-again" @click="$emit('height', selected, -9, 'test')">Low again</button><button data-testid="survey-unknown" @click="$emit('height', selected, null, 'test')">Unknown</button></div>`,
  },
}));
vi.mock('@/views/gui/AtlasLandmarks.vue', () => ({ default: { template: '<div />' } }));

beforeEach(() => {
  setActivePinia(createPinia());
  usePlayerStore().selfPlayerId = 'pilot';
  vi.spyOn(useTerrainStore(), 'loadAtlasPatches').mockResolvedValue();
  renderer.focus.mockReset();
  renderer.setDestination.mockReset();
  renderer.setWrecks.mockReset();
});

it('marks the owner’s uncollected wreck and locates the exact site without snapping to a building', async () => {
  const records = {
    version: 1,
    wrecks: [
      {
        id: 'wreck-1',
        owner: 'pilot',
        anchor: { x: 500, y: 10, z: 600 },
        speed: 18,
        items: [{ quantity: 3 }],
      },
      { id: 'empty', owner: 'pilot', anchor: { x: 900, y: 10, z: 800 }, speed: 12, items: [] },
    ],
  } as unknown as PioneerWrecks;
  vi.spyOn(useInventoryStore(), 'loadWrecks').mockResolvedValue(records);
  render(OrbitalMap);
  const locate = await screen.findByRole('button', { name: 'Locate wreck · 3 items' });
  await waitFor(() =>
    expect(renderer.setWrecks).toHaveBeenCalledWith([
      { id: 'wreck-1', point: { x: 500, y: 10, z: 600 } },
    ])
  );
  renderer.focus.mockClear();
  await fireEvent.click(locate);
  expect(renderer.focus).toHaveBeenCalledWith({ x: 500, z: 600 });
  expect(renderer.setDestination).toHaveBeenCalledWith({ x: 500, z: 600 });
  expect(screen.queryByRole('button', { name: /Locate wreck 2/ })).toBeNull();
});

it('reports a failed wreck load instead of showing an empty result as certain', async () => {
  const recovered = { version: 1, wrecks: [] } as PioneerWrecks;
  vi.spyOn(useInventoryStore(), 'loadWrecks')
    .mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValueOnce(recovered);
  const listener = vi.fn();
  window.addEventListener(PIONEER_WRECKS_LOADED, listener);
  render(OrbitalMap);
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Wreck locations could not be loaded'
  );
  await fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(listener).toHaveBeenCalledOnce());
  expect((listener.mock.calls[0][0] as CustomEvent).detail).toEqual({
    owner: 'pilot',
    client: gameSaves(),
    generation: saveClientGeneration(),
    records: recovered,
  });
  window.removeEventListener(PIONEER_WRECKS_LOADED, listener);
});

it('selects among equal-count wrecks with distinguishable coordinates', async () => {
  const template = {
    owner: 'pilot',
    anchor: { x: 500, y: 10, z: 600 },
    speed: 18,
    items: [{ quantity: 3 }],
  };
  const records = {
    version: 1,
    wrecks: Array.from({ length: 12 }, (_, i) => ({
      ...template,
      anchor: { x: 500 + i, y: 10, z: 600 },
      id: `wreck-${i}`,
    })),
  } as unknown as PioneerWrecks;
  vi.spyOn(useInventoryStore(), 'loadWrecks').mockResolvedValue(records);
  render(OrbitalMap);
  await screen.findByRole('button', { name: /Locate wreck · 511, 600 · 3 items/ });
  expect(screen.getAllByRole('button', { name: /Locate wreck/ })).toHaveLength(1);
  await waitFor(() => expect(renderer.setWrecks.mock.calls.at(-1)?.[0]).toHaveLength(1));
  const picker = screen.getByRole('spinbutton', { name: 'Wreck number' });
  await fireEvent.input(picker, { target: { value: '12' } });
  useStarshipStore().error = 'Telemetry updated';
  await nextTick();
  expect((picker as HTMLInputElement).value).toBe('12');
  await fireEvent.change(picker);
  expect(screen.getByRole('button', { name: /Locate wreck · 500, 600 · 3 items/ })).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: /Locate wreck · 500, 600/ }));
  expect(renderer.focus).toHaveBeenCalledWith({ x: 500, z: 600 });
});

it('clears old-room markers on a save switch and ignores a late old-room load', async () => {
  const old = {
    version: 1,
    wrecks: [
      {
        id: 'old',
        owner: 'pilot',
        anchor: { x: 500, y: 10, z: 600 },
        speed: 18,
        items: [{ quantity: 3 }],
      },
    ],
  } as unknown as PioneerWrecks;
  let finishOld!: (value: PioneerWrecks) => void;
  const stale = new Promise<PioneerWrecks>((resolve) => {
    finishOld = resolve;
  });
  const load = vi
    .spyOn(useInventoryStore(), 'loadWrecks')
    .mockResolvedValueOnce(old)
    .mockImplementationOnce(() => stale)
    .mockResolvedValue({ version: 1, wrecks: [] });
  render(OrbitalMap);
  await screen.findByRole('button', { name: 'Locate wreck · 3 items' });
  window.dispatchEvent(new Event(PIONEER_WRECKS_CHANGED));
  await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  setGameSaveClient(createTestGameClient());
  await waitFor(() => expect(screen.queryByRole('button', { name: /Locate wreck/ })).toBeNull());
  await waitFor(() => expect(renderer.setWrecks).toHaveBeenLastCalledWith([]));
  finishOld(old);
  await Promise.resolve();
  await Promise.resolve();
  expect(screen.queryByRole('button', { name: /Locate wreck/ })).toBeNull();
});

it('requires fresh acceptance when the survey changes the risk classification', async () => {
  vi.spyOn(useInventoryStore(), 'loadWrecks').mockResolvedValue({ version: 1, wrecks: [] });
  const view = render(OrbitalMap, { props: { arrival: true } });
  await fireEvent.click(screen.getByRole('button', { name: /Inspect surface/ }));
  const low = await view.findByTestId('survey-low');
  const unknown = view.getByTestId('survey-unknown');
  await fireEvent.click(low);
  const acceptance = () =>
    screen.getByRole('checkbox', {
      name: /Accept future flood exposure|Land with unverified elevation/,
    }) as HTMLInputElement;
  const land = () => screen.getByRole('button', { name: 'Land here' }) as HTMLButtonElement;
  await fireEvent.click(acceptance());
  expect(acceptance().checked).toBe(true);
  await fireEvent.click(view.getByTestId('survey-low-again'));
  expect(acceptance().checked).toBe(true);
  await fireEvent.click(unknown);
  expect(acceptance().checked).toBe(false);
  expect(land().disabled).toBe(true);
  await fireEvent.click(acceptance());
  expect(acceptance().checked).toBe(true);
  await fireEvent.click(low);
  expect(acceptance().checked).toBe(false);
  expect(land().disabled).toBe(true);
});

it('does not replace a landing selection after the player starts acknowledging its risk', async () => {
  vi.spyOn(useInventoryStore(), 'loadWrecks').mockResolvedValue({ version: 1, wrecks: [] });
  let finish!: (tile: { width: number; height: number; heights: Float32Array }) => void;
  const pending = new Promise<{ width: number; height: number; heights: Float32Array }>((resolve) => {
    finish = resolve;
  });
  const overview = vi.fn(() => pending);
  const adapter = vi.spyOn(tiles, 'getLiveMapTileAdapter').mockReturnValue({ overview } as never);
  const candidates = vi.spyOn(landingSites, 'shoreLandingCandidates').mockReturnValue([
    { name: 'Later suggestion', point: { x: 500, z: 600 }, elevation: 300, margin: 44 },
  ]);
  try {
    render(OrbitalMap, { props: { arrival: true } });
    await waitFor(() => expect(overview).toHaveBeenCalled());
    const acceptance = screen.getByRole('checkbox', { name: 'Land with unverified elevation' });
    await fireEvent.pointerDown(acceptance);
    await fireEvent.click(acceptance);
    renderer.focus.mockClear();
    finish({ width: 1, height: 1, heights: new Float32Array([NaN]) });
    await waitFor(() => expect(candidates).toHaveBeenCalled());
    expect(renderer.focus).not.toHaveBeenCalledWith({ x: 500, z: 600 });
    expect((acceptance as HTMLInputElement).checked).toBe(true);
  } finally {
    adapter.mockRestore();
    candidates.mockRestore();
  }
});

it('keeps the chosen landing point when water reranks or removes a suggestion', async () => {
  vi.spyOn(useInventoryStore(), 'loadWrecks').mockResolvedValue({ version: 1, wrecks: [] });
  const tile = { width: 1, height: 1, heights: new Float32Array([350]) };
  const adapter = vi.spyOn(tiles, 'getLiveMapTileAdapter').mockReturnValue({
    overview: async () => tile,
  } as never);
  const a = { name: 'First terrace', point: { x: 500, z: 600 }, elevation: 350, margin: 94 };
  const b = { name: 'Chosen rim', point: { x: 801, z: 901 }, elevation: 340, margin: 84 };
  const candidates = vi.spyOn(landingSites, 'shoreLandingCandidates').mockImplementation(
    (_, level) => level === 300 ? [{ ...b, margin: 40 }, a] : level === 320 ? [a] : [a, b]
  );
  try {
    const view = render(OrbitalMap, { props: { arrival: true } });
    const picker = await view.findByRole('combobox', { name: 'Suggested landing region' });
    await fireEvent.click(picker);
    await fireEvent.click(view.getByRole('option', { name: /Chosen rim/ }));
    await fireEvent.click(view.getByText(/^Planning water ·/));
    const slider = view.getByRole('slider');
    renderer.focus.mockClear();
    await fireEvent.input(slider, { target: { value: '300' } });
    await waitFor(() => expect(picker.getAttribute('data-value')).toBe('0'));
    expect(picker.textContent).toContain('Chosen rim');
    expect(picker.textContent).toContain('40 above planning water');
    await fireEvent.input(slider, { target: { value: '320' } });
    await waitFor(() => expect(picker.textContent).toContain('Custom coordinates'));
    expect(view.container.querySelector('.coords')?.textContent).toContain('801, 901');
    expect(renderer.focus).not.toHaveBeenCalled();
  } finally {
    adapter.mockRestore();
    candidates.mockRestore();
  }
});
