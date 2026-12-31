import {
  DirectionalLight,
  MaterialPluginBase,
  type Scene,
  type StandardMaterial,
  type UniformBuffer,
  Vector3,
  Vector4,
} from '@babylonjs/core';
import { sunAtGlobe } from '../MarsClimate';
import { PLANET_HEIGHT, PLANET_WIDTH } from '../terrain/PlanetTopology';
import { toGlobe } from './AtlasCoordinates';
import { GLOBE_RADIUS } from './AtlasViewScale';

// One frame for the overview, foliage, streamed tiles and relief. Markers
// remain unshaded. The close-up survey fades back to its exact map colors.
const frames = new WeakMap<Scene, Vector4>();
export function trackGlobeSun(scene: Scene, subsolar = sunAtGlobe) {
  const frame = new Vector4(0, 0, 0, 0);
  frames.set(scene, frame);
  const sun = new DirectionalLight('atlasSun', new Vector3(-1, 0, 0), scene);
  sun.intensity = 0.8;
  sun.diffuse.set(1, 0.9, 0.81);
  scene.onBeforeRenderObservable.add(() => {
    const point = subsolar();
    const { x, y, z } = toGlobe(
      {
        x: (point.longitude * PLANET_WIDTH) / 360,
        z: ((90 - point.latitude) * PLANET_HEIGHT) / 180,
      },
      1
    );
    const altitude = (scene.activeCamera?.position.length() ?? 0) - GLOBE_RADIUS;
    const weight = Math.min(1, Math.max(0, (altitude - 0.1) / 0.6));
    frame.set(x, y, z, weight);
    sun.direction.set(-x, -y, -z);
  });
  return sun;
}

export class GlobeSun extends MaterialPluginBase {
  constructor(material: StandardMaterial) {
    super(material, 'GlobeSun', 170, {}, true, true);
    this.doNotSerialize = true;
  }
  getClassName() {
    return 'GlobeSun';
  }
  getUniforms() {
    return {
      ubo: [{ name: 'atlasSunFrame', size: 4, type: 'vec4' }],
      fragment: 'uniform vec4 atlasSunFrame;',
    };
  }
  bindForSubMesh(buffer: UniformBuffer, scene: Scene) {
    const frame = frames.get(scene);
    if (frame) buffer.updateVector4('atlasSunFrame', frame);
    else buffer.updateFloat4('atlasSunFrame', 0, 0, 0, 0);
  }
  getCustomCode(stage: string) {
    if (stage !== 'fragment') return null;
    return {
      CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: `
        float ttElevation = dot(normalize(vPositionW),atlasSunFrame.xyz);
        float ttDay = smoothstep(-.11, .08, ttElevation);
        vec3 ttNight = vec3(.008,.017,.045) + color.rgb * vec3(.22,.33,.54);
        vec3 ttLit = color.rgb * (.78 + .22*smoothstep(.0,.7,ttElevation));
        vec3 ttOrbital = mix(ttNight, ttLit, ttDay) + vec3(.085,.032,.014) * (4.*ttDay*(1.-ttDay));
        color.rgb = mix(color.rgb, ttOrbital, atlasSunFrame.w);
      `,
    };
  }
}
