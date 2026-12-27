import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { usePlayerStore } from '@/stores/playerStore';
import { useProductionStore } from '@/stores/productionStore';
import { oreGeographicPoint, oreToEngine } from '@/models/terrain/OreCoordinates';
import type { OreDeposit } from '@/models/terrain/UndergroundOre';
import type { VolumePoint } from '@/models/terrain/VolumeTypes';
import { knownOreRows } from '@/models/machines/OreSurveyPresentation';
import { useNavigationStore } from '@/stores/navigationStore';
export function orePlayerPosition(): VolumePoint | null {
  const player = usePlayerStore();
  const foot = globalThis.scene?.getMeshByName('playerFoot_' + player.selfPlayerId);
  return foot?.position ?? player.selfPlayer?.move.syncData.position ?? null;
}
export function useKnownOre(origin: () => VolumePoint | null = orePlayerPosition) {
  const production = useProductionStore(),
    revision = ref(0);
  let timer: ReturnType<typeof setInterval> | undefined;
  onMounted(() => {
    timer = setInterval(() => revision.value++, 500);
  });
  onBeforeUnmount(() => {
    if (timer) clearInterval(timer);
  });
  return computed(() => {
    revision.value;
    return knownOreRows(production.data.ore, origin(), oreToEngine);
  });
}
export function markOreSurface(deposit: OreDeposit) {
  const point = oreGeographicPoint(deposit);
  useNavigationStore().setWaypoint({ x: point.x, z: point.z });
}
