import { computed } from 'vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';

/** Underground survey graphics follow the active hand or the live construction view.
 * Water equipment can request its own intake view without revealing ore. */
export function useSurveyVisibility() {
  const inventory = useInventoryStore();
  const buildings = useBuildingStore();
  const scanner = computed(() => inventory.loadout.hand?.id === 'scanner');
  const building = computed(() => !!buildings.worldBuild);
  const deposits = computed(() => building.value || scanner.value);
  return { scanner, building, deposits };
}
