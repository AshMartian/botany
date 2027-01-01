import '@/stores/terrainStore';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { computed, defineComponent, h, ref, shallowRef } from 'vue';
import FlightPlan from '@/views/gui/FlightPlan.vue';
import { useStarshipStore } from '@/stores/starshipStore';
import { maneuverPlan, flightTelemetry } from '@/models/starship/FlightPlanning';
import { FLIGHT_ROUTE, type FlightRoutePlan } from '@/models/starship/FlightRoutes';
import { COMPRESSED_MARS, PIONEER_VEHICLE } from '@/models/starship/PlanetFlightConfig';
import { usePioneerFlightPlan } from '@/views/gui/usePioneerFlightPlan';
const service = vi.hoisted(() => ({ executeManeuver: vi.fn(), setAutopilot: vi.fn() }));
vi.mock('@/services/PersonalStarship', () => ({ getPersonalStarship: () => service }));
beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
});
afterEach(cleanup);

function fixture(fuel = 1) {
  const state = {
    position: { x: 0, y: 7500, z: 0 },
    velocity: { x: 200, y: 0, z: 0 },
    fuel,
    throttle: 0,
    pitch: 0,
    yaw: 0,
    roll: 0,
  };
  const environment = { planet: COMPRESSED_MARS, vehicle: PIONEER_VEHICLE };
  const preview = ref<'launch' | 'circularize' | 'deorbit'>('circularize');
  const selected = computed({
    get: () => preview.value,
    set: (kind: 'launch' | 'circularize' | 'deorbit') => {
      preview.value = kind;
    },
  });
  const flightPlan = {
    selected,
    selectManeuver: (kind: 'launch' | 'circularize' | 'deorbit') => {
      selected.value = kind;
    },
    snapshot: shallowRef({ state, environment, anchor: { x: 0, z: 4608 } }),
    telemetry: computed(() => flightTelemetry(state, environment)),
    plan: computed(() =>
      maneuverPlan(state, environment, selected.value === 'launch' ? 'orbit' : selected.value)
    ),
    prediction: computed(() => null),
    trajectory: computed(() => null),
    refresh: vi.fn(),
  } as ReturnType<typeof usePioneerFlightPlan>;
  Object.assign(useStarshipStore(), { piloting: true, fuel });
  return { flightPlan, ...render(FlightPlan, { props: { flightPlan } }) };
}

it('selects a plan without engine side effects, then issues exactly the named maneuver', async () => {
  const view = fixture();
  await fireEvent.click(view.getByRole('combobox', { name: 'Maneuver' }));
  await fireEvent.click(view.getByRole('option', { name: 'Deorbit into atmosphere' }));
  expect(view.flightPlan.selected.value).toBe('deorbit');
  expect(service.executeManeuver).not.toHaveBeenCalled();
  await fireEvent.click(view.getByRole('button', { name: 'Begin deorbit' }));
  expect(view.flightPlan.refresh).toHaveBeenCalledOnce();
  expect(service.executeManeuver).toHaveBeenCalledExactlyOnceWith('deorbit');
});

it('keeps the reserve shortage visible, blocks an unfunded burn, and exposes manual takeover', async () => {
  const view = fixture(0.01);
  expect(view.getByRole('button', { name: 'Circularize orbit' })).toBeDisabled();
  expect(view.getByRole('status')).toHaveTextContent('including reserve');
  expect(view.getByText('Landing reserve')).toBeVisible();
  useStarshipStore().mode = 'autopilot';
  await fireEvent.click(await view.findByRole('button', { name: 'Take manual control' }));
  expect(service.setAutopilot).toHaveBeenCalledExactlyOnceWith(false);
  expect(service.executeManeuver).not.toHaveBeenCalled();
});

it('delivers a funded maneuver during a flight checkpoint so the service can retain the command', async () => {
  const view = fixture();
  useStarshipStore().busy = true;
  const command = await view.findByRole('button', { name: 'Circularize orbit' });
  expect(command).toBeEnabled();
  await fireEvent.click(command);
  expect(service.executeManeuver).toHaveBeenCalledExactlyOnceWith('circularize');
});

it('keeps a queued maneuver cancellable with the same action while its checkpoint completes', async () => {
  let release!: (result: boolean) => void;
  service.executeManeuver.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
  const view = fixture();
  await fireEvent.click(view.getByRole('button', { name: 'Circularize orbit' }));
  expect(view.getByRole('combobox')).toBeDisabled();
  await fireEvent.click(view.getByRole('button', { name: 'Cancel maneuver' }));
  expect(service.setAutopilot).toHaveBeenCalledExactlyOnceWith(false);
  expect(service.executeManeuver).toHaveBeenCalledExactlyOnceWith('circularize');
  release(false);
  await waitFor(() =>
    expect(view.getByRole('button', { name: 'Circularize orbit' })).toBeEnabled()
  );
});

it('shows the retained maneuver when guidance starts after the player changes the preview', () => {
  const view = fixture();
  const value = view.flightPlan.snapshot.value;
  if (!value) throw new Error('Missing flight fixture');
  view.unmount();
  const ship = useStarshipStore();
  Object.assign(ship, {
    flight: value.state,
    flightEnvironment: value.environment,
    flightGeographicAnchor: value.anchor,
  });
  let flightPlan!: ReturnType<typeof usePioneerFlightPlan>;
  render(
    defineComponent({
      setup() {
        flightPlan = usePioneerFlightPlan();
        return () => h('div');
      },
    })
  );
  flightPlan.selectManeuver('deorbit');
  expect(flightPlan.selected.value).toBe('deorbit');
  ship.maneuver = 'circularize';
  ship.mode = 'autopilot';
  expect(flightPlan.selected.value).toBe('circularize');
  expect(flightPlan.plan.value?.kind).toBe('circularize');
});

it('shows the active landing without orbital burn fields or a hypothetical amber launch path', async () => {
  const view = fixture(1),
    ship = useStarshipStore();
  Object.assign(ship, {
    landingPhase: 'braking',
    mode: 'autopilot',
    maneuverPhase: 'Retrograde braking',
  });
  await view.findByText('Autoland');
  expect(view.queryByRole('combobox')).toBeNull();
  expect(view.getByText('Fuel remaining')).toBeVisible();
  expect(view.queryByText('After burn')).toBeNull();
  expect(view.queryByText('Full-thrust time')).toBeNull();
  expect(view.queryByText('Burn Δv')).toBeNull();
  expect(view.getByText('Retrograde braking')).toBeVisible();
  cleanup();
  const state = {
    position: { x: 0, y: 1, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    pitch: 0,
    yaw: 0,
    roll: 0,
    fuel: 1,
    throttle: 0,
  };
  Object.assign(ship, {
    flight: state,
    flightEnvironment: { planet: COMPRESSED_MARS, vehicle: PIONEER_VEHICLE },
    flightGeographicAnchor: { x: 0, z: 4608 },
  });
  const holder: { plan?: ReturnType<typeof usePioneerFlightPlan> } = {};
  render(
    defineComponent({
      setup() {
        holder.plan = usePioneerFlightPlan();
        return () => h('div');
      },
    })
  );
  expect(holder.plan?.plan.value?.feasible).toBe(true);
  expect(holder.plan?.trajectory.value?.planned).toBeUndefined();
});

function routeFixture(): FlightRoutePlan {
  return {
    requestedWaypoint: { x: 500, z: 4608 },
    landingTarget: { x: 0, y: 30000, z: 0 },
    planeNormal: { x: 1, y: 0, z: 0 },
    departureRadius: 37200,
    cruiseHeight: 7000,
    orbital: true,
    options: { ...FLIGHT_ROUTE },
    feasible: true,
    abortReason: null,
    prediction: [],
    burns: [
      { phase: 'deorbit', startSeconds: 400, endSeconds: 415, fuelRequired: 0.015 },
      { phase: 'brake', startSeconds: 490, endSeconds: 510, fuelRequired: 0.12 },
    ],
    travelSeconds: 540,
    firstBurnSeconds: 400,
    deorbitSeconds: 400,
    fuelRequired: 0.235,
    landingReserve: 0.125,
    fuelAfter: 0.15,
    entry: null,
    orbitSeconds: 0,
    captureSeconds: 490,
    model: 'finite-thrust-great-circle',
  };
}
it('shows the commanded route budget and elapsed ETA independently from the map preview or maneuver selection', async () => {
  const view = fixture(),
    ship = useStarshipStore(),
    route = routeFixture();
  Object.assign(ship, {
    mode: 'autopilot',
    activeRoutePlan: route,
    routeElapsedSeconds: 120,
    maneuverPhase: 'Coast',
    routePlan: { ...route, fuelRequired: 0.9, travelSeconds: 999 },
  });
  await view.findByRole('heading', { name: 'Waypoint flight' });
  expect(view.queryByRole('combobox', { name: 'Maneuver' })).toBeNull();
  expect(view.getByText('Flight estimate').nextElementSibling).toHaveTextContent('23.5%');
  expect(view.getByText('Landing reserve').nextElementSibling).toHaveTextContent('12.5%');
  expect(view.getByRole('status')).toHaveTextContent('Coast · 7 m 0 s to approach');
  expect(view.queryByText('Full-thrust time')).toBeNull();
  expect(view.queryByText('Burn Δv')).toBeNull();
  await fireEvent.click(view.getByText('Flight data and estimate limits'));
  expect(view.getByText('After approach').nextElementSibling).toHaveTextContent('15.0%');
  expect(view.getByRole('list', { name: 'Next planned burns' })).toHaveTextContent(
    'deorbit · 4 m 40 s from now · 1.5%'
  );
  ship.routeElapsedSeconds = 150;
  await waitFor(() => expect(view.getByRole('status')).toHaveTextContent('6 m 30 s to approach'));
  expect(service.executeManeuver).not.toHaveBeenCalled();
  await fireEvent.click(view.getByRole('button', { name: 'Take manual control' }));
  expect(service.setAutopilot).toHaveBeenCalledExactlyOnceWith(false);
});
it('retains the reserve warning and direct recovery action during waypoint flight', async () => {
  const view = fixture(0.1),
    ship = useStarshipStore();
  Object.assign(ship, {
    mode: 'autopilot',
    activeRoutePlan: routeFixture(),
    routeElapsedSeconds: 500,
    maneuverPhase: 'Braking',
  });
  expect(await view.findByRole('alert')).toHaveTextContent('Below landing reserve');
  expect(view.getByRole('button', { name: 'Take manual control' })).toBeEnabled();
  expect(view.queryByText(/including reserve · Have/)).toBeNull();
});
