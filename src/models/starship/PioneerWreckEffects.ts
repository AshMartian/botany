import {
  Color3,
  Color4,
  Constants,
  MeshBuilder,
  ParticleSystem,
  PBRMaterial,
  RawTexture,
  Texture,
  TransformNode,
  Vector3,
  type Scene,
} from '@babylonjs/core';

/** Fixed decorative debris. It never participates in collisions or targeting. */
export function createWreckDebris(scene: Scene, ship: TransformNode) {
  const root = new TransformNode('pioneer-wreck-debris', scene);
  root.parent = ship;
  const charred = new PBRMaterial('pioneer-wreck-char', scene);
  charred.albedoColor = Color3.FromHexString('#292624');
  charred.metallic = 0.35;
  charred.roughness = 0.95;
  const torn = new PBRMaterial('pioneer-wreck-torn-metal', scene);
  torn.albedoColor = Color3.FromHexString('#69564a');
  torn.metallic = 0.65;
  torn.roughness = 0.8;
  const fragments: Array<[number[], number[], number[], PBRMaterial]> = [
    [[0, 5.2, 2.25], [0.12, 1.9, 1.05], [0.3, 0.15, 0.24], charred],
    [[-0.05, 7.3, -2.15], [0.1, 1.2, 0.68], [-0.36, -0.25, 0.45], charred],
    [[0.1, 2.3, 2.8], [0.1, 1.15, 0.42], [0.5, 0.35, -0.55], torn],
    [[-0.1, 6.3, 1.82], [0.12, 1.3, 0.13], [0.3, 0.1, 0.7], torn],
    [[-0.16, 5.8, 1.95], [0.1, 0.85, 0.1], [-0.5, 0.3, -0.8], torn],
  ];
  for (const [position, size, rotation, material] of fragments) {
    const mesh = MeshBuilder.CreateBox(
      'pioneer-wreck-fragment',
      { width: size[0], height: size[1], depth: size[2] },
      scene
    );
    mesh.parent = root;
    mesh.position.set(position[0], position[1], position[2]);
    mesh.rotation.set(rotation[0], rotation[1], rotation[2]);
    mesh.material = material;
    mesh.metadata = { decorative: true };
    mesh.isPickable = false;
    mesh.checkCollisions = false;
  }
  // Damage the folded control surfaces without changing the intact ship model.
  for (const node of ship.getChildTransformNodes()) {
    if (node.name === 'pioneer-folding-wing-1') node.rotation.z += 0.55;
    if (node.name === 'pioneer-folding-wing--1') node.rotation.z -= 0.35;
  }
  return {
    dispose() {
      root.dispose();
      charred.dispose();
      torn.dispose();
    },
  };
}

export const WRECK_SMOKE_CAPACITY = 64;
export const WRECK_SPARK_CAPACITY = 12;
export const WRECK_EFFECT_DISTANCE = 90;

/** A single nearby plume, with bounded billboards and short intermittent sparks. */
export function createWreckParticles(scene: Scene) {
  const size = 32,
    pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const radius = Math.hypot(((x + 0.5) / size) * 2 - 1, ((y + 0.5) / size) * 2 - 1);
      pixels[i] = pixels[i + 1] = pixels[i + 2] = 255;
      pixels[i + 3] = Math.round(Math.pow(Math.max(0, 1 - radius), 2) * 255);
    }
  const texture = new RawTexture(
    pixels,
    size,
    size,
    Constants.TEXTUREFORMAT_RGBA,
    scene,
    false,
    false,
    Texture.BILINEAR_SAMPLINGMODE
  );
  const smoke = new ParticleSystem('Pioneer wreck smoke', WRECK_SMOKE_CAPACITY, scene);
  smoke.particleTexture = texture;
  smoke.emitter = Vector3.Zero();
  smoke.minEmitBox = new Vector3(-0.55, 0, -0.35);
  smoke.maxEmitBox = new Vector3(0.55, 0.3, 0.35);
  smoke.direction1 = new Vector3(-0.2, 0.8, -0.15);
  smoke.direction2 = new Vector3(0.35, 1.5, 0.2);
  smoke.minEmitPower = 0.5;
  smoke.maxEmitPower = 1.3;
  smoke.minLifeTime = 2;
  smoke.maxLifeTime = 4;
  smoke.minSize = 0.8;
  smoke.maxSize = 1.7;
  smoke.addSizeGradient(0, 0.45);
  smoke.addSizeGradient(1, 2.7);
  smoke.color1 = new Color4(0.15, 0.14, 0.13, 0.46);
  smoke.color2 = new Color4(0.27, 0.25, 0.23, 0.3);
  smoke.colorDead = new Color4(0.3, 0.28, 0.26, 0);
  smoke.gravity = new Vector3(0.16, 0.07, 0.04);
  smoke.blendMode = ParticleSystem.BLENDMODE_STANDARD;
  smoke.emitRate = 12;
  smoke.start();
  const sparks = new ParticleSystem('Pioneer wreck sparks', WRECK_SPARK_CAPACITY, scene);
  sparks.particleTexture = texture;
  sparks.emitter = Vector3.Zero();
  sparks.minEmitBox = new Vector3(-0.2, 0, -0.15);
  sparks.maxEmitBox = new Vector3(0.2, 0.15, 0.15);
  sparks.direction1 = new Vector3(-0.9, 0.5, -0.8);
  sparks.direction2 = new Vector3(0.9, 1.4, 0.8);
  sparks.minEmitPower = 1;
  sparks.maxEmitPower = 2.5;
  sparks.gravity = new Vector3(0, -3.71, 0);
  sparks.minLifeTime = 0.18;
  sparks.maxLifeTime = 0.5;
  sparks.minSize = 0.08;
  sparks.maxSize = 0.2;
  sparks.color1 = new Color4(1, 0.7, 0.25, 1);
  sparks.color2 = new Color4(1, 0.3, 0.05, 0.9);
  sparks.colorDead = new Color4(0.5, 0.1, 0.02, 0);
  sparks.blendMode = ParticleSystem.BLENDMODE_ADD;
  sparks.manualEmitCount = 0;
  sparks.start();
  let nextSpark = 0;
  return {
    update(position: Vector3, now: number) {
      (smoke.emitter as Vector3).copyFrom(position);
      (sparks.emitter as Vector3).copyFrom(position);
      if (now >= nextSpark) {
        sparks.manualEmitCount = 4;
        nextSpark = now + 3100;
      }
    },
    dispose() {
      smoke.dispose();
      sparks.dispose();
      texture.dispose();
    },
  };
}
