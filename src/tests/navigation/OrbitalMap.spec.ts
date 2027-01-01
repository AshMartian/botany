import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render, screen, waitFor } from '@testing-library/vue';
import { routeFixture } from '../components/flightRouteFixture';
import { failRecord } from '../persistence/gameStorage';
import { gameSaves } from '@/services/GameSaves';
import ShipPanel from '@/views/gui/ShipPanel.vue';
import type { MapPoint } from '@/models/navigation/AtlasCoordinates';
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
  previewLanding: vi.fn<(point: MapPoint) => Promise<boolean>>(),
}));
vi.mock('@/services/PersonalStarship', () => ({ getPersonalStarship: () => shuttle }));
vi.mock('@/models/navigation/PlanetRenderer', () => ({
  default: class {
    constructor(_canvas: unknown, select: typeof renderer.select) {
      renderer.select = select;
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
      renderer.dispose();
    }
  },
}));
vi.mock('@/views/gui/SurfaceSurvey.vue', () => ({
  default: { template: '<div>Surface survey stub</div>' },
}));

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
    shuttle.previewLanding.mockReset().mockImplementation(async (requestedWaypoint) => {
      const ship = useStarshipStore();
      ship.landingTarget = { ...requestedWaypoint, y: 0 };
      ship.landingTargetKind = 'terrain';
      ship.routePlan = routeFixture({ requestedWaypoint, fuelRequired: 0.05 });
      return true;
    });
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
    render(OrbitalMap);
    await fireEvent.click(screen.getByRole('button', { name: 'Summon ship to me' }));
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
      shuttle.previewLanding.mockImplementationOnce(async (requestedWaypoint) => {
        useStarshipStore().routePlan = routeFixture({
          requestedWaypoint,
          feasible: false,
          abortReason,
          travelSeconds: abortReason === 'plane-change' ? 0 : 119,
          fuelRequired: 0,
        });
        return true;
      });
      const view = render(OrbitalMap);
      await view.findByText(/orbital plane|No complete safe flight|Insufficient fuel/);
      expect(view.queryByText('Flight estimate')).toBeNull();
      expect(view.queryByText('Burn fuel')).toBeNull();
      expect(view.queryByText(/Planned burns/)).toBeNull();
      expect(view.queryByText(/200\.0%/)).toBeNull();
      expect(view.getByText(/No safe summon route/)).toBeTruthy();
      await fireEvent.click(view.getByRole('checkbox', { name: /Proceed with unverified/ }));
      for (const name of ['Fly shuttle to destination', 'Summon ship to me'])
        expect((view.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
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
    await view.findByText('Redirect estimate');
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
    await view.findByText('Flight estimate');
    shuttle.previewLanding.mockImplementationOnce(async () => {
      ship.landingTarget = null;
      ship.routePlan = null;
      ship.landingTargetStatus = 'No supported landing area nearby.';
      return false;
    });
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
});
