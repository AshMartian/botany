import { seedSites } from '@/tests/persistence/gameStorage';
import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import '@testing-library/jest-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { defineComponent } from 'vue';
import { openDB } from 'idb';
import FurniturePricing from '@/views/gui/FurniturePricing.vue';
import ResidentFabCost from '@/views/gui/ResidentFabCost.vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';

const Harness = defineComponent({
  components: { FurniturePricing, ResidentFabCost },
  template: `<FurniturePricing site-id="pricing-test" /><ResidentFabCost kind="sofa" site-id="pricing-test" />`,
});
afterEach(cleanup);

it('persists either pricing choice, updates the live quote and does not consume inventory', async () => {
  setActivePinia(createPinia());
  usePlayerStore().selfPlayerId = 'furniture-pricing-test';
  const buildings = useBuildingStore(), inventory = useInventoryStore();
  const site = {
    id: 'pricing-test', blueprintId: 'habitat_dome_01', position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 }, placedByPlayerId: 'furniture-pricing-test', domeFurniture: [],
  };
  buildings.placedBuildings = [site];
  await seedSites([site]);
  const before = JSON.stringify(inventory.items);
  const write = vi.spyOn(buildings, 'setFurniturePricing');
  const ui = render(Harness);
  expect(ui.getByText('Furniture materials · Basic materials')).toBeVisible();
  expect(ui.getByLabelText('Iron · 0 available · 2 needed')).toBeVisible();
  await fireEvent.click(ui.getByText('Furniture materials · Basic materials'));
  await fireEvent.click(ui.getByRole('button', { name: /Basic materials/ }));
  expect(write).not.toHaveBeenCalled();
  expect(ui.getByText('Furniture materials · Basic materials').closest('details')).not.toHaveAttribute('open');
  await fireEvent.click(ui.getByText('Furniture materials · Basic materials'));
  await fireEvent.click(ui.getByRole('button', { name: /Components/ }));
  await waitFor(() => expect(ui.getByText('Furniture materials · Components')).toBeVisible());
  expect(ui.getByLabelText('Alloy Frame · 0 available · 1 needed')).toBeVisible();
  expect(ui.getByLabelText('Fiber Roll · 0 available · 2 needed')).toBeVisible();
  const db = await openDB('game-buildings', 2);
  expect((await db.get('placed-structures', site.id)).fabPricing).toBe('components');
  expect(JSON.stringify(inventory.items)).toBe(before);
  await waitFor(() => expect(ui.getByText('Furniture materials · Components').closest('details')).not.toHaveAttribute('open'));
  await fireEvent.click(ui.getByText('Furniture materials · Components'));
  await waitFor(() => expect(ui.getByRole('button', { name: /Basic materials/ })).toBeEnabled());
  await fireEvent.click(ui.getByRole('button', { name: /Basic materials/ }));
  await waitFor(() => expect(ui.getByLabelText('Iron · 0 available · 2 needed')).toBeVisible());
  expect((await db.get('placed-structures', site.id)).fabPricing).toBe('basic');
  expect(JSON.stringify(inventory.items)).toBe(before);
});

it('keeps the prior selection and exposes a failure if saving the choice fails', async () => {
  setActivePinia(createPinia());
  const buildings = useBuildingStore();
  buildings.placedBuildings = [{ id: 'pricing-test', blueprintId: 'habitat_dome_01', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, placedByPlayerId: 'test' }];
  vi.spyOn(buildings, 'setFurniturePricing').mockImplementation(async () => { buildings.placementError = 'Storage unavailable'; return false; });
  const ui = render(Harness);
  await fireEvent.click(ui.getByText('Furniture materials · Basic materials'));
  await fireEvent.click(ui.getByRole('button', { name: /Components/ }));
  expect(await ui.findByRole('alert')).toHaveTextContent('Storage unavailable');
  expect(ui.getByRole('button', { name: /Basic materials/ })).toHaveAttribute('aria-pressed', 'true');
  expect(ui.getByLabelText('Iron · 0 available · 2 needed')).toBeVisible();
});

it('keeps the initial choice in the designer until the plan is accepted', async () => {
  const { default: FloorDesigner } = await import('@/views/gui/FloorDesigner.vue');
  const pinia = createPinia();
  setActivePinia(pinia);
  const buildings = useBuildingStore();
  buildings.worldBuild = { focusId: '' };
  const ui = render(FloorDesigner, { global: { plugins: [pinia] }, props: { placed: false, busy: false, error: '' } });
  await fireEvent.click(ui.getByText('Furniture materials · Basic materials'));
  await fireEvent.click(ui.getByRole('button', { name: /Components/ }));
  expect(ui.getByText('Furniture materials · Components')).toBeVisible();
  expect(buildings.worldBuild?.fabPricing).toBeUndefined();
  await fireEvent.click(ui.getByRole('button', { name: 'Close floor plan' }));
  expect(ui.emitted('cancel')).toHaveLength(1);
  expect(buildings.worldBuild?.fabPricing).toBeUndefined();
  ui.unmount();
  const reopened = render(FloorDesigner, { global: { plugins: [pinia] }, props: { placed: false, busy: false, error: '' } });
  await fireEvent.click(reopened.getByText('Furniture materials · Basic materials'));
  await fireEvent.click(reopened.getByRole('button', { name: /Components/ }));
  await fireEvent.click(reopened.getByRole('button', { name: /Use floor plan/ }));
  expect(buildings.worldBuild?.fabPricing).toBe('components');
  expect(reopened.emitted('apply')).toHaveLength(1);
});

it('shows furniture catalog prices for the selected mode in the floor editor', async () => {
  const { default: InteriorDesigner } = await import('@/views/gui/InteriorDesigner.vue');
  const { presetPlan } = await import('@/models/building/FloorPlan');
  const floor = presetPlan().floors[0];
  const ui = render(InteriorDesigner, { props: { floor, busy: false, colors: {}, pricing: 'basic' } });
  expect(ui.getByRole('button', { name: 'Sofa' })).toHaveAttribute('title', 'New pieces before reuse: 2 Iron · 3 Regolith · 1 Wire');
  await ui.rerender({ floor, busy: false, colors: {}, pricing: 'components' });
  expect(ui.getByRole('button', { name: 'Sofa' })).toHaveAttribute('title', 'New pieces before reuse: 1 Alloy Frame · 2 Fiber Roll');
  await fireEvent.click(ui.getByRole('button', { name: 'Sofa' }));
  expect(ui.getByText(/New pieces before reuse: 1 Alloy Frame · 2 Fiber Roll/)).toBeVisible();
  await fireEvent.click(ui.getByRole('button', { name: 'Room kits' }));
  const pricedKits = ui.container.querySelectorAll('.catalog.kits button[title]');
  expect(pricedKits.length).toBeGreaterThan(0);
  for (const button of pricedKits)
    expect(button.getAttribute('title')).toMatch(/^New pieces before reuse: /);
});


it('retains the selected pricing when choosing the classic tower', async () => {
  const { default: FloorDesigner } = await import('@/views/gui/FloorDesigner.vue');
  const pinia = createPinia();
  setActivePinia(pinia);
  const buildings = useBuildingStore();
  buildings.worldBuild = { focusId: '' };
  const ui = render(FloorDesigner, { global: { plugins: [pinia] }, props: { placed: false, busy: false, error: '' } });
  await fireEvent.click(ui.getByText('Furniture materials · Basic materials'));
  await fireEvent.click(ui.getByRole('button', { name: /Components/ }));
  await fireEvent.click(ui.getByRole('button', { name: 'Use classic tower' }));
  expect(ui.emitted('classic')).toHaveLength(1);
  expect(buildings.worldBuild?.fabPricing).toBe('components');
});
