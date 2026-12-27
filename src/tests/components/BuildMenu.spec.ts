import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/vue';
import '@testing-library/jest-dom';
import { createPinia, setActivePinia } from 'pinia';
import BuildMenu from '@/views/gui/BuildMenu.vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore, InventoryItemWithPosition } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { BUILD_CATEGORIES } from '@/models/building/BuildRegistry';
import { Regolith } from '@/models/inventory/items';
import { productionItem } from '@/models/machines/Production';

vi.mock('idb', () => ({
  openDB: vi.fn().mockResolvedValue({
    get: vi.fn().mockResolvedValue([]),
    getAll: vi.fn().mockResolvedValue([]),
    put: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
  }),
}));

function makeRegolithStack(quantity: number, index = 0): InventoryItemWithPosition {
  const base = new Regolith(quantity).serialize();
  return {
    ...base,
    stackId: `regolith-stack-${index}`,
    position: { type: 'inventory', index },
  };
}

function waterStack(quantity: number): InventoryItemWithPosition {
  return { ...productionItem('water', quantity), stackId: 'water-stack', position: { type: 'inventory', index: 1 } };
}

function renderBuildMenu(options?: {
  isBuildModeActive?: boolean;
  items?: InventoryItemWithPosition[];
}) {
  const pinia = createPinia();
  setActivePinia(pinia);

  const playerStore = usePlayerStore();
  playerStore.selfPlayerId = 'test-player';

  const inventoryStore = useInventoryStore();
  if (options?.items) {
    inventoryStore.items = options.items;
  }

  const buildingStore = useBuildingStore();
  buildingStore.isBuildModeActive = options?.isBuildModeActive ?? true;

  const utils = render(BuildMenu, {
    global: {
      plugins: [pinia],
    },
  });

  return {
    ...utils,
    buildingStore,
    inventoryStore,
    playerStore,
  };
}

describe('BuildMenu.vue', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('does not render when isBuildModeActive is false', () => {
    const { queryByText } = renderBuildMenu({ isBuildModeActive: false });
    expect(queryByText('Colony Build & Craft Hub')).not.toBeInTheDocument();
  });

  test('renders all categories and blueprints including Replicator and Moss Seeder when open', () => {
    const { getByText, getByTestId } = renderBuildMenu({ isBuildModeActive: true });

    expect(getByText('Colony Build & Craft Hub')).toBeInTheDocument();
    expect(getByTestId('category-pill-all')).toHaveTextContent('All');

    for (const category of BUILD_CATEGORIES) {
      expect(getByTestId(`category-pill-${category.id}`)).toHaveTextContent(category.label);
    }

    expect(getByText('Replicator')).toBeInTheDocument();
    expect(getByText('Moss Seeder')).toBeInTheDocument();
    expect(getByText('Paints Moss')).toBeInTheDocument();
  });

  test('filters blueprints by category and search query', async () => {
    const { getByTestId, getByPlaceholderText, queryByText, getByText } = renderBuildMenu({
      isBuildModeActive: true,
    });

    // Click terraforming category pill
    await fireEvent.click(getByTestId('category-pill-terraforming'));

    expect(getByText('Moss Seeder')).toBeInTheDocument();
    expect(queryByText('Replicator')).not.toBeInTheDocument();

    // Reset to All and filter by search query
    await fireEvent.click(getByTestId('category-pill-all'));
    expect(getByText('Replicator')).toBeInTheDocument();

    const searchInput = getByPlaceholderText('Search blueprints & recipes...');
    await fireEvent.update(searchInput, 'replicator');

    expect(getByText('Replicator')).toBeInTheDocument();
    expect(queryByText('Moss Seeder')).not.toBeInTheDocument();
  });

  test('disables/enables Replicator button based on Regolith and enters placement mode on click', async () => {
    const { getByTestId, buildingStore, inventoryStore } = renderBuildMenu({
      isBuildModeActive: true,
      items: [makeRegolithStack(2)],
    });

    const replicatorCard = getByTestId('blueprint-card-replicator_01');
    const placeButton = getByTestId('place-button-replicator_01');

    expect(replicatorCard).toHaveTextContent('Regolith: 2/3');
    expect(placeButton).toBeDisabled();

    // Add enough Regolith to afford the Replicator (cost: 3)
    inventoryStore.items = [makeRegolithStack(3)];

    await waitFor(() => {
      expect(replicatorCard).toHaveTextContent('Regolith: 3/3');
      expect(placeButton).not.toBeDisabled();
    });

    await fireEvent.click(placeButton);

    expect(buildingStore.isPlacing).toBe(true);
    expect(buildingStore.selectedBlueprintId).toBe('replicator_01');
    expect(buildingStore.isBuildModeActive).toBe(false);
  });

  test('switches to Craft & Refine tab and crafts wet iron consuming 15 Regolith and 1 Water for 1 Iron', async () => {
    const { getByTestId, getByText, buildingStore, inventoryStore } = renderBuildMenu({
      isBuildModeActive: true,
      items: [makeRegolithStack(17)],
    });

    await fireEvent.click(getByTestId('tab-craft'));

    expect(getByText('Wet Regolith Iron Recovery')).toBeInTheDocument();
    expect(getByText('Craft Pickaxe')).toBeInTheDocument();
    expect(getByTestId('recipe-card-craft_pickaxe')).toHaveTextContent(/Requires Replicator/i);

    const craftButton = getByTestId('craft-button-refine_iron');
    expect(craftButton).toBeDisabled();
    expect(document.querySelector('[data-testid=recipe-card-extract_water]')).toBeNull();
    inventoryStore.items.push(waterStack(2));
    await waitFor(() => expect(craftButton).not.toBeDisabled());

    await fireEvent.click(craftButton);

    await waitFor(() => {
      expect(buildingStore.getResourceCount('Regolith')).toBe(2);
      expect(buildingStore.getResourceCount('Water')).toBe(1);
      expect(buildingStore.getResourceCount('Iron')).toBe(1);
      expect(getByTestId('craft-feedback-toast')).toHaveTextContent(/Crafted 1x Iron/i);
    });

    expect(inventoryStore.items.some((item) => item.name === 'Iron' && item.quantity === 1)).toBe(
      true
    );
  });

  test('shows and pays the selected whole batch quantity through the hub', async () => {
    const { getByTestId, getByRole, inventoryStore } = renderBuildMenu({
      items: [makeRegolithStack(75), waterStack(5)],
    });
    await fireEvent.click(getByTestId('tab-craft'));
    await fireEvent.update(getByRole('spinbutton', { name: 'Craft batches' }), '5');
    expect(getByTestId('recipe-card-refine_iron')).toHaveTextContent('Regolith: 75/75');
    expect(getByTestId('recipe-card-refine_iron')).toHaveTextContent('Water: 5/5');
    await fireEvent.click(getByTestId('craft-button-refine_iron'));
    await waitFor(() =>
      expect(inventoryStore.items.find((item) => item.id === 'iron')?.quantity).toBe(5)
    );
    expect(inventoryStore.items.some((item) => item.id === 'regolith')).toBe(false);
    expect(inventoryStore.items.some((item) => item.id === 'water')).toBe(false);
  });

  test('closes menu on Escape key and backdrop click', async () => {
    const { getByTestId, buildingStore } = renderBuildMenu({ isBuildModeActive: true });

    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(buildingStore.isBuildModeActive).toBe(false);

    buildingStore.isBuildModeActive = true;
    await waitFor(() => {
      expect(getByTestId('build-menu-overlay')).toBeInTheDocument();
    });

    await fireEvent.click(getByTestId('build-menu-overlay'));
    expect(buildingStore.isBuildModeActive).toBe(false);
  });
});
