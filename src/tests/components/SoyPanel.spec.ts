import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render, waitFor } from '@testing-library/vue';
import { nextTick } from 'vue';
import { useColonyStore } from '@/stores/colonyStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { newBiosphere } from '@/models/biology/Biosphere';
import { newSoyTray } from '@/models/biology/Soy';
import { wildPlant } from '@/models/biology/FlowerGenes';
import { Soil, SoySeed } from '@/models/inventory/items/Biology';
import SoyPanel from '@/views/gui/SoyPanel.vue';

beforeEach(() => {
  setActivePinia(createPinia());
});
function setup() {
  const production = useProductionStore(),
    pack = useInventoryStore();
  useBuildingStore().placedBuildings = [
    {
      id: 'farm',
      blueprintId: 'hydroponics_01',
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'player',
    },
  ];
  production.ready = true;
  production.data.soy = {};
  pack.setItems(
    [new Soil(), new SoySeed(48)].map((item, index) => ({
      ...item,
      stackId: 'stack-' + index,
      position: { type: 'inventory', index },
    }))
  );
  const view = render(SoyPanel, { props: { id: 'farm' } });
  return { production, pack, view };
}
it('shows a single sow action for available cups and reserves the occupied ones', async () => {
  const { production, view } = setup();
  expect(view.container.querySelectorAll('[data-cup="empty"]')).toHaveLength(14);
  expect(view.getByText('14 of 48 soy seeds')).toBeTruthy();
  expect(view.getByRole('button', { name: 'Load soil & sow 14' })).toBeTruthy();
  production.data.biology = {
    ...newBiosphere(),
    planters: { farm: { 'ring-2': { genes: wildPlant('iris', 1, 'flower'), growth: 1 } } },
  };
  await nextTick();
  expect(view.container.querySelectorAll('[data-cup="specialty"]')).toHaveLength(1);
  const sow = vi.spyOn(production, 'sowSoy').mockImplementation(async (id) => {
    production.data.soy![id] = newSoyTray(13);
    return true;
  });
  await fireEvent.click(view.getByRole('button', { name: 'Load soil & sow 13' }));
  expect(sow).toHaveBeenCalledTimes(1);
  expect(view.container.querySelectorAll('[data-cup="soy"]')).toHaveLength(13);
  expect(view.getByText('0%')).toBeTruthy();
  await fireEvent.click(view.getByText(/Specialty plants/));
  expect(view.getByRole('combobox', { name: 'Small planter' }).textContent).toContain('Soy');
  expect(view.queryByText('Original foliage')).toBeNull();
});
it('applies Auto-sow immediately, preserving the last harvest even if the next save fails', async () => {
  const { production, view } = setup();
  production.data.soy!.farm = {
    ...newSoyTray(14),
    harvests: 1,
    produce: 1,
    biomass: 1,
    lastSeeds: 14,
    lastBiomass: 1,
    lastReplanted: true,
  };
  await nextTick();
  const toggle = view.getByRole('checkbox', { name: 'Auto-sow saved seeds' }) as HTMLInputElement;
  const save = vi
    .spyOn(production, 'setSoyAuto')
    .mockImplementationOnce(async (id, on) => {
      production.data.soy![id].auto = on;
      return true;
    })
    .mockImplementationOnce(async () => {
      production.message = 'Could not save';
      return false;
    });
  await fireEvent.click(toggle);
  expect(save).toHaveBeenCalledWith('farm', false);
  expect(save).toHaveBeenCalledTimes(1);
  expect(toggle.checked).toBe(false);
  expect(view.getByText('Food 0/8')).toBeTruthy();
  useColonyStore().data.gardenReceipts['soy:farm'] = 1;
  await nextTick();
  expect(view.getByRole('status').textContent).toContain('1 to pantry');
  production.data.soy!.farm.harvests = 3;
  useColonyStore().data.gardenReceipts['soy:farm'] = 3;
  await nextTick();
  expect(view.getByRole('status').textContent).toContain('3 to pantry');
  production.data.soy!.farm.packed = 1;
  await nextTick();
  expect(view.getByRole('status').textContent).not.toContain('to pantry');
  expect(view.getByText('Collect 1 biomass')).toBeTruthy();
  expect(production.data.soy!.farm.lastReplanted).toBe(true);
  await fireEvent.click(toggle);
  await waitFor(() => expect(toggle.checked).toBe(false));
  expect(view.getByText('Could not save')).toBeTruthy();
  const collect = vi.spyOn(production, 'collectSoy').mockResolvedValue(true);
  await fireEvent.click(view.getByRole('button', { name: 'Collect 1 biomass' }));
  expect(collect).toHaveBeenCalledWith('farm');
});
it('offers a replacement starter kit after a loss and uses saved seeds without another soil charge', async () => {
  const { production, view, pack } = setup();
  pack.setItems([]);
  await nextTick();
  expect(view.getByRole('button', { name: 'Restore starter kit' })).toBeTruthy();
  production.data.soy!.farm = { ...newSoyTray(), soil: true, savedSeeds: 14 };
  await nextTick();
  expect(view.getByText('Soil loaded')).toBeTruthy();
  expect(view.getByRole('button', { name: 'Sow 14' }).hasAttribute('disabled')).toBe(false);
});

it('shows local food quality, prioritizes clearing waste and keeps residue separate', async () => {
  const { production, view } = setup();
  production.data.soy!.farm = { ...newSoyTray(14), progress: 30, enrichedPots: 14, biomass: 4 };
  production.data.units.farm = { stock: { food: 6, spoiled_food: 2 }, progress: 0, batches: 0 };
  await nextTick();
  expect(view.getByText('Ripe · Buffer full')).toBeTruthy();
  expect(view.getByText('Enriched · +25%')).toBeTruthy();
  expect(view.getByRole('status').textContent).toContain('Food 6/8 · Fresh · 2 spoiled');
  const transfer = vi.spyOn(production, 'transfer').mockResolvedValue(true);
  await fireEvent.click(view.getByRole('button', { name: 'Take spoiled' }));
  expect(transfer).toHaveBeenCalledWith('farm', 'spoiled_food', 1, 'withdraw');
  expect(view.getByRole('button', { name: 'Take 1 food' })).toBeTruthy();
  production.data.units.farm.stock.spoiled_food = 0;
  await nextTick();
  const pack = vi.spyOn(production, 'packSoyFood').mockResolvedValue(true);
  await fireEvent.click(view.getByRole('button', { name: 'Take 1 food' }));
  expect(pack).toHaveBeenCalledWith('farm');
  expect(view.getByRole('button', { name: 'Collect 4 biomass' })).toBeTruthy();
});
