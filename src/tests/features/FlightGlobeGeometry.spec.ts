import { expect, it } from 'vitest';
import {
  flightGlobeBuffers,
  flightGlobeRequests,
  sampleFlightGlobeHeight,
} from '@/models/starship/FlightGlobeGeometry';
import type { LiveMapTile } from '@/models/navigation/LiveMapTypes';

const tile = (): LiveMapTile => ({
  key: 'overview',
  chart: 'raster',
  x: 0,
  z: 0,
  lod: 8,
  width: 4,
  height: 2,
  bounds: { x: 0, z: 0, width: 18432, height: 9216 },
  revision: 1,
  heights: new Float32Array([10, 20, 30, 40, 10, 20, 30, 40]),
  rgba: new Uint8ClampedArray(32),
  coverage: { native: 0, overview: 8, missing: 0 },
  waterMode: 'none',
});

it('wraps the native overview seam, clamps polar samples and preserves missing surface tops', () => {
  const source = tile();
  expect(sampleFlightGlobeHeight(source, 0, 0)).toBe(25);
  expect(sampleFlightGlobeHeight(source, 18432, 9216)).toBe(25);
  expect(sampleFlightGlobeHeight(source, 2304, 2304)).toBe(10);
  source.unavailable = new Uint8Array(8);
  source.unavailable[0] = 1;
  expect(sampleFlightGlobeHeight(source, 2304, 2304)).toBeNull();
});

it('displaces by native metres at the physical radius with no visual relief multiplier', () => {
  const source = tile();
  source.heights.fill(120);
  for (const base of [30000, 29900]) {
    const buffers = flightGlobeBuffers(source, base, 8, 4);
    for (let i = 0; i < buffers.positions.length; i += 3)
      expect(Math.hypot(...buffers.positions.subarray(i, i + 3))).toBeCloseTo(base + 120, 2);
  }
});

it('keeps detail requests bounded, integer-addressed and valid across longitude seam and poles', () => {
  for (const altitude of [0, 1000, 10000, 1000000])
    for (const point of [
      { x: 0, z: 0 },
      { x: 18431, z: 9216 },
      { x: 4000, z: 4500 },
    ]) {
      const requests = flightGlobeRequests(point, altitude, 30000);
      expect(requests.length).toBeLessThanOrEqual(9);
      expect(new Set(requests.map((r) => `${r.lod}:${r.x}:${r.z}`)).size).toBe(requests.length);
      for (const request of requests) {
        expect(Number.isInteger(request.x)).toBe(true);
        expect(request.x).toBeGreaterThanOrEqual(0);
        expect(request.x * 128 * 2 ** request.lod).toBeLessThan(18432);
        expect(request.z).toBeGreaterThanOrEqual(0);
        expect(request.z * 128 * 2 ** request.lod).toBeLessThan(9216);
      }
    }
});
