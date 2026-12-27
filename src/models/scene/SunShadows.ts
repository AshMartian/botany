import { buildingShadowTest } from '../building/BuildingBounds';
import { AbstractMesh, DirectionalLight, Ray, ShadowGenerator, Vector3 } from '@babylonjs/core';

// A single 6.25 cm/texel footprint. Light-space rounding keeps stationary edges
// anchored while the camera moves. A distant ore deposit cannot dilute resolution.
const groundSpan = 64;
// Keep light-space snapping, direct light and the atmospheric aureole aligned.
export const sunDirection = new Vector3(-1, -0.76, 0.56).normalize();
const right = Vector3.Cross(Vector3.Up(), sunDirection).normalize();
const up = Vector3.Cross(sunDirection, right).normalize();

export function positionSun(light: DirectionalLight, focus: Vector3, size: number) {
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
    positionSun(light, focus, size);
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
