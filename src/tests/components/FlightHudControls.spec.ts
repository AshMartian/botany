import '@/stores/terrainStore';
import '@testing-library/jest-dom';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { render, cleanup, fireEvent } from '@testing-library/vue';
import { nextTick } from 'vue';
import FlightHud from '@/views/gui/FlightHud.vue';
import { useStarshipStore } from '@/stores/starshipStore';
import { useNavigationStore } from '@/stores/navigationStore';
import { COMPRESSED_MARS, PIONEER_VEHICLE } from '@/models/starship/PlanetFlightConfig';
import { routeFixture } from './flightRouteFixture';
import { useAppStore } from '@/stores/appStore';
const service = vi.hoisted(() => ({
  setInput: vi.fn(),
  setThrottle: vi.fn(),
  setSas: vi.fn(),
  setAutopilot: vi.fn(),
  quote: vi.fn((): number | null => null),
}));
vi.mock('@/services/PersonalStarship', () => ({ getPersonalStarship: () => service }));
beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
  service.quote.mockReturnValue(null);
  Object.assign(useAppStore(), { isMobile: true, touchControls: true, mapOpen: false });
  Object.assign(useStarshipStore(), {
    piloting: true,
    mode: 'manual',
    landed: false,
    flightEnvironment: null,
    flight: {
      position: { x: 0, y: 100, z: 0 },
      velocity: { x: 0, y: 0, z: 0 },
      pitch: 0,
      yaw: 0,
      roll: 0,
      fuel: 0.3,
      throttle: 0,
    },
    altitude: -0.01,
  });
});
afterEach(cleanup);
it('replaces pitch/yaw pads with one thumb stick while retaining independent roll and throttle', async () => {
  const v = render(FlightHud);
  expect(v.getByText('ALTITUDE ASL')).toBeTruthy();
  expect(v.getByRole('group', { name: 'Pitch and yaw joystick' })).toBeTruthy();
  expect(v.queryByRole('button', { name: 'Pitch forward' })).toBeNull();
  expect(v.queryByRole('button', { name: 'Yaw right' })).toBeNull();
  expect(v.getByRole('button', { name: 'Roll right' })).toBeTruthy();
  await fireEvent.input(v.getByRole('slider', { name: 'Engine throttle' }), {
    target: { value: '45' },
  });
  expect(service.setThrottle).toHaveBeenCalledWith(0.45);
  expect(v.container.textContent).not.toContain('-0');
});
it('hides the stick on autopilot, neutralizes controls and leaves the readable navball', async () => {
  const v = render(FlightHud);
  useStarshipStore().mode = 'autopilot';
  await nextTick();
  expect(v.queryByRole('group', { name: 'Pitch and yaw joystick' })).toBeNull();
  expect(v.getByRole('img', { name: /Heading/ })).toBeTruthy();
  expect(service.setInput).toHaveBeenCalledWith({ pitch: 0, yaw: 0, roll: 0 });
});
it('neutralizes on atlas opening and does not add a touch joystick to desktop', async () => {
  const v = render(FlightHud);
  useAppStore().mapOpen = true;
  await nextTick();
  expect(v.queryByRole('group', { name: 'Pitch and yaw joystick' })).toBeNull();
  expect(service.setInput).toHaveBeenCalledWith({ pitch: 0, yaw: 0, roll: 0 });
  useAppStore().mapOpen = false;
  useAppStore().isMobile = false;
  await nextTick();
  expect(v.queryByRole('group', { name: 'Pitch and yaw joystick' })).toBeNull();
});

it('shows spherical metres to the commanded landing target across the seam regardless of native scene scale', async () => {
  const ship = useStarshipStore(),
    planet = COMPRESSED_MARS;
  const environment = {
    planet,
    vehicle: PIONEER_VEHICLE,
    anchor: { x: 4000, y: 2000, z: -3000 },
    frameRadius: planet.radius + 2000,
    metresPerSceneUnit: 10.226,
  };
  Object.assign(ship, {
    mode: 'autopilot',
    flightEnvironment: environment,
    flightGeographicAnchor: { x: planet.addressWidth - 4, z: planet.addressHeight / 2 },
    commandedLandingTarget: { x: 6, y: 0, z: planet.addressHeight / 2 },
    landingTarget: { x: planet.addressWidth / 2, y: 0, z: planet.addressHeight / 2 },
    maneuverPhase: 'coast · 0.1 km to landing',
    flight: { ...ship.flight, position: { ...environment.anchor } },
  });
  const view = render(FlightHud);
  const target = view.container.querySelector('.flight-target');
  expect(target).toHaveTextContent('coast · 102 m');
  environment.metresPerSceneUnit = 1;
  ship.flightEnvironment = { ...environment };
  await nextTick();
  expect(target).toHaveTextContent('102 m');
  ship.activeRoutePlan = routeFixture();
  ship.routeCommandPending = { x: 501.25, z: 4608 };
  await nextTick();
  expect(target).toHaveTextContent('Redirecting… X 501.3 / Z 4608.0');
  expect(target).toHaveTextContent('Current site 102 m');
  await fireEvent.click(view.getByRole('button', { name: 'Cancel flight' }));
  expect(service.setAutopilot).toHaveBeenCalledExactlyOnceWith(false);
});
it('retires the saved fuel quote after climbing, accelerating or burning fuel without replanning', async () => {
  const ship = useStarshipStore();
  const route = routeFixture();
  const start = route.prediction[0];
  const flight = ship.flight!;
  Object.assign(flight, {
    position: { ...start.position }, velocity: { ...start.velocity }, fuel: start.fuel,
  });
  ship.routePlan = route;
  useNavigationStore().waypoint = route.requestedWaypoint;
  service.quote.mockReturnValue(0.212);
  const target = render(FlightHud).container.querySelector('.flight-target');
  expect(target).toHaveTextContent('Last plan 21.2%');
  flight.position.y += 20;
  await nextTick();
  expect(target).toHaveTextContent('Replan in Atlas');
  expect(target).not.toHaveTextContent('21.2%');
  flight.position.y = start.position.y;
  flight.velocity.x += 5;
  await nextTick();
  expect(target).toHaveTextContent('Replan in Atlas');
  flight.velocity.x = start.velocity.x;
  flight.fuel -= 0.01;
  await nextTick();
  expect(target).toHaveTextContent('Replan in Atlas');
  expect(service.quote).toHaveBeenCalledOnce();
});

it('gives an actionable unavailable-route state instead of displaying a fictional 200% fuel requirement', () => {
  useNavigationStore().waypoint = { x: 42, z: 84 };
  service.quote.mockReturnValue(2);
  const view = render(FlightHud),
    target = view.container.querySelector('.flight-target');
  expect(target).toHaveTextContent('Route unavailable · Open Atlas');
  expect(target).not.toHaveTextContent('200%');
});

it('lets the pilot steer and cancel a pending first route before guidance takes over', async () => {
  const ship = useStarshipStore();
  ship.routeCommandPending = { x: 703.5, z: 4501 };
  useNavigationStore().waypoint = { x: 501, z: 4608 };
  service.quote.mockReturnValue(2);
  const view = render(FlightHud);
  const target = view.container.querySelector('.flight-target');
  expect(target).toHaveTextContent('Planning flight… X 703.5 / Z 4501.0');
  expect(target).not.toHaveTextContent(/Route unavailable|200%/);
  expect(view.queryByRole('button', { name: 'Autopilot off' })).toBeNull();
  expect(view.getByRole('group', { name: 'Pitch and yaw joystick' })).toBeVisible();
  expect(view.getByRole('slider', { name: 'Engine throttle' })).toBeEnabled();
  await fireEvent.click(view.getByRole('button', { name: 'Cancel flight' }));
  expect(service.setAutopilot).toHaveBeenCalledExactlyOnceWith(false);
  ship.routeCommandPending = null;
  await nextTick();
  expect(view.getByRole('button', { name: 'Autopilot off' })).toBeEnabled();
  expect(target).toHaveTextContent('Route unavailable · Open Atlas');
});
