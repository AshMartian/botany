import {
  Color4,
  ParticleSystem,
  Color3,
  CreateLines,
  Vector3,
  type LinesMesh,
  type PickingInfo,
} from '@babylonjs/core';
import { brushRadius, type ShovelMode } from '@/models/terrain/ShovelBrush';

let ring: LinesMesh | undefined;
const vertices = Array.from({ length: 49 }, () => Vector3.Zero());
export function hideBrush() {
  if (ring) ring.isVisible = false;
}
export function showBrush(hit: PickingInfo, mode: ShovelMode, blocked: boolean) {
  const center = hit.pickedPoint;
  const scene = hit.pickedMesh?.getScene();
  const terrain = window.terrainManager;
  if (!scene || !center || !terrain) return;
  if (ring?.isDisposed() || ring?.getScene() !== scene) ring = undefined;
  const radius = brushRadius(mode);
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
  ring.isPickable = false;
  ring.isVisible = true;
  ring.alwaysSelectAsActiveMesh = true;
  ring.color = blocked ? new Color3(1, 0.35, 0.18) : new Color3(0.36, 1, 0.94);
}

// Reuse the player's boot dust texture, without disposing the shared asset.
export function kickSoil(hit: PickingInfo) {
  const scene = hit.pickedMesh?.getScene();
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
