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

const renderer = vi.hoisted(() => ({
  select: null as null | ((point: { x: number; z: number }, id?: string) => void),
  dispose: vi.fn(),
}));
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
    focus() {}
    setDestination() {}
    setSites() {}
    setWaterLevel() {}
    setVisible() {}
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
    const transfer = screen.getByRole('button', { name: 'Prototype transfer to destination' });
    expect((transfer as HTMLButtonElement).disabled).toBe(true);
    await fireEvent.click(
      screen.getByRole('checkbox', { name: 'Proceed with unverified elevation' })
    );
    await fireEvent.click(transfer);
    expect(window.game?.teleportToVirtualPosition).toHaveBeenCalledOnce();
    expect((await screen.findByRole('alert')).textContent).toContain('Transfer failed');
    expect(useAppStore().mapOpen).toBe(true);
  });
  it('reports the actual transfer rejection while retaining the destination for retry', async () => {
    const failure = new Error('Pre-spawner transfer failure');
    vi.mocked(window.game!.teleportToVirtualPosition).mockRejectedValue(failure);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      render(OrbitalMap);
      await fireEvent.click(
        screen.getByRole('checkbox', { name: 'Proceed with unverified elevation' })
      );
      await fireEvent.click(
        screen.getByRole('button', { name: 'Prototype transfer to destination' })
      );
      expect((await screen.findByRole('alert')).textContent).toContain(
        'Destination retained for retry'
      );
      expect(error).toHaveBeenCalledWith('Atlas transfer failed:', failure);
      expect(useAppStore().mapOpen).toBe(true);
    } finally {
      error.mockRestore();
    }
  });
  it('restores the atlas lifecycle on keyboard close and disposal', async () => {
    const view = render(OrbitalMap);
    await fireEvent.keyDown(document, { code: 'Escape', key: 'Escape' });
    expect(useAppStore().mapOpen).toBe(false);
    view.unmount();
    expect(renderer.dispose).toHaveBeenCalled();
  });
});
