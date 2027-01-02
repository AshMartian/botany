import {
  Color4,
  ParticleSystem,
  Color3,
  CreateLines,
  CreateLineSystem,
  Constants,
  Vector3,
  type LinesMesh,
  type PickingInfo,
} from '@babylonjs/core';
import { brushRadius, type ShovelMode } from '@/models/terrain/ShovelBrush';

let ring: LinesMesh | undefined;
let auger: LinesMesh | undefined;
const clear = new Color3(0.36, 1, 0.94);
const blockedColor = new Color3(1, 0.35, 0.18);
const vertices = Array.from({ length: 49 }, () => Vector3.Zero());
let lastRing:
  | {
      x: number;
      y: number;
      z: number;
      mode: ShovelMode;
      mesh: number;
      revision: number;
      at: number;
    }
  | undefined;
export function hideBrush() {
  if (ring) ring.isVisible = false;
  if (auger) auger.isVisible = false;
}
/** Reuse the already resolved action hit. One immutable 72-segment wire mesh;
 * aiming changes only its transform, never the terrain or collision buffers. */
export function showAuger(
  hit: PickingInfo,
  radius: number,
  blocked: boolean,
  shape?: { center: Vector3; verticalScale: number }
) {
  const center = shape?.center ?? hit.pickedPoint,
    scene = hit.pickedMesh?.getScene?.();
  if (ring) ring.isVisible = false;
  if (
    !scene ||
    !center ||
    !Number.isFinite(radius) ||
    radius <= 0 ||
    ![center.x, center.y, center.z].every(Number.isFinite)
  ) {
    if (auger) auger.isVisible = false;
    return;
  }
  if (auger?.isDisposed() || auger?.getScene() !== scene) auger = undefined;
  if (!auger) {
    const lines = [0, 1, 2].map((plane) =>
      Array.from({ length: 25 }, (_, i) => {
        const a = (i * Math.PI) / 12,
          c = Math.cos(a),
          s = Math.sin(a);
        return plane === 0
          ? new Vector3(c, s, 0)
          : plane === 1
            ? new Vector3(c, 0, s)
            : new Vector3(0, c, s);
      })
    );
    auger = CreateLineSystem('Auger cut envelope', { lines }, scene);
    auger.isPickable = false;
    auger.checkCollisions = false;
    auger.alwaysSelectAsActiveMesh = true;
    auger.alpha = 0.55;
    auger.metadata = { toolPreview: true, augerPreview: true };
    if (auger.material) {
      auger.material.disableDepthWrite = true;
      // The envelope includes the intended underground removal, not just its
      // visible cap. Keep the wire visible without an extra scene/render target.
      auger.material.depthFunction = Constants.ALWAYS;
    }
  }
  auger.position.copyFrom(center);
  auger.scaling.set(radius, radius * (shape?.verticalScale ?? 1), radius);
  auger.color = blocked ? blockedColor : clear;
  auger.isVisible = true;
}
export function showBrush(hit: PickingInfo, mode: ShovelMode, blocked: boolean) {
  if (auger) auger.isVisible = false;
  const center = hit.pickedPoint;
  const scene = hit.pickedMesh?.getScene?.();
  const terrain = window.terrainManager;
  if (!scene || !center || !terrain) return;
  if (ring?.isDisposed() || ring?.getScene() !== scene) {
    ring = undefined;
    lastRing = undefined;
  }
  const radius = brushRadius(mode);
  const at = performance.now(),
    revision = hit.pickedMesh!.metadata?.terrainNormalRevision ?? 0;
  if (
    !ring ||
    !lastRing ||
    mode !== lastRing.mode ||
    hit.pickedMesh!.uniqueId !== lastRing.mesh ||
    revision !== lastRing.revision ||
    at - lastRing.at >= 100 ||
    Math.hypot(center.x - lastRing.x, center.y - lastRing.y, center.z - lastRing.z) > 0.08
  ) {
    vertices.forEach((v, i) => {
      const a = (i * Math.PI) / 24,
        x = center.x + radius * Math.cos(a),
        z = center.z + radius * Math.sin(a);
      v.set(x, (terrain.sampleHeightAtEngine(x, z)?.y ?? center.y) + 0.035, z);
    });
    ring = CreateLines(
      'Shovel footprint',
      { points: vertices, updatable: true, instance: ring },
      scene
    );
    ring.position.setAll(0);
    lastRing = {
      x: center.x,
      y: center.y,
      z: center.z,
      mode,
      mesh: hit.pickedMesh!.uniqueId,
      revision,
      at,
    };
  } else ring.position.set(center.x - lastRing.x, center.y - lastRing.y, center.z - lastRing.z);
  ring.isPickable = false;
  ring.isVisible = true;
  ring.alwaysSelectAsActiveMesh = true;
  ring.color = blocked ? blockedColor : clear;
}

// Reuse the player's boot dust texture, without disposing the shared asset.
export function kickSoil(hit: PickingInfo) {
  const scene = hit.pickedMesh?.getScene?.();
  const texture = scene?.textures.find((t) => t.name.endsWith('smoke.png'));
  if (!scene || !texture || !hit.pickedPoint) return;
  const dust = new ParticleSystem('Shovel dust', 16, scene);
  dust.particleTexture = texture;
  dust.emitter = hit.pickedPoint.add(new Vector3(0, 0.08, 0));
  dust.blendMode = ParticleSystem.BLENDMODE_STANDARD;
  dust.color1 = new Color4(0.73, 0.47, 0.31, 0.58);
  dust.color2 = new Color4(0.58, 0.35, 0.22, 0.47);
  dust.colorDead = new Color4(0.65, 0.39, 0.26, 0);
  dust.minEmitBox = new Vector3(-0.09, 0, -0.09);
  dust.maxEmitBox = new Vector3(0.09, 0.03, 0.09);
  dust.minSize = 0.05;
  dust.maxSize = 0.19;
  dust.minLifeTime = 0.14;
  dust.maxLifeTime = 0.32;
  dust.direction1 = new Vector3(-1.4, 0.8, -1.4);
  dust.direction2 = new Vector3(1.4, 1.9, 1.4);
  dust.gravity = new Vector3(0, -5, 0);
  dust.manualEmitCount = 14;
  dust.updateSpeed = 0.016;
  dust.start();
  window.setTimeout(() => dust.dispose(false), 490);
}
