import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render, screen } from '@testing-library/vue';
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
}));
const shuttle = vi.hoisted(() => ({
  current: () => true,
  travel: vi.fn(),
  summon: vi.fn(),
  quote: vi.fn(() => 0.025),
  setAutopilot: vi.fn(),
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
    setWaterLevel() {
      /* Renderer stub. */
    }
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
});
