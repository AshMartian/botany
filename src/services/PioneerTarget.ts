import { useStarshipStore } from '@/stores/starshipStore';
import type { WorldTargetGlance } from '@/stores/machineGlanceStore';

export const PIONEER_TARGET_ID = 'personal-starship';

/** A personal vehicle uses the common world card without pretending to be a factory. */
export function pioneerTargetGlance(): WorldTargetGlance {
  const ship = useStarshipStore();
  return {
    id: PIONEER_TARGET_ID,
    name: 'Pioneer shuttle',
    reading: {
      state: ship.error ? 'blocked' : ship.busy ? 'running' : 'ready',
      label: `Propellant ${Math.floor(ship.fuel * 100)}%`,
      detail: ship.status === 'Parked' ? 'Walk through the hatch to board.' : ship.status,
      progress: ship.fuel,
    },
    hint: ship.error || undefined,
  };
}
