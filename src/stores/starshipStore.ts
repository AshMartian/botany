import { defineStore } from 'pinia';
import { clampPoint, type MapPoint } from '@/models/navigation/AtlasCoordinates';
import type { FlightEnvironment } from '@/models/starship/PlanetFlight';
import type { RocketFlightState } from '@/models/starship/FlightDynamics';

import { gameSaves, inventorySchema } from '@/services/GameSaves';
import { savedRecord, publishRecord } from '@/services/GameRecords';
import {
  STARSHIP_STORAGE_KEY,
  newShip,
  type DurableShip,
  type StarshipAnchor,
} from '@/models/starship/ShipState';
export {
  STARSHIP_STORAGE_KEY,
  type StarshipAnchor,
  type RefuelPending,
} from '@/models/starship/ShipState';

function saved() {
  return savedRecord<DurableShip>(STARSHIP_STORAGE_KEY) ?? newShip();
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
    flightElapsedSeconds: 0,
    flightEnvironment: null as FlightEnvironment | null,
    flightGeographicAnchor: null as MapPoint | null,
    maneuver: null as 'launch' | 'circularize' | 'deorbit' | null,
    maneuverPhase: '',
    piloting: false,
    autonomousFlight: false,
    boarding: false,
    disembarking: false,
    cameraMode: 'Chase' as import('@/services/PioneerFlightCamera').PioneerCameraMode,
    mode: 'manual' as 'manual' | 'autopilot',
    sas: true,
    altitude: 0,
    landed: true,
    watching: false,
    nearby: false,
    routeCommandPending: null as MapPoint | null,
    commandedLandingTarget: null as StarshipAnchor | null,
    landingTarget: null as StarshipAnchor | null,
    landingTargetKind: null as 'terrain' | 'pad' | null,
    landingTargetSlope: null as number | null,
    landingTargetStatus: '',
    activeRouteEnvironment: null as FlightEnvironment | null,
    activeRouteGeographicAnchor: null as MapPoint | null,
    landingCheckpointPending: false,
    activeRoutePlan: null as import('@/models/starship/FlightRoutes').FlightRoutePlan | null,
    routeElapsedSeconds: 0,
    routeGeographicAnchor: null as MapPoint | null,
    routeEnvironment: null as FlightEnvironment | null,
    routePlan: null as import('@/models/starship/FlightRoutes').FlightRoutePlan | null,
    landingPhase: '' as '' | 'braking' | 'loading' | 'descent',
    contactSpeed: null as number | null,
    landingOutcome: null as 'controlled' | 'impact' | null,
  }),
  getters: {
    autopilotRequested: (state) => state.mode === 'autopilot' || !!state.routeCommandPending,
  },
  actions: {
    // The revision is a one-use fence for debits and refunds. Another tab,
    // even one which parked at the same anchor, invalidates the old quote.
    async write(
      edit: (ship: DurableShip) => boolean | void,
      current: () => boolean = () => true,
      failed: () => string = () => 'Ship state could not be saved. Free storage and try again.',
      recovery?: { x: number; z: number }
    ) {
      const client = gameSaves();
      const revision = this.revision;
      const position = recovery && { position: { ...recovery }, timestamp: Date.now() };
      try {
        const saved = await client.withRoomCommand((owner) =>
          client.database(inventorySchema, owner).transaction(async (tx) => {
            const ship =
              (await tx.readJSON<DurableShip>(STARSHIP_STORAGE_KEY, 'starship')) ?? newShip();
            if (!current() || ship.revision !== revision || edit(ship) === false) return;
            ship.revision = crypto.randomUUID();
            await tx.saveJSON(STARSHIP_STORAGE_KEY, ship, 'starship');
            if (position) await tx.saveJSON('playerGlobalPosition', position, 'position');
            return ship;
          })
        );
        if (client !== gameSaves()) return false;
        if (saved) {
          publishRecord(STARSHIP_STORAGE_KEY, saved, client);
          if (position) publishRecord('playerGlobalPosition', position, client);
        }
        if (!current()) return false;
        if (!saved) {
          this.error = 'Ship state changed. Reload to resume from the latest landing.';
          return false;
        }
        Object.assign(this, saved);
        return true;
      } catch {
        if (client === gameSaves() && current())
          this.error = client.unavailable
            ? 'Flight save unconfirmed. Reload before continuing.'
            : failed();
        return false;
      }
    },
    async saveAnchor(
      p: StarshipAnchor,
      current: () => boolean = () => true,
      pose?: DurableShip['landingPose']
    ) {
      if (![p.x, p.y, p.z].every(Number.isFinite)) {
        this.error = 'Invalid landing position.';
        return false;
      }
      const anchor = { ...clampPoint(p), y: p.y };
      return this.write((ship) => {
        ship.anchor = anchor;
        ship.airborne = false;
        ship.flightSnapshot = null;
        ship.crewAboard = false;
        if (pose !== undefined) ship.landingPose = pose;
      }, current);
    },
    markArrivalSeen(current: () => boolean = () => true) {
      return this.write((ship) => {
        ship.arrivalSeen = true;
        ship.replacementPending = false;
      }, current);
    },
    burn(amount: number, current: () => boolean = () => true) {
      return this.write((ship) => {
        if (
          ship.refuelPending ||
          !Number.isFinite(amount) ||
          amount < 0 ||
          amount > ship.fuel + 1e-8
        )
          return false;
        ship.fuel = Math.max(0, ship.fuel - amount);
        if (ship.flightSnapshot) ship.flightSnapshot.state.fuel = ship.fuel;
      }, current);
    },
  },
});
