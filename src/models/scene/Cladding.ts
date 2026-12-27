import {
  MaterialDefines,
  MaterialPluginBase,
  PBRMaterial,
  RawTexture,
  Scene,
  Texture,
  UniformBuffer,
} from '@babylonjs/core';
import WorldManager from '@/models/terrain/WorldManager';

const SIZE = 512;
const clamp = (v: number) => Math.max(0, Math.min(1, v));

// 3.2 metre repeat. R is pigment / recess visibility, G is the windblown
// dust field, BA encode signed normals. Bake once per scene.
export function claddingTile() {
  const data = new Uint8Array(SIZE * SIZE * 4);
  const height = new Float32Array(SIZE * SIZE);
  let seed = 0x73f01a;
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296 - 0.5;
  };
  function field(w: number, h: number) {
    const lattice = Float32Array.from({ length: w * h }, random);
    return (x: number, y: number) => {
      const u = (x * w) / SIZE,
        v = (y * h) / SIZE;
      const a = Math.floor(u),
        b = Math.floor(v);
      const row = b * w,
        next = ((b + 1) % h) * w;
      const t = u - a,
        s = v - b;
      const sx = t * t * (3 - 2 * t),
        sy = s * s * (3 - 2 * s);
      const right = (a + 1) % w;
      return (
        (1 - sy) * (lattice[row + a] * (1 - sx) + lattice[row + right] * sx) +
        sy * (lattice[next + a] * (1 - sx) + lattice[next + right] * sx)
      );
    };
  }
  const cloud = field(6, 5),
    patch = field(19, 17),
    streak = field(99, 8),
    grit = field(114, 109);
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x;
      const grain = random(),
        fine = grit(x, y),
        trail = streak(x, y);
      const mottling =
        cloud(x, y) * 0.68 + patch(x, y) * 0.42 + trail * 0.27 + fine * 0.21 + grain * 0.13;
      const ox = x % 256,
        oy = y % 128;
      const dx = Math.min(ox, 256 - ox),
        dy = Math.min(oy, 128 - oy);
      const dist = Math.min(dx, dy);
      const joint = clamp((2.3 - dist) * 0.86);
      const lip = clamp(1 - Math.abs(dist - 3.7) * 0.7);
      const d = Math.hypot(dx - 10, dy - 10);
      const bolt = clamp(3.8 - d),
        ring = clamp(1 - Math.abs(d - 3.1));
      const chipped =
        clamp((grain + fine * 0.68 + trail * 0.4 - 0.39) * 5) * clamp((10 - dist) / 7);
      const runoff = clamp((trail + 0.14) * 1.9) * clamp((60 - oy) / 49);
      const panel = ((x >> 8) * 3 + (y >> 7) * 7) % 5;
      const value =
        0.88 +
        (panel - 2) * 0.028 +
        0.29 * mottling +
        0.09 * fine -
        0.74 * joint +
        0.19 * lip +
        0.2 * bolt -
        0.66 * ring -
        0.14 * runoff -
        0.32 * chipped;
      height[i] =
        -0.85 * joint +
        0.12 * lip +
        0.4 * bolt -
        0.29 * ring -
        0.12 * chipped +
        0.055 * fine +
        0.025 * grain;
      data[i * 4] = Math.round(255 * clamp(value));
      data[i * 4 + 1] = Math.round(255 * clamp(0.49 + mottling + 0.21 * runoff));
    }
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x;
      const u = height[y * SIZE + ((x + SIZE - 1) % SIZE)] - height[y * SIZE + ((x + 1) % SIZE)];
      const v = height[((y + SIZE - 1) % SIZE) * SIZE + x] - height[((y + 1) % SIZE) * SIZE + x];
      const strength = 127.5 / Math.sqrt(1 + u * u + v * v);
      data[i * 4 + 2] = Math.round(127.5 + u * strength);
      data[i * 4 + 3] = Math.round(127.5 + v * strength);
    }
  return data;
}

interface Coating {
  texture: RawTexture;
  frame: number;
  x: number;
  z: number;
  weather: number;
}
const tiles = new WeakMap<Scene, Coating>();
function coating(scene: Scene) {
  let state = tiles.get(scene);
  if (!state) {
    const texture = RawTexture.CreateRGBATexture(
      claddingTile(),
      SIZE,
      SIZE,
      scene,
      true,
      false,
      Texture.TRILINEAR_SAMPLINGMODE
    );
    texture.name = 'Panel joints and iron dust';
    texture.gammaSpace = false;
    texture.wrapU = texture.wrapV = Texture.WRAP_ADDRESSMODE;
    texture.anisotropicFilteringLevel = 4;
    state = { texture, frame: -1, x: 0, z: 0, weather: 0 };
    tiles.set(scene, state);
    scene.onDisposeObservable.addOnce(() => tiles.delete(scene));
  }
  return state;
}

/** Local coordinates keep the finish fixed when the world recentres.
 * The broad dust phase varies with the geographic location of a placed site. */
export class Cladding extends MaterialPluginBase {
  private state?: Coating;
  constructor(
    material: PBRMaterial,
    private casting = false
  ) {
    super(material, 'Cladding', 162, { TT_CLADDING: false, TT_CASTING: false }, true, true);
    this.doNotSerialize = true;
  }
  getClassName() {
    return 'Cladding';
  }
  setActive(scene: Scene, on: boolean) {
    if (on === !!this.state) return;
    this.state = on ? coating(scene) : undefined;
    this.markAllDefinesAsDirty();
  }
  prepareDefines(defines: MaterialDefines & { TT_CLADDING: boolean; TT_CASTING?: boolean }) {
    defines.TT_CLADDING = !!this.state;
    defines.TT_CASTING = !!this.state && this.casting;
  }
  getSamplers(names: string[]) {
    names.push('ttCladding');
  }
  getUniforms() {
    return { ubo: [{ name: 'ttSite', size: 3, type: 'vec3' }], vertex: 'uniform vec3 ttSite;' };
  }
  bindForSubMesh(buffer: UniformBuffer, scene: Scene) {
    const s = this.state;
    if (!s) return;
    if (s.frame !== scene.getFrameId()) {
      const origin = WorldManager.getGlobalPlayerPosition();
      s.frame = scene.getFrameId();
      s.x = origin.x;
      s.z = origin.z;
      const climate = scene.metadata?.climate;
      s.weather = (climate?.dust ?? 0.4) * 0.24 - (climate?.moss ?? 0) * 0.17;
    }
    buffer.updateFloat3('ttSite', s.x, s.z, s.weather);
    buffer.setTexture('ttCladding', s.texture);
  }
  getCustomCode(stage: string): Record<string, string> {
    const varyings = `
    #if defined(TT_CLADDING) && defined(DETAIL) && defined(NORMAL)
      varying vec4 ttPart;
      varying vec4 ttFace;
    #endif
    `;
    if (stage === 'vertex')
      return {
        CUSTOM_VERTEX_DEFINITIONS: varyings,
        CUSTOM_VERTEX_UPDATE_WORLDPOS: `
      #if defined(TT_CLADDING) && defined(DETAIL) && defined(NORMAL)
        vec2 site=finalWorld[3].xz+ttSite.xy;
        ttPart=vec4(positionUpdated,fract(dot(site,vec2(.0143,.0213))));
        ttFace=vec4(normalUpdated,ttSite.z);
      #endif`,
      };
    return {
      CUSTOM_FRAGMENT_DEFINITIONS:
        varyings +
        `
      #if defined(TT_CLADDING) && defined(DETAIL) && defined(NORMAL)
        uniform sampler2D ttCladding;
        float ttPowder;
        float ttCavity;
      #endif`,
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: `
      #if defined(TT_CLADDING) && defined(DETAIL) && defined(NORMAL)
        vec3 axis=abs(ttFace.xyz);
        vec2 faceUV=axis.y>max(axis.x,axis.z)?ttPart.xz:
                     (axis.x>axis.z?ttPart.zy:ttPart.xy);
        #ifdef TT_CASTING
          // Cast housings have real seams and fasteners. Use only the tile's
          // noise channel, preserving the authored relief and alloy detail.
          float grain=texture2D(ttCladding,faceUV*1.15).g;
          float deposit=texture2D(ttCladding,faceUV*vec2(.42,.25)+ttPart.w).g;
          float base=1.-smoothstep(.06,.34,ttPart.y+.16*(deposit-.5));
          float shelf=smoothstep(.35,.95,geometricNormalW.y);
          float exposure=smoothstep(-.72,.1,geometricNormalW.y);
          ttCavity=.78+.22*smoothstep(.0,.28,ttPart.y);
          ttPowder=clamp((base*.48+shelf*.21+.11+ttFace.w*.35)*
                         exposure*(.2+smoothstep(.18,.78,.55*deposit+.45*grain)),0.,.72);
          surfaceAlbedo=mix(surfaceAlbedo,vec3(.34,.154,.079),ttPowder);
          surfaceAlbedo*=.65+.55*grain+.16*deposit;
        #else
        vec2 uvPlate=faceUV*.3125+vec2(.25,.064);
        vec4 plate=texture2D(ttCladding,uvPlate);
        vec2 weatherUV=faceUV*vec2(.127,.091)+ttPart.w*vec2(1.,2.);
        float deposit=texture2D(ttCladding,weatherUV).g;
        float up=smoothstep(.22,.94,geometricNormalW.y);
        float baseDust=1.-smoothstep(.08,1.4,ttPart.y+.48*(deposit-.5));
        float exposed=smoothstep(-.8,-.03,geometricNormalW.y);
        float buildup=(baseDust*.55+up*.26+.043+ttFace.w*.56)*exposed;
        float fleck=smoothstep(.21,.9,.68*deposit+.32*plate.g);
        ttCavity=smoothstep(.18,.85,plate.r)*(1.-.43*(1.-smoothstep(-.05,.42,ttPart.y)));
        ttPowder=clamp(buildup*(.19+1.14*fleck)+.14*(1.-ttCavity),0.,.89);
        vec3 ironDust=vec3(.39,.173,.083)*(.61+.60*plate.g);
        surfaceAlbedo=mix(surfaceAlbedo,ironDust,ttPowder);
        surfaceAlbedo*=.13+1.01*plate.r;
        vec2 slope=plate.ba*2.-1.;
        mat3 framePlate=cotangent_frame(normalW,vPositionW,uvPlate,vec2(1.));
        normalW=normalize(normalW+(framePlate[0]*slope.x+framePlate[1]*slope.y)*(1.-.46*ttPowder));
        #endif
      #endif`,
      CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: `
      #if defined(TT_CLADDING) && defined(DETAIL) && defined(NORMAL)
        metallicRoughness.r *= 1.-ttPowder;
        metallicRoughness.g=clamp(mix(metallicRoughness.g,.94,ttPowder)+.08*(1.-ttCavity),.08,1.);
      #endif`,
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
      #if defined(TT_CLADDING) && defined(DETAIL) && defined(NORMAL) && !defined(UNLIT)
        float ttRecess=.52+.48*ttCavity;
        finalAmbient*=ttRecess;
        #ifdef REFLECTION
          finalIrradiance*=ttRecess;
          finalRadianceScaled*=ttRecess;
        #endif
      #endif`,
    };
  }
}
