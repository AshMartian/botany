import { assetPalette } from './AssetPalette';
import { furnitureSpec, towerSpec } from './FurnitureSettings';
import { Color3, PBRMaterial, type Scene, TransformNode, Vector3 } from '@babylonjs/core';
import { Layer } from '../biology/OrganicLayer';
import { baySlot, furnitureSlot, type PlanterSpan } from '../biology/HomePlanters';
import { petal } from '../biology/FungalGeometry';
import { detailSurface } from '../scene/SurfaceMaterials';
import { toRaw } from 'vue';
import { lanes } from '@/services/DistrictRoutes';
import { connectedPorts } from '@/services/StationLift';
import { finishes, type Palette } from './Arcology';
import { MachineParts } from './MachineParts';
import { slidingGate } from './SlidingGate';
import { end, type Furnishing, type Item, type Wall } from './InteriorLayout';
import {
  BASEMENT_FLOOR,
  BAY,
  cell,
  CORE,
  floorHeight,
  floorY,
  neighbour,
  portCell,
  type FloorPlan,
} from './FloorPlan';

// Keep fabric and laminate separate from the pressure shell's oxidised alloy.
// One material batch per finish serves all rooms and storeys in a tower.
function cabinFinishes(root: TransformNode, palette: Palette) {
  const finish = (name: string, color: string, roughness: number) => {
    const mat = new PBRMaterial(root.name + '_' + name, root.getScene());
    mat.albedoColor = Color3.FromHexString(color).toLinearSpace();
    mat.emissiveColor = mat.albedoColor.scale(0.095);
    mat.metallic = 0.01;
    mat.roughness = roughness;
    root.onDisposeObservable.addOnce(() => mat.dispose());
    return mat;
  };
  // A freestanding reading lamp must not follow the grow bed dimmer.
  const reading = palette.growLight.clone(root.name + '_reading');
  reading.metadata = null;
  root.onDisposeObservable.addOnce(() => reading.dispose(false, false));
  return {
    ...palette,
    reading,
    shell: finish('laminate', '#efe1bc', 0.51),
    fabric: finish('upholstery', '#e67c42', 0.9),
    linen: finish('blanket', '#468c94', 0.96),
  };
}
type InteriorPalette = ReturnType<typeof cabinFinishes>;

class Plantings extends Layer {
  slots: PlanterSpan[] = [];
}

function furnish(
  p: MachineParts,
  m: InteriorPalette,
  room: string,
  x: number,
  y: number,
  z: number,
  side: number,
  foliage: Plantings,
  seed = 0,
  planter?: string
) {
  const yaw = (side * Math.PI) / 2,
    dx = Math.sin(yaw),
    dz = Math.cos(yaw);
  const place = (
    mat: Palette['frame'],
    u: number,
    h: number,
    v: number,
    w: number,
    height: number,
    d: number
  ) => p.box(mat, [x + dx * v + dz * u, y + h, z + dz * v - dx * u], [w, height, d], [0, yaw, 0]);
  const pad: Panel = (mat, u, h, v, w, height, d) =>
    p.casing(
      mat,
      [x + dx * v + dz * u, y + h, z + dz * v - dx * u],
      side % 2 ? [d, w, height] : [w, d, height],
      0.066,
      0,
      true
    );
  place(m.frame, 0, 0.12, 1.36, 2.92, 0.24, 0.7);
  if (room === 'B') {
    for (const h of [0.33, 1.52]) {
      place(m.frame, 0, h, 1.34, 2.84, 0.19, 0.87);
      pad(m.shell, 0, h + 0.17, 1.34, 2.56, 0.18, 0.78);
      pad(m.linen, 0.3, h + 0.24, 1.34, 1.94, 0.13, 0.81);
      pad(m.shell, -0.94, h + 0.31, 1.34, 0.49, 0.15, 0.62);
      pad(m.shell, -0.55, h + 0.29, 1.34, 0.18, 0.083, 0.817);
      place(m.amber, -1.07, h, 0.898, 0.27, 0.023, 0.02);
    }
    for (const u of [-1.36, 1.36]) place(m.frame, u, 1.02, 1.34, 0.09, 1.98, 0.89);
  } else if (room === 'L') {
    pad(m.frame, 0, 0.56, 1.74, 2.96, 0.8, 0.133);
    for (const u of [-0.935, 0, 0.935]) {
      pad(m.fabric, u, 0.352, 1.26, 0.926, 0.234, 0.79);
      pad(m.fabric, u, 0.704, 1.608, 0.926, 0.47, 0.21);
      pad(m.shell, u, 0.944, 1.608, 0.922, 0.018, 0.205);
      pad(m.fabric, u, 0.992, 1.606, 0.921, 0.078, 0.202);
    }
    for (const u of [-1.45, 1.45]) {
      pad(m.shell, u, 0.42, 1.3, 0.1, 0.52, 0.8);
      pad(m.frame, u, 0.7, 1.3, 0.099, 0.054, 0.79);
    }
  } else if (room === 'G') {
    place(m.shell, 0, 0.41, 1.35, 2.85, 0.4, 0.72);
    place(m.frame, 0, 0.64, 1.35, 2.67, 0.1, 0.61);
    // One indexed batch for all the plantings. Stagger each crown and
    // vary leaf pitch and colour deterministically across bays and storeys.
    for (let i = 0; i < 9; i++) {
      const u = (i - 4) * 0.292;
      const phase = i * 2.4 + y * 0.82 + x * 1.6 + z + seed;
      const offset = 1.36 + 0.086 * Math.sin(phase);
      const bud = new Vector3(x + dx * offset + dz * u, y + 0.67, z + dz * offset - dx * u);
      // Seat the roots in individual hydroponic cups beneath the grow light.
      p.drum(m.steel, [bud.x, y + 0.696, bud.z], 0.234, 0.038, 0.248);
      p.drum(m.soil, [bud.x, y + 0.717, bud.z], 0.188, 0.012);
      const h = 0.67 + 0.22 * Math.cos(phase * 0.58);
      const first = foliage.indices.length;
      for (let k = 0; k < 9; k++) {
        const angle = phase + 2.4 * k;
        const radius = (0.365 - 0.028 * k) * (0.93 + 0.09 * Math.sin(angle));
        petal(
          foliage,
          bud,
          angle,
          radius,
          h * (0.32 + 0.083 * k),
          0.067 + 0.016 * Math.cos(angle),
          k < 4 ? '#407445' : '#619841',
          k < 4 ? '#75a64a' : '#b5d965'
        );
      }
      if (i === 4 && planter) {
        foliage.slots.push({
          id: planter,
          first,
          end: foliage.indices.length,
          x: bud.x,
          y: y + 0.72,
          z: bud.z,
          yaw: yaw + Math.PI,
          height: 1.27,
          radius: 0.32,
        });
      }
    }
    for (const u of [-1.28, 1.28]) place(m.steel, u, 1.42, 1.65, 0.045, 1.59, 0.054);
    place(m.frame, 0, 2.2, 1.45, 2.74, 0.086, 0.46);
    place(m.growLight, 0, 2.14, 1.45, 2.65, 0.052, 0.41);
  } else {
    place(m.shell, 0, 0.84, 1.38, 2.95, 0.15, 0.84);
    for (const u of [-1.28, 1.28]) place(m.steel, u, 0.48, 1.36, 0.14, 0.66, 0.77);
    for (const u of [-0.62, 0.62]) {
      place(m.frame, u, 1.33, 1.59, 1.08, 0.77, 0.11);
      place(m.linen, u, 1.32, 1.523, 0.95, 0.55, 0.025);
      for (let i = 0; i < 7; i++) {
        const length = 0.31 + 0.19 * Math.sin(i * 2 + u);
        place(m.cyan, u - 0.414 + length / 2, 1.52 - i * 0.067, 1.507, length, 0.019, 0.014);
        place(i === 2 ? m.amber : m.cyan, u + 0.343, 1.52 - i * 0.067, 1.507, 0.1, 0.028, 0.014);
      }
      place(m.steel, u, 0.95, 1.16, 0.84, 0.05, 0.33);
    }
  }
}

function placeItem(
  p: MachineParts,
  m: InteriorPalette,
  item: Item,
  level: number,
  foliage: Plantings,
  standalone = false
) {
  const base = standalone ? 0 : floorY(level);
  const { x, z, turn, kind } = item;
  const yaw = (turn * Math.PI) / 2,
    dx = Math.sin(yaw),
    dz = Math.cos(yaw);
  const standard = { sofa: 'L', bunk: 'B', grow: 'G', bench: 'W' };
  if (kind in standard) {
    // Existing equipment is authored against a window, 1.34 m from bay centre.
    furnish(
      p,
      m,
      standard[kind as keyof typeof standard],
      x - 1.34 * dx,
      base,
      z - 1.34 * dz,
      turn,
      foliage,
      0,
      furnitureSlot(level, item)
    );
    return;
  }
  const part = (
    mat: Palette['shell'],
    u: number,
    h: number,
    v: number,
    w: number,
    t: number,
    d: number
  ) => p.box(mat, [x + dz * u + dx * v, base + h, z + dz * v - dx * u], [w, t, d], [0, yaw, 0]);
  if (kind === 'lamp') {
    p.drum(m.frame, [x, base + 0.06, z], 0.56, 0.12, 0.42);
    p.drum(m.steel, [x, base + 0.76, z], 0.06, 1.34);
    p.drum(m.reading, [x, base + 1.39, z], 0.51, 0.22, 0.36);
    p.drum(m.shell, [x, base + 1.57, z], 0.6, 0.28, 0.35);
    p.drum(m.frame, [x, base + 1.73, z], 0.36, 0.045);
    part(m.shell, 0.13, 1.21, 0, 0.04, 0.39, 0.04);
  } else if (kind === 'footstool') {
    p.drum(m.frame, [x, base + 0.08, z], 0.59, 0.16);
    p.drum(m.fabric, [x, base + 0.24, z], 0.71, 0.28, 0.73);
    p.drum(m.linen, [x, base + 0.39, z], 0.74, 0.04);
    p.drum(m.fabric, [x, base + 0.46, z], 0.74, 0.12, 0.65);
    p.drum(m.shell, [x, base + 0.524, z], 0.076, 0.012);
  } else if (kind === 'shelf') {
    part(m.frame, 0, 0.93, 0.232, 1.55, 1.86, 0.055);
    for (const u of [-0.758, 0.758]) part(m.shell, u, 0.93, 0, 0.073, 1.86, 0.52);
    for (let i = 0; i <= 4; i++) {
      const h = 0.04 + i * 0.45;
      part(m.shell, 0, h, 0, 1.48, 0.08, 0.52);
      if (i === 4) continue;
      for (let j = 0; j < 7; j++) {
        const height = 0.22 + 0.055 * ((i + j) % 3);
        part(
          [m.linen, m.shell, m.fabric, m.frame][(i + j) % 4],
          -0.6 + 0.147 * j,
          h + 0.04 + height / 2,
          -0.04,
          0.137,
          height,
          0.36
        );
        part(m.steel, -0.6 + 0.147 * j, h + 0.115, -0.224, 0.09, 0.026, 0.012);
      }
      part(m.frame, 0.55, h + 0.157, 0, 0.28, 0.23, 0.43);
      part(m.steel, 0.55, h + 0.157, -0.218, 0.125, 0.033, 0.017);
    }
  } else if (kind === 'screen') {
    part(m.frame, 0, 0.05, 0, 1.83, 0.1, 0.53);
    part(m.shell, 0, 0.28, 0, 1.96, 0.38, 0.56);
    part(m.steel, 0, 0.92, 0.09, 0.34, 1.23, 0.12);
    part(m.frame, 0, 1.25, 0, 1.99, 1.19, 0.13);
    part(m.cyan, 0, 1.25, -0.07, 1.84, 1.04, 0.012);
    for (let i = 0; i < 6; i++)
      part(m.frame, -0.67 + 0.27 * i, 1.05 + 0.044 * i, -0.087, 0.2, 0.3 + 0.088 * i, 0.015);
    part(m.shell, 0, 1.65, -0.087, 1.46, 0.042, 0.015);
    for (const side of [-1, 1]) part(m.frame, side * 0.54, 0.28, -0.28, 0.72, 0.22, 0.027);
  } else if (kind === 'stove' || kind === 'sink') {
    part(m.frame, 0, 0.09, 0, 1.36, 0.18, 0.72);
    part(m.shell, 0, 0.5, 0, 1.44, 0.72, 0.81);
    part(m.steel, 0, 0.88, 0, 1.49, 0.084, 0.88);
    part(m.frame, 0, 1.04, 0.385, 1.47, 0.26, 0.09);
    for (const side of [-1, 1]) {
      part(m.frame, side * 0.35, 0.48, -0.41, 0.67, 0.5, 0.03);
      part(m.steel, side * 0.35, 0.68, -0.434, 0.49, 0.03, 0.025);
      part(m.amber, side * 0.56, 0.795, -0.41, 0.12, 0.034, 0.02);
    }
    if (kind === 'sink') {
      part(m.frame, 0, 0.928, 0, 0.89, 0.024, 0.54);
      part(m.linen, 0, 0.942, 0, 0.76, 0.013, 0.43);
      part(m.steel, 0, 1.17, 0.3, 0.07, 0.51, 0.07);
      part(m.steel, 0, 1.4, 0.157, 0.07, 0.075, 0.35);
      part(m.steel, 0, 1.365, 0, 0.07, 0.12, 0.07);
    } else
      for (const u of [-0.345, 0.345]) {
        const center: [number, number, number] = [x + dz * u, base + 0.94, z - dx * u];
        p.drum(m.frame, center, 0.54, 0.042);
        p.drum(m.amber, [center[0], base + 0.964, center[2]], 0.428, 0.012);
        p.drum(m.frame, [center[0], base + 0.972, center[2]], 0.33, 0.01);
      }
  } else if (kind === 'locker') {
    part(m.frame, 0, 0.9, 0, 0.78, 1.8, 0.65);
    for (const u of [-0.19, 0.19]) {
      part(m.shell, u, 0.93, -0.326, 0.36, 1.69, 0.04);
      part(m.steel, u * 0.41, 0.93, -0.359, 0.047, 0.28, 0.04);
      for (const h of [0.27, 0.33, 0.39]) part(m.frame, u, h, -0.349, 0.25, 0.03, 0.01);
      part(m.cyan, u, 1.5, -0.35, 0.19, 0.038, 0.02);
    }
  } else if (kind === 'seat') {
    p.drum(m.frame, [x, base + 0.075, z], 0.64, 0.13, 0.56);
    p.drum(m.steel, [x, base + 0.27, z], 0.23, 0.3);
    p.casing(m.fabric, [x, base + 0.47, z], [0.74, 0.74, 0.17], 0.1, 0, true);
    part(m.shell, 0, 0.78, 0.34, 0.72, 0.59, 0.093);
    part(m.fabric, 0, 0.79, 0.27, 0.7, 0.46, 0.094);
  } else if (kind === 'table') {
    for (const u of [-0.57, 0.57]) {
      part(m.steel, u, 0.41, 0, 0.09, 0.78, 0.57);
      part(m.frame, u, 0.06, 0, 0.18, 0.1, 0.89);
    }
    p.casing(
      m.frame,
      [x, base + 0.78, z],
      turn % 2 ? [1, 1.5, 0.09] : [1.5, 1, 0.09],
      0.12,
      0,
      true
    );
    p.casing(
      m.shell,
      [x, base + 0.84, z],
      turn % 2 ? [0.97, 1.47, 0.052] : [1.47, 0.97, 0.052],
      0.12,
      0,
      true
    );
    part(m.cyan, 0, 0.785, -0.495, 0.51, 0.018, 0.02);
  } else {
    p.drum(m.frame, [x, base + 0.13, z], 0.63, 0.24);
    p.drum(m.shell, [x, base + 0.35, z], 0.62, 0.34, 0.79);
    p.drum(m.linen, [x, base + 0.542, z], 0.795, 0.08);
    p.drum(m.soil, [x, base + 0.583, z], 0.705, 0.018);
    if (!standalone) {
      for (const offset of [-0.22, 0.22]) part(m.steel, offset, 2.89, 0, 0.014, 0.54, 0.014);
      p.drum(m.frame, [x, base + 2.605, z], 0.63, 0.059);
      p.drum(m.growLight, [x, base + 2.566, z], 0.54, 0.018);
    }
    const stalk = new Vector3(x, base + 0.57, z);
    const first = foliage.indices.length;
    for (let k = 0; k < 17; k++) {
      const angle = x + 2 * z + yaw + 2.4 * k;
      petal(
        foliage,
        stalk,
        angle,
        0.39 - 0.014 * k,
        (0.3 + 0.053 * k) * (1 + 0.16 * Math.sin(angle * 1.7)),
        0.077 + 0.017 * Math.cos(angle),
        '#2d6343',
        k % 3 ? '#84b94c' : '#b5d965'
      );
    }
    foliage.slots.push({
      id: furnitureSlot(level, item),
      first,
      end: foliage.indices.length,
      x,
      y: base + 0.59,
      z,
      yaw: yaw + Math.PI,
      height: 1.74,
      radius: 0.392,
    });
  }
}
type Panel = (
  material: Palette['shell'],
  u: number,
  h: number,
  v: number,
  w: number,
  t: number,
  d: number
) => void;
function doorFrame(
  wall: Panel,
  m: Palette,
  trim: Palette['steel'],
  height: number,
  outer: boolean,
  amber: boolean,
  ghost: boolean
) {
  for (const s of [-1, 1]) {
    wall(outer ? m.frame : m.shell, s * 1.46, 1.22, 0, 1.08, 2.44, 0.23);
    wall(m.steel, s * 1.005, 1.22, 0, 0.17, 2.44, 0.3);
    wall(trim, s * 1.14, 1.19, 0, 0.092, 2.38, 0.254);
    if (!ghost) wall(m.cyan, s * 0.96, 1.47, 0, 0.045, 1.65, 0.32);
  }
  wall(m.frame, 0, (height + 2.2) / 2, 0, 4, height - 2.64, 0.24);
  wall(m.shell, 0, 2.56, 0, 2.7, 0.26, 0.34);
  wall(amber ? m.amber : m.cyan, 0, 2.49, 0, 1.8, 0.064, 0.37);
}
function buildPartition(
  parent: TransformNode,
  p: MachineParts,
  m: Palette,
  trim: Palette['steel'],
  w: Wall,
  base: number,
  height: number,
  ghost: boolean
) {
  const center = w.door ?? w.length / 2;
  const { x, z } = end(w, center);
  const yaw = w.axis === 'x' ? 0 : -Math.PI / 2;
  const panel: Panel = (mat, u, h, v, width, t, d) =>
    p.box(
      mat,
      [
        x + Math.cos(yaw) * u + Math.sin(yaw) * v,
        base + h,
        z - Math.sin(yaw) * u + Math.cos(yaw) * v,
      ],
      [width, t, d],
      [0, yaw, 0]
    );
  const solid = (a: number, b: number) => {
    if (b <= a) return;
    const u = (a + b) / 2 - center;
    panel(m.shell, u, (height - 0.22) / 2, 0, b - a, height - 0.22, 0.19);
    panel(m.frame, u, 0.13, 0, b - a, 0.22, 0.24);
    panel(m.steel, u, height - 0.36, 0, b - a, 0.27, 0.23);
    if (!ghost) {
      panel(trim, u, 0.96, 0, b - a, 0.045, 0.213);
      for (let i = a + 0.046; i < b; i++)
        panel(m.steel, i - center, (height - 0.22) / 2, 0, 0.06, height - 0.22, 0.203);
    }
  };
  if (w.door === undefined) solid(0, w.length);
  else {
    solid(0, center - 2);
    doorFrame(panel, m, trim, height, false, false, ghost);
    if (!ghost) slidingGate(parent, 'internal', x, base, z, yaw);
    solid(center + 2, w.length);
  }
}

function finishGarden(parent: TransformNode, foliage: Plantings) {
  if (!foliage.count) return;
  const garden = foliage.finish(parent, parent.name + '_planters', 'tissue');
  const pigment = garden.material;
  // Growth lamps keep the shaded foliage readable behind the tinted glazing.
  if (pigment instanceof PBRMaterial) pigment.emissiveColor = new Color3(0.014, 0.045, 0.003);
  parent.onDisposeObservable.addOnce(() => pigment?.dispose(false, false));
  garden.metadata = { decorative: true, planters: foliage.slots };
}

// The catalog, placement ghost and dome furniture use the same meshes as
// installed tower furniture, anchored at floor height without ceiling fixtures.
export function createFurnishing(
  scene: Scene,
  kind: Furnishing,
  name = 'furnishing-' + kind,
  settings?: Item['settings']
) {
  const root = new TransformNode(name, toRaw(scene));
  const parts = new MachineParts(root);
  const palette = finishes(root, name);
  const foliage = new Plantings();
  const material = assetPalette(root, cabinFinishes(root, palette));
  placeItem(parts, material(furnitureSpec[kind], settings), { kind, x: 0, z: 0, turn: 0 }, 0, foliage, true);
  parts.finish('furniture');
  finishGarden(root, foliage);
  root.onDisposeObservable.addOnce(() => {
    for (const mat of Object.values(palette)) if (mat !== palette.soil && mat !== palette.growLight) mat.dispose(false, false);
  });
  return root;
}

export function modularTower(
  scene: Scene,
  prefix: string,
  plan: FloorPlan,
  previewFurniture = false
) {
  scene = toRaw(scene);
  const ghost = prefix.startsWith('ghost_');
  const root = new TransformNode(prefix + '_root', scene);
  root.metadata = { modelSource: 'procedural', floorCount: plan.floors.length };
  const palette = finishes(root, prefix);
  const leaf = palette.shell.clone(prefix + '_leaf');
  leaf.albedoColor = Color3.FromHexString('#78a74a').toLinearSpace();
  const m = { ...assetPalette(root, palette)(towerSpec, plan.settings), leaf };
  let cabin: InteriorPalette | undefined;
  const decor = () => (cabin ??= cabinFinishes(root, palette));
  let custom: ReturnType<typeof assetPalette<InteriorPalette>> | undefined;
  const surface = new MachineParts(root);
  // Keep the sealed B1 shell separate from the batch for the surface floors.
  // This gives the normal spawn path all the meshes it needs for collision and
  // picking, while a route edit can enable the bay without replacing the tower.
  const basement = new TransformNode(prefix + '_B1', scene);
  basement.parent = root;
  basement.setEnabled(false);
  const foliage = new Plantings();
  // Each storey reserves its own four docking faces. Keep an outdoor entrance
  // with a canopy and seal all remaining unused berths.
  let canopy: TransformNode | undefined;
  const berths: {
    level: number;
    side: number;
    blank?: TransformNode;
    gate: TransformNode;
  }[] = [];
  const trim = plan.link === 'tube' ? m.hazard : m.steel;
  const panes = m.windows.clone(prefix + '_architectural_glass');
  panes.albedoColor = Color3.FromHexString('#143745').toLinearSpace();
  panes.alpha = 0.64;
  panes.backFaceCulling = false;
  panes.useAlphaFresnel = true;
  panes.roughness = 0.16;
  detailSurface(panes, 'glazing');
  root.onDisposeObservable.addOnce(() => {
    for (const mat of [...Object.values(palette), leaf, panes])
      if (mat !== palette.soil && mat !== palette.growLight) mat.dispose(false, false);
  });
  for (let level = ghost ? 0 : -1; level < plan.floors.length; level++) {
    const layout = plan.interiors?.[level];
    const floor = level === -1 ? BASEMENT_FLOOR : plan.floors[level];
    const parent = level === -1 ? basement : root;
    const p = level === -1 ? new MachineParts(basement) : surface;
    const base = floorY(level),
      height = floorHeight(level),
      above = level === -1 ? undefined : plan.floors[level + 1];
    const ports = [0, 1, 2, 3].map((side) => portCell(floor, side));
    for (const [i, room] of [...floor].entries()) {
      if (room === '.') continue;
      const { x, z } = cell(i);
      p.box(m.frame, [x, base - 0.125, z], [BAY, 0.25, BAY]);
      p.box(room === 'C' ? m.steel : m.shell, [x, base + 0.009, z], [3.91, 0.018, 3.91]);
      if (!above || above[i] === '.') {
        p.box(m.shell, [x, base + height - 0.14, z], [4, 0.28, 4]);
        p.box(m.steel, [x, base + height + 0.01, z], [3.71, 0.024, 3.71]);
        if (!ghost && (i + level) % 3 === 1) {
          p.casing(m.frame, [x, base + height + 0.21, z], [2.5, 0.38, 1.36], 0.12);
          for (let k = -4; k <= 4; k++)
            p.box(m.steel, [x + k * 0.23, base + height + 0.41, z], [0.095, 0.042, 1.06]);
        }
      }
      if (room === 'C') {
        p.drum(m.frame, [x, base + 0.027, z], 2.76, 0.018);
        p.drum(m.cyan, [x, base + 0.041, z], 2.42, 0.012);
        p.drum(m.steel, [x, base + 0.05, z], 2.28, 0.014);
        for (const sign of [-1, 1]) {
          p.box(m.frame, [sign * 1.59, base + height * 0.5, -1.59], [0.26, height, 0.26]);
          p.box(m.cyan, [sign * 1.59, base + 1.6, -1.445], [0.063, 2.44, 0.04]);
        }
        p.box(m.frame, [0, base + height - 0.36, 0], [2.85, 0.19, 2.85]);
        p.box(m.cyan, [0, base + height - 0.47, 0], [2.56, 0.036, 2.56]);
      }
      let furnished = !!layout;
      const neighbours = [0, 1, 2, 3].map((side) => neighbour(i, side));
      const exposed = neighbours.map((next) => next < 0 || floor[next] === '.');
      for (let side = 0; side < 4; side++) {
        const next = neighbours[side];
        const outer = exposed[side];
        if (!outer && (next < i || room === floor[next])) continue;
        // Custom partitions replace the implicit wall between different uses.
        // The four lift doors and the pressure shell remain structural.
        if (layout && !outer && i !== CORE && next !== CORE) continue;
        const yaw = (side * Math.PI) / 2,
          dx = Math.sin(yaw),
          dz = Math.cos(yaw);
        const wx = x + dx * 2,
          wz = z + dz * 2;
        const wall = (
          mat: Palette['shell'],
          u: number,
          h: number,
          v: number,
          w: number,
          t: number,
          d: number
        ) =>
          p.box(
            mat,
            [wx + dz * u + dx * v, base + h, wz - dx * u + dz * v],
            [w, t, d],
            [0, yaw, 0]
          );
        const dock = outer && ports[side] === i;
        const street = dock && level === 0 && side === 0;
        const gate = dock || !outer;
        if (gate) {
          doorFrame(wall, m, trim, height, outer, dock && !street, ghost);
          if (!ghost) {
            const door = slidingGate(
              parent,
              street ? 'street' : dock ? plan.link : 'internal',
              wx,
              base,
              wz,
              yaw
            );
            if (dock) {
              const cover = new TransformNode(prefix + '_bulkhead_' + level + '_' + side, scene);
              cover.parent = parent;
              cover.position.set(wx, base, wz);
              cover.rotation.y = yaw;
              const parts = new MachineParts(cover);
              if (street) {
                canopy = cover;
                parts.box(m.steel, [0, -0.036, 0.55], [2.72, 0.097, 1.13]);
                parts.box(m.shell, [0, 2.82, 0.6], [3.1, 0.21, 1.27]);
                for (const s of [-1, 1])
                  parts.box(m.hazard, [s * 1.42, 1.38, 0.95], [0.17, 2.76, 0.29]);
              } else {
                parts.box(m.frame, [0, 1.22, 0], [1.85, 2.44, 0.16]);
                for (const sign of [-1, 1]) {
                  parts.casing(m.shell, [0, 1.22, sign * 0.089], [1.77, 2.28, 0.04], 0.12);
                  for (let slat = 0; slat < 7; slat++)
                    parts.box(
                      m.frame,
                      [0, 0.66 + 0.185 * slat, sign * 0.118],
                      [1.38, 0.108, 0.044]
                    );
                }
                // A room with one outside wall would lose its furnishings
                // merely by reserving a dock. Stow them with the blank only
                // when that particular door is commissioned.
                if (!layout && room !== 'C' && exposed.filter(Boolean).length === 1) {
                  const plants = new Plantings();
                  furnish(parts, decor(), room, 0, 0, -BAY / 2, 0, plants, x + z * 2 + base);
                  finishGarden(cover, plants);
                  furnished = true;
                }
              }
              parts.finish(street ? 'canopy' : 'sealed');
              door.setEnabled(street);
              berths.push({ level, side, blank: street ? undefined : cover, gate: door });
            }
          }
        } else {
          wall(m.shell, 0, 0.48, -0.025, 4, 0.96, 0.23);
          wall(panes, 0, 1.9, -0.045, 3.92, 1.89, 0.069);
          wall(m.frame, 0, (height + 2.6) / 2, 0, 4, height - 3.04, 0.25);
          wall(m.steel, 0, 0.96, 0.023, 4, 0.104, 0.33);
          if (!ghost && level && (room === 'B' || room === 'L') && (i + level + side) % 3 === 0) {
            wall(m.amber, 0, 2.64, -0.112, 1.22, 0.25, 0.025);
            wall(m.steel, 0, 2.45, -0.142, 1.31, 0.086, 0.14);
          }
          if (!ghost)
            for (const s of [-1, 0, 1]) wall(m.frame, s * 1.32, 1.91, -0.044, 0.063, 1.94, 0.142);
          if (!ghost && !furnished && room !== 'C') {
            furnish(p, decor(), room, x, base, z, side, foliage, 0, baySlot(level, i));
            furnished = true;
          }
        }
        if (!outer) continue;
        if (!ghost && !level) {
          // A clerestory and cable chase break up the tall ground floor.
          wall(m.steel, 0, 3.24, 0.132, 3.8, 0.087, 0.08);
          wall(m.windows, 0, 4.03, 0.118, 3.56, 1.26, 0.043);
          for (const u of [-1.78, -0.61, 0.61, 1.78])
            wall(m.steel, u, 4.03, 0.176, 0.068, 1.32, 0.089);
          wall(m.shell, 0, 4.69, 0.156, 3.79, 0.21, 0.33);
          if ((side + i) % 3 === 1)
            for (let k = 0; k < 6; k++)
              wall(trim, -1.22, 3.6 + k * 0.16, 0.176, 1.04, 0.081, 0.091);
          for (const s of [-1, 1]) wall(m.frame, s * 1.8, 0.31, 0.15, 0.28, 0.62, 0.29);
        }
        wall(m.shell, 0, height - 0.237, 0.044, 4, 0.474, 0.34);
        wall(m.frame, 0, height - 0.48, 0.103, 4, 0.077, 0.35);
        wall(trim, 0, height - 0.107, 0.23, 3.93, 0.075, 0.045);
        for (const s of [-1, 1]) {
          wall(m.frame, s * 1.9, (height - 0.42) * 0.5, 0, 0.2, height - 0.42, 0.33);
          wall(m.shell, s * 1.9, (height - 0.4) * 0.5, 0.176, 0.13, height - 0.42, 0.091);
        }
        // Wrap exposed junctions in a single rib over both panel ends.
        if (!ghost && exposed[(side + 1) % 4]) {
          wall(m.steel, 2, height / 2, 0, 0.4, height - 0.02, 0.4);
          wall(m.frame, 2, height - 0.38, 0, 0.45, 0.26, 0.45);
          wall(trim, 2, height - 0.31, 0, 0.465, 0.046, 0.465);
        }
        if (!gate && !ghost) {
          const louver = (i * 7 + side + level * 3) % 5;
          if (louver < 3)
            for (let k = 0; k < 4; k++)
              wall(m.steel, (louver - 1) * 1.32, 2.81 - k * 0.143, 0.048, 1.24, 0.083, 0.117);
          wall(room === 'G' ? m.leaf : m.hazard, -1.36, 0.55, 0.108, 0.73, 0.136, 0.061);
          wall(m.frame, 0, 2.91, 0.13, 3.84, 0.105, 0.35);
        }
      }
      if (!ghost && room !== 'C') {
        p.box(m.frame, [x, base + height - 0.325, z], [2.45, 0.145, 0.45]);
        p.box(
          room === 'L' || room === 'B' ? m.amber : m.cyan,
          [x, base + height - 0.404, z],
          [2.22, 0.03, 0.22]
        );
        if (!furnished) {
          // Keep the centre aisle clear in enclosed rooms with four exits.
          p.casing(m.steel, [x + 1.48, base + 0.42, z - 1.48], [0.64, 0.84, 0.62], 0.09);
          p.box(
            room === 'G' ? m.leaf : m.cyan,
            [x + 1.48, base + 0.91, z - 1.48],
            [0.49, 0.13, 0.51]
          );
        }
      }
    }
    if (layout) {
      for (const wall of layout.walls)
        buildPartition(parent, p, m, trim, wall, base, height, ghost);
      if (!ghost || previewFurniture)
        for (const item of layout.items) {
          custom ??= assetPalette(root, decor());
          placeItem(p, custom(furnitureSpec[item.kind], item.settings), item, level, foliage);
        }
    }
    if (level === -1) p.finish('deck');
  }
  if (!ghost) {
    const y = floorY(plan.floors.length);
    surface.casing(m.shell, [0, y + 0.23, 0], [3.36, 0.43, 2.14], 0.16);
    surface.casing(m.frame, [0, y + 0.52, 0], [3.1, 0.16, 1.96], 0.12);
    for (const side of [-1, 1]) {
      surface.drum(m.steel, [side * 1.17, y + 1.06, 0], 0.1, 0.96);
      surface.drum(m.cyan, [side * 1.17, y + 1.61, 0], 0.16, 0.16);
    }
  }
  surface.finish('deck');
  finishGarden(root, foliage);
  if (berths.length) {
    let previous: ReturnType<typeof lanes.get> | null = null;
    let previousSite: string | undefined;
    const sync = () => {
      const current = lanes.get(scene);
      const site = root.metadata.buildingId;
      if (previous === current && previousSite === site) return;
      previous = current;
      previousSite = site;
      const ports = connectedPorts(current, site);
      basement.setEnabled(ports.some((port) => port.level === -1));
      // A tube docking to the front face consumes the ordinary street door.
      // Move the canopy to the nearest free wall so the public can still enter.
      const entry = [0, 1, 3, 2].find(
        (side) => !ports.some((port) => port.level === 0 && port.side === side)
      );
      canopy?.setEnabled(entry !== undefined);
      for (const { level, side, blank, gate } of berths) {
        const port = ports.find((p) => p.level === level && p.side === side);
        const street = level === 0 && side === entry;
        if (street && canopy) {
          canopy.position.copyFrom(gate.position);
          canopy.rotation.y = gate.rotation.y;
        }
        blank?.setEnabled(!port && !street);
        gate.setEnabled(street || !!port);
        for (const panel of gate.getChildMeshes())
          panel.metadata.slidingDoor = port?.kind ?? (street ? 'street' : plan.link);
      }
    };
    // Restored towers register before district transit. A later network update
    // in the same frame must be reflected before Babylon picks visible meshes.
    const early = scene.onBeforeRenderObservable.add(sync);
    const late = scene.onBeforeActiveMeshesEvaluationObservable.add(sync);
    root.onDisposeObservable.addOnce(() => {
      scene.onBeforeRenderObservable.remove(early);
      scene.onBeforeActiveMeshesEvaluationObservable.remove(late);
    });
  }
  return root;
}
