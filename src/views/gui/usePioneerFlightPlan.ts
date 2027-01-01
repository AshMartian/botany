import { computed, onBeforeUnmount, ref, shallowRef, type Ref } from 'vue';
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
import type { LandingPreview } from '@/services/PersonalStarship';
import { flightRouteBlocker } from '@/models/starship/FlightRouteFeedback';
import { GLOBE_RADIUS } from '@/models/navigation/AtlasViewScale';

type RoutePreview = Pick<LandingPreview, 'routePlan' | 'routeEnvironment' | 'routeGeographicAnchor'>;

/** Planning updates on a bounded clock, independent of render/input frame frequency. */
export function usePioneerFlightPlan(draft?: Readonly<Ref<RoutePreview | null>>) {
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
  // Browsing the atlas starts a survey, not a change of instrument. Only
  // deliberate player input can switch previews. Guidance always wins.
  const waypointSelected = ref(false);
  const rejectedWaypoint = computed(() => {
    const plan = ship.routePlan;
    return ship.mode === 'manual' && plan && !plan.feasible &&
      ship.error === flightRouteBlocker(plan.abortReason)
      ? plan.requestedWaypoint
      : null;
  });
  const engaging = ref(false);
  const activeRoute = computed(() =>
    ship.mode === 'autopilot' && !ship.maneuver && !ship.landingPhase
      ? ship.activeRoutePlan
      : null
  );
  const forecast = computed(() => {
    if (ship.landingPhase) return 'landing';
    if (activeRoute.value) return 'active-route';
    if (ship.maneuver) return 'maneuver';
    // A new command owns the instrument while planning. Redirects keep
    // showing the actual guidance above until the replacement is accepted.
    if (ship.routeCommandPending) return 'pending-route';
    if (ship.mode === 'autopilot') return 'maneuver';
    return waypointSelected.value ? 'waypoint' : 'maneuver';
  });
  function selectDestination() {
    waypointSelected.value = ship.mode === 'manual' && !engaging.value;
  }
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
    const selectedPlan = forecast.value === 'maneuver' ? plan.value : null;
    const plannedSeconds = Math.max(FLIGHT_PREDICTION.defaultSeconds, predicted.elapsed);
    const planned = selectedPlan?.feasible
      ? predictFlight(value.state, e, {
          seconds: plannedSeconds,
          step: 1,
          sampleEvery: Math.max(1, plannedSeconds / 256),
          maneuver: selectedPlan,
        })
      : null;
    const active = forecast.value === 'active-route';
    const preview = forecast.value === 'waypoint' ? draft?.value : null;
    const route = active ? activeRoute.value : preview?.routePlan;
    const routeEnvironment = active ? ship.activeRouteEnvironment : preview?.routeEnvironment;
    const routeAnchor = active ? ship.activeRouteGeographicAnchor : preview?.routeGeographicAnchor;
    const routePoints =
      route?.feasible && routeEnvironment && routeAnchor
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
    waypointSelected.value = false;
    selected.value = kind;
  };
  return {
    selected,
    snapshot,
    telemetry,
    plan,
    prediction,
    trajectory,
    refresh,
    engaging,
    activeRoute,
    rejectedWaypoint,
    forecast,
    selectDestination,
    selectManeuver,
  };
}
