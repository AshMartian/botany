import {
  Color3,
  RawTexture,
  Texture,
  VertexBuffer,
  type Scene,
  type Mesh,
  type PBRMaterial,
  type Vector3,
} from '@babylonjs/core';
import type { Layer } from './OrganicLayer';
import { defaultLight, parts, type Part, type PlantArt } from './PlantArt';

// One shared mask atlas. Each sample falls inside a padded tile, even
// when the stem and flower use different motifs on the same mesh.
const masks = new WeakMap<Scene, RawTexture>();
const tile = 128;
const atlas = tile * 3;
const sat = (n: number) => Math.max(0, Math.min(1, n));
const wave = (n: number) => Math.cos(n * Math.PI * 2);
let bytes: Uint8Array | undefined;
function bake() {
  const data = new Uint8Array(atlas * atlas * 4);
  for (let y = 0; y < atlas; y++)
    for (let x = 0; x < atlas; x++) {
      const index = Math.floor(y / tile) * 3 + Math.floor(x / tile);
      const u = ((x % tile) - 8) / 112,
        v = ((y % tile) - 8) / 112;
      const spots = (f: number) =>
        Math.exp(-6.5 * (2 - wave(f * u + 0.15 * wave(v * 2)) - wave(f * v + 0.26 * wave(u * 3))));
      const lines = sat(0.5 + 0.5 * wave(4 * u + 0.27 * Math.sin(7 * v))) ** 7;
      const veins = sat(0.5 + 0.5 * wave(5 * v - 3.2 * Math.abs(u - 0.5))) ** 12;
      const spore = spots(3.2);
      const value = [
        0,
        1,
        0.42,
        spots(6),
        lines,
        spore + 0.28 * spore ** 0.17,
        1 - 0.74 * veins,
        1 - 0.69 * lines,
        1 - 0.84 * spots(6),
      ][index];
      const i = (y * atlas + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = Math.round(255 * sat(value));
      data[i + 3] = 255;
    }
  return data;
}
function mask(scene: Scene, channel: number) {
  let base = masks.get(scene);
  if (!base) {
    base = RawTexture.CreateRGBATexture(
      (bytes ??= bake()),
      atlas,
      atlas,
      scene,
      true,
      false,
      Texture.TRILINEAR_SAMPLINGMODE
    );
    base.name = 'Botanical markings';
    base.gammaSpace = false;
    masks.set(scene, base);
  }
  const texture = base.clone();
  texture.coordinatesIndex = channel;
  return texture;
}
function uv(dest: Float32Array, i: number, tile: number, u: number, v: number) {
  dest[i * 2] = ((tile % 3) + 0.0625 + 0.875 * sat(u)) / 3;
  dest[i * 2 + 1] = (Math.floor(tile / 3) + 0.0625 + 0.875 * sat(v)) / 3;
}

// Preserve local coordinates on each petal, blade and cap before bending the
// plant around its neighbours. Untagged tubes use the original stem UVs.
export class PlantPigments {
  private tags: Part[] = [];
  private coords: number[] = [];
  private spores = new Set<number>();
  constructor(
    private layer: Layer,
    private art: PlantArt
  ) {}
  blade(first: number, part: Part, steps: number, across: number) {
    const row = across * 2 + 1;
    for (let i = first; i < this.layer.count; i++) {
      this.tags[i] = part;
      this.coords[i * 2] = ((i - first) % row) / (row - 1);
      this.coords[i * 2 + 1] = Math.floor((i - first) / row) / steps;
    }
  }
  cap(first: number, p: Vector3, r: number) {
    for (let i = first; i < this.layer.count; i++) {
      this.tags[i] = 'flower';
      this.coords[i * 2] = 0.5 + (0.44 * (this.layer.positions[3 * i] - p.x)) / r;
      this.coords[i * 2 + 1] = 0.5 + (0.44 * (this.layer.positions[3 * i + 2] - p.z)) / r;
      this.caps.add(i);
    }
  }
  private caps = new Set<number>();
  seed(first: number) {
    for (let i = first; i < this.layer.count; i++) {
      this.tags[i] = 'flower';
      this.coords[i * 2] = 0.5;
      this.coords[i * 2 + 1] = 0.85;
      this.spores.add(i);
    }
  }
  apply(mesh: Mesh, material: PBRMaterial) {
    const { layer, art } = this;
    const glow = art.glow;
    const emission = glow && new Float32Array(layer.count * 2);
    const pattern = parts.some((p) => art[p] && art[p]?.pattern !== 'smooth')
      ? new Float32Array(layer.count * 2)
      : undefined;
    const hex = (s: string) => Color3.FromHexString(s).toLinearSpace();
    const ramps = new Map(
      parts.map((p) => {
        const g = art[p];
        return [p, g && [hex(g.start), hex(g.mid), hex(g.end)]];
      })
    );
    const rgb = new Color3();
    let height = 0.01;
    for (let i = 1; i < layer.positions.length; i += 3)
      height = Math.max(height, layer.positions[i]);
    for (let i = 0; i < layer.count; i++) {
      const part = this.tags[i] ?? 'stem';
      const u = this.coords[2 * i] ?? layer.uvs[2 * i];
      const t = this.coords[2 * i + 1] ?? layer.positions[3 * i + 1] / height;
      const g = art[part],
        colors = ramps.get(part);
      if (g && colors) {
        const v = this.caps.has(i) ? sat(Math.hypot(u - 0.5, t - 0.5) / 0.44) : sat(t);
        const mid = g.pivot / 100;
        if (v < mid) Color3.LerpToRef(colors[0], colors[1], v / mid, rgb);
        else Color3.LerpToRef(colors[1], colors[2], (v - mid) / (1 - mid), rgb);
        const j = i * 4,
          shade =
            0.69 +
            0.37 * sat(Math.max(layer.colors[j], layer.colors[j + 1], layer.colors[j + 2]) * 1.65);
        layer.colors[j] = rgb.r * shade;
        layer.colors[j + 1] = rgb.g * shade;
        layer.colors[j + 2] = rgb.b * shade;
      }
      if (pattern)
        uv(pattern, i, { smooth: 1, veins: 6, stripes: 7, dots: 8 }[g?.pattern ?? 'smooth'], u, t);
      if (glow && emission) {
        const enabled = glow.target === 'all' || glow.target === part;
        const id =
          glow.pattern === 'spores' && this.spores.has(i)
            ? 1
            : { wash: 2, dots: 3, lines: 4, spores: 5, off: 0 }[glow.pattern];
        uv(emission, i, enabled ? id : 0, u, t);
      }
    }
    mesh.setVerticesData(VertexBuffer.ColorKind, layer.colors);
    if (pattern) {
      mesh.setVerticesData(VertexBuffer.UV3Kind, pattern);
      const texture = mask(mesh.getScene(), 2);
      material.albedoTexture = texture;
      material.onDisposeObservable.addOnce(() => texture.dispose());
    }
    if (glow && emission) {
      mesh.setVerticesData(VertexBuffer.UV2Kind, emission);
      const texture = mask(mesh.getScene(), 1);
      material.emissiveTexture = texture;
      material.emissiveColor = hex(glow.color ?? defaultLight).scale(2.15);
      material.onDisposeObservable.addOnce(() => texture.dispose());
    }
  }
}
