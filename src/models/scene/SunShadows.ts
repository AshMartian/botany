import { frameHeadingDelta, type TerrainChart, type PlanetPoint } from '../terrain/PlanetTopology';
import { buildingShadowTest } from '../building/BuildingBounds';
import { AbstractMesh, DirectionalLight, Ray, ShadowGenerator, Vector3 } from '@babylonjs/core';

// A single 6.25 cm/texel footprint. Light-space rounding keeps stationary edges
// anchored while the camera moves. A distant ore deposit cannot dilute resolution.
const groundSpan = 64;
export const daylightLevels = { direct: 2.62, bounce: 0.6 } as const;
// Initial light for scene setup and standalone model previews.
export const sunDirection = new Vector3(-1, -0.76, 0.56).normalize();
// The raster faces +X east and -Z north. On the caps true north turns with
// longitude. Rotating the local basis keeps the sun continuous over a pole.
export function localSun(
  sun: { east: number; north: number; up: number },
  point: PlanetPoint,
  chart: TerrainChart,
  result: Vector3
) {
  const angle = frameHeadingDelta('raster', chart, point);
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  return result.set(sun.east * cos - sun.north * sin, sun.up, -sun.east * sin - sun.north * cos);
}

function positionSun(
  light: DirectionalLight,
  focus: Vector3,
  size: number,
  right: Vector3,
  up: Vector3
) {
  Vector3.CrossToRef(Vector3.UpReadOnly, light.direction, right);
  if (right.lengthSquared() < 1e-12) right.set(1, 0, 0);
  else right.normalize();
  Vector3.CrossToRef(light.direction, right, up);
  light.direction.scaleToRef(-70, light.position);
  light.position.addInPlace(focus);
  const texel = (light.shadowFrustumSize || groundSpan) / size;
  for (const axis of [right, up]) {
    const distance = Vector3.Dot(focus, axis);
    axis.scaleAndAddToRef(Math.round(distance / texel) * texel - distance, light.position);
  }
}

export function focusShadows(light: DirectionalLight, generator: ShadowGenerator) {
  let span = groundSpan;
  light.shadowFrustumSize = span;
  light.autoCalcShadowZBounds = false;
  light.shadowMinZ = 1;
  light.shadowMaxZ = 150;
  const map = generator.getShadowMap();
  if (!map) return;
  const scene = light.getScene();
  const size = map.getSize().width;
  const focus = Vector3.Zero();
  const right = Vector3.Zero();
  const up = Vector3.Zero();
  const ray = Ray.Zero();
  scene.onBeforeRenderObservable.add(() => {
    const cam = scene.activeCamera;
    if (!cam || !scene.shadowsEnabled) return;
    // A FreeCamera target is a look point that can be hundreds of metres away.
    if (cam.parent) cam.getWorldMatrix().getTranslationToRef(focus);
    else focus.copyFrom(cam.position);
    // Above the rooftops, centre the same map on the ground in view.
    // Fixed levels preserve texel snapping as altitude changes.
    const ground = window.terrainManager?.sampleHeightAtEngine(focus.x, focus.z)?.y;
    const height = ground === undefined ? 0 : focus.y - ground;
    span = groundSpan;
    if (height > 10 && ground !== undefined) {
      const forward = cam.getForwardRayToRef(ray, 1).direction;
      const distance = Math.min(105, height / Math.max(0.34, -forward.y));
      focus.x += distance * forward.x;
      focus.z += distance * forward.z;
      focus.y = (window.terrainManager?.sampleHeightAtEngine(focus.x, focus.z)?.y ?? ground) + 5;
      span = height > 30 ? 144 : 104;
    }
    if (light.shadowFrustumSize !== span) light.shadowFrustumSize = span;
    positionSun(light, focus, size, right, up);
  });

  // Preserve Babylon's authoritative registration list for unloading and quality switches.
  // Test light-space bounds, not camera visibility (offscreen roofs can cast into view).
  const nearby: AbstractMesh[] = [];
  const diff = Vector3.Zero();
  function intersects(center: Vector3, extent: number) {
    center.subtractToRef(focus, diff);
    // Include the PCF footprint and the light's half-texel snapping offset.
    const radius = extent + (2 * span) / size;
    return (
      Math.abs(Vector3.Dot(diff, right)) <= span / 2 + radius &&
      Math.abs(Vector3.Dot(diff, up)) <= span / 2 + radius &&
      Math.abs(Vector3.Dot(diff, light.direction)) <= 80 + radius
    );
  }
  map.getCustomRenderList = (_, meshes, count) => {
    nearby.length = 0;
    const inRange = buildingShadowTest(intersects);
    for (let i = 0; meshes && i < count; i++) {
      const mesh = meshes[i];
      if (!inRange(mesh) || !mesh.isVisible || !mesh.isEnabled() || mesh.visibility <= 0) continue;
      // Animated casters can be outside the camera's active mesh set.
      if (mesh.metadata?.type === 'placedBuilding') mesh.computeWorldMatrix();
      const sphere = mesh.getBoundingInfo().boundingSphere;
      if (!intersects(sphere.centerWorld, sphere.radiusWorld)) continue;
      nearby.push(mesh);
    }
    return nearby;
  };
}
