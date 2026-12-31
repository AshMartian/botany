import { applyGlassOptics } from './GlassOptics';
import { plantRelief, TissueUVs, inset, span } from './PlantRelief';
import {
  Color3,
  Mesh,
  PBRMaterial,
  type TransformNode,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import { greenhouseLeaves } from '../building/Canopy';
import { domeBark } from './DomeBark';
import { domeLeaves } from './DomeFoliage';
import { detailSurface } from '@/models/scene/SurfaceMaterials';

const tau = 2 * Math.PI;
const v = (x: number, y: number, z: number) => new Vector3(x, y, z);
const offset = (origin: Vector3, angle: number, r: number, rise: number) =>
  v(origin.x + r * Math.sin(angle), origin.y + rise, origin.z + r * Math.cos(angle));
// Directly accumulate indexed geometry. Even at street level every leaf,
// tree and glowing hypha shares one draw with the rest of its finish.
export class Layer {
  positions: number[] = [];
  colors: number[] = [];
  uvs: number[] = [];
  private relief?: number[];
  private reliefUVs() {
    const uv = (this.relief ??= []);
    while (uv.length < this.uvs.length) uv.push(0.75, 0.75);
    return uv;
  }
  capFinish(first: number, center: Vector3, radius: number, angle: number) {
    const uv = this.reliefUVs();
    const c = (Math.cos(angle) * 0.2) / radius,
      s = (Math.sin(angle) * 0.2) / radius;
    for (let i = first; i < this.count; i++) {
      const x = this.positions[3 * i] - center.x,
        z = this.positions[3 * i + 2] - center.z;
      uv[2 * i] = 0.25 + x * c - z * s;
      uv[2 * i + 1] = 0.25 + x * s + z * c;
    }
  }
  root(nodes: Vector3[], radii: number[], color: string, n = 5) {
    const start = this.count;
    this.vein(nodes, radii, color, n);
    this.fibreFinish(start);
  }
  fibreFinish(start: number, surface: 'root' | 'bark' | 'moss' = 'root') {
    const first = start * 2;
    const uv = this.reliefUVs();
    const length = this.uvs[this.uvs.length - 1] || 1;
    const repeats = this.uvs[this.uvs.length - 2] || 1;
    const x = surface === 'root' ? 0.5 : 0;
    const y = surface === 'root' ? 0 : surface === 'moss' ? 0.75 : 0.5;
    const height = surface === 'root' ? span : 0.25 - 2 * inset;
    for (let i = first; i < uv.length; i += 2) {
      uv[i] = x + inset + (span * this.uvs[i]) / repeats;
      uv[i + 1] = y + inset + (height * this.uvs[i + 1]) / length;
    }
  }
  private seams: number[] = [];
  private joints: number[] = [];
  blendNormal(index: number, direction: Vector3, weight: number) {
    this.joints.push(index * 3, direction.x, direction.y, direction.z, weight);
  }
  indices: number[] = [];
  private pigments = new Map<string, Color3>();
  get count() {
    return this.positions.length / 3;
  }
  point(p: Vector3, hex: string, value = 1, u = p.x * 0.64, t = p.z * 0.64) {
    this.uvs.push(u, t);
    let rgb = this.pigments.get(hex);
    if (!rgb) {
      rgb = Color3.FromHexString(hex).toLinearSpace();
      this.pigments.set(hex, rgb);
    }
    this.colors.push(rgb.r * value, rgb.g * value, rgb.b * value, 1);
    this.positions.push(p.x, p.y, p.z);
    return this.count - 1;
  }
  // Duplicate the seam only for texture coordinates. Weld shading normals below.
  wrap(first: number, u = 1) {
    this.seams.push(first, this.count);
    this.positions.push(...this.positions.slice(first * 3, first * 3 + 3));
    this.colors.push(...this.colors.slice(first * 4, first * 4 + 4));
    this.uvs.push(u, this.uvs[first * 2 + 1]);
  }
  stitch(first: number, n: number, closed = true) {
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const a = first + i,
        b = first + ((i + 1) % n);
      this.indices.push(a, a + n, b, b, a + n, b + n);
    }
  }
  // Parallel transport around the centre line keeps bark and vein segments
  // joined, including when a branch turns through the vertical.
  vein(nodes: Vector3[], radii: number[], hex: string, n = 5) {
    let side = Vector3.Right();
    let length = 0;
    const repeats = Math.max(1, Math.round((radii[0] * tau) / 1.5));
    for (let k = 0; k < nodes.length; k++) {
      if (k) length += Vector3.Distance(nodes[k - 1], nodes[k]);
      const axis = nodes[Math.min(nodes.length - 1, k + 1)]
        .subtract(nodes[Math.max(k - 1, 0)])
        .normalize();
      if (Math.abs(Vector3.Dot(side, axis)) > 0.98)
        side = Math.abs(axis.z) < 0.8 ? Vector3.Forward() : Vector3.Up();
      const normal = Vector3.Cross(side, axis).normalize();
      side = Vector3.Cross(axis, normal).normalize();
      const first = this.count;
      const r = radii[k];
      for (let j = 0; j < n; j++) {
        const a = (j * tau) / n;
        const p = nodes[k]
          .add(side.scale(r * Math.sin(a)))
          .addInPlace(normal.scale(r * Math.cos(a)));
        this.point(p, hex, 0.88 + 0.12 * Math.cos(a * 3), (repeats * j) / n, length / 1.5);
      }
      this.wrap(first, repeats);
      if (k) this.stitch(first - n - 1, n + 1, false);
    }
  }
  ring(center: Vector3, r: number, hex: string, n: number, light = 1) {
    for (let j = 0; j < n; j++) this.point(offset(center, (j * tau) / n, r, 0), hex, light);
  }
  lid(center: Vector3, hex: string, n: number) {
    const tip = this.point(center, hex);
    for (let j = 0; j < n; j++) this.indices.push(tip - n + j, tip, tip - n + ((j + 1) % n));
  }
  underside(first: number, n: number, center: Vector3, hex: string) {
    const tip = this.point(center, hex, 0.41);
    for (let j = 0; j < n; j++) this.indices.push(first + j, first + ((j + 1) % n), tip);
  }
  vertexData() {
    const data = new VertexData();
    const normals: number[] = [];
    const p = this.positions;
    VertexData.ComputeNormals(p, this.indices, normals);
    for (let i = 0; i < this.seams.length; i += 2) {
      const a = this.seams[i] * 3,
        b = this.seams[i + 1] * 3;
      const normal = Vector3.FromArray(normals, a)
        .addInPlace(Vector3.FromArray(normals, b))
        .normalize();
      normal.toArray(normals, a);
      normal.toArray(normals, b);
    }
    const joint = this.joints;
    for (let i = 0; i < joint.length; i += 5) {
      const k = joint[i];
      const normal = Vector3.Lerp(
        Vector3.FromArray(normals, k),
        Vector3.FromArray(joint, i + 1),
        joint[i + 4]
      );
      normal.normalize().toArray(normals, k);
    }
    data.positions = p;
    data.normals = normals;
    data.indices = this.indices;
    data.uvs = this.relief ? this.reliefUVs() : this.uvs;
    data.colors = this.colors;
    return data;
  }
  finish(
    root: TransformNode,
    name: string,
    kind: 'wood' | 'leaf' | 'frond' | 'glass' | 'gold' | 'sap' | 'film' | 'tissue' | 'glow'
  ) {
    const scene = root.getScene();
    const mesh = new Mesh(name + '_' + kind, scene);
    this.vertexData().applyToMesh(mesh);
    const material = new PBRMaterial(mesh.name + '_surface', scene);
    if (this.relief) new TissueUVs(material);
    material.albedoColor = Color3.White();
    material.metallic = 0;
    material.roughness = 0.82;
    if (kind === 'film' || kind === 'tissue' || kind === 'glow') {
      material.backFaceCulling = false;
      material.twoSidedLighting = true;
      material.roughness = kind === 'film' ? 0.28 : 0.62;
      material.albedoColor.set(1.12, 1.12, 1.12);
      if (kind === 'film') {
        material.alpha = 0.29;
        material.useAlphaFresnel = true;
        material.useRadianceOverAlpha = false;
        material.useSpecularOverAlpha = false;
        material.specularIntensity = 0.22;
        material.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
        detailSurface(material, 'glazing');
      } else if (kind === 'glow') material.emissiveColor.set(0.13, 0.27, 0.21);
      else
        detailSurface(
          material,
          name === root.name ? 'biomass' : 'skin',
          this.relief ? plantRelief : undefined
        );
    } else if (kind === 'glass') {
      material.alpha = 0.21;
      material.useAlphaFresnel = true;
      material.roughness = 0.22;
      material.specularIntensity = 0.31;
      material.useRadianceOverAlpha = false;
      material.useSpecularOverAlpha = true;
      material.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
      detailSurface(material, 'glazing');
      applyGlassOptics(material);
    } else if (kind === 'leaf' || kind === 'frond') {
      material.backFaceCulling = false;
      material.twoSidedLighting = true;
      // Compensate for the mean absorption of the mottled pigment.
      material.albedoColor.set(1.38, 1.36, 1.23);
      if (kind === 'frond') domeLeaves(material);
      else greenhouseLeaves(material);
      material.useAlphaFromAlbedoTexture = true;
      material.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHATEST;
      material.alphaCutOff = 0.36;
      detailSurface(material, 'foliage');
    } else if (kind === 'wood') {
      material.albedoColor.set(1.55, 1.63, 1.68);
      domeBark(material);
    } else {
      material.emissiveColor =
        kind === 'sap' ? new Color3(0.008, 0.09, 0.064) : new Color3(2.8, 0.83, 0.17);
      material.roughness = 0.5;
    }
    mesh.material = material;
    mesh.parent = root;
    return mesh;
  }
}
