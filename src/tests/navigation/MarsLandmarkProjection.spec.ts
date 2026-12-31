import { expect, it } from 'vitest';
import { Matrix, Vector3, Viewport } from '@babylonjs/core';
import { landmarkPoint, type MarsLandmark } from '@/models/navigation/MarsLandmarks';
import { PLANET_WIDTH } from '@/models/terrain/PlanetTopology';
import {
  MARS_CIRCUMFERENCE_KM,
  prepareMarsLandmark,
  projectMarsLandmark,
  type GlobeAnnotationFrame,
} from '@/models/navigation/MarsLandmarkProjection';

const feature = (latitude = 0, longitude = 0): MarsLandmark => ({
  id: 1,
  name: 'Test feature',
  latitude,
  longitude,
  diameterKm: 600,
  kind: 'Mons',
  kindCode: 'MO',
  source: '',
});
function camera(position = new Vector3(-8, 0, 0), up = Vector3.Up()): GlobeAnnotationFrame {
  const matrix = Matrix.LookAtRH(position, Vector3.Zero(), up).multiply(
    Matrix.PerspectiveFovRH(Math.PI / 3, 2, 0.01, 100)
  );
  return { matrix: matrix.m, camera: position, radius: 2.5 };
}
it('uses the actual right-handed camera projection, with east right and north up', () => {
  const globe = camera();
  for (const [lat, lon] of [
    [0, 0],
    [10, 10],
    [-10, -10],
  ]) {
    const item = prepareMarsLandmark(feature(lat, lon));
    const p = projectMarsLandmark(item, { kind: 'globe', globe, opacity: 1 }, 800, 400)!;
    const expected = Vector3.Project(
      new Vector3(item.normal.x * 2.5, item.normal.y * 2.5, item.normal.z * 2.5),
      Matrix.Identity(),
      Matrix.FromArray(Array.from(globe.matrix)),
      new Viewport(0, 0, 800, 400)
    );
    expect(p.x).toBeCloseTo(expected.x, 4);
    expect(p.y).toBeCloseTo(expected.y, 4);
    if (lon > 0) expect(p.x).toBeGreaterThan(400);
    if (lat > 0) expect(p.y).toBeLessThan(200);
  }
});
it('occludes the back hemisphere and fades before the geometric horizon', () => {
  const globe = camera(),
    frame = { kind: 'globe' as const, globe, opacity: 1 };
  expect(projectMarsLandmark(prepareMarsLandmark(feature(0, 180)), frame, 800, 400)).toBeNull();
  const near = projectMarsLandmark(prepareMarsLandmark(feature(0, 70)), frame, 800, 400)!;
  expect(near.horizonAlpha).toBeGreaterThan(0);
  expect(near.horizonAlpha).toBeLessThan(1);
});
it('keeps physical feature scale at polar camera orientations instead of reading one matrix cell', () => {
  const globe = camera(new Vector3(0, 8, 0), new Vector3(0, 0, -1));
  const p = projectMarsLandmark(
    prepareMarsLandmark(feature(85, 0)),
    { kind: 'globe', globe, opacity: 1 },
    800,
    400
  )!;
  expect(p.diameterPixels).toBeGreaterThan(20);
});
it('wraps east/west seam centres to the nearest surface copy without mirroring latitude', () => {
  const item = prepareMarsLandmark(feature(10, -1));
  expect(item.point).toEqual(landmarkPoint(feature(10, -1)));
  const frame = {
    kind: 'surface' as const,
    center: landmarkPoint(feature(0, 1)),
    span: 600,
    latitudeScale: 1,
    opacity: 1,
  };
  const p = projectMarsLandmark(item, frame, 800, 400)!;
  expect(p.x).toBeGreaterThan(0);
  expect(p.x).toBeLessThan(400);
  expect(p.y).toBeLessThan(200);
  expect(p.diameterPixels).toBeCloseTo(
    (((600 / MARS_CIRCUMFERENCE_KM) * PLANET_WIDTH) / 600) * 800
  );
});
it('follows the rendered relief radius and does not mutate geometry or matrices', () => {
  const globe = camera(),
    original = Array.from(globe.matrix),
    item = prepareMarsLandmark(feature(10, 10));
  const flat = projectMarsLandmark(item, { kind: 'globe', globe, opacity: 1 }, 800, 400)!;
  const raised = projectMarsLandmark(
    item,
    {
      kind: 'globe',
      globe: { ...globe, relief: { width: 2, height: 2, heights: new Float32Array(4).fill(512) } },
      opacity: 1,
    },
    800,
    400
  )!;
  expect(raised.x).toBeGreaterThan(flat.x);
  expect(raised.y).toBeLessThan(flat.y);
  expect(Array.from(globe.matrix)).toEqual(original);
});
it('does not project invalid view extents or invisible phases', () => {
  const item = prepareMarsLandmark(feature());
  expect(
    projectMarsLandmark(
      item,
      { kind: 'surface', center: item.point, span: 0, latitudeScale: 1, opacity: 1 },
      800,
      400
    )
  ).toBeNull();
  expect(
    projectMarsLandmark(item, { kind: 'globe', globe: camera(), opacity: 0 }, 800, 400)
  ).toBeNull();
});
