import '@/stores/terrainStore';
import { expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { render, fireEvent } from '@testing-library/vue';
import BuildMenu from '@/views/gui/BuildMenu.vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMaterialStore } from '@/stores/materialStore';
import { useProductionStore } from '@/stores/productionStore';
it('starts a storage-funded construction preview without pre-staging it into the pack', async () => {
  setActivePinia(createPinia());
  const buildings = useBuildingStore(),
    materials = useMaterialStore();
  buildings.isBuildModeActive = true;
  useProductionStore().ready = true;
  vi.spyOn(materials, 'canFund').mockReturnValue(true);
  vi.spyOn(buildings, 'canAffordCost').mockReturnValue(false);
  const stage = vi.spyOn(materials, 'stage').mockResolvedValue(false);
  const select = vi.spyOn(buildings, 'selectBlueprintToBuild').mockImplementation(() => undefined);
  const view = render(BuildMenu);
  await fireEvent.click(view.getByTestId('place-button-replicator_01'));
  expect(select).toHaveBeenCalledWith('replicator_01');
  expect(stage).not.toHaveBeenCalled();
});
