import { expect, test } from 'vitest';
import {
  globeFootprint,
  globeRadiusForSpan,
  latitudeScale,
  ATLAS_POLE_LIMIT,
} from '@/models/navigation/AtlasViewScale';

// Independent perspective projection of a 128-unit longitude patch centered on the view.
test('center patch width stays matched through globe to flat surface handoff', () => {
  const unitsPerRadian = 18432 / (2 * Math.PI);
  for (const span of [512, 768, 1024])
    for (const aspect of [0.5, 1, 2])
      for (const colatitude of [
        ATLAS_POLE_LIMIT,
        (64 * Math.PI) / 9216,
        0.03,
        Math.PI / 4,
        Math.PI / 2,
      ]) {
        const radius = globeRadiusForSpan(span, 0.8, aspect);
        const measured = globeFootprint(radius, 0.8, aspect);
        expect(measured.span).toBeCloseTo(span, 7);
        const halfPatchAngle = 64 / unitsPerRadian;
        const sineLatitude = Math.sin(colatitude);
        const endpointDepth =
          radius -
          2.5 *
            (sineLatitude * sineLatitude * Math.cos(halfPatchAngle) + Math.cos(colatitude) ** 2);
        const globeFraction =
          (2.5 * sineLatitude * Math.sin(halfPatchAngle)) /
          (endpointDepth * Math.tan(0.4) * aspect);
        const surfaceFraction =
          (128 * latitudeScale({ x: 0, z: (colatitude / Math.PI) * 9216 })) / measured.span;
        expect(Math.abs(surfaceFraction / globeFraction - 1)).toBeLessThan(0.005);
      }
});
test('missed viewport edge rays use a finite limb footprint', () => {
  const far = globeFootprint(16, 0.8, 2);
  expect(far.limbClamped).toBe(true);
  expect(far.edgeSpan).toBeCloseTo((2 * Math.acos(2.5 / 16) * 18432) / (2 * Math.PI), 7);
  const close = globeFootprint(globeRadiusForSpan(768, 0.8, 1), 0.8, 1);
  expect(close.limbClamped).toBe(false);
  expect(close.edgeSpan).toBeGreaterThan(close.span);
});
test('return radius is the inverse of the actual surface span, including pinch overshoot', () => {
  for (const span of [12, 96, 512, 768, 2048])
    for (const aspect of [0.5, 1.6])
      expect(globeFootprint(globeRadiusForSpan(span, 0.9, aspect), 0.9, aspect).span).toBeCloseTo(
        span,
        7
      );
});
test('scale calculations reject invalid projections and bound the polar factor', () => {
  expect(latitudeScale({ x: 0, z: 0 })).toBe(ATLAS_POLE_LIMIT);
  expect(latitudeScale({ x: 0, z: 4608 })).toBe(1);
  expect(() => globeFootprint(2.5, 0.8, 1)).toThrow();
  expect(() => globeFootprint(3, NaN, 1)).toThrow();
  expect(() => globeRadiusForSpan(0, 0.8, 1)).toThrow();
});
