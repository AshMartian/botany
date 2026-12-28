import { describe, expect, it } from 'vitest';
import { miniMapMarker } from '@/models/navigation/MiniMapMarkers';
import { miniMapView } from '@/models/terrain/MiniMapView';
import { PLANET_WIDTH, projectTerrain, unprojectTerrain } from '@/models/terrain/PlanetTopology';

const target = (x: number, z: number) => ({
  id: 'target',
  kind: 'waypoint' as const,
  point: { x, z },
  label: 'Waypoint',
});

describe('minimap guidance projection', () => {
  it('places a nearby target relative to the existing player/tile offset', () => {
    const player = { x: 30, z: 30 };
    const view = miniMapView(player, 200);
    const marker = miniMapMarker(target(42, 54), player, 'raster', 200)!;
    expect(marker.left).toBeCloseTo(view.left + (12 * 200) / 384);
    expect(marker.top).toBeCloseTo(view.top + (24 * 200) / 384);
    expect(marker.edge).toBe(false);
    expect(marker.distance).toBeCloseTo(Math.hypot(12, 24));
  });

  it('uses the nearest wrapped longitude rather than pointing around the planet', () => {
    const player = { x: PLANET_WIDTH - 5, z: 4608 };
    const marker = miniMapMarker(target(7, 4608), player, 'raster', 200)!;
    const view = miniMapView(player, 200);
    expect(marker.left).toBeCloseTo(view.left + (12 * 200) / 384);
    expect(marker.top).toBeCloseTo(view.top);
    expect(marker.distance).toBeCloseTo(12);
    expect(marker.edge).toBe(false);
  });

  it.each(['north', 'south'] as const)(
    'shares the %s chart projection across the pole',
    (chart) => {
      const player = unprojectTerrain({ x: -4, z: 10 }, chart);
      const destination = unprojectTerrain({ x: 8, z: -14 }, chart);
      const view = miniMapView(projectTerrain(player, chart), 72);
      const marker = miniMapMarker(target(destination.x, destination.z), player, chart, 72, 7)!;
      expect(marker.left).toBeCloseTo(view.left + (12 * 72) / 384);
      expect(marker.top).toBeCloseTo(view.top - (24 * 72) / 384);
      expect(marker.distance).toBeCloseTo(Math.hypot(12, 24));
      expect(marker.edge).toBe(false);
    }
  );

  it('clips a distant arrow along its bearing from the player to the padded edge', () => {
    const player = { x: 20, z: 40 };
    const view = miniMapView(player, 200);
    const marker = miniMapMarker(target(2020, 1040), player, 'raster', 200, 12)!;
    expect(marker.edge).toBe(true);
    expect(Math.max(Math.abs(marker.left), Math.abs(marker.top))).toBeCloseTo(88);
    expect((marker.top - view.top) / (marker.left - view.left)).toBeCloseTo(0.5);
    expect(marker.rotation).toBeCloseTo(Math.atan2(1, 2) + Math.PI / 2);
  });

  it('keeps an arrived target at the player dot with no edge arrow', () => {
    const player = { x: 130, z: 260 };
    const view = miniMapView(player, 72);
    const marker = miniMapMarker(target(player.x, player.z), player, 'raster', 72)!;
    expect(marker.left).toBe(view.left);
    expect(marker.top).toBe(view.top);
    expect(marker.edge).toBe(false);
  });

  it('does not turn invalid geometry into a misleading marker at zero', () => {
    expect(miniMapMarker(target(NaN, 0), { x: 0, z: 0 }, 'raster', 72)).toBeNull();
    expect(miniMapMarker(target(0, Infinity), { x: 0, z: 0 }, 'north', 72)).toBeNull();
    expect(miniMapMarker(target(0, 0), { x: 0, z: 0 }, 'raster', 72, 36)).toBeNull();
  });
});
