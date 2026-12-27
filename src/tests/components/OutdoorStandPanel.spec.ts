import '@/stores/terrainStore';
import { expect, it, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/vue';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import MachineMenu from '@/views/gui/MachineMenu.vue';
import { useMachineStore } from '@/stores/machineStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { pioneerSeed, wildPlant } from '@/models/biology/FlowerGenes';
import { newBiosphere } from '@/models/biology/Biosphere';
import { book } from '@/models/biology/Botany';
import { MATURE_LITRES, SEEDER } from '@/models/machines/Irrigation';
import OutdoorStandPanel from '@/views/gui/OutdoorStandPanel.vue';

function setup() {
  setActivePinia(createPinia());
  const pack = useInventoryStore(),
    production = useProductionStore(),
    buildings = useBuildingStore();
  const spores = pioneerSeed('mycelium'),
    tree = wildPlant('iris', 1, 'tree');
  const seeds = [spores, tree, pioneerSeed('moss')].map((flower, index) => ({
    id: 'flower_seed',
    stackId: 'seed-' + index,
    name: flower.name,
    flower,
    iconPath: '',
    stackable: false,
    maxStackSize: 1,
    quantity: 1,
    position: { type: 'inventory' as const, index },
  }));
  pack.setItems([
    ...seeds,
    {
      id: 'water',
      stackId: 'w',
      name: 'Water',
      iconPath: '',
      quantity: 2,
      stackable: true,
      maxStackSize: 10,
      position: { type: 'inventory', index: 3 },
    },
  ]);
  production.data.biology = {
    ...newBiosphere(),
    research: 18,
    stands: { s: { plants: [], water: 0, serial: 0, spray: 0, status: 'Ready' } },
  };
  buildings.placedBuildings.push({
    id: 's',
    blueprintId: SEEDER,
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'player',
  });
  const view = render(OutdoorStandPanel, { props: { id: 's', powered: true } });
  return {
    view,
    pack,
    production,
    tree,
    bio: production.data.biology,
    button: (name: RegExp) => view.getByRole('button', { name }) as HTMLButtonElement,
  };
}

it('checks research, power, level and field conditions before spending the selected packet', async () => {
  const { production, view, button, bio, pack } = setup();
  const spray = vi.spyOn(production, 'spraySeeds').mockResolvedValue(true);
  const plant = button(/Spray spores/);
  expect(plant.disabled).toBe(false);
  bio.research = 17;
  await nextTick();
  expect(plant.disabled).toBe(true);
  bio.research = 18;
  await view.rerender({ powered: false });
  expect(plant.disabled).toBe(true);
  await view.rerender({ powered: true });
  const select = view.getByLabelText('Seed packet');
  await fireEvent.update(select, 'seed-2');
  expect(view.getByText(/Spray mycelium spores here first/)).toBeTruthy();
  expect(view.getByText('Moisture')).toBeTruthy();
  expect(plant.disabled).toBe(true);
  await fireEvent.update(select, 'seed-1');
  expect(view.getByText(/Bio level 7/)).toBeTruthy();
  expect(plant.disabled).toBe(true);
  book(bio).xp = 480;
  await nextTick();
  expect(view.getByText(/Low pressure/)).toBeTruthy();
  expect(plant.disabled).toBe(true);
  await fireEvent.update(select, 'seed-0');
  await fireEvent.click(plant);
  expect(spray).toHaveBeenCalledWith('s', 'seed-0');
  pack.setItems(pack.items.filter((p) => p.id !== 'water'));
  await nextTick();
  expect(plant.disabled).toBe(true);
});

it('sends commands to the inspected plant and confirms before removing it', async () => {
  const { production, bio, tree, button, view } = setup();
  const stand = bio.stands?.s;
  if (!stand) throw Error('Missing stand');
  stand.plants = [{ id: 6, genes: tree, x: 2, z: 2, age: 83, growth: 1, health: 0.85, fruit: 1 }];
  const fill = vi.spyOn(production, 'waterStand').mockResolvedValue(true);
  const harvest = vi.spyOn(production, 'harvestStand').mockResolvedValue(true);
  const pick = vi.spyOn(production, 'pickOutdoorFruit').mockResolvedValue(true);
  const remove = vi.spyOn(production, 'clearStand').mockResolvedValue(true);
  await nextTick();
  expect(view.getByText(/Health 85%/)).toBeTruthy();
  await fireEvent.click(button(/Water plants/));
  expect(fill).toHaveBeenCalledWith('s');
  await fireEvent.click(button(/Harvest seeds/));
  expect(harvest).toHaveBeenCalledWith('s', 6);
  await fireEvent.click(button(/Pick fruit/));
  expect(pick).toHaveBeenCalledWith('s', 6);
  stand.plants[0].health = 0;
  await nextTick();
  expect(button(/Harvest seeds/).disabled).toBe(true);
  expect(button(/Pick fruit/).disabled).toBe(true);
  await fireEvent.click(button(/Remove/));
  expect(remove).not.toHaveBeenCalled();
  await fireEvent.click(button(/Confirm removal/));
  expect(remove).toHaveBeenCalledWith('s', 6);
});

it('allows a new seed with a full tank but prevents another refill', async () => {
  const { bio, button } = setup();
  const stand = bio.stands?.s;
  if (!stand) throw Error('Missing stand');
  expect(button(/Water plants/).disabled).toBe(false);
  stand.water = 12;
  await nextTick();
  expect(button(/Water plants/).disabled).toBe(true);
  expect(button(/Spray spores/).disabled).toBe(false);
});

it('keeps the bed priming gauge alongside the outdoor plot in the machine console', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  useBuildingStore().placedBuildings.push({
    id: 'field',
    blueprintId: SEEDER,
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'player',
    irrigatedLitres: MATURE_LITRES,
  });
  const production = useProductionStore();
  production.ready = true;
  production.data.biology = { ...newBiosphere(), research: 18 };
  useMachineStore().openMachine('field', SEEDER);
  const view = render(MachineMenu, { global: { plugins: [pinia] } });
  await nextTick();
  expect(view.getByTestId('outdoor-stand').textContent).toContain('Enable the seeder');
  const gauge = view.getByRole('progressbar', { name: 'Bed priming' }) as HTMLProgressElement;
  expect(gauge.value).toBe(MATURE_LITRES);
  expect(gauge.max).toBe(MATURE_LITRES);
  expect(view.getByTestId('irrigation').textContent).toContain('100% primed');
});
