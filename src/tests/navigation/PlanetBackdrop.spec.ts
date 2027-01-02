import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ArcRotateCamera, MeshBuilder, NullEngine, Scene, Vector3, Matrix } from '@babylonjs/core';
import PlanetRenderer, {
  AtlasAltitudeZoom,
  createAtlasScene,
  createPlanetMarkerBatch,
  type PlanetMarkerBatch,
  ATLAS_MARKER_RADIUS,
  ATLAS_TILE_RADIUS,
} from '@/models/navigation/PlanetRenderer';
import { toGlobe, wrap } from '@/models/navigation/AtlasCoordinates';
import { latitudeScale } from '@/models/navigation/AtlasViewScale';
import { GLOBE_RADIUS } from '@/models/navigation/AtlasViewScale';
let engine: NullEngine;
let scene: Scene;
let camera: ArcRotateCamera;
let renderer: PlanetRenderer;
beforeEach(() => {
  engine = new NullEngine();
  scene = createAtlasScene(engine);
  camera = new ArcRotateCamera('backdrop', -Math.PI / 2, Math.PI / 2, 3, Vector3.Zero(), scene);
  camera.minZ = 0.01;
  const globe = MeshBuilder.CreateSphere('mars', { diameter: 5, segments: 64 }, scene);
  globe.computeWorldMatrix(true);
  renderer = Object.create(PlanetRenderer.prototype) as PlanetRenderer;
  Object.assign(renderer, {
    engine,
    scene,
    camera,
    globe,
    sites: [],
    markerDiameters: new Map(),
    markerBatches: new Map(),
    markerSignatures: new Map(),
    footprints: null,
    interactive: true,
    altitudeZoom: new AtlasAltitudeZoom(camera),
  });
});
test('east and south project to the same signed screen directions as the surface grid', () => {
  for (const point of [
    { x: 4608, z: 4608 },
    { x: 18420, z: 3000 },
    { x: 8000, z: 100 },
    { x: 8000, z: 9116 },
    { x: 64, z: 64 },
  ]) {
    renderer.setGroundView(point, 128);
    expect(renderer.getGroundView().point.z).toBeCloseTo(point.z, 4);
    camera.getViewMatrix(true);
    scene.updateTransformMatrix(true);
    const viewport = camera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight());
    const project = (x: number, z: number) => {
      const p = toGlobe({ x: wrap(x, 18432), z }, GLOBE_RADIUS);
      return Vector3.Project(
        new Vector3(p.x, p.y, p.z),
        Matrix.Identity(),
        scene.getTransformMatrix(),
        viewport
      );
    };
    const center = project(point.x, point.z),
      east = project(point.x + 16, point.z),
      south = project(point.x, point.z + 1);
    expect(east.x - center.x).toBeGreaterThan(0);
    expect(south.y - center.y).toBeGreaterThan(0);
    const flatEast = ((16 * latitudeScale(point)) / 128) * viewport.width;
    expect((east.x - center.x) / flatEast).toBeCloseTo(1, 2);
  }
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
  vi.restoreAllMocks();
});
test('backdrop synchronization preserves a fine surface span without recreating camera observers', () => {
  scene.onAfterRenderObservable.add(() => undefined);
  const observers = scene.onAfterRenderObservable.observers.length;
  renderer.setGroundView({ x: 4608, z: 4608 }, 16);
  expect(renderer.getGroundView().span).toBeCloseTo(16, 6);
  expect(camera.radius).toBeLessThan(2.53);
  expect(camera.minZ).toBeLessThan(camera.radius - GLOBE_RADIUS);
  renderer.setGroundView({ x: 5000, z: 4500 }, 128);
  expect(renderer.getGroundView().span).toBeCloseTo(128, 6);
  expect(scene.onAfterRenderObservable.observers.length).toBe(observers);
});
test('normalized backdrop picks follow the curved sphere and respect far-side occlusion', () => {
  vi.spyOn(engine, 'getHardwareScalingLevel').mockReturnValue(1.5);
  camera.getViewMatrix(true);
  const far = createPlanetMarkerBatch(scene, 'far-marker', '#ffffff', [
    { id: 'far', position: { x: 13824, z: 4608 } },
  ]);
  far.mesh.computeWorldMatrix(true);
  const globeHit = renderer.projectedPick(0.5, 0.5);
  expect(globeHit?.point.x).toBeCloseTo(4608, 3);
  expect(globeHit?.point.z).toBeCloseTo(4608, 3);
  expect(globeHit?.siteId).toBeUndefined();
  const near = createPlanetMarkerBatch(scene, 'near-marker', '#ffffff', [
    { id: 'near', position: { x: 4608, z: 4608 } },
  ]);
  near.mesh.computeWorldMatrix(true);
  expect(renderer.projectedPick(0.5, 0.5)).toEqual({
    siteId: 'near',
    point: { x: 4608, z: 4608 },
  });
  expect(renderer.projectedPick(-0.1, 0.5)).toBeNull();
});
test.each([[390, 300], [620, 274]])(
  'separates projected landing overlaps at %i × %i and clears the leader without moving its anchor',
  (width, height) => {
    vi.spyOn(engine, 'getRenderWidth').mockReturnValue(width);
    vi.spyOn(engine, 'getRenderHeight').mockReturnValue(height);
    const notify = vi.fn();
    Object.assign(renderer, { onLandingCallout: notify });
    const state = renderer as unknown as { scaleMarkers(): void };
    const refresh = () => {
      scene.updateTransformMatrix(true);
      state.scaleMarkers();
    };
    const landing = { x: 4608, z: 4608 };
    renderer.setSites([], null, [], { x: 4708, z: 4608 }, landing);
    const target = scene.getMeshByName('atlasLandingTarget')!;
    const anchor = target.position.clone();
    camera.radius = 8;
    refresh();
    expect(notify).toHaveBeenCalledWith({ x: width / 2, y: height / 2, dx: 26, dy: 26 });
    const pixels = target.scaling.x * 0.075 * height /
      (2 * (camera.radius - ATLAS_MARKER_RADIUS) * Math.tan(camera.fov / 2));
    expect(pixels).toBeCloseTo(16);
    refresh();
    expect(notify).toHaveBeenCalledOnce();
    camera.radius = 3;
    refresh();
    expect(notify).toHaveBeenLastCalledWith(null);
    expect(target.position.equals(anchor)).toBe(true);
    renderer.setFlightTrajectory({ points: [], ship: anchor });
    refresh();
    expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ x: width / 2 }));
    camera.alpha += Math.PI;
    refresh();
    expect(notify).toHaveBeenLastCalledWith(null);
    camera.alpha -= Math.PI;
    refresh();
    expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ y: height / 2 }));
    renderer.setSites([], null, [], null, null);
    expect(notify).toHaveBeenLastCalledWith(null);
    expect(target.isDisposed()).toBe(true);
  }
);

test('close-view markers remain on the surface and keep a small projected screen diameter', () => {
  camera.radius = 2.5002;
  camera.getViewMatrix(true);
  renderer.setSites([{ id: 'site', position: { x: 4608, z: 4608 } }], null, []);
  const marker = scene.getMeshByName('atlas-base-sites');
  expect(marker).not.toBeNull();
  if (!marker) throw new Error('Missing real marker batch');
  const state = renderer as unknown as {
    scaleMarkers(): void;
    markerBatches: Map<string, PlanetMarkerBatch>;
  };
  const batch = state.markerBatches.get('atlas-base-sites');
  if (!batch) throw new Error('Missing marker instance');
  const position = batch.points[0];
  expect(position.length()).toBeLessThan(camera.radius);
  state.scaleMarkers();
  // The unit sphere's instance transform stores its true world diameter.
  const transformMatrix = Matrix.FromArray(batch.matrices, 0);
  const radius = Vector3.TransformNormal(new Vector3(0.5, 0, 0), transformMatrix).length();
  scene.updateTransformMatrix(true);
  const transform = scene.getTransformMatrix();
  const viewport = camera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight());
  const left = Vector3.Project(
    position.add(new Vector3(-radius, 0, 0)),
    Matrix.Identity(),
    transform,
    viewport
  );
  const right = Vector3.Project(
    position.add(new Vector3(radius, 0, 0)),
    Matrix.Identity(),
    transform,
    viewport
  );
  expect(Math.abs(right.x - left.x)).toBeLessThan(16);
  expect(Math.abs(right.x - left.x)).toBeGreaterThan(5);
});

test('actual procedural tile vertices and markers fit inside the closest supported camera gap', () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    {} as CanvasRenderingContext2D
  );
  const terrain = renderer as unknown as {
    terrainPatch(x: number, z: number, lod: number): { mesh: import('@babylonjs/core').Mesh };
  };
  const patch = terrain.terrainPatch(35, 35, 0).mesh;
  const vertices = patch.getVerticesData('position');
  expect(vertices).not.toBeNull();
  const radii: number[] = [];
  for (let i = 0; vertices && i < vertices.length; i += 3)
    radii.push(Math.hypot(vertices[i], vertices[i + 1], vertices[i + 2]));
  expect(radii.length).toBeGreaterThan(0);
  expect(Math.max(...radii)).toBeLessThan(GLOBE_RADIUS + 0.00001);
  expect(Math.max(...radii)).toBeLessThan(ATLAS_MARKER_RADIUS);
  expect(Math.min(...radii)).toBeGreaterThan(GLOBE_RADIUS);
  expect(Math.max(...radii)).toBeCloseTo(ATLAS_TILE_RADIUS, 6);
});
