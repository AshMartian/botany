import {
  MaterialPluginBase,
  PBRMaterial,
  RawTexture,
  type Scene,
  Texture,
  type UniformBuffer,
} from '@babylonjs/core';
import alea from 'alea';
import { domeProfile } from './DomeProfile';
import { applyGlassOptics } from './GlassOptics';
import { toRaw } from 'vue';

const side = 512;
const atlas = new WeakMap<Scene, RawTexture>();

// Multi-source shortest paths on the cell walls. A horizontal wrap joins
// neighbours across the UV seam. Vertical travel always starts at the soil.
// Integer costs keep this a small bucket queue, calculated once, off the
// render loop. A high cost through cell centres lets each side of a fork
// advance on its own and meet again above the cell.
export function traceVeins(pixels: Uint8ClampedArray, size: number) {
  const width = size / 2;
  const cost = new Uint8Array(width * width);
  const time = new Uint32Array(cost.length).fill(0xffffffff);
  const queue: number[][] = [];
  const source = (i: number) => 8 * (i + Math.floor(i / width) * width);
  for (let i = 0; i < cost.length; i++) {
    const p = source(i);
    const gap = Math.min(pixels[p], pixels[p + 4], pixels[p + size * 4], pixels[p + size * 4 + 4]);
    cost[i] = gap < 56 ? 1 : gap < 79 ? 3 : 12;
    if (i < width) {
      time[i] = 0;
      (queue[0] ??= []).push(i);
    }
  }
  function visit(i: number, t: number, step: number) {
    if (i < 0 || i >= cost.length) return;
    const next = t + step * cost[i];
    if (next >= time[i]) return;
    time[i] = next;
    (queue[next] ??= []).push(i);
  }
  let last = 1;
  for (let t = 0; t < queue.length; t++) {
    for (const i of queue[t] ?? []) {
      if (time[i] !== t) continue;
      if (cost[i] === 1) last = t;
      const left = i % width === 0 ? i + width - 1 : i - 1;
      const right = (i + 1) % width === 0 ? i + 1 - width : i + 1;
      visit(left, t, 3);
      visit(right, t, 3);
      for (const dy of [-width, width]) {
        visit(i + dy, t, 2);
        visit(left + dy, t, 3);
        visit(right + dy, t, 3);
      }
    }
  }
  for (let i = 0; i < time.length; i++) {
    const p = source(i) + 1;
    const value = (255 * time[i]) / last;
    pixels[p] = pixels[p + 4] = pixels[p + size * 4] = pixels[p + size * 4 + 4] = value;
  }
}

// A periodic value field for the thickness of the wall. Separate it from
// the seed stream for the veins so a new finish keeps each cell in place.
function thicknessNoise() {
  const random = alea('spore/wall');
  const levels = [4, 9, 21, 46].map((size, i) => ({
    size,
    weight: [0.54, 0.26, 0.14, 0.06][i],
    values: Float32Array.from({ length: size * size }, () => random() - 0.5),
  }));
  const fade = (t: number) => t * t * (3 - 2 * t);
  return (u: number, v: number) => {
    let value = 0;
    for (const { size, weight, values } of levels) {
      const x = u * size,
        y = v * size;
      const i = Math.floor(x),
        j = Math.floor(y);
      const next = (i + 1) % size;
      const a = j * size,
        b = ((j + 1) % size) * size;
      const s = fade(x - i),
        t = fade(y - j);
      const top = values[a + i] * (1 - s) + values[a + next] * s;
      const bottom = values[b + i] * (1 - s) + values[b + next] * s;
      value += weight * (top * (1 - t) + bottom * t);
    }
    return value;
  };
}

// Periodic cellular distance field. R stores the distance to a vein, G the
// arrival time from the roots, B the thickness of the wall and A fine surface grain.
// Bake once for the entire colony, including its small daughter domes.
function cellTexture(scene: Scene) {
  scene = toRaw(scene);
  const cached = atlas.get(scene);
  if (cached) return cached;
  const rand = alea('spore/reticulum');
  const thickness = thicknessNoise();
  const columns = 10,
    rows = 7;
  const sites = Array.from({ length: columns * rows }, () => ({
    x: 0.04 + 0.92 * rand(),
    y: 0.04 + 0.92 * rand(),
    weight: 0.72 + rand() * 0.56,
  }));
  const pixels = new Uint8ClampedArray(side * side * 4);
  for (let j = 0; j < side; j++) {
    const v = (j + 0.5) / side;
    for (let i = 0; i < side; i++) {
      const u = (i + 0.5) / side;
      const a = Math.PI * 2 * u,
        b = Math.PI * 2 * v;
      const x = u * columns + 0.22 * Math.sin(3 * b + a) + 0.063 * Math.sin(5 * a - 6 * b);
      const y = v * rows + 0.16 * Math.sin(3 * a - b) + 0.047 * Math.cos(7 * a + 3 * b);
      let first = Infinity,
        second = Infinity,
        third = Infinity;
      for (let r = Math.floor(y) - 2; r <= Math.floor(y) + 2; r++) {
        const row = ((r + rows) % rows) * columns;
        for (let c = Math.floor(x) - 2; c <= Math.floor(x) + 2; c++) {
          const p = sites[row + ((c + columns) % columns)];
          const d = ((x - c - p.x) ** 2 + (y - r - p.y) ** 2) * p.weight;
          if (d < third) {
            third = Math.max(second, d);
            second = Math.max(first, Math.min(second, d));
            first = Math.min(first, d);
          }
        }
      }
      first = Math.sqrt(first);
      second = Math.sqrt(second);
      // Widen the junction between three cells into a rounded fillet.
      const blend = Math.max(0, 0.47 - Math.sqrt(third) + second);
      const gap = second - first - (blend * blend) / (4 * 0.47);
      const at = 4 * (j * side + i);
      pixels[at] = 35 + gap * 410;
      pixels[at + 2] = 128 + 355 * thickness(u, v) + 19 * Math.sin(3 * a + 2 * b);
      pixels[at + 3] = rand() * 255;
    }
  }
  traceVeins(pixels, side);
  const map = RawTexture.CreateRGBATexture(
    new Uint8Array(pixels.buffer),
    side,
    side,
    scene,
    true,
    false,
    Texture.TRILINEAR_SAMPLINGMODE
  );
  map.name = 'Living membrane / cellular relief';
  map.gammaSpace = false;
  map.wrapU = Texture.WRAP_ADDRESSMODE;
  map.wrapV = Texture.CLAMP_ADDRESSMODE;
  atlas.set(scene, map);
  return map;
}

// Keep the game's PBR lights, shadows, atmosphere and image processing. Use
// the texture as a height field so veins stay legible even at grazing angles.
export class Membrane extends MaterialPluginBase {
  constructor(
    material: PBRMaterial,
    private readonly hasBuds = false
  ) {
    super(material, 'Membrane', 161, {}, true, true);
    this.doNotSerialize = true;
    material.albedoTexture = cellTexture(material.getScene());
    material.useAlphaFresnel = false;
    // Draw the inner surface first. Interleaved latitude rings otherwise leave
    // stripes where opposite translucent faces overlap near the crown.
    material.separateCullingPass = true;
    this.shell = material;
    this.growth = 1;
    material.specularIntensity = 0.7;
    material.roughness = 0.35;
    applyGlassOptics(material, true);
  }
  private readonly shell: PBRMaterial;
  private age = 1;
  private vitality = 1;
  get growth() {
    return this.age;
  }
  set growth(value: number) {
    this.age = value;
    this.transmit();
  }
  get health() {
    return this.vitality;
  }
  set health(value: number) {
    this.vitality = value;
    this.transmit();
  }
  // Babylon uses the material alpha, not the fragment output, in its
  // stochastic shadow pass. Young and dead shells intercept more sun.
  private transmit() {
    const clear = Math.min(1, Math.max(0, (this.age - 0.22) / 0.74));
    this.shell.alpha = 0.99 - 0.84 * clear * clear * (3 - 2 * clear) * this.vitality;
  }
  neck = 0;
  getClassName() {
    return 'Membrane';
  }
  getUniforms() {
    return {
      ubo: [
        { name: 'veinGrowth', size: 1, type: 'float' },
        { name: 'domeHealth', size: 1, type: 'float' },
        { name: 'mushroomNeck', size: 1, type: 'float' },
      ],
      fragment: 'uniform float veinGrowth; uniform float domeHealth; uniform float mushroomNeck;',
    };
  }
  bindForSubMesh(buffer: UniformBuffer) {
    buffer.updateFloat('veinGrowth', this.growth);
    buffer.updateFloat('domeHealth', this.health);
    buffer.updateFloat('mushroomNeck', this.neck);
  }
  getCustomCode(stage: string): Record<string, string> {
    // Use the deformed local radius. The buds share the parent's draw and
    // have no independent world transform. Transit sleeves have no buds.
    const budMask = this.hasBuds
      ? `smoothstep(${domeProfile.radius},9.14,length(positionUpdated.xz))`
      : '0.';
    if (stage === 'vertex')
      return {
        CUSTOM_VERTEX_DEFINITIONS: 'varying float budCover;',
        CUSTOM_VERTEX_UPDATE_POSITION: `budCover = ${budMask};`,
      };
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: 'varying float budCover;',
      CUSTOM_FRAGMENT_UPDATE_ALPHA: `
        #ifdef ALBEDO
          vec4 cell = albedoTexture;
          vec4 fine = texture2D(albedoSampler, vAlbedoUV * vec2(5.,1.) + cell.gb*.048);
          float level = vAlbedoUV.y;
          float age = veinGrowth*1.1 - .025 - cell.g;
          float grown = smoothstep(-.018,.057,age);
          float tip = grown * (1.-smoothstep(.014,.073,age));

          float dew = smoothstep(.49, .987, level + .048*(cell.b-.5)+.018*(fine.a-.5));
          float edge = 1.0-clamp(abs(dot(normalW,viewDirectionW)),0.,1.);
          float pearl = smoothstep(.06,1.,edge);
          float haze = max(dew, pearl*.85);
          float base = 1.-smoothstep(.02,.32,level);
          float tissue = (cell.b-.5)*.82+(fine.b-.5)*.26;
          tissue *= 1.-smoothstep(.88,1.,level);
          float width = .186 + .091*tissue + .061*base - .060*(1.-grown);
          float aa = clamp(fwidth(cell.r)*.45,.018,.09);
          float vein = grown*(1.-smoothstep(width-aa,width+aa,cell.r))*(1.-dew*.94);
          float bevel = grown*(1.-smoothstep(.025,.105,abs(cell.r-width)))*(1.-dew);
          float thread = smoothstep(.05,.18,age)*(1.-smoothstep(.14,.27,fine.r));
          float grain = (fine.a-.5)*.12+(cell.a-.5)*.07+(fine.b-.5)*.08;
          vec3 shell = mix(vec3(.28,.20,.124),vec3(.91,.756,.558),haze);
          // Fully opaque until the first veins establish. A small lobe
          // retains its nacre even when the parent is fully transparent.
          float immature = max(1.-smoothstep(.16,.96,veinGrowth),budCover);
          shell = mix(shell,vec3(.665,.476,.307)+.162*haze,immature);
          // Folded gills catch light under the cap. They flatten into the
          // wall as the neck opens, before the airlock begins to bud.
          float neck = mushroomNeck;
          float flutes = .5+.5*cos(vAlbedoUV.x*150.7964+5.*level+1.4*cell.b);
          float gill = neck*smoothstep(.23,.35,level)*(1.-smoothstep(.44,.535,level));
          shell = mix(shell,vec3(.67,.493,.319)*(.63+.61*flutes),gill);
          shell += tissue*vec3(.22,.126,.062);
          shell *= 1.+.13*neck*(1.-smoothstep(.25,.37,level))*(flutes-.5);
          vec3 cartilage = mix(vec3(.375,.239,.132),vec3(.272,.205,.124),smoothstep(.05,.57,level));
          cartilage *= .62+cell.b*.75+fine.a*.19;
          cartilage = mix(cartilage,vec3(.96,.79,.48),tip);
          surfaceAlbedo = mix(shell,cartilage,vein) + (bevel*.36+grain+thread*.08);
          alpha = clamp(.15+.22*base+.58*haze+grain+.078*thread+vein*.71+bevel*.15,.11,.98);
          if(!gl_FrontFacing) alpha *= .58;
          alpha = mix(clamp(alpha+tissue*.29,.075,1.),1.,max(immature,.93*neck));
          // As the tissue dries, the thin cells turn to parchment first.
          float dry = 1.-smoothstep(.015,.50,domeHealth+tissue*.35);
          vec3 husk = mix(vec3(.22,.124,.063),vec3(.073,.048,.029),vein);
          surfaceAlbedo = mix(surfaceAlbedo,husk+grain*.51+.11*tissue,dry);
          alpha = mix(alpha,.96,dry);
        #endif
      `,
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
        #ifdef ALBEDO
          finalEmissive += vec3(.98,.778,.582) * (.087*dew+.24*pearl*pearl+.022*bevel+.35*tip*vein)*(1.-dry);
        #endif
      `,
    };
  }
}
