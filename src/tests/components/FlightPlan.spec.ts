import '@/stores/terrainStore';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { computed, defineComponent, h, ref, shallowRef } from 'vue';
import FlightPlan from '@/views/gui/FlightPlan.vue';
import { useStarshipStore } from '@/stores/starshipStore';
import { maneuverPlan, flightTelemetry } from '@/models/starship/FlightPlanning';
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
  const selected = ref<'launch' | 'circularize' | 'deorbit'>('circularize');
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
