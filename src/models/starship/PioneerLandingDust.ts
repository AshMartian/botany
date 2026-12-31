import {
  ParticleSystem,
  RawTexture,
  Texture,
  Constants,
  Color4,
  Vector3,
  type Scene,
} from '@babylonjs/core';
export function landingDustStrength(altitude: number, thrust: number) {
  return Math.max(0, Math.min(1, 1 - altitude / 14)) * Math.max(0, Math.min(1, thrust));
}
/** One bounded particle pool, depth-tested soft dust; never a collider or an
 * opaque fullscreen overlay. Wind carries the residual cloud past touchdown. */
export function createPioneerLandingDust(scene: Scene) {
  const size = 32,
    data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4,
        r = Math.hypot(((x + 0.5) / size) * 2 - 1, ((y + 0.5) / size) * 2 - 1);
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = Math.round(Math.pow(Math.max(0, 1 - r), 2) * 255);
    }
  const texture = new RawTexture(
    data,
    size,
    size,
    Constants.TEXTUREFORMAT_RGBA,
    scene,
    false,
    false,
    Texture.BILINEAR_SAMPLINGMODE
  );
  const dust = new ParticleSystem('Pioneer landing dust', 180, scene);
  dust.particleTexture = texture;
  dust.emitter = Vector3.Zero();
  dust.minEmitBox = new Vector3(-1.8, 0, -1.8);
  dust.maxEmitBox = new Vector3(1.8, 0.12, 1.8);
  dust.direction1 = new Vector3(-1, 0.08, -1);
  dust.direction2 = new Vector3(1, 0.25, 1);
  dust.minEmitPower = 2;
  dust.maxEmitPower = 8;
  dust.gravity = new Vector3(0.9, 0.04, 0.35);
  dust.minLifeTime = 0.6;
  dust.maxLifeTime = 1.5;
  dust.minSize = 0.7;
  dust.maxSize = 1.7;
  dust.addSizeGradient(0, 0.6);
  dust.addSizeGradient(1, 3.4);
  dust.color1 = new Color4(0.66, 0.37, 0.22, 0.55);
  dust.color2 = new Color4(0.52, 0.28, 0.15, 0.38);
  dust.colorDead = new Color4(0.57, 0.34, 0.23, 0);
  dust.blendMode = ParticleSystem.BLENDMODE_STANDARD;
  dust.emitRate = 0;
  dust.isLocal = false;
  let running = false,
    quiet = 0;
  return {
    system: dust,
    get active() {
      return running;
    },
    update(position: Vector3, ground: number, thrust: number, dt: number) {
      const strength = landingDustStrength(position.y - ground, thrust);
      if (strength > 0.015) {
        if (!running) {
          dust.start();
          running = true;
        }
        quiet = 0;
        dust.emitter = new Vector3(position.x, ground + 0.12, position.z);
        dust.emitRate = 160 * strength;
      } else {
        dust.emitRate = 0;
        quiet += dt;
        if (running && quiet > 1.6) {
          dust.stop();
          running = false;
        }
      }
    },
    dispose() {
      dust.dispose();
      texture.dispose();
    },
  };
}
