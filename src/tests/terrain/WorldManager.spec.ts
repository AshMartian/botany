import { describe, it, expect, beforeEach } from 'vitest';
import { Vector3 } from '@babylonjs/core';
import WorldManager from '@/models/terrain/WorldManager';

describe('WorldManager', () => {
  beforeEach(() => {
    WorldManager.initialize(new Vector3(1000, 10, 2000));
  });

  it('round-trips between global and engine coordinates', () => {
    const globalPos = new Vector3(1128, 25, 2256);
    const enginePos = WorldManager.toEngine(globalPos);
    expect(enginePos.x).toBe(128);
    expect(enginePos.y).toBe(25);
    expect(enginePos.z).toBe(256);

    const backToGlobal = WorldManager.toGlobal(enginePos);
    expect(backToGlobal.x).toBe(1128);
    expect(backToGlobal.y).toBe(25);
    expect(backToGlobal.z).toBe(2256);
  });

  it('computes chunk coordinates from global position', () => {
    const chunk = WorldManager.getChunkCoordinates(new Vector3(260, 0, 512));
    expect(chunk).toEqual({ x: 2, y: 4 });
  });

  it('safely handles non-finite inputs', () => {
    const fallbackGlobal = WorldManager.toGlobal(new Vector3(NaN, 0, 0));
    expect(fallbackGlobal.x).toBe(1000);
    expect(fallbackGlobal.z).toBe(2000);

    const fallbackEngine = WorldManager.toEngine(new Vector3(Infinity, 0, 0));
    expect(fallbackEngine.x).toBe(0);
    expect(fallbackEngine.y).toBe(0);
    expect(fallbackEngine.z).toBe(0);
  });
});
