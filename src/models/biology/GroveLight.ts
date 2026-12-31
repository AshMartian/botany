import {
  MaterialPluginBase,
  Matrix,
  type AbstractMesh,
  PBRMaterial,
  RawTexture,
  Texture,
  type Node,
  type TransformNode,
  type UniformBuffer,
} from '@babylonjs/core';
import { toRaw } from 'vue';
import type { Arbor } from './ClimbingVines';
import { getSurfaceQuality } from '../scene/SurfaceMaterials';
import { registerObjectShadow } from '../scene/ObjectShadows';

const side = 256;
const span = 24;
type Point = { x: number; z: number };
export type Emitter = Point & { power: number };

// Focus a uniform grid of rays through a rippled film. The repeating deposit
// density gives soft, connected caustics instead of painting white linework.
let rays: Uint8Array | undefined;
function caustics() {
  const density = new Float32Array(side * side);
  const mask = side - 1;
  const at = (x: number, z: number) => (z & mask) * side + (x & mask);
  const n = 3 * side;
  const turn = (2 * Math.PI) / n;
  for (let j = 0; j < n; j++) {
    const v = j * turn;
    for (let i = 0; i < n; i++) {
      const u = i * turn;
      const p = 6 * u + 3 * v + 1.7 * Math.sin(3 * v - u);
      const q = 5 * v - 3 * u + 1.25 * Math.cos(2 * u + 3 * v);
      const r = Math.cos(9 * v + u + 2 * Math.sin(4 * u));
      const x = i / 3 + 5.1 * Math.sin(p) - 3.1 * Math.sin(q) + 1.6 * r;
      const z = j / 3 + 5.2 * Math.sin(q) + 2.4 * Math.sin(p) + 2.6 * r;
      const a = Math.floor(x),
        b = Math.floor(z);
      const dx = x - a,
        dz = z - b;
      density[at(a, b)] += (1 - dx) * (1 - dz);
      density[at(a + 1, b)] += dx * (1 - dz);
      density[at(a, b + 1)] += (1 - dx) * dz;
      density[at(a + 1, b + 1)] += dx * dz;
    }
  }
  return Uint8Array.from(density, (light) => Math.min(255, light * 6));
}

// R is root contact, G is sky visibility under overlapping crowns, B is
// irradiance from local fruiting bodies and path markers. A repeats independently.
export function bakeGrove(trees: readonly Arbor[], lamps: readonly Emitter[]) {
  const data = new Uint8ClampedArray(side * side * 4);
  const pattern = (rays ??= caustics());
  for (let i = 0; i < pattern.length; i++) {
    data[i * 4] = data[i * 4 + 1] = 255;
    data[i * 4 + 3] = pattern[i];
  }
  function stamp(p: Point, channel: number, radius: number, strength: number) {
    const x = (p.x / span + 0.5) * side - 0.5,
      z = (p.z / span + 0.5) * side - 0.5;
    const r = (radius * side) / span;
    for (let j = Math.max(0, Math.ceil(z - r)); j <= Math.min(side - 1, z + r); j++)
      for (let i = Math.max(0, Math.ceil(x - r)); i <= Math.min(side - 1, x + r); i++) {
        const d = ((i - x) ** 2 + (j - z) ** 2) / (r * r);
        if (d >= 1) continue;
        const amount = strength * (1 - d) ** 2;
        const idx = 4 * (j * side + i) + channel;
        if (channel === 2) data[idx] += (255 * amount) / (1 + 10 * d);
        else data[idx] *= 1 - amount;
      }
  }
  for (const tree of trees) {
    const p = tree.points[0];
    stamp(p, 0, 0.74 + 1.6 * tree.radii[0], 0.68);
    stamp(p, 1, 3.1, 0.26);
    for (const branch of tree.branches)
      stamp(branch.points[branch.points.length - 1], 1, 2.2, 0.15);
  }
  for (const lamp of lamps) {
    stamp(lamp, 0, 0.43, 0.45);
    stamp(lamp, 2, 1.15 + lamp.power, lamp.power);
  }
  return new Uint8Array(data.buffer);
}

class Grove {
  readonly inverse = Matrix.Identity();
  private version = -1;
  private texture?: RawTexture;
  constructor(
    readonly root: TransformNode,
    private trees: readonly Arbor[],
    private lamps: readonly Emitter[],
    readonly emitters?: PBRMaterial
  ) {
    root.onDisposeObservable.addOnce(() => this.texture?.dispose());
  }
  sample() {
    const world = this.root.getWorldMatrix();
    if (this.version !== world.updateFlag) {
      world.invertToRef(this.inverse);
      this.version = world.updateFlag;
    }
    if (!this.texture) {
      this.texture = RawTexture.CreateRGBATexture(
        bakeGrove(this.trees, this.lamps),
        side,
        side,
        this.root.getScene(),
        true,
        false,
        Texture.TRILINEAR_SAMPLINGMODE
      );
      this.texture.name = 'Canopy, root contact, lamps and caustics';
      this.texture.gammaSpace = false;
    }
    return this.texture;
  }
}

class GroveLight extends MaterialPluginBase {
  constructor(
    material: PBRMaterial,
    private grove: Grove
  ) {
    super(material, 'GroveLight', 166, {}, true, true);
    this.doNotSerialize = true;
  }
  getClassName() {
    return 'GroveLight';
  }
  getSamplers(names: string[]) {
    names.push('groveMap');
  }
  getUniforms() {
    return {
      ubo: [
        { name: 'groveFrame', size: 16, type: 'mat4' },
        { name: 'groveDetail', size: 1, type: 'float' },
        { name: 'grovePower', size: 1, type: 'float' },
      ],
      vertex: 'uniform mat4 groveFrame;',
      fragment: 'uniform float groveDetail; uniform float grovePower;',
    };
  }
  bindForSubMesh(buffer: UniformBuffer) {
    const map = this.grove.sample();
    buffer.updateMatrix('groveFrame', this.grove.inverse);
    buffer.updateFloat(
      'groveDetail',
      getSurfaceQuality(this.grove.root.getScene()) === 'high' ? 1 : 0
    );
    buffer.updateFloat('grovePower', this.grove.emitters?.emissiveIntensity ?? 1);
    buffer.setTexture('groveMap', map);
  }
  getCustomCode(stage: string): Record<string, string> {
    if (stage === 'vertex')
      return {
        CUSTOM_VERTEX_DEFINITIONS: 'varying vec3 groveLocal; varying vec2 groveRay;',
        CUSTOM_VERTEX_MAIN_END:
          'groveLocal = (groveFrame * worldPos).xyz; groveRay = (mat3(groveFrame)*vec3(1.,.76,-.56)).xz/.76;',
      };
    return {
      CUSTOM_FRAGMENT_DEFINITIONS:
        'varying vec3 groveLocal; varying vec2 groveRay; uniform sampler2D groveMap;',
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: `
        #if defined(VERTEXCOLOR) && defined(ALBEDO)
          // Planks use the spare alpha channel of the bark tile. Their
          // integer U offset identifies sawn wood without adding a draw.
          if (vAlbedoUV.x>48.) {
            surfaceAlbedo = vColor.rgb * (.33+1.13*albedoTexture.a);
            normalW = normalize(mix(normalW,geometricNormalW,.83));
          }
        #endif`,
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
        #ifndef UNLIT
          vec3 field = texture2D(groveMap, clamp(.5 + groveLocal.xz / ${span}.0, .01, .99)).rgb;
          float level = max(0., groveLocal.y - .12);
          float contact = mix(field.r, 1., smoothstep(.05,.85,level));
          float sky = mix(field.g, 1., smoothstep(2.,8.,level));
          float visibility = contact * mix(.67,1.,sky);
          finalAmbient *= visibility;
          #ifdef REFLECTION
            finalIrradiance *= visibility;
            finalRadianceScaled *= mix(1.,visibility,roughness);
          #endif
          finalDiffuse *= (.72+.28*contact)*vec3(1.68,1.6,1.43);
          // Scattered skylight from the side windows and a warm pool below each emitter.
          vec3 bounce = vec3(.073,.116,.136) * (.72+.28*normalW.y) * visibility;
          float lamp = grovePower*field.b/(1.+3.8*(level-.44)*(level-.44));
          bounce += vec3(1.63,.59,.148)*lamp*(.5+.5*contact);
          finalDiffuse += surfaceAlbedo*bounce;
          if(groveDetail>.5){
            vec3 key = normalize(vec3(1.,.76,-.56));
            // Use the inverse rotation on the sun, leaving the light
            // stationary when the floating world origin is rebased.
            vec2 plane = groveLocal.xz - groveLocal.y*groveRay;
            float focus = texture2D(groveMap, plane*.159).a;
            float grazing = 1. - clamp(abs(dot(viewDirectionW,normalW)),0.,1.);
            float direct = clamp(dot(key,normalW),0.,1.);
            finalDiffuse *= .92 + focus*vec3(1.3,1.5,1.12)*direct;
            finalEmissive += vec3(.24,.24,.168)*grazing*grazing*grazing*(.10+.90*direct)*visibility;
            // Within the canopy the cool humid air
            // catches more sunlight in openings between crowns.
            float depth = length(vPositionW-vEyePosition.xyz);
            float mist = (1.-exp(-depth*.017))*(1.-smoothstep(15.,38.,depth));
            vec3 haze = mix(vec3(.045,.095,.1),vec3(.183,.168,.103),sky*sky);
            finalDiffuse = mix(finalDiffuse, haze, min(mist,.17));
          }
        #endif`,
    };
  }
}

const groves = new WeakMap<Node, Grove>();
function light(mesh: AbstractMesh, grove: Grove) {
  if (mesh.material instanceof PBRMaterial && !mesh.getScene().getEngine().isWebGPU)
    new GroveLight(mesh.material, grove);
}
export function lightGrove(
  root: TransformNode,
  trees: readonly Arbor[],
  lamps: readonly Emitter[],
  surfaces: readonly AbstractMesh[],
  emitters?: PBRMaterial
) {
  const grove = new Grove(root, trees, lamps, emitters);
  groves.set(toRaw(root), grove);
  for (const mesh of surfaces) light(mesh, grove);
}

// Garden meshes are created after the building registers its initial casters.
// Look up the owning dome just once per growth rebuild, never per frame.
export function lightGrowth(mesh: AbstractMesh, casts = true) {
  let node = mesh.parent;
  while (node) {
    const grove = groves.get(toRaw(node));
    node = node.parent;
    if (!grove) continue;
    light(mesh, grove);
    mesh.receiveShadows = true;
    if (casts) registerObjectShadow(mesh);
    break;
  }
}
