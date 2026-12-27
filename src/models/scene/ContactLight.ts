import { Camera, Constants, Effect, PostProcess, Scene, Texture } from '@babylonjs/core';

// Sample the main pass depth attachment directly. No geometry prepass, history,
// random taps or view-space normals buffer. Opposite slopes cancel on a plane.
const name = 'settlementContact';
Effect.ShadersStore[name + 'PixelShader'] = `
precision highp float;
varying vec2 vUV;
uniform sampler2D textureSampler;
uniform highp sampler2D sceneDepth;
uniform vec3 lens;
uniform vec2 pixel;

float distanceAt(vec2 uv) {
  float z = texture2D(sceneDepth, uv).r;
  return lens.x / (1. - z * lens.y);
}


void main() {
  vec4 image = texture2D(textureSampler, vUV);
  float z = distanceAt(vUV);
  float shade = 0.;
  if(z < 42.) {
    vec2 dir = vec2(0.92388, 0.38268);
    float meters = z * lens.z;
    float stride = clamp(.72 / meters, 3., 42.);
    for(int i=0; i<10; ++i) {
      float t = (float(i)+.5)*.1;
      float span = 1.25 + stride*t*t;
      vec2 stepUV = pixel * dir * span;
      float r = span * meters;
      vec2 dz = z - vec2(distanceAt(vUV+stepUV),distanceAt(vUV-stepUV));
      vec2 horizon = dz*inversesqrt(dz*dz + r*r);
      float attenuation = 1.-smoothstep(.59,2.2,max(abs(dz.x),abs(dz.y)));
      shade += max(0.,horizon.x+horizon.y - .115)*attenuation;
      dir = mat2(.362358,.932039,-.932039,.362358) * dir;
    }
    shade *= 1. - smoothstep(20.,42.,z);
  }
  // A bounded unsharp mask restores microcontrast lost in the MSAA resolve.
  // Skip hard silhouette edges and keep the atmospheric horizon soft.
  vec3 color = image.rgb;
  if (z < 65.) {
    vec3 ns = texture2D(textureSampler, vUV + vec2(0.,pixel.y)).rgb
            + texture2D(textureSampler, vUV - vec2(0.,pixel.y)).rgb;
    vec3 ew = texture2D(textureSampler, vUV + vec2(pixel.x,0.)).rgb
            + texture2D(textureSampler, vUV - vec2(pixel.x,0.)).rgb;
    vec3 relief = color - .25*(ns+ew);
    float fade = (1.-smoothstep(.085,.30,length(relief)))*(1.-smoothstep(32.,65.,z));
    color += clamp(relief*.33,vec3(-.027),vec3(.027))*fade;
  }
  color *= (1. - min(.46, .081*shade));
  vec2 d = vUV-.5;
  color *= 1. - 0.24*dot(d,d);
  gl_FragColor = vec4(color,image.a);
}`;

const effects = new WeakMap<Scene, { dispose(): void }>();
export function setContactLight(scene: Scene, enabled: boolean) {
  const existing = effects.get(scene);
  if (existing) {
    if (!enabled) existing.dispose();
    return;
  }
  const engine = scene.getEngine();
  if (
    !enabled ||
    engine.isWebGPU ||
    engine.version !== 2 ||
    !engine.getCaps().depthTextureExtension
  )
    return;
  let camera: Camera | null = null;
  const pass = new PostProcess(
    name,
    name,
    ['lens', 'pixel'],
    ['sceneDepth'],
    1,
    null,
    Texture.BILINEAR_SAMPLINGMODE,
    engine
  );
  pass.samples = Math.min(4, engine.getCaps().maxMSAASamples);
  pass.onSizeChangedObservable.add(() => {
    const target = pass.inputTexture;
    if (!target.depthStencilTexture) {
      target.createDepthStencilTexture(
        0,
        false,
        true,
        pass.samples,
        Constants.TEXTUREFORMAT_DEPTH24_STENCIL8
      );
      target.resolveMSAADepth = true;
    }
  });
  pass.onApplyObservable.add((effect) => {
    if (!camera) return;
    const proj = camera.getProjectionMatrix().m;
    effect.setFloat3(
      'lens',
      camera.minZ,
      1 - camera.minZ / camera.maxZ,
      2 / (proj[5] * pass.height)
    );
    effect.setFloat2('pixel', 1 / pass.width, 1 / pass.height);
    effect._bindTexture('sceneDepth', pass.inputTexture.depthStencilTexture);
  });
  const attach = () => {
    if (camera === scene.activeCamera) return;
    camera?.detachPostProcess(pass);
    camera = scene.activeCamera;
    camera?.attachPostProcess(pass);
  };
  attach();
  const change = scene.onActiveCameraChanged.add(attach);
  function dispose() {
    scene.onActiveCameraChanged.remove(change);
    scene.onDisposeObservable.remove(stop);
    pass.dispose(camera ?? undefined);
    effects.delete(scene);
  }
  const stop = scene.onDisposeObservable.add(dispose);
  effects.set(scene, { dispose });
}
