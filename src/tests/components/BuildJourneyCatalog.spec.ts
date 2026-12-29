import { beforeEach, expect, it, vi } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/vue';
import { createPinia, setActivePinia } from 'pinia';
import { requestHubCard } from '@/views/gui/hubNavigation';
import { nextTick } from 'vue';
import BuildMenu from '@/views/gui/BuildMenu.vue';
import StructureMarket from '@/views/gui/StructureMarket.vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { orderBlueprints } from '@/models/building/BuildJourney';
import { BuildRegistry } from '@/models/building/BuildRegistry';
vi.mock('idb', () => ({
  openDB: vi
    .fn()
    .mockResolvedValue({ get: vi.fn(), getAll: vi.fn().mockResolvedValue([]), put: vi.fn() }),
}));
vi.mock('@/views/gui/BlueprintTurntable.vue', () => ({ default: { template: '<span />' } }));
vi.mock('@/views/gui/CatalogCard.vue', () => ({
  default: { template: '<button><slot /></button>' },
}));
beforeEach(() => {
  cleanup();
  setActivePinia(createPinia());
  usePlayerStore().selfPlayerId = 'journey-ui';
});
const ids = (root: Element, prefix: string) =>
  [
    ...root.querySelectorAll(
      prefix === 'blueprint-' ? 'button[data-testid]' : 'article[data-testid]'
    ),
  ]
    .map((e) => e.getAttribute('data-testid') ?? '')
    .filter((id) => id.startsWith(prefix))
    .map((id) => id.slice(prefix.length));
it('uses the identical default blueprint order in both actual catalog components', async () => {
  const store = useBuildingStore();
  store.isBuildModeActive = true;
  // The store's active Pinia is already installed by the component renderer below.
  const hub = render(BuildMenu);
  const expected = orderBlueprints(BuildRegistry.getAllBlueprints()).map((b) => b.id);
  expect(ids(hub.container, 'blueprint-card-')).toEqual(expected);
  expect(hub.queryByText(/Suggested order.*Storage within/)).toBeNull();
  hub.unmount();
  const market = render(StructureMarket, {
    props: { current: 'storage_depot_01', open: true, locked: false },
  });
  expect(ids(market.container, 'blueprint-')).toEqual(expected);
  expect(market.queryByText(/Journey order.*all plans available/)).toBeNull();
  expect(market.getByTestId('blueprint-storage_depot_01').getAttribute('disabled')).toBeNull();
  await fireEvent.update(market.getByLabelText('Search structures'), 'moxie');
  expect(ids(market.container, 'blueprint-')).toEqual(['moxie_01']);
});
it('keeps portable kits searchable without an extra kit filter', async () => {
  const store = useBuildingStore();
  store.isBuildModeActive = true;
  store.activeTab = 'craft';
  const ui = render(BuildMenu);
  expect(ui.queryByTestId('recipe-card-craft_solar_array_kit')).toBeNull();
  expect(ids(ui.container, 'recipe-card-').slice(0, 2)).toEqual([
    'craft_wire',
    'assemble_field_auger',
  ]);
  await fireEvent.update(ui.getByLabelText('Search recipes'), 'solar array kit');
  expect(ui.getByTestId('recipe-card-craft_solar_array_kit')).toBeTruthy();
  await fireEvent.update(ui.getByLabelText('Search recipes'), '');
  expect(ui.queryByRole('button', { name: 'Show portable kits (optional)' })).toBeNull();
  expect(ui.queryByTestId('recipe-card-craft_solar_array_kit')).toBeNull();
});

it('reveals a requested portable kit through existing hub navigation without changing recipes', async () => {
  const store = useBuildingStore();
  store.isBuildModeActive = true;
  store.activeTab = 'craft';
  const ui = render(BuildMenu);
  expect(ui.queryByTestId('recipe-card-craft_solar_array_kit')).toBeNull();
  HTMLElement.prototype.scrollIntoView = vi.fn();
  requestHubCard('craft', 'craft_solar_array_kit');
  await nextTick();
  await nextTick();
  await waitFor(() => expect(ui.getByTestId('recipe-card-craft_solar_array_kit')).toBeTruthy());
});
