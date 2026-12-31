import { defineStore } from 'pinia';
import { clampPoint, type MapPoint } from '@/models/navigation/AtlasCoordinates';
import type { RocketFlightState } from '@/models/starship/FlightDynamics';

export const STARSHIP_STORAGE_KEY = 'terraform-personal-starship-v1';
export interface StarshipAnchor extends MapPoint {
  y: number;
}
export interface RefuelPending {
  id: string;
  target: number;
  applied: boolean;
}
interface DurableShip {
  anchor: StarshipAnchor | null;
  arrivalSeen: boolean;
  fuel: number;
  airborne: boolean;
  refuelPending: RefuelPending | null;
}
function saved(): DurableShip {
  const empty: DurableShip = {
    anchor: null,
    arrivalSeen: false,
    fuel: 0.3,
    airborne: false,
    refuelPending: null,
  };
  try {
    const v = JSON.parse(localStorage.getItem(STARSHIP_STORAGE_KEY) ?? '{}');
    if (![1, 2].includes(v?.version)) return empty;
    const p = v.anchor;
    const pending = v.refuelPending;
    return {
      anchor: [p?.x, p?.z, p?.y].every(Number.isFinite) ? { ...clampPoint(p), y: p.y } : null,
      arrivalSeen: v.arrivalSeen === true,
      fuel: v.version === 1 ? 0.3 : Number.isFinite(v.fuel) ? Math.max(0, Math.min(1, v.fuel)) : 0,
      airborne: v.airborne === true,
      refuelPending:
        typeof pending?.id === 'string' &&
        Number.isFinite(pending.target) &&
        pending.target >= 0 &&
        pending.target <= 1
          ? { id: pending.id, target: pending.target, applied: pending.applied === true }
          : null,
    };
  } catch {
    return empty;
  }
}
export const useStarshipStore = defineStore('personal-starship', {
  state: () => ({
    ...saved(),
    cinematic: false,
    cameraAvailable: false,
    title: '',
    detail: '',
    busy: false,
    status: 'Parked',
    error: '',
    selectingLanding: false,
    pendingDestination: null as MapPoint | null,
    flight: null as RocketFlightState | null,
    piloting: false,
    cameraMode: 'Chase' as import('@/services/PioneerFlightCamera').PioneerCameraMode,
    mode: 'manual' as 'manual' | 'autopilot',
    sas: true,
    altitude: 0,
    landed: true,
    watching: false,
    nearby: false,
    landingTarget: null as StarshipAnchor | null,
  }),
  actions: {
    load() {
      Object.assign(this, saved());
    },
    write(
      anchor?: StarshipAnchor | null,
      arrivalSeen?: boolean,
      fuel?: number,
      airborne?: boolean,
      pending?: RefuelPending | null
    ): boolean {
      anchor = anchor === undefined ? this.anchor : anchor;
      arrivalSeen = arrivalSeen ?? this.arrivalSeen;
      fuel = fuel ?? this.fuel;
      airborne = airborne ?? this.airborne;
      pending = pending === undefined ? this.refuelPending : pending;
      try {
        localStorage.setItem(
          STARSHIP_STORAGE_KEY,
          JSON.stringify({
            version: 2,
            anchor,
            arrivalSeen,
            fuel,
            airborne,
            refuelPending: pending,
          })
        );
        return true;
      } catch {
        this.error = 'Ship state could not be saved. Free storage and try again.';
        return false;
      }
    },
    saveAnchor(p: StarshipAnchor): boolean {
      if (![p.x, p.y, p.z].every(Number.isFinite)) {
        this.error = 'Invalid landing position.';
        return false;
      }
      const next = { ...clampPoint(p), y: p.y };
      if (!this.write(next)) return false;
      this.anchor = next;
      return true;
    },
    markArrivalSeen(): boolean {
      if (!this.write(this.anchor, true)) return false;
      this.arrivalSeen = true;
      return true;
    },
    setFuel(fuel: number): boolean {
      if (!Number.isFinite(fuel)) return false;
      const next = Math.max(0, Math.min(1, fuel));
      if (!this.write(this.anchor, this.arrivalSeen, next)) return false;
      this.fuel = next;
      return true;
    },
    burn(amount: number): boolean {
      return (
        amount >= 0 && this.fuel + 1e-8 >= amount && this.setFuel(Math.max(0, this.fuel - amount))
      );
    },
    saveFlight(airborne: boolean): boolean {
      if (!this.write(this.anchor, this.arrivalSeen, this.fuel, airborne)) return false;
      this.airborne = airborne;
      return true;
    },
    saveRefuel(pending: RefuelPending | null, fuel?: number): boolean {
      fuel = fuel ?? this.fuel;
      if (!this.write(this.anchor, this.arrivalSeen, fuel, this.airborne, pending)) return false;
      this.refuelPending = pending;
      this.fuel = fuel;
      return true;
    },
  },
});
