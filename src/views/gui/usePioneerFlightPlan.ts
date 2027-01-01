import { computed, onBeforeUnmount, ref, shallowRef } from 'vue';
import { useStarshipStore } from '@/stores/starshipStore';
import {
  flightTelemetry,
  maneuverPlan,
  predictFlight,
  type ManeuverKind,
} from '@/models/starship/FlightPlanning';
import {
  localPositionToPlanet,
  planetVectorToGlobe,
  scale,
  type FlightEnvironment,
} from '@/models/starship/PlanetFlight';
import type { RocketFlightState, FlightVector } from '@/models/starship/FlightDynamics';
import { FLIGHT_PREDICTION } from '@/models/starship/PlanetFlightConfig';
import type { FlightMapTrajectory } from '@/models/navigation/FlightTrajectoryLayer';
import { GLOBE_RADIUS } from '@/models/navigation/AtlasViewScale';

/** Planning updates on a bounded clock, independent of render/input frame frequency. */
export function usePioneerFlightPlan() {
  const ship = useStarshipStore();
  const preview = ref<'launch' | 'circularize' | 'deorbit'>('launch');
  // A selection made while a checkpoint is pending must not relabel the
  // retained command when guidance starts. Active guidance owns its forecast.
  const selected = computed({
    get: () => ship.maneuver ?? preview.value,
    set: (kind: 'launch' | 'circularize' | 'deorbit') => {
      preview.value = kind;
    },
  });
  const snapshot = shallowRef<{
    state: RocketFlightState;
    environment: FlightEnvironment;
    anchor: { x: number; z: number };
  } | null>(null);
  function refresh() {
    const s = ship.flight,
      environment = ship.flightEnvironment,
      anchor = ship.flightGeographicAnchor;
    snapshot.value =
      s && environment && anchor
        ? {
            state: {
              ...s,
              position: { ...s.position },
              velocity: { ...s.velocity },
              angularVelocity: s.angularVelocity && { ...s.angularVelocity },
            },
            environment: { ...environment, burnLimit: undefined },
            anchor: { ...anchor },
          }
        : null;
  }
  refresh();
  if (ship.maneuver) selected.value = ship.maneuver;
  else if (telemetryAltitudeAboveAtmosphere()) selected.value = 'circularize';
  function telemetryAltitudeAboveAtmosphere() {
    const value = snapshot.value;
    return (
      !!value &&
      flightTelemetry(value.state, value.environment).altitude >=
        value.environment.planet.atmosphere.top
    );
  }
  const timer = setInterval(refresh, FLIGHT_PREDICTION.displayRefreshMs);
  onBeforeUnmount(() => clearInterval(timer));
  const telemetry = computed(() => {
    const value = snapshot.value;
    return value ? flightTelemetry(value.state, value.environment) : null;
  });
  const plan = computed(() => {
    const value = snapshot.value;
    return value
      ? maneuverPlan(
          value.state,
          value.environment,
          (selected.value === 'launch' ? 'orbit' : selected.value) as ManeuverKind
        )
      : null;
  });
  const prediction = computed(() => {
    const value = snapshot.value;
    if (!value) return null;
    const period = telemetry.value?.vacuum.periodSeconds;
    const seconds = Math.min(
      FLIGHT_PREDICTION.displayMaxSeconds,
      Math.max(FLIGHT_PREDICTION.defaultSeconds, period ?? FLIGHT_PREDICTION.defaultSeconds)
    );
    return predictFlight(value.state, value.environment, {
      seconds,
      step: 1,
      sampleEvery: seconds / 256,
    });
  });
  const trajectory = computed<FlightMapTrajectory | null>(() => {
    const value = snapshot.value,
      predicted = prediction.value;
    if (!value || !predicted) return null;
    const { environment: e, anchor } = value;
    const world = (local: FlightVector) =>
      scale(
        planetVectorToGlobe(localPositionToPlanet(local, e), anchor, e.planet),
        GLOBE_RADIUS / e.planet.radius
      );
    const apsis = (vector?: FlightVector | null) =>
      vector
        ? scale(planetVectorToGlobe(vector, anchor, e.planet), GLOBE_RADIUS / e.planet.radius)
        : null;
    const orbit = telemetry.value?.vacuum;
    if (!orbit) return null;
    const selectedPlan = ship.landingPhase ? null : plan.value;
    const plannedSeconds = Math.max(FLIGHT_PREDICTION.defaultSeconds, predicted.elapsed);
    const planned = selectedPlan?.feasible
      ? predictFlight(value.state, e, {
          seconds: plannedSeconds,
          step: 1,
          sampleEvery: Math.max(1, plannedSeconds / 256),
          maneuver: selectedPlan,
        })
      : null;
    const route = ship.activeRoutePlan ?? ship.routePlan,
      routeEnvironment = ship.activeRoutePlan ? ship.activeRouteEnvironment : ship.routeEnvironment,
      routeAnchor = ship.activeRoutePlan
        ? ship.activeRouteGeographicAnchor
        : ship.routeGeographicAnchor;
    const routePoints =
      route?.feasible && routeEnvironment && routeAnchor && !ship.maneuver
        ? route.prediction
            .filter(
              (_, index) =>
                index % Math.max(1, Math.ceil(route.prediction.length / 500)) === 0 ||
                index === route.prediction.length - 1
            )
            .map((p) =>
              scale(
                planetVectorToGlobe(
                  localPositionToPlanet(p.position, routeEnvironment),
                  routeAnchor,
                  routeEnvironment.planet
                ),
                GLOBE_RADIUS / routeEnvironment.planet.radius
              )
            )
        : null;
    return {
      points: predicted.points.map((p) => world(p.position)),
      planned: routePoints ?? planned?.points.map((p) => world(p.position)),
      ship: world(value.state.position),
      apoapsis: apsis(orbit.apoapsisPosition),
      periapsis: orbit.periapsisAltitude >= 0 ? apsis(orbit.periapsisPosition) : null,
      impact: predicted.impact ? world(predicted.impact.position) : null,
    };
  });
  const selectManeuver = (kind: 'launch' | 'circularize' | 'deorbit') => {
    selected.value = kind;
  };
  return { selected, snapshot, telemetry, plan, prediction, trajectory, refresh, selectManeuver };
}
