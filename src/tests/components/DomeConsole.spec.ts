import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { render, screen, fireEvent, waitFor } from '@testing-library/vue';
import BiologyPanel from '@/views/gui/BiologyPanel.vue';
import { DOME, GLASSHOUSE, newBiosphere, newHabitat } from '@/models/biology/Biosphere';
import { wildPlant } from '@/models/biology/FlowerGenes';
import { addPlant } from '@/models/biology/GrovePlants';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMachineStore } from '@/stores/machineStore';
import { productionItem } from '@/models/machines/Production';

beforeEach(() => {
  setActivePinia(createPinia());
});
function setup() {
  const production = useProductionStore(),
    buildings = useBuildingStore(),
    pack = useInventoryStore();
  buildings.placedBuildings = [
    {
      id: 'iris',
      blueprintId: DOME,
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'ui',
    },
  ];
  const bio = newBiosphere();
  bio.research = 96;
  bio.beds.iris = {
    ...newHabitat('iris'),
    growth: 1,
    forest: 1,
    nutrients: 48,
    health: 1,
    pods: 2,
    garden: { plots: [null, null, null], produce: 0 },
    plants: [],
  };
  production.data.biology = bio;
  const bed = production.data.biology.beds.iris;
  addPlant(bed, wildPlant('iris', 1, 'tree'), { x: 3, z: -3 }, 'sown');
  if (bed.plants) bed.plants[0].growth = 1;
  pack.items = [
    {
      ...productionItem('soil', 3),
      stackId: 'soil',
      position: { type: 'inventory', index: 0 },
      equipped: false,
    },
  ];
  return { production, buildings, bed };
}
it('keeps a selected specimen while switching between focused management views', async () => {
  const { bed } = setup();
  render(BiologyPanel, { props: { id: 'iris' } });
  expect(screen.getByRole('button', { name: 'Grove', pressed: true })).toBeTruthy();
  expect(screen.queryByRole('combobox', { name: 'Choose crop' })).toBeNull();
  await fireEvent.update(screen.getByLabelText('Inspect grove plant'), '1');
  const name = bed.plants?.[0].genes.name ?? '';
  expect(screen.getByText(name)).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Garden' }));
  expect(screen.getByLabelText('Choose crop')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Harvest ×2' })).toBeNull();
  await fireEvent.click(screen.getByRole('button', { name: 'Grove' }));
  expect(screen.getByText(name)).toBeTruthy();
  expect((screen.getByLabelText('Inspect grove plant') as HTMLSelectElement).value).toBe('1');
});
it('uses the existing deposit and harvest actions and guards rapid repeated requests', async () => {
  const { production } = setup();
  render(BiologyPanel, { props: { id: 'iris' } });
  let release: (result: boolean) => void = () => undefined;
  const transfer = vi
    .spyOn(production, 'transfer')
    .mockImplementation(() => new Promise<boolean>((r) => (release = r)));
  const collect = vi.spyOn(production, 'collectCulture').mockResolvedValue(true);
  const feed = screen.getByRole('button', { name: 'Feed 1 soil, 3 held' });
  await fireEvent.click(feed);
  await fireEvent.click(feed);
  expect(transfer).toHaveBeenCalledTimes(1);
  expect(transfer).toHaveBeenCalledWith('iris', 'soil', 1, 'deposit');
  expect(
    (screen.getByRole('button', { name: /Harvest spore/ }) as HTMLButtonElement).disabled
  ).toBe(true);
  release(true);
  await waitFor(() => expect((feed as HTMLButtonElement).disabled).toBe(false));
  await fireEvent.click(screen.getByRole('button', { name: /Harvest spore/ }));
  expect(collect).toHaveBeenCalledWith('iris', 'dome_spore');
});
it('keeps damage and shortages visible while explanations open on focus and dismiss with Escape', async () => {
  const { bed } = setup();
  bed.nutrients = 0;
  bed.rootIntegrity = 0.35;
  render(BiologyPanel, { props: { id: 'iris' } });
  expect(screen.getByRole('status').textContent).toContain('Root damage');
  await fireEvent.click(screen.getByRole('button', { name: 'Network' }));
  const help = screen.getByRole('button', { name: 'Root network help' });
  await fireEvent.focus(help);
  expect(screen.getByRole('tooltip').textContent).toContain('top 3 m');
  expect(help.getAttribute('aria-describedby')).toBe(screen.getByRole('tooltip').id);
  await fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.queryByRole('tooltip')).toBeNull();
  expect(screen.getByRole('progressbar', { name: 'Root integrity' }).getAttribute('value')).toBe(
    '0.35'
  );
});
it('routes the expansion toggle through the saved dome action and retains station pause restrictions', async () => {
  const { production } = setup();
  const contain = vi.spyOn(production, 'containDome').mockResolvedValue(true);
  render(BiologyPanel, { props: { id: 'iris' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Network' }));
  await fireEvent.click(screen.getByRole('checkbox', { name: 'Grow side domes' }));
  expect(contain).toHaveBeenCalledWith('iris', true);
  useMachineStore().disabledBuildingIds.iris = true;
  await fireEvent.click(screen.getByRole('button', { name: 'Grove' }));
  expect((screen.getByRole('button', { name: /Feed 1 soil/ }) as HTMLButtonElement).disabled).toBe(
    true
  );
  expect(screen.getByRole('status').textContent).toContain('Station paused');
});
it('shows glasshouse planting without organic network or spore controls', () => {
  const { buildings } = setup();
  buildings.placedBuildings[0].blueprintId = GLASSHOUSE;
  render(BiologyPanel, { props: { id: 'iris' } });
  expect(screen.getByRole('button', { name: 'Grove', pressed: true })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Network' })).toBeNull();
  expect(screen.queryByRole('button', { name: /Harvest spore/ })).toBeNull();
});
