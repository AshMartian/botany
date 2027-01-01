import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import { fireEvent, render, screen, waitFor } from '@testing-library/vue';
import type { LandingPreview } from '@/services/PersonalStarship';
import { COMPRESSED_MARS, FLIGHT_PREDICTION, PIONEER_VEHICLE } from '@/models/starship/PlanetFlightConfig';
import { routeFixture } from '../components/flightRouteFixture';
import { flightRouteBlocker } from '@/models/starship/FlightRouteFeedback';
import { failRecord } from '../persistence/gameStorage';
import { gameSaves } from '@/services/GameSaves';
import ShipPanel from '@/views/gui/ShipPanel.vue';
import type { MapPoint } from '@/models/navigation/AtlasCoordinates';
import type { LandingCallout } from '@/models/navigation/PlanetRenderer';
import { Vector3 } from '@babylonjs/core';
import OrbitalMap from '@/views/gui/OrbitalMap.vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useTerrainStore } from '@/stores/terrainStore';
import { useNavigationStore } from '@/stores/navigationStore';
import { useAppStore } from '@/stores/appStore';
import WorldManager from '@/models/terrain/WorldManager';
import SharedPlayerState from '@/models/playerOnline/SharedPlayerState';
import { useStarshipStore } from '@/stores/starshipStore';
import { useGuidanceStore } from '@/stores/guidanceStore';

const renderer = vi.hoisted(() => ({
  callout: undefined as undefined | ((value: LandingCallout | null) => void),
  select: null as null | ((point: { x: number; z: number }, id?: string) => void),
  dispose: vi.fn(),
  focus: vi.fn(),
  cancelOrbitGesture: vi.fn(),
  setSites: vi.fn(),
  setWaterLevel: vi.fn(),
}));
const shuttle = vi.hoisted(() => ({
  current: () => true,
  travel: vi.fn(),
  summon: vi.fn(),
  quote: vi.fn(() => 0.025),
  setAutopilot: vi.fn(),
  watch: vi.fn(),
  previewLandingDraft: vi.fn<(point: MapPoint, signal: AbortSignal) => Promise<LandingPreview | null>>(),
}));
vi.mock('@/services/PersonalStarship', () => ({ getPersonalStarship: () => shuttle }));
vi.mock('@/models/navigation/PlanetRenderer', () => ({
  default: class {
    constructor(
      _canvas: unknown, select: typeof renderer.select, _detail: unknown, _zoom: boolean,
      callout: typeof renderer.callout
    ) {
      renderer.select = select;
      renderer.callout = callout;
    }
    freezeView() {
      return undefined;
    }
    getGroundView() {
      return { point: { x: 0, z: 0 }, span: 768 };
    }
    focus(point: { x: number; z: number }) {
      renderer.focus(point);
    }
    cancelOrbitGesture() {
      renderer.cancelOrbitGesture();
    }
    setDestination() {
      /* Renderer stub. */
    }
    setSites(...args: unknown[]) {
      renderer.setSites(...args);
    }
    setWaterLevel = renderer.setWaterLevel;
    setVisible() {
      /* Renderer stub. */
    }
    dispose() {
      renderer.callout = undefined;
      renderer.dispose();
    }
  },
}));
vi.mock('@/views/gui/SurfaceSurvey.vue', () => ({
  default: { template: '<div>Surface survey stub</div>' },
}));

function draftFixture(requestedWaypoint: MapPoint): LandingPreview {
  return {
    routePlan: routeFixture({ requestedWaypoint, fuelRequired: 0.05 }),
    routeEnvironment: { planet: COMPRESSED_MARS, vehicle: PIONEER_VEHICLE },
    routeGeographicAnchor: { x: 0, z: 4608 },
    landingTarget: { ...requestedWaypoint, y: 0 },
    landingTargetKind: 'terrain',
    landingTargetSlope: 0,
    landingTargetStatus: 'Supported ground',
  };
}

describe('atlas destination and travel flow', () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    WorldManager.setGlobalPlayerPosition(new Vector3(30, 0, 30));
    vi.spyOn(useTerrainStore(), 'loadAtlasPatches').mockResolvedValue();
    window.game = { teleportToVirtualPosition: vi.fn().mockResolvedValue(false) };
    useAppStore().setMapOpen(true);
    useStarshipStore().nearby = true;
    shuttle.watch.mockReset();
    shuttle.quote.mockReset().mockReturnValue(0.025);
    shuttle.setAutopilot.mockReset();
    shuttle.previewLandingDraft.mockReset().mockImplementation(async (point) => draftFixture(point));
    shuttle.travel.mockReset().mockResolvedValue(false);
    shuttle.summon.mockReset().mockResolvedValue(true);
  });
  it('opens on dry terrain and labels a deliberately enabled future-water scenario', async () => {
    const view = render(OrbitalMap);
    const planning = view.getByText(/^Planning water ·/).closest('details')!;
    expect(planning.open).toBe(false);
    expect(view.getAllByRole('button', { name: 'Locate player' })).toHaveLength(1);
    expect(view.queryByRole('button', { name: 'Locate my body' })).toBeNull();
    await fireEvent.click(view.getByText(/^Planning water ·/));
    const preview = view.getByRole('checkbox', { name: 'Show potential inundation' });
    expect((preview as HTMLInputElement).checked).toBe(false);
    await fireEvent.click(preview);
    expect((preview as HTMLInputElement).checked).toBe(true);
    expect(view.getByText('MARS / FUTURE SEA-LEVEL PREVIEW')).toBeTruthy();
  });
  it('selects anchored structures and persists a waypoint without teleporting', async () => {
    useBuildingStore().placedBuildings.push({
      id: 'base',
      blueprintId: 'habitat_dome_01',
      position: { x: 1, y: 0, z: 1 },
      globalPosition: { x: 500, y: 0, z: 600 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'test',
    });
    render(OrbitalMap);
    renderer.select?.({ x: 502, z: 601 });
    await fireEvent.click(screen.getByRole('button', { name: 'Set waypoint' }));
    expect(useNavigationStore().waypoint).toEqual({ x: 500, z: 600 });
    expect(window.game?.teleportToVirtualPosition).not.toHaveBeenCalled();
    expect(screen.queryByText(/Legacy save:/)).toBeNull();
  });
  it('requires explicit unknown-elevation acceptance and retains failed destinations', async () => {
    render(OrbitalMap);
    const transfer = screen.getByRole('button', { name: 'Fly shuttle to destination' });
    expect((transfer as HTMLButtonElement).disabled).toBe(true);
    await fireEvent.click(
      screen.getByRole('checkbox', { name: 'Proceed with unverified elevation' })
    );
    await fireEvent.click(transfer);
    expect(shuttle.travel).toHaveBeenCalledOnce();
    expect(useNavigationStore().waypoint).toBeNull();
    expect(useStarshipStore().pendingDestination).toBeTruthy();
    expect((await screen.findByRole('alert')).textContent).toContain('Flight could not reach');
    expect(useAppStore().mapOpen).toBe(false);
  });
  it('summons beside the player without replacing the navigation waypoint', async () => {
    useNavigationStore().setWaypoint({ x: 700, z: 4700 });
    shuttle.quote.mockReturnValue(0.284);
    render(OrbitalMap);
    const summon = screen.getByRole('button', { name: 'Summon ship to me' }) as HTMLButtonElement;
    expect(summon.disabled).toBe(false);
    expect(screen.getByText('Summon · 28.4% fuel required')).toBeTruthy();
    expect(screen.queryByText(/Board to depart/)).toBeNull();
    await fireEvent.click(summon);
    expect(shuttle.summon).toHaveBeenCalledOnce();
    expect(shuttle.travel).not.toHaveBeenCalled();
    expect(useNavigationStore().waypoint).toEqual({ x: 700, z: 4700 });
    expect(useAppStore().mapOpen).toBe(false);
  });
  it('blocks flight and summon commands while a ship operation is pending', () => {
    useStarshipStore().busy = true;
    render(OrbitalMap);
    expect(
      (screen.getByRole('button', { name: 'Summon ship to me' }) as HTMLButtonElement).disabled
    ).toBe(true);
    expect(
      (screen.getByRole('button', { name: 'Fly shuttle to destination' }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
  });
  it('forwards the saved waypoint independently from destination selection and honors its visibility', async () => {
    useNavigationStore().setWaypoint({ x: 700, z: 4700 });
    render(OrbitalMap);
    expect(renderer.setSites.mock.lastCall?.[3]).toEqual({ x: 700, z: 4700 });
    renderer.select?.({ x: 900, z: 4800 });
    expect(useNavigationStore().waypoint).toEqual({ x: 700, z: 4700 });
    useGuidanceStore().waypointsVisible = false;
    await Promise.resolve();
    expect(renderer.setSites.mock.lastCall?.[3]).toBeNull();
    expect(renderer.setSites.mock.lastCall?.[1]).toBeTruthy();
    expect(useNavigationStore().waypoint).toEqual({ x: 700, z: 4700 });
  });
  it('returns to the current body without snapping to a nearby site or replacing its waypoint', async () => {
    const player = vi.spyOn(SharedPlayerState.getInstance(), 'getVirtualPosition');
    player.mockReturnValue(new Vector3(500, 0, 4608));
    useNavigationStore().setWaypoint({ x: 700, z: 4700 });
    useBuildingStore().placedBuildings.push({
      id: 'nearby',
      blueprintId: 'habitat_dome_01',
      position: { x: 0, y: 0, z: 0 },
      globalPosition: { x: 1004, y: 0, z: 4608 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'test',
    });
    try {
      render(OrbitalMap);
      player.mockReturnValue(new Vector3(1000, 0, 4608));
      await fireEvent.click(screen.getByRole('button', { name: 'Locate player' }));
      expect(renderer.focus).toHaveBeenLastCalledWith({ x: 1000, z: 4608 });
      expect(renderer.cancelOrbitGesture).toHaveBeenCalled();
      expect(useNavigationStore().waypoint).toEqual({ x: 700, z: 4700 });
      expect(window.game?.teleportToVirtualPosition).not.toHaveBeenCalled();
    } finally {
      player.mockRestore();
    }
  });
  it('reports the actual transfer rejection while retaining the destination for retry', async () => {
    const failure = new Error('Pre-spawner transfer failure');
    shuttle.travel.mockRejectedValue(failure);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      render(OrbitalMap);
      await fireEvent.click(
        screen.getByRole('checkbox', { name: 'Proceed with unverified elevation' })
      );
      await fireEvent.click(screen.getByRole('button', { name: 'Fly shuttle to destination' }));
      expect((await screen.findByRole('alert')).textContent).toContain('Reopen the atlas to retry');
      expect(error).toHaveBeenCalledWith('Atlas transfer failed:', failure);
      expect(useAppStore().mapOpen).toBe(false);
    } finally {
      error.mockRestore();
    }
  });
  it('restores the atlas lifecycle on keyboard close and disposal', async () => {
    const view = render(OrbitalMap);
    const canvas = view.container.querySelector('canvas.planet-canvas')!;
    const descriptor = Object.getOwnPropertyDescriptor(canvas, 'atlasView');
    expect(descriptor?.get).toBeTypeOf('function');
    expect(descriptor?.set).toBeUndefined();
    const cameraSnapshot = Reflect.get(canvas, 'atlasView');
    cameraSnapshot.point.x = 999;
    expect(Reflect.get(canvas, 'atlasView').point.x).toBe(0);
    await fireEvent.keyDown(document, { code: 'Escape', key: 'Escape' });
    expect(useAppStore().mapOpen).toBe(false);
    view.unmount();
    expect(Object.hasOwn(canvas, 'atlasView')).toBe(false);
    expect(renderer.dispose).toHaveBeenCalled();
  });

  it('opens on the latest saved waypoint after a past flight, except while boarding', () => {
    const ship = useStarshipStore();
    const pin = { x: 111, z: 4608 };
    useNavigationStore().waypoint = pin;
    ship.pendingDestination = { x: 222, z: 4608 };
    const view = render(OrbitalMap);
    expect(renderer.focus).toHaveBeenLastCalledWith(pin);
    view.unmount();
    ship.boarding = true;
    render(OrbitalMap);
    expect(renderer.focus).toHaveBeenLastCalledWith(ship.pendingDestination);
  });

  it.each(['plane-change', 'prediction-timeout', 'insufficient-fuel'] as const)(
    'shows the %s blocker without pricing an incomplete flight or a sentinel summon',
    async (abortReason) => {
      shuttle.quote.mockReturnValue(2);
      shuttle.previewLandingDraft.mockImplementationOnce(async (requestedWaypoint) => ({
        ...draftFixture(requestedWaypoint),
        routePlan: routeFixture({
          requestedWaypoint,
          feasible: false,
          abortReason,
          travelSeconds: abortReason === 'plane-change' ? 0 : 119,
          fuelRequired: 0,
        }),
      }));
      const view = render(OrbitalMap);
      await view.findByText(/orbital plane|No complete safe flight|Insufficient fuel/);
      expect(view.queryByText('Time to approach')).toBeNull();
      expect(view.queryByText('Burn fuel')).toBeNull();
      expect(view.queryByText(/Planned burns/)).toBeNull();
      expect(view.queryByText(/200\.0%/)).toBeNull();
      expect(view.getByText(/No safe summon route/)).toBeTruthy();
      await fireEvent.click(view.getByRole('checkbox', { name: /Proceed with unverified/ }));
      for (const name of ['Fly shuttle to destination', 'Summon ship to me'])
        expect((view.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
    }
  );

  it.each([
    { matches: true, pending: false },
    { matches: false, pending: false },
    { matches: true, pending: true },
    { matches: false, pending: true },
  ])(
    'resumes only a rejected command for the selected saved waypoint (matches $matches, pending $pending)',
    async ({ matches, pending }) => {
      const pin = { x: 801, z: 4608 };
      useNavigationStore().waypoint = pin;
      const failed = routeFixture({
        requestedWaypoint: matches ? pin : { x: 901, z: 4608 },
        feasible: false,
        abortReason: 'surface-intersection',
        fuelRequired: 0.0617,
      });
      Object.assign(useStarshipStore(), {
        piloting: true,
        fuel: 0.5162,
        flight: {
          position: { x: 0, y: 100, z: 0 },
          velocity: { x: 0, y: 5, z: 0 },
          pitch: 0, yaw: 0, roll: 0, throttle: 0, fuel: 0.5162,
        },
        flightEnvironment: draftFixture(pin).routeEnvironment,
        flightGeographicAnchor: draftFixture(pin).routeGeographicAnchor,
        routeCommandPending: pending ? failed.requestedWaypoint : null,
        routePlan: pending ? null : failed,
        error: pending ? '' : flightRouteBlocker(failed.abortReason),
      });
      const preview = { ...draftFixture(pin), routePlan: { ...failed, requestedWaypoint: pin } };
      let finishDraft!: (result: LandingPreview) => void;
      if (pending) {
        shuttle.previewLandingDraft.mockImplementationOnce(() =>
          new Promise<LandingPreview>((resolve) => { finishDraft = resolve; })
        );
      } else shuttle.previewLandingDraft.mockResolvedValueOnce(preview);
      const view = render(OrbitalMap);
      if (pending) {
        expect(view.getByText(/Planning flight…/)).toBeTruthy();
        Object.assign(useStarshipStore(), {
          routePlan: failed,
          error: flightRouteBlocker(failed.abortReason),
          routeCommandPending: null,
        });
      }
      if (matches) {
        await view.findByText(/Waypoint route crosses terrain.*Climb/);
        expect(view.queryByRole('button', { name: 'Launch to orbit' })).toBeNull();
        expect(view.queryByText('Burn estimate')).toBeNull();
        expect(view.queryByText('Burn fuel')).toBeNull();
        expect(view.queryByText(/Refuel/)).toBeNull();
        expect(view.container.querySelector('.atlas-footer .amber')).toBeNull();
        await fireEvent.click(view.getByRole('combobox', { name: 'Maneuver' }));
        await fireEvent.click(view.getByRole('option', { name: 'Deorbit into atmosphere' }));
      } else {
        await view.findByRole('button', { name: 'Launch to orbit' });
      }
      if (pending) {
        finishDraft(preview);
        await Promise.resolve();
      }
      await view.findByRole('button', { name: matches ? 'Begin deorbit' : 'Launch to orbit' });
      expect(view.queryByText(/Waypoint route crosses terrain/)).toBeNull();
    }
  );

  it('quotes and gates a live route redirect, then delegates one pin write to navigation', async () => {
    Object.assign(useStarshipStore(), {
      mode: 'autopilot',
      piloting: true,
      activeRoutePlan: routeFixture(),
      commandedLandingTarget: { x: 501, y: 0, z: 4608 },
    });
    const save = vi.spyOn(useNavigationStore(), 'setWaypoint').mockResolvedValue(true);
    const view = render(OrbitalMap);
    const point = { x: 801, z: 4608 };
    renderer.select?.(point);
    await view.findByText('Time to approach');
    const redirect = view.getByRole('button', { name: 'Set & redirect' }) as HTMLButtonElement;
    expect(redirect.disabled).toBe(true);
    expect(view.queryByRole('button', { name: 'Fly shuttle to destination' })).toBeNull();
    expect(view.getByText('Landing reserve').nextElementSibling?.textContent).toBe('12.5%');
    expect(view.getByText('Required with margin').nextElementSibling?.textContent).toBe('19.0%');
    expect(view.getByTestId('ship-target').textContent).toContain('Active target · X 501.0');
    expect(renderer.setSites.mock.lastCall?.[4]).toMatchObject({ x: 501 });
    await fireEvent.click(view.getByRole('checkbox', { name: /Proceed with unverified/ }));
    expect(redirect.disabled).toBe(false);
    await fireEvent.click(redirect);
    expect(save).toHaveBeenCalledExactlyOnceWith(point);
    expect(shuttle.setAutopilot).not.toHaveBeenCalled();
  });

  it.each([
    { mode: 'manual', piloting: true },
    { mode: 'autopilot', piloting: true, maneuver: 'deorbit' },
    { mode: 'autopilot', piloting: true, landingPhase: 'braking' },
    { mode: 'autopilot', piloting: false, autonomousFlight: true },
  ])('keeps Set waypoint a save-only action for %o', async (state) => {
    Object.assign(useStarshipStore(), { ...state, activeRoutePlan: routeFixture() });
    const save = vi.spyOn(useNavigationStore(), 'setWaypoint').mockResolvedValue(true);
    const view = render(OrbitalMap);
    expect(view.queryByRole('button', { name: 'Set & redirect' })).toBeNull();
    await fireEvent.click(view.getByRole('button', { name: 'Set waypoint' }));
    expect(save).toHaveBeenCalledOnce();
    expect(shuttle.setAutopilot).not.toHaveBeenCalled();
  });

  it('keeps the saved contact distinct from SHIP and an alternate draft through Escape and reopen', async () => {
    const saved = { x: 500, z: 4608 };
    const target = { x: 510, y: 0, z: 4608 };
    const other = { x: 800, z: 4608 };
    const navigation = useNavigationStore();
    navigation.waypoint = saved;
    const ship = useStarshipStore();
    Object.assign(ship, {
      piloting: true,
      ...draftFixture(saved),
      landingTarget: target,
    });
    const view = render(OrbitalMap);
    const legend = view.container.querySelector('.atlas-footer');
    expect(legend?.textContent).toContain('Ship · Ap / Pe');
    expect(legend?.textContent).toContain('Landing · Saved target');
    expect(view.queryByText('LANDING')).toBeNull();
    renderer.callout?.({ x: 195, y: 150, dx: 26, dy: 26 });
    const label = await view.findByText('LANDING');
    expect(label.closest('svg')?.querySelector('line')?.getAttribute('x2')).toBe('26');
    expect(view.queryByText('Time to approach')).toBeNull();
    renderer.callout?.(null);
    await waitFor(() => expect(view.queryByText('LANDING')).toBeNull());
    renderer.select?.(other);
    await view.findByText('Time to approach');
    expect(view.getByText(/Proposed.*Supported ground/).textContent).toContain('X 800.0');
    const fly = view.getByRole('button', { name: 'Fly shuttle to destination' });
    const quote = view.getByTestId('command-destination');
    expect(fly.contains(quote)).toBe(true);
    expect(fly.getAttribute('aria-describedby')).toBe(quote.id);
    expect(quote.textContent).toContain('Proposed landing · X 800.0 / Z 4608.0');
    expect(quote.textContent).toContain('19.0% required');
    expect(view.getByTestId('ship-target').textContent).toContain('Saved target · X 510.0');
    expect(renderer.setSites.mock.lastCall?.[4]).toEqual(target);
    await fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' });
    view.unmount();
    expect(navigation.waypoint).toEqual(saved);
    expect(ship.landingTarget).toEqual(target);
    useAppStore().setMapOpen(true);
    const reopened = render(OrbitalMap);
    expect(reopened.getByTestId('ship-target').textContent).toContain('Saved target · X 510.0');
    expect(reopened.queryByText('Time to approach')).toBeNull();
    navigation.waypoint = other;
    await waitFor(() => expect(reopened.queryByTestId('ship-target')).toBeNull());
    expect(renderer.setSites.mock.lastCall?.[4]).toBeNull();
  });

  it('keeps the commanded marker and return action after a failed alternate survey', async () => {
    const target = { x: 501, y: 1, z: 4608 };
    const ship = useStarshipStore();
    Object.assign(ship, {
      mode: 'autopilot',
      autonomousFlight: true,
      watching: true,
      activeRoutePlan: routeFixture(),
      commandedLandingTarget: target,
    });
    const view = render(OrbitalMap);
    await view.findByText('Time to approach');
    shuttle.previewLandingDraft.mockRejectedValueOnce(Error('No supported landing area nearby.'));
    renderer.select?.({ x: 1000, z: 4700 });
    await view.findByText('No supported landing area nearby.');
    expect(renderer.setSites.mock.lastCall?.[4]).toEqual(target);
    expect(view.getByTestId('ship-target').textContent).toContain('Active target · X 501.0');
    expect(view.container.querySelector('.atlas-footer')?.textContent).toContain('Active target');
    view.unmount();
    useAppStore().setMapOpen(false);
    const panel = render(ShipPanel);
    await fireEvent.click(panel.getByRole('button', { name: 'Return to robot' }));
    expect(shuttle.watch).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('removes the landing retry panel and obsolete alert after a successful retry', async () => {
    const ship = useStarshipStore();
    Object.assign(ship, {
      landed: true,
      landingCheckpointPending: true,
      autonomousFlight: true,
      watching: true,
      status: 'Final approach · landing reserve in use',
      error: 'Landing checkpoint failed. Free up storage, then select Retry landing save.',
    });
    useAppStore().isWorldLoading = false;
    useAppStore().setMapOpen(false);
    const panel = render(ShipPanel);
    expect(panel.getByText('Landed · save pending')).toBeTruthy();
    expect(panel.queryByText(/^Final approach/)).toBeNull();
    expect(panel.getByRole('button', { name: 'Return to robot' })).toBeTruthy();
    shuttle.summon.mockImplementationOnce(async () => {
      Object.assign(ship, {
        landingCheckpointPending: false,
        autonomousFlight: false,
        watching: false,
        error: '',
      });
      return true;
    });
    await fireEvent.click(panel.getByRole('button', { name: 'Retry landing save' }));
    await waitFor(() =>
      expect(panel.queryByRole('region', { name: 'Pioneer shuttle' })).toBeNull()
    );
    expect(shuttle.summon).toHaveBeenCalledOnce();
    panel.unmount();

    useAppStore().setMapOpen(true);
    const atlas = render(OrbitalMap);
    expect(atlas.getByRole('button', { name: 'Summon ship to me' })).toBeTruthy();
    expect(atlas.queryByRole('button', { name: 'Retry landing save' })).toBeNull();
    expect(atlas.queryByRole('alert')).toBeNull();
    expect(shuttle.summon).toHaveBeenCalledOnce();
  });

  it('previews water continuously, saves once, cancels without a write and rolls back failure', async () => {
    const navigation = useNavigationStore();
    const save = vi.spyOn(navigation, 'setWaterLevel');
    const view = render(OrbitalMap);
    await fireEvent.click(view.getByText(/^Planning water ·/));
    const slider = view.getByRole('slider') as HTMLInputElement;
    const slide = (value: number) => fireEvent.input(slider, { target: { value: String(value) } });
    await slide(2);
    await slide(512);
    expect(renderer.setWaterLevel).toHaveBeenLastCalledWith(512, false);
    expect(save).not.toHaveBeenCalled();
    await fireEvent.change(slider);
    await gameSaves().flush();
    expect(save).toHaveBeenCalledExactlyOnceWith(512);
    await slide(300);
    await fireEvent.keyDown(slider, { key: 'Escape', code: 'Escape' });
    expect(slider.valueAsNumber).toBe(512);
    expect(useAppStore().mapOpen).toBe(true);
    await slide(512);
    await fireEvent.change(slider);
    expect(save).toHaveBeenCalledOnce();
    const failure = failRecord('terraform-navigation-v1');
    try {
      await slide(5);
      await fireEvent.change(slider);
      await waitFor(() => expect(navigation.errors.water).toContain('Water level not saved'));
      expect(slider.valueAsNumber).toBe(512);
      expect(renderer.setWaterLevel).toHaveBeenLastCalledWith(512, false);
      expect(save).toHaveBeenCalledTimes(2);
    } finally {
      failure.mockRestore();
    }
  });

  it('keeps a pending redirect and prior course visible after the new pin is saved', async () => {
    const point = { x: 801, z: 4608 };
    useNavigationStore().waypoint = point;
    const ship = useStarshipStore();
    Object.assign(ship, {
      mode: 'autopilot',
      piloting: true,
      activeRoutePlan: routeFixture(),
      commandedLandingTarget: { x: 501, y: 0, z: 4608 },
      routeCommandPending: point,
    });
    const view = render(OrbitalMap);
    const reveal = vi.fn();
    const contact = view.getByTestId('ship-target');
    contact.scrollIntoView = reveal;
    expect(view.getByText(/Redirecting…/).textContent).toContain('X 801.0');
    expect(view.getByTestId('ship-target').textContent).toContain('Active target · X 501.0');
    expect(view.queryByRole('button', { name: /Fly shuttle|Set & redirect/ })).toBeNull();
    expect((view.getByRole('button', { name: /Waypoint saved/ }) as HTMLButtonElement).disabled).toBe(true);
    renderer.select?.({ x: 905, z: 4608 });
    await waitFor(() => expect(shuttle.previewLandingDraft).toHaveBeenCalledTimes(2));
    expect(view.getByText(/Redirecting…/).textContent).toContain('X 801.0');
    expect(view.queryByRole('button', { name: /Fly shuttle|Set & redirect|Set waypoint/ })).toBeNull();
    expect(reveal).not.toHaveBeenCalled();
    ship.routeCommandPending = null;
    const redirect = await view.findByRole('button', { name: 'Set & redirect' });
    const quote = view.getByTestId('command-destination');
    expect(redirect.contains(quote)).toBe(true);
    expect(redirect.getAttribute('aria-describedby')).toBe(quote.id);
    expect(quote.textContent).toContain('Proposed landing · X 905.0 / Z 4608.0');
    expect(quote.textContent).toContain('19.0% required');
    useNavigationStore().waypoint = { x: 905, z: 4608 };
    ship.activeRoutePlan = routeFixture({ requestedWaypoint: { x: 905, z: 4608 } });
    ship.commandedLandingTarget = { x: 910, y: 0.3, z: 4608 };
    await waitFor(() => expect(reveal).toHaveBeenCalledOnce());
    expect(reveal).toHaveBeenCalledWith({ block: 'nearest' });
    expect(contact.textContent).toContain('Active target · X 910.0');
    ship.commandedLandingTarget = { ...ship.commandedLandingTarget! };
    await nextTick();
    expect(reveal).toHaveBeenCalledOnce();
    ship.commandedLandingTarget = { ...ship.commandedLandingTarget!, y: 0.4 };
    await nextTick();
    expect(reveal).toHaveBeenCalledOnce();
  });

  it('qualifies a moving departure without resurveying or disabling its flight command', async () => {
    const point = { x: 801, z: 4608 };
    const draft = draftFixture(point);
    const ship = useStarshipStore();
    Object.assign(ship, {
      piloting: true,
      fuel: 1,
      flight: {
        position: { x: 0, y: 7500, z: 0 },
        velocity: { x: 200, y: 0, z: 0 },
        pitch: 0, yaw: 0, roll: 0, throttle: 0, fuel: 1,
      },
      flightEnvironment: draft.routeEnvironment,
      flightGeographicAnchor: draft.routeGeographicAnchor,
    });
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const view = render(OrbitalMap);
      renderer.select?.(point);
      await view.findByText('Time to approach');
      await fireEvent.click(view.getByRole('checkbox', { name: /Proceed with unverified/ }));
      const calls = shuttle.previewLandingDraft.mock.calls.length;
      const legend = view.container.querySelector('.atlas-footer');
      expect(legend?.textContent).toContain('Waypoint preview');
      expect(view.queryByText(/Estimate at selection/)).toBeNull();
      ship.flight!.position.x += 200;
      await vi.advanceTimersByTimeAsync(FLIGHT_PREDICTION.displayRefreshMs);
      expect(view.getByText('Estimate at selection · Rechecked on command')).toBeTruthy();
      expect(legend?.textContent).toContain('Waypoint at selection');
      expect(view.getByText('Time to approach')).toBeTruthy();
      const fly = view.getByRole('button', { name: 'Fly shuttle to destination' }) as HTMLButtonElement;
      expect(fly.disabled).toBe(false);
      expect(shuttle.previewLandingDraft).toHaveBeenCalledTimes(calls);
      view.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('returns Fly to a reselected destination without showing it beside a maneuver', async () => {
    const point = { x: 801, z: 4608 };
    useNavigationStore().waypoint = point;
    const draft = draftFixture(point);
    Object.assign(useStarshipStore(), {
      piloting: true,
      routeCommandPending: point,
      fuel: 1,
      flight: {
        position: { x: 0, y: 7500, z: 0 },
        velocity: { x: 200, y: 0, z: 0 },
        pitch: 0, yaw: 0, roll: 0, throttle: 0, fuel: 1,
      },
      flightEnvironment: draft.routeEnvironment,
      flightGeographicAnchor: draft.routeGeographicAnchor,
    });
    const view = render(OrbitalMap);
    const fly = () => view.queryByRole('button', { name: 'Fly shuttle to destination' });
    expect(fly()).toBeNull();
    expect(view.getAllByText(/Planning flight…/)).toHaveLength(1);
    expect(view.queryByRole('combobox', { name: 'Maneuver' })).toBeNull();
    expect(view.container.querySelector('.atlas-footer .amber')).toBeNull();
    useStarshipStore().routeCommandPending = null;
    await view.findByRole('combobox', { name: 'Maneuver' });
    renderer.select?.(point);
    await view.findByText('Time to approach');
    expect(fly()).toBeTruthy();
    expect(view.container.querySelector('.atlas-footer')?.textContent).toContain('Waypoint preview');
    await fireEvent.click(view.getByRole('combobox', { name: 'Maneuver' }));
    await fireEvent.click(view.getByRole('option', { name: 'Deorbit into atmosphere' }));
    expect(view.getByRole('button', { name: 'Begin deorbit' })).toBeTruthy();
    expect(view.container.querySelector('.atlas-footer')?.textContent).toContain('Selected maneuver');
    expect(fly()).toBeNull();
    expect(view.queryByText('Time to approach')).toBeNull();
    expect(view.queryByText(/Planned burns/)).toBeNull();
    renderer.select?.(point);
    await view.findByText('Time to approach');
    expect(fly()).toBeTruthy();
    expect(view.queryByRole('button', { name: 'Begin deorbit' })).toBeNull();
  });

  it('aborts only the map draft on close and ignores a late reply after a failed pin write', async () => {
    const saved = { x: 700, z: 4500 };
    const other = { x: 800, z: 4500 };
    const navigation = useNavigationStore();
    await navigation.setWaypoint(saved);
    const ship = useStarshipStore();
    Object.assign(ship, draftFixture(saved));
    const route = ship.routePlan;
    const target = ship.landingTarget;
    const fuel = ship.fuel;
    const view = render(OrbitalMap);
    await view.findByText('Time to approach');
    let finish!: (value: LandingPreview) => void;
    shuttle.previewLandingDraft.mockImplementationOnce(() =>
      new Promise<LandingPreview>((resolve) => { finish = resolve; })
    );
    renderer.select?.(other);
    const setWaypoint = await view.findByRole('button', { name: 'Set waypoint' });
    const signal = shuttle.previewLandingDraft.mock.lastCall![1];
    const failure = failRecord('terraform-navigation-v1');
    try {
      await fireEvent.click(setWaypoint);
      await view.findByText('Waypoint not saved. Try again.');
      expect(navigation.waypoint).toEqual(saved);
      await fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' });
      view.unmount();
      expect(signal.aborted).toBe(true);
      finish(draftFixture(other));
      await Promise.resolve();
      expect(ship.routePlan).toBe(route);
      expect(ship.landingTarget).toBe(target);
      expect(ship.fuel).toBe(fuel);
      expect(shuttle.setAutopilot).not.toHaveBeenCalled();
    } finally {
      failure.mockRestore();
    }
  });
});
