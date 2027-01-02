import { useStarshipStore } from '@/stores/starshipStore';
import type { WorldTargetGlance } from '@/stores/machineGlanceStore';
import { isPropellantFull } from '@/models/starship/ShipState';

export const PIONEER_TARGET_ID = 'personal-starship';

/** A personal vehicle uses the common world card without pretending to be a factory. */
export function pioneerTargetGlance(): WorldTargetGlance {
  const ship = useStarshipStore();
  const full = isPropellantFull(ship.fuel);
  return {
    id: PIONEER_TARGET_ID,
    name: 'Pioneer shuttle',
    reading: {
      state: ship.error ? 'blocked' : ship.busy || ship.autonomousFlight ? 'running' : 'ready',
      label: `Propellant ${full ? 100 : Math.min(99.9, Math.round(ship.fuel * 1000) / 10)}%`,
      detail: ship.status === 'Parked' ? 'Walk through the hatch to board.' : ship.status,
      progress: full ? 1 : ship.fuel,
    },
    hint: ship.error || undefined,
  };
}
