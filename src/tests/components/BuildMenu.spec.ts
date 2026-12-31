import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor, within } from '@testing-library/vue';
import '@testing-library/jest-dom';
import { createPinia, setActivePinia } from 'pinia';
import BuildMenu from '@/views/gui/BuildMenu.vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore, InventoryItemWithPosition } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { BUILD_CATEGORIES } from '@/models/building/BuildRegistry';
import { Regolith } from '@/models/inventory/items';
import { productionItem } from '@/models/machines/Production';

import { freshStorage } from '@/tests/persistence/gameStorage';
freshStorage();

function makeRegolithStack(quantity: number, index = 0): InventoryItemWithPosition {
  const base = new Regolith(quantity).serialize();
  return {
    ...base,
    stackId: `regolith-stack-${index}`,
    position: { type: 'inventory', index },
  };
}

function waterStack(quantity: number): InventoryItemWithPosition {
  return {
    ...productionItem('water', quantity),
    stackId: 'water-stack',
    position: { type: 'inventory', index: 1 },
  };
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
    const { getByTestId, queryByRole, buildingStore, inventoryStore } = renderBuildMenu({
      isBuildModeActive: true,
      items: [makeRegolithStack(2)],
    });
    expect(queryByRole('checkbox', { name: /storage/i })).toBeNull();
    expect(queryByRole('checkbox', { name: /affordable only/i })).toBeTruthy();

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

  test.each(['replicator_01', 'solar_array_01'])(
    'previews an unfunded %s in the drone without placing it or spending materials',
    async (id) => {
      const { getByTestId, buildingStore, inventoryStore } = renderBuildMenu();
      const card = getByTestId('blueprint-card-' + id);
      const preview = within(card).getByRole('button', { name: 'Build in 3D' });
      buildingStore.isPlacementPending = true;
      await waitFor(() => expect(preview).toBeDisabled());
      buildingStore.isPlacementPending = false;
      await waitFor(() => expect(preview).toBeEnabled());
      expect(within(card).getByRole('button', { name: /on foot/i })).toBeDisabled();
      await fireEvent.click(preview);
      expect(buildingStore.worldBuild?.blueprintId).toBe(id);
      expect(buildingStore.isBuildModeActive).toBe(false);
      expect(buildingStore.canPlace).toBe(false);
      expect(buildingStore.placedBuildings).toHaveLength(0);
      expect(inventoryStore.items).toHaveLength(0);
    }
  );

  test('describes both rotation directions and separates cancel from clearing a drone preview', async () => {
    const { getByRole, queryByRole, buildingStore } = renderBuildMenu();
    await fireEvent.click(getByRole('button', { name: 'Placement controls' }));
    const help = getByRole('tooltip');
    expect(help).toHaveTextContent('Z turns left');
    expect(help).toHaveTextContent('R turns right');
    expect(help).toHaveTextContent('Hold Shift for 1° steps or type an angle');
    expect(help).toHaveTextContent('X clears');
    expect(help).toHaveTextContent('Q cancels');
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(queryByRole('tooltip')).not.toBeInTheDocument();
    expect(buildingStore.isBuildModeActive).toBe(true);
  });

  test('switches to Craft tab and pays for concrete while metal recovery stays at the Refinery', async () => {
    const { getByTestId, getByText, getByRole, buildingStore, inventoryStore } = renderBuildMenu({
      isBuildModeActive: true,
      items: [makeRegolithStack(17)],
    });

    await fireEvent.click(getByTestId('tab-craft'));

    expect(document.querySelector('[data-testid=recipe-card-refine_iron]')).toBeNull();
    expect(getByText('Mix Concrete')).toBeInTheDocument();
    expect(getByText('Pickaxe')).toBeInTheDocument();
    await fireEvent.click(getByRole('button', { name: 'Craft Pickaxe details' }));
    expect(await waitFor(() => getByRole('dialog', { name: 'Craft Pickaxe' }))).toHaveTextContent(
      /Requires a placed Replicator/i
    );

    const craftButton = getByTestId('craft-button-mix_concrete');
    expect(craftButton).toBeDisabled();
    expect(document.querySelector('[data-testid=recipe-card-extract_water]')).toBeNull();
    inventoryStore.items.push(waterStack(2));
    await waitFor(() => expect(craftButton).not.toBeDisabled());

    const craft = vi.spyOn(buildingStore, 'craftRecipe');
    await fireEvent.click(craftButton);
    expect(craft).toHaveBeenCalledTimes(1);
    await craft.mock.results[0].value;

    await waitFor(() => {
      expect(buildingStore.getResourceCount('Regolith')).toBe(14);
      expect(buildingStore.getResourceCount('Water')).toBe(1);
      expect(buildingStore.getResourceCount('Concrete')).toBe(4);
      expect(getByTestId('craft-feedback-toast')).toHaveTextContent(/Crafted 4x Concrete/i);
    });

    expect(
      inventoryStore.items.some((item) => item.name === 'Concrete' && item.quantity === 4)
    ).toBe(true);
  });

  test('shows and pays the selected whole batch quantity through the hub', async () => {
    const { getByTestId, getByRole, inventoryStore } = renderBuildMenu({
      items: [makeRegolithStack(15), waterStack(5)],
    });
    await fireEvent.click(getByTestId('tab-craft'));
    await fireEvent.update(getByRole('spinbutton', { name: 'Batches' }), '5');
    await fireEvent.click(getByRole('button', { name: 'Mix Concrete details' }));
    const details = await waitFor(() => getByRole('dialog', { name: 'Mix Concrete' }));
    expect(details).toHaveTextContent('15 available · 15 total');
    expect(details).toHaveTextContent('5 available · 5 total');
    await fireEvent.click(getByTestId('craft-button-mix_concrete'));
    await waitFor(() =>
      expect(inventoryStore.items.find((item) => item.id === 'concrete')?.quantity).toBe(20)
    );
    expect(inventoryStore.items.some((item) => item.id === 'regolith')).toBe(false);
    expect(inventoryStore.items.some((item) => item.id === 'water')).toBe(false);
  });

  test('renders one shared compact craft catalog without a second filter or batch form', async () => {
    const { getByTestId, getByRole, queryByRole, buildingStore } = renderBuildMenu();
    await fireEvent.click(getByTestId('tab-craft'));
    expect(getByRole('region', { name: 'Craft catalog' })).toBeInTheDocument();
    expect(document.querySelectorAll('[data-craft-owner]')).toHaveLength(1);
    expect(document.querySelectorAll('input[type="number"]')).toHaveLength(1);
    expect(queryByRole('region', { name: 'Filters' })).toBeNull();
    expect(queryByRole('region', { name: 'Quest journal shortcut' })).toBeNull();
    await fireEvent.update(getByRole('spinbutton', { name: 'Batches' }), '3');
    expect(buildingStore.craftBatches).toBe(3);
    await fireEvent.click(getByTestId('tab-build'));
    await fireEvent.click(getByTestId('tab-craft'));
    expect(getByRole('spinbutton', { name: 'Batches' })).toHaveValue(3);
    expect(getByRole('button', { name: 'Build in 3D' })).toBeInTheDocument();
    expect(getByRole('button', { name: 'Close build menu' })).toBeInTheDocument();
  });

  test('opens furniture and its real processor dependency without leaving the crafting drawer', async () => {
    const { getByTestId, getByRole, queryByTestId, buildingStore } = renderBuildMenu({
      items: [makeRegolithStack(5)],
    });
    await fireEvent.click(getByTestId('tab-craft'));
    await fireEvent.click(getByTestId('catalog-recipes'));
    await fireEvent.update(getByRole('searchbox', { name: 'Search recipe book' }), 'couch');
    await fireEvent.click(getByTestId('decor-sofa'));
    expect(getByTestId('book-item')).toHaveTextContent('Sofa');
    expect(getByTestId('ingredient-alloy_frame')).toHaveTextContent('0 / 1');
    await fireEvent.click(getByTestId('ingredient-fiber_roll'));
    expect(getByTestId('machine-bill-replicator_01')).toHaveTextContent('Replicator');
    expect(queryByTestId('book-craft')).toBeNull();
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(getByTestId('book-item')).toHaveTextContent('Sofa');
    await fireEvent.click(getByTestId('recipe-back'));
    expect(getByRole('searchbox', { name: 'Search recipe book' })).toHaveValue('couch');
    await fireEvent.click(getByTestId('recipe-back'));
    expect(buildingStore.activeTab).toBe('craft');
    expect(queryByTestId('recipe-book')).toBeNull();
    expect(buildingStore.isBuildModeActive).toBe(true);
  });

  test('limits both suggested and explicit manual orders to the affordable whole batches', async () => {
    const iron = { ...productionItem('iron', 3), stackId: 'iron-stack', position: { type: 'inventory' as const, index: 0 } };
    const { getByTestId, getByLabelText, buildingStore } = renderBuildMenu({ items: [iron] });
    await fireEvent.click(getByTestId('tab-craft'));
    await fireEvent.click(getByTestId('inspect-recipe-craft_power_core'));
    await fireEvent.click(getByLabelText('More batches'));
    await fireEvent.click(getByTestId('ingredient-wire'));
    expect(getByTestId('book-craft')).toHaveTextContent('Craft 3 Wire now');
    await fireEvent.click(getByLabelText('More batches'));
    expect(getByTestId('book-craft')).toHaveAttribute('title', '1 of 3 batches → 3 Wire');
    await fireEvent.click(getByLabelText('Fewer batches'));
    expect(getByTestId('book-craft')).toHaveAttribute('title', '1 of 2 batches → 3 Wire');
    await fireEvent.click(getByLabelText('Reset recipe to one batch'));
    expect(getByTestId('book-craft')).toHaveAttribute('title', '1 batch → 3 Wire');
    expect(getByTestId('book-craft')).toBeEnabled();
    await fireEvent.click(getByTestId('book-craft'));
    await waitFor(() => expect(buildingStore.getResourceCount('Wire')).toBe(3));
    expect(buildingStore.getResourceCount('Iron')).toBe(1);
    expect(getByTestId('book-craft')).toBeDisabled();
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
