import { rotationYaw } from '@/models/building/FoundationFootprint';
import { slidingGate } from '@/models/building/SlidingGate';
import { useProductionStore } from '@/stores/productionStore';
import { DOME } from '@/models/biology/Biosphere';
import { graftReach } from '@/models/biology/Grafts';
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
import { toRaw } from 'vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useTransitStore } from '@/stores/transitStore';
import { useAppStore } from '@/stores/appStore';
import {
  districtRoutes,
  district,
  FACTORY,
  point,
  shuttleOffset,
  lanes,
  type Link,
} from './DistrictRoutes';
const white = '#cadce6',
  steel = '#46596e',
  dark = '#202e40',
  cyan = '#57e6ff',
  amber = '#ff993e';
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

class Parts {
  shapes: VertexData[] = [];
  // One opaque draw, one glazing draw. Along-span data lets the shader
  // locate worn tracks and dusty seals without disturbing the alloy UVs.
  private surfaces = new Map<VertexData, { link: Link; paint?: boolean }>();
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
      if (surface) {
        const {
          link: { start, yaw, length, slope },
          paint,
        } = surface;
        const sin = Math.sin(yaw),
          cos = Math.cos(yaw);
        for (let k = 0; k < v.length; k += 3) {
          const x = v[k] - start.x,
            z = v[k + 2] - start.z;
          const along = x * sin + z * cos;
          if (paint === undefined) {
            coords[offset + k] = v[k + 1] - start.y - along * slope;
            coords[offset + k + 1] = (along * Math.ceil(length / 3.5)) / length;
          } else {
            coords[offset + k] = x * cos - z * sin - 3.55;
            coords[offset + k + 1] = (along * (surface.link.road.length - 1)) / length;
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
    rotation = Quaternion.Identity()
  ) {
    this.add(
      CreateCylinderVertexData({
        height,
        diameterBottom: bottom,
        diameterTop: top,
        tessellation: 12,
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

function buildSpan(link: Link, frame: Parts, glass: Parts, lights: Parts) {
  const { length, yaw, road } = link;
  // Reserve the axial belt run even before a factory orders its first shipment.
  // The conveyor ends at 0.415 m and the near kerb starts at 1.94 m.
  const freight = link.a.blueprintId === FACTORY || link.b.blueprintId === FACTORY;
  // Bear the bridge from the shoulder opposite the rover road. Keep the
  // centre clear for a living passage below, even before both caps mature.
  const graft =
    link.a.blueprintId === DOME &&
    link.b.blueprintId === DOME &&
    Math.hypot(link.a.position.x - link.b.position.x, link.a.position.z - link.b.position.z) <=
      graftReach;
  const pierSide = graft ? -2.93 : freight ? 1.2 : 0;
  const firstPane = glass.shapes.length;
  const batches = [frame, glass, lights].map((batch) => ({ batch, first: batch.shapes.length }));
  const startInset = link.sideA === undefined ? 0 : 0.48;
  const endInset = link.sideB === undefined ? 0 : 0.48;
  const rib = (i: number) =>
    i === 0 ? startInset : i === sections ? length - endInset : (i * length) / sections;
  function rail(batch: Parts, color: string, x: number, y: number, w: number, h: number) {
    const a = point(link, 0, x),
      b = point(link, length, x);
    a.y += y;
    b.y += y;
    batch.beam(color, a, b, w, h, yaw);
  }
  rail(frame, steel, 0, -0.155, 2.65, 0.31);
  for (const s of [-1, 1]) {
    rail(frame, dark, s * 0.91, 0.003, 0.17, 0.009);
    rail(frame, amber, s * 0.91, 0.009, 0.032, 0.006);
  }
  if (link.kind !== 'tube') rail(glass, '#75cbe7', 0, 2.54, 2.55, 0.065);
  for (const side of [-1, 1]) {
    if (link.kind !== 'tube') rail(glass, '#8bdefa', side * 1.22, 1.24, 0.06, 2.5);
    rail(frame, white, side * 1.22, 2.53, 0.18, 0.15);
    rail(frame, white, side * 1.22, 0.85, 0.09, 0.09);
    rail(frame, white, side * 1.25, 0.09, 0.14, 0.18);
    rail(frame, dark, side * 1.26, 2.34, 0.12, 0.19);
    rail(frame, steel, side * 0.98, -0.37, 0.25, 0.2);
    rail(lights, '#ffdcb5', side * 1.14, 2.32, 0.035, 0.048);
    rail(lights, cyan, side * 1.338, -0.13, 0.045, 0.062);
  }
  const sections = Math.ceil(length / 3.5);
  for (let i = 0; i <= sections; i++) {
    const d = rib(i);
    const cuff = i === 0 || i === sections;
    if (!cuff) {
      const seam = point(link, d);
      seam.y += 0.003;
      frame.add(
        CreateBoxVertexData({ width: 1.66, height: 0.008, depth: 0.035 }),
        dark,
        seam,
        Quaternion.RotationYawPitchRoll(yaw, -Math.atan(link.slope), 0)
      );
    }
    for (const side of [-1, 1]) {
      const p = point(link, d, side * 1.23);
      frame.beam(
        cuff ? steel : white,
        p,
        p.add(new Vector3(0, 2.6, 0)),
        0.18,
        cuff ? 0.85 : 0.11,
        yaw
      );
    }
    const cross = point(link, d);
    cross.y += 2.57;
    frame.beam(
      white,
      cross.add(new Vector3(-Math.cos(yaw) * 1.35, 0, Math.sin(yaw) * 1.35)),
      cross.add(new Vector3(Math.cos(yaw) * 1.35, 0, -Math.sin(yaw) * 1.35)),
      cuff ? 0.85 : 0.16,
      0.16,
      yaw + Math.PI / 2
    );
    if (i > 0 && i < sections && i % 2 === 1) {
      const p = point(link, d, pierSide);
      const y = window.terrainManager?.sampleHeightAtEngine(p.x, p.z)?.y ?? p.y - 5.4;
      frame.beam(
        steel,
        new Vector3(p.x, y - 0.28, p.z),
        p.add(new Vector3(0, -0.2, 0)),
        0.52,
        0.7,
        yaw
      );
      frame.drum(white, p.x, y + 0.14, p.z, freight ? 1.24 : 1.44, 1.1, 0.45);
      frame.drum(amber, p.x, y + 0.42, p.z, 0.97, 0.97, 0.11);
      const collar = p.add(new Vector3(0, -1.55, 0));
      if (freight || graft) {
        // The cantilever bears under both deck rails, clear of the belt and its freight.
        const tip = point(link, d, graft ? 1.12 : -1.12);
        tip.y -= 0.48;
        frame.beam(steel, tip, p.add(new Vector3(0, -0.48, 0)), 0.46, 0.36, yaw + Math.PI / 2);
        frame.beam(white, collar, tip, 0.28, 0.25, yaw + Math.PI / 2);
      }
      for (const dir of [-1, 1]) {
        const anchor = point(link, d + dir * 1.6);
        anchor.y -= 0.32;
        frame.beam(white, collar, anchor, 0.27, 0.22, Math.atan2(anchor.x - p.x, anchor.z - p.z));
      }
      frame.drum(dark, p.x, p.y - 1.62, p.z, 0.98, 0.98, 0.24);
      frame.drum(amber, p.x, p.y - 1.51, p.z, 0.99, 0.99, 0.055);
    }
  }
  if (link.kind === 'tube') {
    for (const side of [-1, 1]) {
      rail(frame, dark, side * 1.42, 0.48, 0.1, 0.19);
      rail(lights, cyan, side * 1.475, 0.5, 0.038, 0.054);
      rail(lights, '#c8f6ff', side * 1.46, 2.01, 0.04, 0.041);
    }
    // Segment the pressure sleeve into curved glazing, opaque lower sill and
    // load-bearing hoops. The floor and rail share the bridge's grade.
    for (let i = 0; i < 14; i++) {
      const angle = (Math.PI * 2 * i) / 14;
      const outer = (r: number, h: number, d: number, width: number, mat: Parts, color: string) => {
        const center = point(link, d, Math.sin(angle) * r);
        center.y += 1.29 + Math.cos(angle) * r;
        mat.add(
          CreateBoxVertexData({
            width: 2 * r * Math.tan(Math.PI / 14) + 0.02,
            height: h,
            depth: width,
          }),
          color,
          center,
          Quaternion.RotationYawPitchRoll(yaw, -Math.atan(link.slope), -angle)
        );
      };
      const sill = Math.cos(angle) < -0.7;
      outer(
        1.68,
        0.055,
        length / 2,
        length * Math.hypot(1, link.slope),
        sill ? frame : glass,
        sill ? steel : '#5298a8'
      );
      for (let j = 0; j <= sections; j++)
        outer(
          1.72,
          0.15,
          rib(j),
          j === 0 || j === sections ? 0.39 : 0.14,
          frame,
          j % 3 === 0 ? amber : white
        );
    }
  }
  glass.panes(link, firstPane);
  // Mitre the end of the sleeve against a rotated wall. Only the end
  // fittings and terminal vertices of the long rails need to move. Keep the
  // walkway centre, grade, piers and shuttle path fixed.
  if (startInset || endInset) {
    const sin = Math.sin(yaw),
      cos = Math.cos(yaw);
    const skew = (site: Link['a'], side?: number) =>
      side === undefined ? 0 : Math.tan(yaw - rotationYaw(site.rotation) - (side * Math.PI) / 2);
    const a = skew(link.a, link.sideA),
      b = skew(link.b, link.sideB);
    for (const { batch, first } of batches)
      for (const part of batch.shapes.slice(first)) {
        const v = part.positions;
        if (!v || !part.indices || !part.normals) continue;
        let adjusted = false;
        for (let i = 0; i < v.length; i += 3) {
          const x = v[i] - link.start.x,
            z = v[i + 2] - link.start.z;
          const d = x * sin + z * cos;
          const tangent = d < 1.02 ? a : d > length - 1.02 ? b : 0;
          if (!tangent) continue;
          const shift = tangent * (x * cos - z * sin);
          v[i] += sin * shift;
          v[i + 2] += cos * shift;
          adjusted = true;
        }
        if (adjusted) VertexData.ComputeNormals(v, part.indices, part.normals);
      }
  }
  // Scuff plates and a recessed stop between the kerbs at each end.
  // Align every mark to its first or last road segment, including on a grade.
  const segment = length / (road.length - 1);
  for (const side of [-1, 1]) {
    const end = side < 0 ? 0 : road.length - 1;
    const slope = (road[end - side] - road[end]) / segment;
    const at = (x: number, along: number, rise: number) => {
      const p = point(link, end * segment - side * along, 3.55 + x);
      p.y = road[end] + along * slope + rise;
      return p;
    };
    const rotation = Quaternion.RotationYawPitchRoll(yaw, Math.atan(slope * side), 0);
    frame.add(
      CreateBoxVertexData({ width: 2.76, height: 0.17, depth: 0.28 }),
      dark,
      at(0, 0.31, 0.075),
      rotation
    );
    for (let k = -4; k <= 4; k++)
      frame.add(
        CreateBoxVertexData({ width: 0.136, height: 0.025, depth: 0.254 }),
        amber,
        at(k * 0.292, 0.31, 0.167),
        rotation
      );
    for (const x of [-1, 1]) {
      frame.add(
        CreateBoxVertexData({ width: 0.23, height: 0.316, depth: 0.374 }),
        steel,
        at(1.244 * x, 0.32, 0.15),
        rotation
      );
      lights.add(
        CreateBoxVertexData({ width: 0.16, height: 0.04, depth: 0.14 }),
        amber,
        at(1.244 * x, 0.32, 0.312),
        rotation
      );
    }
  }
  for (let i = 1; i < road.length; i++) {
    const lane = (
      batch: Parts,
      color: string,
      side: number,
      w: number,
      h: number,
      offset: number,
      surface?: 'asphalt' | 'paint'
    ) => {
      const p = point(link, ((i - 1) * length) / (road.length - 1), 3.55 + side);
      const q = point(link, (i * length) / (road.length - 1), 3.55 + side);
      p.y = road[i - 1] + offset;
      q.y = road[i] + offset;
      batch.beam(color, p, q, w, h, yaw);
      if (surface && batch === frame) batch.road(link, surface === 'paint');
    };
    lane(frame, i % 2 ? '#535964' : '#545a66', 0, 3.1, 0.36, -0.18, 'asphalt');
    const joint = point(link, ((i - 1) * length) / (road.length - 1), 3.55);
    joint.y = road[i - 1] + 0.004;
    frame.add(
      CreateBoxVertexData({ width: 2.82, height: 0.012, depth: 0.027 }),
      dark,
      joint,
      Quaternion.RotationYawPitchRoll(yaw, 0, 0)
    );
    if (i % 2 === 0) lane(frame, '#d9b677', 0, 0.075, 0.016, 0.009, 'paint');
    for (const side of [-1, 1]) {
      lane(frame, '#474e59', side * 0.79, 0.26, 0.009, 0.005, 'asphalt');
      lane(frame, steel, side * 1.5, 0.22, 0.24, 0.03);
      lane(
        i % 3 === 0 ? lights : frame,
        i % 3 === 0 ? amber : white,
        side * 1.26,
        0.08,
        0.025,
        0.02,
        'paint'
      );
    }
  }
}

function shuttle(scene: Scene) {
  const parts = new Parts();
  parts.shell(dark, 0.395, 0, 1.64, 0.38, 3.13, 0.22);
  parts.shell(white, 0.86, 0, 1.77, 0.62, 3.28, 0.2);
  parts.shell(amber, 1.035, 0, 1.795, 0.112, 3.3, 0.205);
  parts.shell('#183c51', 1.425, 0, 1.74, 0.62, 3.21, 0.23, 0.095);
  parts.shell(white, 1.805, 0, 1.65, 0.145, 3.1, 0.2, 0.055);
  // HVAC louvers, front lidar and both end bumpers.
  parts.shell(steel, 1.92, -0.49, 1.15, 0.16, 1.56, 0.14, 0.055);
  for (let i = 0; i < 8; i++) parts.box(dark, 0, 2, -1.06 + i * 0.16, 0.83, 0.02, 0.09);
  parts.drum(steel, 0, 1.935, 0.82, 0.32, 0.28, 0.14);
  parts.drum(cyan, 0, 2.01, 0.82, 0.27, 0.27, 0.05);
  const axle = Quaternion.RotationAxis(Vector3.Forward(), Math.PI / 2);
  for (const s of [-1, 1]) {
    parts.box(dark, 0, 0.41, s * 1.595, 1.34, 0.16, 0.14);
    parts.box(steel, 0, 0.745, s * 1.65, 0.58, 0.18, 0.046);
    for (const z of [-0.91, 0, 0.91]) {
      parts.beam(
        steel,
        new Vector3(s * 0.87, 1.09, z),
        new Vector3(s * 0.782, 1.74, z),
        0.072,
        0.052,
        (-s * Math.PI) / 2
      );
    }
    for (const z of [-0.425, 0.425]) {
      parts.box(dark, s * 0.889, 0.826, z, 0.018, 0.63, 0.028);
      parts.box(steel, s * 0.904, 0.86, z * 0.83, 0.04, 0.14, 0.036);
    }
    parts.box(steel, s * 0.888, 0.51, 0, 0.1, 0.085, 1.08);
    for (const z of [-1.05, 1.05]) {
      parts.drum('#171f28', s * 0.819, 0.35, z, 0.7, 0.7, 0.29, axle);
      parts.drum('#98aaba', s * 0.96, 0.35, z, 0.46, 0.46, 0.048, axle);
      parts.drum(dark, s * 0.992, 0.35, z, 0.33, 0.33, 0.031, axle);
      parts.drum(steel, s * 1.01, 0.35, z, 0.19, 0.19, 0.04, axle);
    }
    for (const end of [-1, 1]) {
      parts.box(cyan, s * 0.485, 0.855, end * 1.645, 0.32, 0.09, 0.048);
      parts.box(amber, s * 0.669, 0.834, end * 1.631, 0.06, 0.17, 0.054);
    }
  }
  const mesh = parts.mesh(scene, 'Autonomous shuttle');
  mesh.receiveShadows = true;
  mesh.doNotSyncBoundingInfo = true;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.setEnabled(false);
  return mesh;
}

function drone(scene: Scene) {
  const hull = new Parts(),
    exhaust = new Parts();
  hull.shell(steel, 0, 0, 1.12, 0.43, 1.89, 0.22, 0.045);
  hull.shell(amber, -0.38, -0.15, 0.96, 0.42, 1.26, 0.08);
  hull.shell(white, 0.298, -0.055, 1.055, 0.19, 1.77, 0.21, 0.09);
  hull.shell('#182f46', 0.391, 0.32, 0.66, 0.2, 0.61, 0.14, 0.08);
  hull.box(dark, 0, 0, 0.921, 0.62, 0.24, 0.12);
  const axis = Quaternion.RotationAxis(Vector3.Right(), Math.PI / 2);
  for (let i = 0; i < 6; i++) hull.box(dark, 0, 0.4, -0.64 + i * 0.096, 0.58, 0.025, 0.049);
  for (const side of [-1, 1]) {
    hull.box(steel, side * 0.323, -0.387, -0.15, 0.075, 0.46, 1.29);
    hull.box(dark, side * 0.487, -0.39, -0.15, 0.03, 0.082, 1.18);
    hull.drum(white, side * 0.32, -0.029, -0.945, 0.36, 0.26, 0.19, axis);
    hull.drum(dark, side * 0.32, -0.029, -1.04, 0.3, 0.254, 0.11, axis);
    hull.drum('#234863', side * 0.15, 0.02, 0.98, 0.146, 0.11, 0.07, axis);
    hull.box(dark, side * 0.424, 0, 0.827, 0.145, 0.159, 0.195);
    exhaust.box(side < 0 ? '#ff5637' : cyan, side * 0.424, 0, 0.93, 0.12, 0.12, 0.07);
    for (const z of [-0.58, 0.58]) {
      hull.box(white, side * 0.83, 0.05, z, 0.78, 0.14, 0.27);
      const x = side * 1.16;
      hull.drum(steel, x, 0.025, z, 0.48, 0.54, 0.37);
      hull.drum(amber, x, 0.156, z, 0.555, 0.555, 0.078);
      hull.drum(white, x, 0.24, z, 0.565, 0.482, 0.106);
      hull.drum(dark, x, 0.292, z, 0.418, 0.418, 0.032);
      hull.drum(steel, x, 0.327, z, 0.215, 0.148, 0.076);
      hull.drum(dark, x, -0.183, z, 0.32, 0.49, 0.16);
      hull.drum('#92a8b7', x, -0.271, z, 0.408, 0.31, 0.113);
      exhaust.drum(
        cyan,
        x,
        -0.63,
        z - 0.2,
        0.041,
        0.29,
        0.77,
        Quaternion.RotationAxis(Vector3.Right(), 0.55)
      );
    }
    exhaust.drum('#5bcaff', side * 0.32, -0.029, -2.38, 0.008, 0.155, 2.6, axis);
  }
  const body = hull.mesh(scene, 'Methalox drone');
  // Only the ends of the jets move. No particle allocation or additional
  // draw calls. Fade smoothly to zero before each exhaust trail ends.
  const tips: number[] = [];
  const fire = exhaust.mesh(scene, 'Methalox burn', 'light');
  const rgba = fire.getVerticesData('color');
  const xyz = fire.getVerticesData('position');
  if (!rgba || !xyz) throw new Error('Missing drone exhaust geometry');
  for (let i = 0; i < xyz.length; i += 3) {
    if (xyz[i + 1] < -0.75 || xyz[i + 2] < -2) {
      tips.push(i);
      rgba[(4 * i) / 3 + 3] = 0;
    } else if (xyz[i + 1] < -0.15 || xyz[i + 2] < -1) rgba[(4 * i) / 3 + 3] = 0.77;
  }
  fire.hasVertexAlpha = true;
  fire.setVerticesData('color', rgba);
  fire.setVerticesData('position', xyz, true);
  fire.parent = body;
  const rest = xyz.slice();
  body.setEnabled(false);
  return (p: Vector3, yaw: number, t: number) => {
    body.position.copyFrom(p);
    body.rotation.y = yaw;
    body.setEnabled(t < 1);
    const thrust = 4 * t * (1 - t);
    const swing = 0.031 * Math.sin(64 * t);
    for (const i of tips) {
      if (rest[i + 2] < -2) xyz[i + 2] = -1.1 + (rest[i + 2] + 1.1) * (0.1 + 0.48 * thrust + swing);
      else {
        xyz[i + 1] =
          -0.31 + (rest[i + 1] + 0.31) * (0.67 + 0.12 * Math.cos(2 * Math.PI * t) + swing);
        xyz[i + 2] = rest[i + 2] + 0.37 - 0.31 * thrust;
      }
    }
    fire.updateVerticesData('position', xyz);
  };
}

function moveShuttle(line: Link, time: number, matrices: Float32Array, index: number) {
  const { length, yaw, road } = line;
  const offset = shuttleOffset(time, length, line.a, line.b);
  const p = point(line, offset, 3.55);
  const f = (offset / length) * (road.length - 1),
    i = Math.floor(f);
  const rise = road[i + 1] - road[i];
  p.y = road[i] + rise * (f - i);
  // Average the slope across both axles. A wheel crossing a road joint
  // shouldn't snap the whole cabin to the grade of the next segment.
  const sample = (pos: number) => {
    const u = (pos * (road.length - 1)) / length,
      j = Math.floor(u);
    return road[j] + (road[j + 1] - road[j]) * (u - j);
  };
  const front = sample(offset + 1.05),
    back = sample(offset - 1.05);
  p.y = Math.max(p.y, (front + back) / 2);
  line.shuttle = p;
  const matrix = Matrix.RotationYawPitchRoll(yaw, -Math.atan2(front - back, 2.1), 0);
  matrix.setTranslation(p);
  matrix.copyToArray(matrices, index * 16);
}

function registerWalkways(scene: Scene, network: Mesh, glass: Mesh, lines: Link[]) {
  // Old stations have equipment in the volume behind their walls. The lift
  // landing takes up the first bay of the walkway, inside its pressure seal.
  const built = new Set(
    scene.transformNodes.map((node) => node.metadata?.buildingId).filter(Boolean)
  );
  for (const line of lines) {
    for (const atEnd of [false, true]) {
      const site = atEnd ? line.b : line.a;
      if (site.floorPlan || !built.has(site.id)) continue;
      const pos = point(line, atEnd ? line.length - 1.95 : 1.95);
      slidingGate(network, line.kind ?? 'bridge', pos.x, pos.y, pos.z, line.yaw);
    }
  }
  const parts = [
    network,
    glass,
    ...network.getChildMeshes().filter((m) => m.metadata?.slidingDoor),
  ];
  for (const part of parts) part.checkCollisions = part.isPickable = true;
  const collisions = globalThis.collisions;
  if (collisions) {
    collisions.appendCollisionByMeshes(parts, true);
    const removed = new Set(parts);
    network.onDisposeObservable.addOnce(() => {
      collisions.listCollisions = collisions.listCollisions.filter(
        (mesh) => !removed.has(toRaw(mesh))
      );
    });
  }
}

export function startDistrictTransit(scene: Scene) {
  const key = toRaw(scene);
  if (lanes.has(key)) return;
  const production = useProductionStore();
  const buildings = useBuildingStore(),
    machines = useMachineStore(),
    colony = useColonyStore(),
    transit = useTransitStore(),
    app = useAppStore();
  let lines: Link[] = [];
  lanes.set(key, lines);
  let signature = '',
    elapsed = 0,
    refresh = 0,
    nextLaunch = 0,
    attempt = 0;
  let network: Mesh | undefined,
    bus: Mesh | undefined,
    aircraft: ReturnType<typeof drone> | undefined;
  let matrices = new Float32Array(0);
  let pending = false;
  let flight: { line: Link; start: number } | undefined;
  function sync(eye: Vector3) {
    const sites = toRaw(buildings.placedBuildings);

    const nearby = sites.filter(
      (b) =>
        (b.blueprintId !== DOME || production.data.biology?.beds[b.id]?.growth === 1) &&
        (eye.x - b.position.x) ** 2 + (eye.z - b.position.z) ** 2 < 180 ** 2
    );
    const nodes = nearby.filter(district);
    if (!nodes.length && !network) return;
    const stamp =
      'sites:' +
      nearby
        .map((b) =>
          [
            b.id,
            b.position.x,
            b.position.y,
            b.position.z,
            b.rotation.y,
            b.rotation.w,
            b.floorPlan?.floors[1],
            b.floorPlan?.link,
          ].join(',')
        )
        .join('|');
    const height = (x: number, z: number) => window.terrainManager?.sampleHeightAtEngine(x, z)?.y;
    // Detect cuts or fills under an existing road without rebuilding the graph each frame.
    const edited = lines.some((line) =>
      line.road.some((y, i) => {
        const p = point(line, (i * line.length) / (line.road.length - 1), 3.55);
        const sample = height(p.x, p.z);
        return sample === undefined || Math.abs(sample + 0.145 - y) > 0.08;
      })
    );
    if (signature !== stamp || edited) {
      const links = districtRoutes(nearby, height);
      // Retry during terrain streaming without repeatedly rebuilding the same meshes.
      signature = links.length === Math.max(0, nodes.length - 1) ? stamp : '';
      if (
        edited ||
        links.length !== lines.length ||
        links.some(
          (l, i) =>
            l.a.id !== lines[i].a.id ||
            l.b.id !== lines[i].b.id ||
            l.length !== lines[i].length ||
            !l.start.equals(lines[i].start) ||
            l.yaw !== lines[i].yaw ||
            l.kind !== lines[i].kind ||
            l.sideA !== lines[i].sideA ||
            l.sideB !== lines[i].sideB ||
            l.slope !== lines[i].slope
        )
      ) {
        if (network) {
          const own = [
            network,
            ...network.getChildMeshes().filter((m) => !m.metadata?.slidingDoor),
          ].map((m) => m.material);
          network.dispose(false, false);
          for (const material of own) material?.dispose(false, false);
        }
        network = undefined;
        lines = links;
        lanes.set(key, lines);
        bus?.setEnabled(false);
        if (lines.length) {
          const frame = new Parts(),
            glass = new Parts(),
            lights = new Parts();
          for (const line of lines) buildSpan(line, frame, glass, lights);
          network = frame.mesh(scene, 'District transit', 'route');
          network.receiveShadows = true;
          const windows = glass.mesh(scene, 'Pressurised walkways', 'fixedGlass');
          windows.parent = network;
          if (lines.some((l) => l.kind === 'tube') && windows.material instanceof PBRMaterial) {
            windows.material.alpha = 0.28;
            windows.material.roughness = 0.1;
          }
          lights.mesh(scene, 'Transit lighting', 'light').parent = network;
          registerWalkways(scene, network, windows, lines);
          bus ??= shuttle(scene);
          matrices = new Float32Array(16 * lines.length);
          bus.thinInstanceSetBuffer('matrix', matrices, 16, false);
        }
      }
    }
    if (!network) return;
    const grid = machines.powerGridStats;
    const powered = grid.efficiency >= 1 && grid.totalGenerationKw > 0;
    for (const link of lines) {
      link.powered =
        powered && machines.isMachineEnabled(link.a.id) && machines.isMachineEnabled(link.b.id);
    }
    const residents = toRaw(colony.data.residents);
    const connected = new Set(lines.filter((l) => l.powered).flatMap((l) => [l.a.id, l.b.id]));
    network.metadata = {
      links: lines.length,
      shuttles: 0,
      flights: 0,
      commuters: residents.filter((r) => connected.has(r.home)).length,
    };
    network
      .getChildMeshes()
      .find((m) => m.name === 'Transit lighting')
      ?.setEnabled(powered);
  }
  scene.onBeforeRenderObservable.add(() => {
    if (!scene.activeCamera || app.mapOpen || document.hidden) return;
    const dt = Math.min(0.25, scene.getEngine().getDeltaTime() / 1000);
    elapsed += dt;
    refresh -= dt;
    if (refresh <= 0) {
      sync(scene.activeCamera.globalPosition);
      refresh = 0.65;
    }
    if (flight) {
      const t = Math.min(1, (elapsed - flight.start) / 6.5);
      const line = flight.line;
      const p = point(line, line.length * t * t * (3 - 2 * t), -1.9);
      p.y += 3.9 + Math.sin(Math.PI * t) ** 2 * 5.2;
      aircraft ??= drone(scene);
      aircraft(p, line.yaw, t);
      if (t === 1) flight = undefined;
    }
    if (!network || !bus) return;
    let active = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.powered) continue;
      moveShuttle(line, elapsed + i * 2.3, matrices, active);
      active++;
    }
    bus.setEnabled(active > 0);
    bus.thinInstanceCount = active;
    if (active) bus.thinInstanceBufferUpdated('matrix');
    network.metadata.shuttles = active;
    network.metadata.flights = flight ? 1 : 0;
    if (
      !active ||
      pending ||
      flight ||
      elapsed < nextLaunch ||
      !transit.enabled ||
      transit.fuel < 1
    )
      return;
    const available = lines.filter((l) => l.powered);
    const line = available[attempt++ % available.length];
    pending = true;
    const id = line.a.id + '-' + line.b.id + '-' + Date.now() + '-' + attempt;
    void transit
      .burn(id)
      .then((paid) => {
        if (paid && !scene.isDisposed) flight = { line, start: elapsed };
      })
      .catch(() => {
        /* Storage unavailable: no paid launch, no drone. */
      })
      .finally(() => {
        pending = false;
        nextLaunch = elapsed + (flight ? 8.5 : 3);
      });
  });
  scene.onDisposeObservable.addOnce(() => lanes.delete(key));
}
