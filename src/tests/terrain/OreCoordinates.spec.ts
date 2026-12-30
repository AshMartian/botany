import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Vector3 } from '@babylonjs/core';
const frame = vi.hoisted(() => ({ origin: { x: 0, z: 0 } }));
vi.mock('@/models/terrain/WorldManager', async () => {
  const { Vector3 } = await import('@babylonjs/core');
  return {
    default: {
      WORLD_WIDTH: 18432,
      toGlobal: (p: Vector3) => new Vector3(p.x + frame.origin.x, p.y, p.z + frame.origin.z),
      toEngine: (p: Vector3) => new Vector3(p.x - frame.origin.x, p.y, p.z - frame.origin.z),
    },
  };
});
import WorldManager from '@/models/terrain/WorldManager';
import {
  activeOreFrame,
  engineToOre,
  oreGeographicAddress,
  oreGeographicPoint,
  orePointInFrame,
  orePointToEngine,
  oreToEngine,
} from '@/models/terrain/OreCoordinates';

beforeEach(() => {
  frame.origin = { x: 0, z: 0 };
  for (const property of ['terrainChart', 'toTerrain', 'terrainToEngine', 'terrainToGlobal'])
    Reflect.deleteProperty(WorldManager, property);
});

describe('ore chart feature detection and persistent waypoints', () => {
  it('falls back to raster global/engine coordinates when chart APIs are absent', () => {
    frame.origin = { x: 100, z: 200 };
    expect(activeOreFrame()).toBe('raster');
    expect(engineToOre({ x: 2, y: -8, z: 3 }).asArray()).toEqual([102, -8, 203]);
    expect(orePointToEngine({ x: 102, y: -8, z: 203 }).asArray()).toEqual([2, -8, 3]);
  });

  it('uses metric chart APIs when present and preserves inactive-frame geographic waypoints', () => {
    Reflect.set(WorldManager, 'terrainChart', 'north');
    Reflect.set(
      WorldManager,
      'toTerrain',
      (p: Vector3) => new Vector3(p.x + 100000, p.y, p.z + 200000)
    );
    Reflect.set(
      WorldManager,
      'terrainToEngine',
      (p: Vector3) => new Vector3(p.x - 100000, p.y, p.z - 200000)
    );
    Reflect.set(WorldManager, 'terrainToGlobal', (p: { x: number; z: number }) => ({
      x: p.x / 100,
      z: p.z / 100,
    }));
    expect(activeOreFrame()).toBe('north');
    expect(engineToOre({ x: 1, y: -8, z: 3 }).asArray()).toEqual([100001, -8, 200003]);
    expect(
      oreToEngine({ frame: 'north', center: { x: 100001, y: -8, z: 200003 } })?.asArray()
    ).toEqual([1, -8, 3]);
    const inactive = {
      frame: 'south' as const,
      center: { x: 5, y: -8, z: 6 },
      geographicCenter: { x: 1000, y: -8, z: 2000 },
    };
    expect(oreToEngine(inactive)).not.toBeNull();
    const waypoint = oreGeographicPoint(inactive);
    expect(waypoint).toEqual(inactive.geographicCenter);
    expect(waypoint).not.toBe(inactive.geographicCenter);
    expect(oreGeographicAddress({ x: 100000, y: -8, z: 200000 })).toEqual({
      x: 1000,
      y: -8,
      z: 2000,
    });
  });

  it('chooses the nearest copy of canonical raster longitude across origin shifts without changing persistence', () => {
    const deposit = { frame: 'raster' as const, center: { x: 18420, y: -8, z: 12 } };
    expect(orePointInFrame(deposit.center).x).toBe(-12);
    expect(oreToEngine(deposit)?.asArray()).toEqual([-12, -8, 12]);
    frame.origin = { x: 100, z: 0 };
    expect(orePointInFrame(deposit.center).x).toBe(-12);
    expect(oreToEngine(deposit)?.x).toBe(-112);
    frame.origin = { x: 18432 + 100, z: 0 };
    expect(oreToEngine(deposit)?.x).toBe(-112);
    expect(orePointInFrame(deposit.center).x).toBe(18420);
    expect(deposit.center.x).toBe(18420);
    expect(orePointInFrame({ x: -12, y: -8, z: 12 }, 'north').x).toBe(-12);
  });
});
