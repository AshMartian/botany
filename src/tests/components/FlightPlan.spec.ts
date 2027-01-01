import '@/stores/terrainStore';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { computed, defineComponent, h, nextTick, shallowRef } from 'vue';
import FlightPlan from '@/views/gui/FlightPlan.vue';
import { useStarshipStore } from '@/stores/starshipStore';
import { routeFixture } from './flightRouteFixture';
import { flightDuration } from '@/views/gui/flightFormat';
import type { FlightRoutePlan } from '@/models/starship/FlightRoutes';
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
  const anchor = { x: 0, z: 4608 };
  Object.assign(useStarshipStore(), {
    piloting: true,
    fuel,
    flight: state,
    flightEnvironment: environment,
    flightGeographicAnchor: anchor,
    activeRouteEnvironment: environment,
    activeRouteGeographicAnchor: anchor,
  });
  const draft = shallowRef<FlightRoutePlan | null>(null);
  let flightPlan!: ReturnType<typeof usePioneerFlightPlan>;
  const view = render(
    defineComponent({
      setup() {
        flightPlan = usePioneerFlightPlan(computed(() => draft.value && {
          routePlan: draft.value,
          routeEnvironment: environment,
          routeGeographicAnchor: anchor,
        }));
        vi.spyOn(flightPlan, 'refresh');
        return () => h(FlightPlan, { flightPlan });
      },
    })
  );
  return { flightPlan, draft, ...view };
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
  expect(view.getByText('Burn fuel').nextElementSibling).toHaveTextContent('23.5%');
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
it.each([
  [false, 'Approach'],
  [true, 'deorbit'],
] as const)('labels planned local and orbital burns correctly (orbital %s)', async (orbital, label) => {
  const view = fixture();
  const ship = useStarshipStore();
  Object.assign(ship, {
    mode: 'autopilot',
    activeRoutePlan: routeFixture({ orbital }),
    routeElapsedSeconds: 120,
  });
  await view.findByRole('heading', { name: 'Waypoint flight' });
  await fireEvent.click(view.getByText('Flight data and estimate limits'));
  expect(view.getByRole('list', { name: 'Next planned burns' })).toHaveTextContent(
    `${label} · 4 m 40 s from now · 1.5%`
  );
  expect(ship.activeRoutePlan?.burns[0]?.phase).toBe('deorbit');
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

it('keeps the last deliberate selection through pending, failed and late landing surveys', async () => {
  const view = fixture();
  const { flightPlan, draft } = view;
  const ship = useStarshipStore();
  const route = routeFixture();
  // The mount survey can supply a route without any user destination input.
  ship.routePlan = route;
  draft.value = route;
  expect(flightPlan.forecast.value).toBe('maneuver');
  expect(flightPlan.trajectory.value?.planned?.length).toBeGreaterThan(3);
  flightPlan.selectManeuver('deorbit');
  draft.value = null;
  flightPlan.selectDestination();
  await nextTick();
  expect(flightPlan.forecast.value).toBe('waypoint');
  expect(flightPlan.trajectory.value?.planned).toBeUndefined();
  expect(view.queryByRole('button', { name: 'Begin deorbit' })).toBeNull();
  expect(view.queryByText('Burn estimate')).toBeNull();
  draft.value = routeFixture({ feasible: false, abortReason: 'prediction-timeout' });
  expect(flightPlan.forecast.value).toBe('waypoint');
  expect(flightPlan.trajectory.value?.planned).toBeUndefined();
  // Re-selecting the previously used maneuver is a real change of forecast.
  await fireEvent.click(view.getByRole('combobox', { name: 'Maneuver' }));
  await fireEvent.click(view.getByRole('option', { name: 'Deorbit into atmosphere' }));
  const deorbit = flightPlan.trajectory.value?.planned;
  expect(deorbit?.length).toBeGreaterThan(3);
  draft.value = route;
  expect(flightPlan.forecast.value).toBe('maneuver');
  expect(flightPlan.trajectory.value?.planned).toEqual(deorbit);
  expect(view.getByRole('button', { name: 'Begin deorbit' })).toBeEnabled();
  flightPlan.selectDestination();
  expect(flightPlan.trajectory.value?.planned).toHaveLength(3);
  expect(service.executeManeuver).not.toHaveBeenCalled();
});

it('keeps active guidance ahead of a pending redirect and a feasible alternate survey', async () => {
  const view = fixture();
  const { flightPlan, draft } = view;
  const ship = useStarshipStore();
  draft.value = routeFixture();
  flightPlan.selectDestination();
  Object.assign(ship, {
    mode: 'autopilot',
    activeRoutePlan: routeFixture({ prediction: draft.value.prediction.slice(0, 2) }),
    routeCommandPending: { x: 800, z: 4608 },
  });
  await nextTick();
  expect(flightPlan.forecast.value).toBe('active-route');
  expect(flightPlan.trajectory.value?.planned).toHaveLength(2);
  expect(view.getByRole('heading', { name: 'Waypoint flight' })).toBeVisible();
  expect(view.getByText('Burn fuel').nextElementSibling).toHaveTextContent('23.5%');
  expect(view.getByRole('button', { name: 'Take manual control' })).toBeEnabled();
  expect(view.queryByText(/Planning flight/)).toBeNull();
  ship.maneuver = 'deorbit';
  expect(flightPlan.forecast.value).toBe('maneuver');
  expect(flightPlan.trajectory.value?.planned?.length).toBeGreaterThan(3);
  ship.maneuver = null;
  ship.landingPhase = 'braking';
  expect(flightPlan.forecast.value).toBe('landing');
  expect(flightPlan.trajectory.value?.planned).toBeUndefined();
});

it('carries rounded seconds into the next minute on both flight surfaces', () => {
  expect(flightDuration(59.99)).toBe('1 m 0 s');
  expect(flightDuration(119.01)).toBe('2 m 0 s');
  expect(flightDuration(Infinity)).toBe('Unavailable');
});

it('shows only the destination and Cancel during the first route survey, then restores manual planning', async () => {
  const view = fixture();
  const ship = useStarshipStore();
  const original = view.flightPlan.trajectory.value?.planned;
  expect(original?.length).toBeGreaterThan(3);
  ship.routeCommandPending = { x: 800, z: 4608 };
  await nextTick();
  expect(view.flightPlan.forecast.value).toBe('pending-route');
  expect(view.flightPlan.trajectory.value?.planned).toBeUndefined();
  expect(view.queryByRole('combobox')).toBeNull();
  expect(view.queryByRole('button', { name: 'Circularize orbit' })).toBeNull();
  expect(view.queryByText('Burn estimate')).toBeNull();
  expect(view.queryByText('Landing reserve')).toBeNull();
  expect(view.container.querySelector('details')).toBeNull();
  const status = view.getByRole('status');
  expect(status).toHaveTextContent('Planning flight… X 800.0 / Z 4608.0');
  const cancel = view.getByRole('button', { name: 'Cancel flight' });
  expect(status.nextElementSibling).toBe(cancel);
  service.setAutopilot.mockImplementationOnce(() => { ship.routeCommandPending = null; });
  await fireEvent.click(cancel);
  expect(service.setAutopilot).toHaveBeenCalledExactlyOnceWith(false);
  expect(service.executeManeuver).not.toHaveBeenCalled();
  expect(view.flightPlan.forecast.value).toBe('maneuver');
  expect(view.flightPlan.trajectory.value?.planned).toEqual(original);
  expect(view.getByRole('combobox', { name: 'Maneuver' })).toBeEnabled();
  expect(view.getByText('Burn estimate')).toBeVisible();
  expect(view.getByText('Landing reserve')).toBeVisible();
  expect(view.getByRole('button', { name: 'Circularize orbit' })).toBeEnabled();
  expect(view.queryByText(/Planning flight/)).toBeNull();
});
