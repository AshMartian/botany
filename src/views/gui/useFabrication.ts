import { computed } from 'vue';
import { FabricationCatalog } from '@/models/building/FabricationCatalog';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMaterialStore } from '@/stores/materialStore';
import { useColonyStore } from '@/stores/colonyStore';

import type { Furnishing } from '@/models/building/InteriorLayout';

export interface BookPage {
  furnishing?: Furnishing;
  item?: string;
  need?: number;
  recipe?: string;
  batches?: number;
  station?: string;
}
export function useFabrication() {
  const buildings = useBuildingStore(),
    materials = useMaterialStore(),
    colony = useColonyStore();
  const catalog = computed(
    () =>
      new FabricationCatalog({
        designs: buildings.availableBlueprints.map((bp) => buildings.configuredBlueprint(bp)),
        recipes: [...new Map(
          [...CraftingRegistry.getAllRecipes(), ...buildings.availableRecipes]
            .filter((recipe) => !recipe.retired)
            .map((recipe) => [recipe.id, recipe])
        ).values()],
      })
  );
  const stock = computed(() => materials.accessSnapshot());
  function plan(cost: Record<string, number>) {
    return catalog.value.plan(
      cost,
      stock.value.available,
      {},
      (r) =>
        (!r.level || colony.level >= r.level) &&
        (!r.requiresBuildingId || buildings.hasPlacedBuilding(r.requiresBuildingId))
    );
  }
  return { catalog, stock, plan };
}
