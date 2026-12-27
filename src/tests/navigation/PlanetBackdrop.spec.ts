import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ArcRotateCamera, MeshBuilder, NullEngine, Scene, Vector3, Matrix } from '@babylonjs/core';
import PlanetRenderer, {
  AtlasAltitudeZoom,
  createAtlasScene,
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
  const far = MeshBuilder.CreateSphere('far-marker', { diameter: 0.025 }, scene);
  far.position.set(0, 0, GLOBE_RADIUS + 0.0000001);
  far.metadata = { siteId: 'far' };
  far.computeWorldMatrix(true);
  const globeHit = renderer.projectedPick(0.5, 0.5);
  expect(globeHit?.point.x).toBeCloseTo(4608, 3);
  expect(globeHit?.point.z).toBeCloseTo(4608, 3);
  expect(globeHit?.siteId).toBeUndefined();
  const near = MeshBuilder.CreateSphere('near-marker', { diameter: 0.025 }, scene);
  near.position.set(0, 0, -GLOBE_RADIUS - 0.0000001);
  near.metadata = { siteId: 'near' };
  near.computeWorldMatrix(true);
  expect(renderer.projectedPick(0.5, 0.5)?.siteId).toBe('near');
  expect(renderer.projectedPick(-0.1, 0.5)).toBeNull();
});
test('close-view markers remain on the surface and keep a small projected screen diameter', () => {
  camera.radius = 2.5002;
  camera.getViewMatrix(true);
  renderer.setSites([{ id: 'site', position: { x: 4608, z: 4608 } }], null, []);
  const marker = scene.getMeshByName('site-site');
  expect(marker).not.toBeNull();
  if (!marker) throw new Error('Missing real marker mesh');
  expect(marker.position.length()).toBeLessThan(camera.radius);
  const scale = renderer as unknown as { scaleMarkers(): void };
  scale.scaleMarkers();
  marker.computeWorldMatrix(true);
  const radius = marker.getBoundingInfo().boundingBox.extendSizeWorld.x;
  scene.updateTransformMatrix(true);
  const transform = scene.getTransformMatrix();
  const viewport = camera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight());
  const left = Vector3.Project(
    marker.position.add(new Vector3(-radius, 0, 0)),
    Matrix.Identity(),
    transform,
    viewport
  );
  const right = Vector3.Project(
    marker.position.add(new Vector3(radius, 0, 0)),
    Matrix.Identity(),
    transform,
    viewport
  );
  expect(Math.abs(right.x - left.x)).toBeLessThan(16);
  expect(Math.abs(right.x - left.x)).toBeGreaterThan(5);
});
