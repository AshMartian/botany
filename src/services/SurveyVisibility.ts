import { computed } from 'vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useDroneLayersStore } from '@/stores/droneLayersStore';
import { useInventoryStore } from '@/stores/inventoryStore';

/** Underground survey graphics follow the active hand or the live construction view.
 * Water equipment can request its own intake view without revealing ore. */
export function useSurveyVisibility() {
  const layers = useDroneLayersStore();
  const inventory = useInventoryStore();
  const buildings = useBuildingStore();
  const scanner = computed(() => inventory.loadout.hand?.id === 'scanner');
  const building = computed(() => !!buildings.worldBuild);
  // The scanner can stay equipped under the drone. Respect display choices
  // there and restore field visibility immediately when the pilot returns.
  const waterEnabled = computed(() => !building.value || layers.water);
  const deposits = computed(() => (building.value ? layers.deposits : scanner.value));
  return { scanner, building, waterEnabled, deposits };
}
