import {
  Color3,
  CreateIcoSphereVertexData,
  Mesh,
  PBRMaterial,
  Quaternion,
  type TransformNode,
  VertexData,
} from '@babylonjs/core';
import alea from 'alea';
import { isOreItem } from '../inventory/OreModels';
import { detailSurface } from '../scene/SurfaceMaterials';
import type { CargoLoad } from '../machines/HaulJob';
import { Parts } from './IndustrialModels';

// Terr-D's inside walls are at ±.758 m with .739 m between the centreline
// and the upper rail. Bed-local z=0 is midway between the two gates.
const floor = 0.875;
const ink = '#222d39',
  steel = '#617986',
  rim = '#b9c8ca',
  yellow = '#f7ad39';
type Freight = 'cases' | 'wire' | 'regolith';

function freightCase(p: Parts, x: number, z: number) {
  p.casing([x, 0.289, z], [0.648, 0.578, 0.831], 0.047, '#354d5b');
  p.casing([x, 0.578, z], [0.662, 0.04, 0.85], 0.039, ink);
  p.casing([x, 0.634, z], [0.655, 0.092, 0.842], 0.041, rim, 'enamel', 0.016);
  // Recessed ribs in the lid, plus a webbing band running to the skid.
  for (const s of [-1, 1]) {
    for (let i = -2; i <= 2; i++)
      p.box([x + s * 0.16, 0.692, z + i * 0.139], [0.191, 0.024, 0.057], steel);
    p.box([x, 0.354, z + s * 0.422], [0.074, 0.708, 0.018], ink);
    p.box([x, 0.354, z + s * 0.432], [0.048, 0.704, 0.008], yellow);
    p.box([x, 0.615, z + s * 0.437], [0.107, 0.075, 0.023], steel);
  }
  p.box([x, 0.695, z], [0.074, 0.03, 0.862], ink);
  p.box([x, 0.71, z], [0.048, 0.009, 0.866], yellow);
  p.box([x, 0.716, z + 0.204], [0.107, 0.031, 0.071], steel);
  p.box([x, 0.733, z + 0.204], [0.052, 0.012, 0.035], ink);
}

function wireReel(p: Parts, x: number, z: number) {
  // Axle across the bed. Flanges sit in a chocked steel cradle.
  const y = 0.412;
  const drum = (a: number, b: number, r: number, color: string) =>
    p.strut([x + a, y, z], [x + b, y, z], r, color, 20);
  p.casing([x, 0.032, z], [0.655, 0.064, 0.785], 0.032, ink);
  for (const s of [-1, 1]) {
    p.box([x, 0.103, z + s * 0.251], [0.63, 0.086, 0.101], steel);
    drum(s * 0.248, s * 0.287, 0.348, ink);
    drum(s * 0.287, s * 0.303, 0.328, rim);
    drum(s * 0.303, s * 0.311, 0.291, steel);
    drum(s * 0.311, s * 0.332, 0.115, ink);
    drum(s * 0.332, s * 0.34, 0.079, yellow);
  }
  drum(-0.25, 0.25, 0.268, '#71341f');
  for (let j = 0; j < 10; j++) {
    const u = -0.25 + j * 0.05;
    drum(u + 0.002, u + 0.047, 0.28, j % 2 ? '#dc8247' : '#eda764');
  }
  drum(-0.032, 0.032, 0.286, ink);
  drum(-0.021, 0.021, 0.29, '#e9e6c7');
}

function regolith(p: Parts, count: number) {
  // A deterministic irregular heap. A supporting skirt closes the volume
  // where it touches the steel floor and each visible top facet is tinted.
  const rand = alea('terr-d-regolith');
  const scale = 0.25 * count;
  const height = (x: number, z: number) => {
    const dome = Math.max(0, 1 - (x / 0.87) ** 2 - (z / 1.04) ** 2);
    return (
      scale * (0.358 + 0.32 * dome + 0.025 * Math.sin(x * 16 + z * 8) + 0.018 * Math.sin(z * 21))
    );
  };
  const v = new VertexData(),
    positions: number[] = [],
    indices: number[] = [],
    uvs: number[] = [],
    normals: number[] = [];
  const nx = 19,
    nz = 23;
  for (let j = 0; j <= nz; j++)
    for (let i = 0; i <= nx; i++) {
      const edge = i === 0 || i === nx || j === 0 || j === nz;
      const x = Math.max(
        -0.749,
        Math.min(0.749, ((i - 1) / (nx - 2) - 0.5) * 1.488 + (edge ? 0 : rand() * 0.019 - 0.0095))
      );
      const z = Math.max(
        -0.931,
        Math.min(0.931, ((j - 1) / (nz - 2) - 0.5) * 1.85 + (edge ? 0 : rand() * 0.019 - 0.0095))
      );
      const y = edge ? 0 : height(x, z) + 0.045 * (rand() - 0.5);
      positions.push(x, y, z);
      uvs.push(x * 0.8, z * 0.8 + y * 0.3);
      if (i && j) {
        const k = j * (nx + 1) + i;
        indices.push(k - nx - 2, k - nx - 1, k, k - nx - 2, k, k - 1);
      }
    }
  VertexData.ComputeNormals(positions, indices, normals);
  Object.assign(v, { positions, normals, indices, uvs });
  p.add(v, '#b7673c', [0, 0, 0], Quaternion.Identity(), 'steel');
  const colors = v.colors;
  if (colors)
    for (let i = 0; i < colors.length; i += 4) {
      const tone = 0.66 + rand() * 0.47;
      for (let c = 0; c < 3; c++) colors[i + c] *= tone;
    }
  const shades = ['#7c3d2d', '#985332', '#d5834d', '#b46034', '#d29159'];
  for (let i = 0; i < 74; i++) {
    const x = rand() * 1.25 - 0.625,
      z = rand() * 1.58 - 0.79,
      r = 0.018 + rand() ** 3 * 0.082;
    const chip = CreateIcoSphereVertexData({
      radiusX: r,
      radiusY: r * 0.74,
      radiusZ: r * 0.85,
      subdivisions: 1,
      flat: true,
    });
    p.add(
      chip,
      shades[i % shades.length],
      [x, height(x, z) + 0.006, z],
      Quaternion.RotationYawPitchRoll(rand() * 6, rand(), rand()),
      'steel'
    );
  }
}

// Geometry is finite (three loads, one to four units). Cache CPU data only,
// with one mesh, material and draw call on each loaded truck.
const templates = new Map<string, VertexData>();
function geometry(kind: Freight, count: number) {
  const key = kind + count;
  const prior = templates.get(key);
  if (prior) return prior;
  const p = new Parts(true);
  if (kind === 'regolith') regolith(p, count);
  else {
    const item = kind === 'wire' ? wireReel : freightCase;
    for (let i = 0; i < count; i++) {
      const x = count === 1 || (count === 3 && i === 2) ? 0 : i % 2 === 0 ? -0.353 : 0.353;
      const z = count <= 2 ? 0 : i < 2 ? -0.45 : 0.45;
      item(p, x, z);
    }
  }
  const [base, ...others] = [...p.batches.values()].flat();
  const data = base.merge(others);
  templates.set(key, data);
  return data;
}

export function updateCargo(
  root: TransformNode,
  id: string,
  old: Mesh | undefined,
  cargo?: CargoLoad
) {
  // OreContentsPresentation draws the actual individual raw ore samples.
  if (!cargo || isOreItem(cargo.itemId) || cargo.quantity <= 0) {
    old?.setEnabled(false);
    return old;
  }
  const { itemId } = cargo;
  const kind: Freight = itemId === 'regolith' || itemId === 'wire' ? itemId : 'cases';
  const count = Math.min(4, Math.floor(cargo.quantity));
  if (old?.metadata?.kind === kind && old.metadata.quantity === count) {
    old.metadata.itemId = itemId;
    old.setEnabled(true);
    return old;
  }
  old?.dispose();
  const scene = root.getScene();
  const mesh = new Mesh('cargo_' + id, scene);
  geometry(kind, count).applyToMesh(mesh);
  mesh.metadata = { presentationOnly: true, itemId, kind, quantity: count };
  mesh.isPickable = false;
  mesh.parent = root;
  mesh.position.set(0, floor, 0.3);
  const material = new PBRMaterial('cargo_' + id, scene);
  material.albedoColor = Color3.White();
  material.roughness = kind === 'regolith' ? 0.94 : 0.49;
  material.metallic = kind === 'regolith' ? 0 : 0.39;
  detailSurface(material, kind === 'regolith' ? 'stone' : 'casting');
  mesh.material = material;
  mesh.onDisposeObservable.addOnce(() => material.dispose());
  return mesh;
}
