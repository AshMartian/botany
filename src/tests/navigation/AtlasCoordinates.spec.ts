import { describe, it, expect } from 'vitest';
import { VertexData } from '@babylonjs/core';
import {
  toGlobe,
  fromGlobe,
  chunkAt,
  floodRisk,
  resolveStructurePosition,
} from '@/models/navigation/AtlasCoordinates';
import { buildSurveyPositions, sampleSurvey } from '@/models/navigation/SurveyTile';
import WorldManager from '@/models/terrain/WorldManager';
import type { TerrainChunkData } from '@/stores/terrainStore';
import { computeSubtleSurfaceNoise } from '@/models/terrain/HeightmapParser';

describe('orbital atlas geography', () => {
  it('round-trips destinations, including longitude seam and near both poles', () => {
    for (const x of [0, 1, 9216, 18431])
      for (const z of [0.01, 1, 4608, 9215.99]) {
        const point = fromGlobe(toGlobe({ x, z }));
        expect(point.x).toBeCloseTo(x, 5);
        expect(point.z).toBeCloseTo(z, 5);
      }
  });
  it('places markers on the same surface point as Babylon sphere texture UVs', () => {
    const data = VertexData.CreateSphere({ segments: 8, diameter: 5 });
    for (let i = 0; i < data.positions!.length / 3; i += 19) {
      const point = toGlobe(
        {
          x: data.uvs![i * 2] * WorldManager.WORLD_WIDTH,
          z: data.uvs![i * 2 + 1] * WorldManager.WORLD_HEIGHT,
        },
        2.5
      );
      expect(point.x).toBeCloseTo(data.positions![i * 3], 5);
      expect(point.y).toBeCloseTo(data.positions![i * 3 + 1], 5);
      expect(point.z).toBeCloseTo(data.positions![i * 3 + 2], 5);
    }
  });
  it('keeps edge destinations in a valid chunk and wraps east/west', () => {
    expect(chunkAt({ x: 18432, z: 9216 })).toEqual({ x: 0, z: 71, id: '0_71' });
    expect(chunkAt({ x: -1, z: -1 })).toEqual({ x: 143, z: 0, id: '143_0' });
  });
  it('distinguishes unknown, submerged, shoreline and high ground', () => {
    expect(floodRisk(null, 256)).toBe('unknown');
    expect(floodRisk(NaN, 256)).toBe('unknown');
    expect(floodRisk(255, 256)).toBe('lowland');
    expect(floodRisk(256, 256)).toBe('lowland');
    expect(floodRisk(260, 256)).toBe('shore');
    expect(floodRisk(300, 256)).toBe('highland');
  });
  it('keeps anchored structures fixed when the active world origin moves', () => {
    const building = { position: { x: 2, z: 4 }, globalPosition: { x: 302, z: 604 } };
    expect(resolveStructurePosition(building, { x: 1000, z: 2000 })).toEqual({ x: 302, z: 604 });
    expect(resolveStructurePosition({ position: building.position }, { x: 300, z: 600 })).toEqual(
      building.globalPosition
    );
  });
});

describe('survey elevation', () => {
  it('keeps raw row orientation and uses absolute saved terrain edits', () => {
    const raw = new Uint16Array(128 * 128);
    raw.fill(1000);
    raw[0] = 2000;
    raw[127 * 128] = 5000;
    const edits = {
      width: 128,
      height: 128,
      vertexData: [{ x: 1, y: 0, height: 42 }],
    } as TerrainChunkData;
    const grid = buildSurveyPositions(raw.buffer, 2, 3, edits);
    const tile = { x: 2, z: 3, ...grid, source: 'heightmap' as const };
    // Survey borders include the same continuous surface detail as the game terrain.
    expect(sampleSurvey(tile, 256, 384)).toBeCloseTo(
      (2000 / 65535) * 512 + computeSubtleSurfaceNoise(256, 384) * 5,
      4
    );
    expect(sampleSurvey(tile, 256, 512)).toBeCloseTo(
      (5000 / 65535) * 512 + computeSubtleSurfaceNoise(256, 512) * 5,
      4
    );
    expect(sampleSurvey(tile, 256 + 128 / 127, 384)).toBeCloseTo(42, 4);
    expect(sampleSurvey(tile, 255, 384)).toBeNull();
  });
  it('never invents an elevation when data is unavailable', () => {
    expect(
      sampleSurvey({ x: 0, z: 0, positions: null, resolution: 128, source: 'unavailable' }, 10, 10)
    ).toBeNull();
  });
});
