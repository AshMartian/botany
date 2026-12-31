import { describe, expect, it } from 'vitest';
import { toGeographicDegrees } from '@/models/terrain/PlanetTopology';
import {
  landmarkPoint,
  marsLandmarks,
  marsLandmarkProvenance,
} from '@/models/navigation/MarsLandmarks';

describe('ported Mars Gazetteer selection', () => {
  it('preserves the complete local selection, unique IDs and official Unicode names', () => {
    expect(marsLandmarks).toHaveLength(619);
    expect(new Set(marsLandmarks.map((feature) => feature.id)).size).toBe(619);
    expect(marsLandmarks.some((feature) => feature.name === 'Olympia Rupēs')).toBe(true);
    expect(marsLandmarks.some((feature) => feature.name === 'Grjótá Valles')).toBe(true);
    expect(marsLandmarks.some((feature) => feature.name === 'Jezero')).toBe(false);
    expect(marsLandmarkProvenance.sha256).toBe(
      '3c8527c0d1cc46055b2efc31704297148b6994c30bc6e02355039758a436db3c'
    );
    expect(marsLandmarkProvenance.legacyLayers).toHaveLength(4);
    for (const feature of marsLandmarks) {
      expect(feature.latitude).toBeGreaterThanOrEqual(-90);
      expect(feature.latitude).toBeLessThanOrEqual(90);
      expect(feature.longitude).toBeGreaterThanOrEqual(-180);
      expect(feature.longitude).toBeLessThan(180);
      expect(feature.diameterKm).toBeGreaterThan(0);
      expect(feature.source).toMatch(/^http:\/\/planetarynames\.wr\.usgs\.gov\/Feature\/\d+$/);
    }
  });

  it.each([
    {
      name: 'Olympus Mons',
      id: 275,
      latitude: 18.6527588903,
      longitude: -133.80250669,
      diameter: 610.13,
      x: 2365.311657472,
      z: 3652.9787448166403,
    },
    {
      name: 'Valles Marineris',
      id: 620,
      latitude: -14.0058685732,
      longitude: -58.587674103,
      diameter: 3761.28,
      x: 6216.311085926402,
      z: 5325.10047094784,
    },
    {
      name: 'Gale',
      id: 824,
      latitude: -5.3672,
      longitude: 137.811,
      diameter: 154.084,
      x: 16271.9232,
      z: 4882.80064,
    },
  ])('retains $name at its original geographic address and hemisphere', (expected) => {
    const feature = marsLandmarks.find((row) => row.name === expected.name);
    if (!feature) throw new Error(`Missing original landmark ${expected.name}`);
    expect(feature.id).toBe(expected.id);
    expect(feature.latitude).toBe(expected.latitude);
    expect(feature.longitude).toBeCloseTo(expected.longitude, 11);
    expect(feature.diameterKm).toBe(expected.diameter);
    const point = landmarkPoint(feature);
    expect(point.x).toBeCloseTo(expected.x, 8);
    expect(point.z).toBeCloseTo(expected.z, 8);
    const physical = toGeographicDegrees(point);
    expect(physical.latitude).toBeCloseTo(expected.latitude, 8);
    expect(physical.longitude).toBeCloseTo(expected.longitude, 8);
  });

  it('registers Greenwich at mid-raster, the antimeridian at the seam, and canonical poles', () => {
    expect(landmarkPoint({ latitude: 0, longitude: 0 })).toEqual({ x: 9216, z: 4608 });
    expect(landmarkPoint({ latitude: 0, longitude: -180 })).toEqual({ x: 0, z: 4608 });
    expect(landmarkPoint({ latitude: 45, longitude: 90 })).toEqual({ x: 13824, z: 2304 });
    expect(landmarkPoint({ latitude: -45, longitude: -90 })).toEqual({ x: 4608, z: 6912 });
    for (const longitude of [-720, 0, 180, 360, 900]) {
      expect(landmarkPoint({ latitude: 90, longitude })).toEqual({ x: 0, z: 0 });
      expect(landmarkPoint({ latitude: -90, longitude })).toEqual({ x: 0, z: 9216 });
    }
    expect(landmarkPoint({ latitude: 0, longitude: 360 })).toEqual(
      landmarkPoint({ latitude: 0, longitude: 0 })
    );
  });

  it.each([
    { latitude: 91, longitude: 0 },
    { latitude: -91, longitude: 0 },
    { latitude: NaN, longitude: 0 },
    { latitude: Infinity, longitude: 0 },
    { latitude: 0, longitude: NaN },
    { latitude: 0, longitude: Infinity },
  ])(
    'rejects invalid coordinate $latitude, $longitude instead of moving it to an unrelated site',
    (coordinate) => {
      expect(() => landmarkPoint(coordinate)).toThrow(/Invalid Mars geographic coordinate/);
    }
  );
});
