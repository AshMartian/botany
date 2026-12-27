import {
  Color3,
  CreateBoxVertexData,
  CreateCylinderVertexData,
  Matrix,
  Mesh,
  Quaternion,
  Scene,
  PBRMaterial,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import { detailSurface } from '@/models/scene/SurfaceMaterials';
import { point, ROAD_SIDE, type Link } from './DistrictProfile';

const unit = Vector3.One();
// Chamfered pressings use separate face vertices so their seams stay sharp and
// the normal map follows the sloping window bands without pinching the corners.
function pressing(width: number, height: number, depth: number, bevel: number, taper: number) {
  const data = new VertexData();
  const positions: number[] = [],
    indices: number[] = [];
  const ring = (y: number, inset: number) => {
    const x = width / 2 - inset,
      z = depth / 2 - inset;
    return [
      [x, y, z - bevel],
      [x, y, bevel - z],
      [x - bevel, y, -z],
      [bevel - x, y, -z],
      [-x, y, bevel - z],
      [-x, y, z - bevel],
      [bevel - x, y, z],
      [x - bevel, y, z],
    ];
  };
  const bottom = ring(-height / 2, 0),
    top = ring(height / 2, taper);
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8,
      k = positions.length / 3;
    positions.push(...bottom[i], ...top[i], ...top[j], ...bottom[j]);
    indices.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  positions.push(...bottom.flat(), ...top.flat());
  for (let i = 1; i < 7; i++) indices.push(32, 32 + i, 33 + i, 40, 41 + i, 40 + i);
  data.positions = positions;
  data.indices = indices;
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  data.normals = normals;
  return data;
}

export class TransitParts {
  shapes: VertexData[] = [];
  // One opaque draw, one glazing draw. Along-span data lets the shader
  // locate worn tracks and dusty seals without disturbing the alloy UVs.
  private surfaces = new Map<VertexData, { link: Link; paint?: boolean } | Float32Array>();
  // A curved carriageway supplies one set of road shader coordinates per
  // vertex. The straight district tramways can derive them from their axis.
  pavement(shape: VertexData, lanes: Float32Array) {
    this.shapes.push(shape);
    this.surfaces.set(shape, lanes);
  }
  panes(link: Link, first: number) {
    for (let i = first; i < this.shapes.length; i++) this.surfaces.set(this.shapes[i], { link });
  }
  road(link: Link, paint: boolean) {
    this.surfaces.set(this.shapes[this.shapes.length - 1], { link, paint });
  }
  private laneBuffer() {
    const coords = new Float32Array(
      this.shapes.reduce((n, s) => n + (s.positions?.length ?? 0), 0)
    );
    let offset = 0;
    for (const shape of this.shapes) {
      const v = shape.positions;
      if (!v) continue;
      const surface = this.surfaces.get(shape);
      if (surface instanceof Float32Array) coords.set(surface, offset);
      else if (surface) {
        const {
          link: { start, yaw, length },
          paint,
        } = surface;
        const sin = Math.sin(yaw),
          cos = Math.cos(yaw);
        for (let k = 0; k < v.length; k += 3) {
          const x = v[k] - start.x,
            z = v[k + 2] - start.z;
          const along = x * sin + z * cos;
          if (paint === undefined) {
            coords[offset + k] = v[k + 1] - point(surface.link, along).y;
            coords[offset + k + 1] = (along * Math.ceil(length / 3.5)) / length;
          } else {
            coords[offset + k] = x * cos - z * sin - ROAD_SIDE;
            coords[offset + k + 1] =
              ((along - (surface.link.roadStart ?? 0)) *
                Math.ceil(roadLength(surface.link) / 3.5)) /
              roadLength(surface.link);
            coords[offset + k + 2] = paint ? 2 : 1;
          }
        }
      }
      offset += v.length;
    }
    return coords;
  }
  add(data: VertexData, tint: string, position: Vector3, rotation: Quaternion, circumference = 0) {
    const color = Color3.FromHexString(tint).toLinearSpace();
    if (!data.positions || !data.normals) return;
    // Metric UVs in part space, before the part rotates into the district.
    // Project each flat face independently. Preserve cylindrical UV seams.
    const xyz = data.positions,
      n = data.normals,
      uv = new Float32Array((xyz.length / 3) * 2);
    for (let i = 0, j = 0; i < xyz.length; i += 3, j += 2) {
      const x = xyz[i],
        y = xyz[i + 1],
        z = xyz[i + 2];
      const nx = n[i],
        ny = n[i + 1],
        nz = n[i + 2];
      if (Math.abs(ny) > 0.98) {
        uv[j] = x;
        uv[j + 1] = z * Math.sign(ny);
      } else if (circumference && data.uvs) {
        uv[j] = data.uvs[j] * circumference;
        uv[j + 1] = -y;
      } else {
        const horizontal = Math.hypot(nx, nz);
        uv[j] = (x * nz - z * nx) / horizontal;
        uv[j + 1] = ((x * nx + z * nz) * ny) / horizontal - y * horizontal;
      }
    }
    data.uvs = uv;
    const colors = new Float32Array((data.positions.length / 3) * 4);
    for (let i = 0; i < colors.length; i += 4) {
      color.toArray(colors, i);
      colors[i + 3] = 1;
    }
    data.colors = colors;
    data.transform(Matrix.Compose(unit, rotation, position));
    this.shapes.push(data);
  }
  shell(
    color: string,
    y: number,
    z: number,
    width: number,
    height: number,
    depth: number,
    bevel: number,
    taper = 0
  ) {
    this.add(
      pressing(width, height, depth, bevel, taper),
      color,
      new Vector3(0, y, z),
      Quaternion.Identity()
    );
  }
  drum(
    color: string,
    x: number,
    y: number,
    z: number,
    bottom: number,
    top: number,
    height: number,
    rotation = Quaternion.Identity(),
    tessellation = 12
  ) {
    this.add(
      CreateCylinderVertexData({
        height,
        diameterBottom: bottom,
        diameterTop: top,
        tessellation,
      }),
      color,
      new Vector3(x, y, z),
      rotation,
      (Math.PI * (top + bottom)) / 2
    );
  }
  box(
    color: string,
    x: number,
    y: number,
    z: number,
    width: number,
    height: number,
    depth: number
  ) {
    this.add(
      CreateBoxVertexData({ width, height, depth }),
      color,
      new Vector3(x, y, z),
      Quaternion.Identity()
    );
  }
  beam(color: string, p: Vector3, q: Vector3, width: number, height: number, yaw: number) {
    const delta = q.subtract(p);
    this.add(
      CreateBoxVertexData({ width, height, depth: delta.length() + 0.012 }),
      color,
      p.add(q).scale(0.5),
      Quaternion.RotationYawPitchRoll(
        // Preserve the signed direction for return braces. A positive run
        // on both sides leaves one end suspended alongside the column.
        delta.x * Math.sin(yaw) + delta.z * Math.cos(yaw) < -1e-6 ? yaw + Math.PI : yaw,
        -Math.atan2(delta.y, Math.hypot(delta.x, delta.z)),
        0
      )
    );
  }
  mesh(scene: Scene, name: string, finish: 'fixedGlass' | 'route' | 'alloy' | 'light' = 'alloy') {
    const mesh = new Mesh(name, scene);
    const lanes = this.surfaces.size ? this.laneBuffer() : undefined;
    const [first, ...others] = this.shapes;
    if (first) first.merge(others, true).applyToMesh(mesh);
    if (lanes) mesh.setVerticesData('ttLane', lanes, false, 3);
    mesh.isPickable = false;
    const mat = new PBRMaterial(name, scene);
    mat.roughness = 0.52;
    mat.metallic = 0.27;
    if (finish === 'light') {
      mat.unlit = true;
      mat.emissiveColor.set(0.14, 0.33, 0.44);
    } else {
      if (finish === 'fixedGlass') {
        mat.roughness = 0.16;
        mat.metallic = 0;
        mat.alpha = 0.16;
        mat.backFaceCulling = false;
        mat.useAlphaFresnel = true;
        mat.useRadianceOverAlpha = false;
        mat.useSpecularOverAlpha = false;
        mat.specularIntensity = 0.68;
      }
      detailSurface(mat, finish);
    }
    mesh.material = mat;
    return mesh;
  }
}

export const roadLength = (line: Link) => (line.roadEnd ?? line.length) - (line.roadStart ?? 0);
