import { planterLamp, planterSoil } from './PlanterSoil';
import { animateDoor } from './PressureDoors';
import { lobbySlots, type PlanterSpan } from '../biology/HomePlanters';
import {
  AbstractMesh,
  Color3,
  Mesh,
  PBRMaterial,
  Scene,
  TransformNode,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import { Layer } from '../biology/OrganicLayer';
import { petal } from '../biology/FungalGeometry';
import { toRaw } from 'vue';
import { detailSurface } from '@/models/scene/SurfaceMaterials';
import { trackEquipment, trackFactoryRoom } from './FactoryVisibility';
import { MachineParts } from './MachineParts';
import { addEntranceAnchor } from '@/models/navigation/EntranceMarkers';
import { registerObjectShadow } from '@/models/scene/ObjectShadows';
import type { FactoryBay } from '@/models/machines/FactoryBays';
import {
  floorExtension,
  moduleCount,
  type FactoryExpansion,
  machinePose,
  compactPose,
  type MachinePose,
} from './FactoryLayout';
import { setupFactoryMotion } from './FactoryMotion';
import { buildWorkcell } from './FactoryMachines';
import { bayZ, setMillSlots, equipFactory, millLane, millStation, rollerTop } from './OreMill';

type Type = 'residential_tower' | 'industrial_factory';

export function finishes(root: TransformNode, prefix: string, sceneOwned = false) {
  function paint(name: string, hex: string, metal: number, rough: number, glow = 0) {
    const mat = new PBRMaterial(prefix + '_' + name, root.getScene());
    mat.albedoColor = Color3.FromHexString(hex).toLinearSpace();
    mat.metallic = metal;
    mat.roughness = rough;
    if (glow) mat.emissiveColor = mat.albedoColor.scale(glow);
    else detailSurface(mat, name === 'glazing' ? 'glazing' : 'cladding');
    return mat;
  }
  return {
    soil: planterSoil(root),
    growLight: planterLamp(root, sceneOwned),
    shell: paint('porcelain', '#ebe4d4', 0.12, 0.57),
    frame: paint('graphite', '#3c4143', 0.45, 0.56),
    steel: paint('steel', '#999e9c', 0.66, 0.39),
    windows: paint('glazing', '#285157', 0.36, 0.224),
    hazard: paint('ochre', '#f68132', 0.18, 0.51),
    cyan: paint('indicator', '#59dcf8', 0.11, 0.31, 0.66),
    amber: paint('occupied', '#ffb15b', 0.08, 0.46, 0.52),
  };
}
export type Palette = ReturnType<typeof finishes>;

function entrance(p: MachineParts, m: Palette, front: number, entry: number) {
  const span = entry - front;
  p.box(m.steel, [0, 0.036, front + span / 2], [3.68, 0.072, span + 0.04]);
  p.box(m.shell, [0, 3.27, front + span / 2], [3.94, 0.32, span + 0.29]);
  for (const side of [-1, 1]) {
    p.box(m.frame, [side * 1.713, 1.574, front + span / 2], [0.418, 3.148, span]);
    p.box(m.windows, [side * 1.929, 1.81, front + span / 2], [0.026, 1.7, span - 0.27]);
    for (const z of [front, entry]) {
      p.box(m.shell, [side * 1.713, 1.587, z], [0.45, 3.174, 0.259]);
      p.box(m.frame, [side * 1.713, 1.64, z + 0.14], [0.304, 2.895, 0.091]);
      p.box(m.cyan, [side * 1.61, 1.634, z + 0.194], [0.047, 2.584, 0.02]);
    }
    p.box(m.hazard, [side * 1.716, 0.39, entry + 0.195], [0.296, 0.633, 0.046]);
    // Mirrored pinch markings and the two halves of the entrance light curtain.
    for (const y of [0.237, 0.436, 0.635])
      p.box(m.frame, [side * 1.716, y, entry + 0.222], [0.267, 0.078, 0.014], [0, 0, 0.45 * side]);
    p.box(m.steel, [side * 1.755, 1.267, entry + 0.197], [0.168, 0.387, 0.078]);
    p.box(m.amber, [side * 1.755, 1.362, entry + 0.241], [0.112, 0.061, 0.024]);
    // Keep the replaceable rub strip flush with the existing inner jamb.
    p.box(m.steel, [side * 1.52, 0.521, front + span / 2], [0.052, 0.686, span - 0.26]);
    p.box(m.hazard, [side * 1.511, 0.914, front + span / 2], [0.038, 0.079, span - 0.26]);
    p.box(m.cyan, [side * 1.29, 0.082, front + span / 2], [0.038, 0.018, span]);
  }
  p.box(m.frame, [0, 3.298, entry + 0.152], [3.39, 0.292, 0.184]);
  p.box(m.cyan, [0, 3.264, entry + 0.25], [2.34, 0.051, 0.028]);
}

function hatch(panel: TransformNode, m: Palette, side: number) {
  const parts = new MachineParts(panel);
  // Both faces share the same hardware. Recess the entire leaf in the
  // 222 mm wall so the latch and kick plate clear the skin when retracted.
  const z = -0.111;
  // Meet the header at 3.11 m so a shut room has no slit above the leaves.
  parts.box(m.steel, [side * 0.755, 1.567, z], [1.51, 3.102, 0.136]);
  parts.box(m.frame, [side * 0.063, 1.556, z], [0.126, 3.08, 0.166]);
  parts.box(m.cyan, [side * 0.083, 2.106, z], [0.026, 1.693, 0.179]);
  parts.box(m.cyan, [side * 0.083, 0.44, z], [0.026, 0.554, 0.179]);

  // Stepped pressure bezel, stainless retaining ring and inset inspection port.
  const port: [number, number, number] = [side * 0.822, 1.936, z];
  parts.casing(m.frame, port, [1.062, 0.964, 0.16], 0.169);
  parts.casing(m.steel, port, [0.954, 0.852, 0.18], 0.136);
  parts.casing(m.frame, port, [0.827, 0.723, 0.19], 0.106);

  // Flush rotary catch and lever stop interrupt the illuminated meeting stile.
  parts.box(m.frame, [side * 0.318, 0.987, z], [0.553, 0.43, 0.178]);
  parts.drum(m.steel, [side * 0.222, 0.987, z], 0.31, 0.198, 0.31, 6, [Math.PI / 2, 0, 0]);
  parts.box(m.frame, [side * 0.342, 0.954, z], [0.389, 0.074, 0.211], [0, 0, -side * 0.258]);
  parts.box(m.frame, [side * 0.789, 0.379, z], [1.206, 0.345, 0.161]);
  parts.box(m.steel, [side * 0.789, 0.379, z], [1.137, 0.244, 0.177]);
  for (const offset of [-1, 1])
    parts.box(m.frame, [side * 0.825, 2.687 + offset * 0.071, z], [0.966, 0.046, 0.16]);
  parts.finish('hatch', undefined, [[m.frame, m.steel]]);
}

function groundFloor(p: MachineParts, m: Palette, tower: boolean, extra: number) {
  const width = tower ? 8.1 : 12.8 + 2 * extra,
    front = tower ? 4.05 : 5.4;
  const height = tower ? 3.98 : 5.97;
  p.box(m.frame, [0, 0.036, 0], [width, 0.072, front * 2]);
  p.box(m.shell, [0, height - 0.135, 0], [width, 0.27, front * 2]);
  p.box(m.steel, [0, height / 2, -front + 0.133], [width, height, 0.266]);
  const wing = width / 2 - 1.51;
  for (const side of [-1, 1]) {
    p.box(m.frame, [side * (width / 2 - 0.13), height / 2, 0], [0.26, height, 2 * front]);
    const x = side * (1.51 + wing / 2);
    p.box(m.frame, [x, 1.57, front - 0.111], [wing, 3.14, 0.222]);
    p.casing(m.shell, [x, 1.787, front + 0.031], [wing - 0.41, 2.05, 0.087], 0.164);
    p.box(m.windows, [x, 1.931, front + 0.083], [wing - 0.54, 1.199, 0.035]);
    p.box(m.hazard, [x, 0.521, front + 0.026], [wing - 0.25, 0.147, 0.066]);
    // Pressure mullions, maintenance access strip and protected jambs.
    const panes = tower ? 2 : 4;
    for (let i = 1; i < panes; i++)
      p.box(
        m.steel,
        [x + (wing - 0.54) * (i / panes - 0.5), 1.931, front + 0.121],
        [0.071, 1.216, 0.11]
      );
    p.box(m.steel, [x, 2.586, front + 0.171], [wing - 0.339, 0.089, 0.286]);
    p.box(m.frame, [x, 1.048, front + 0.093], [wing - 0.685, 0.267, 0.082]);
    for (let i = 0; i < 4; i++)
      p.box(
        m.shell,
        [x + side * ((wing - 0.97) / 2 - i * 0.177), 1.048, front + 0.144],
        [0.082, 0.172, 0.032],
        [0, 0, side * 0.398]
      );
    p.box(m.hazard, [x - side * (wing / 2 - 0.629), 1.048, front + 0.144], [0.395, 0.114, 0.032]);
    for (const z of [-front + 0.44, front - 0.44]) {
      p.box(m.shell, [side * (width / 2 - 0.131), height / 2, z], [0.51, height, 0.626]);
    }
    p.box(m.steel, [side * (width / 2 - 0.344), 1.18, 0], [0.204, 2.36, front * 1.67]);
    for (const z of [-front * 0.54, 0, front * 0.54]) {
      p.box(m.amber, [side * (width / 2 - 0.461), 2.092, z], [0.031, 0.084, front * 0.379]);
    }
    p.box(m.cyan, [side * 1.12, 0.079, 0], [0.044, 0.014, front * 1.84]);
    p.box(m.amber, [side * 1.13, height - 0.287, 0], [0.17, 0.058, front * 1.68]);
    for (let i = 0; i < 7; i++) {
      p.box(m.steel, [side * 2.48, 0.078, (i - 3) * 0.81], [1.971, 0.012, 0.046]);
    }
  }
  p.box(m.frame, [0, (height + 3.11) / 2, front - 0.111], [width, height - 3.11, 0.222]);
  entrance(p, m, front, tower ? 5.65 : 7.36);

  // Waist-height command plinth faces the entry. Keep the screen a separate
  // pick target so the ordinary machine menu gets the exact automation zone.
  const z = tower ? -1.66 : -2.32;
  p.casing(m.frame, [0, 0.615, z], [1.745, 1.09, 0.752], 0.144);
  p.casing(m.shell, [0, 1.454, z], [1.968, 1.077, 0.368], 0.117);
  p.box(m.steel, [0, 1.032, z + 0.432], [1.871, 0.11, 0.797]);
  for (const x of [-0.775, 0.775]) p.box(m.cyan, [x, 1.154, z + 0.568], [0.146, 0.151, 0.186]);
  // Replaceable filter cassette and button bank below the readout.
  p.box(m.steel, [0, 0.551, z + 0.381], [1.394, 0.656, 0.061]);
  for (let i = 0; i < 5; i++)
    p.box(m.frame, [0, 0.361 + i * 0.089, z + 0.423], [1.091, 0.043, 0.056]);
  for (let i = -2; i <= 2; i++)
    p.box(i === -2 ? m.hazard : m.frame, [i * 0.223, 1.102, z + 0.668], [0.178, 0.038, 0.124]);
}

function consoleScreen(station: TransformNode, m: Palette) {
  const screen = new MachineParts(station);
  screen.box(m.windows, [0, 0, 0], [1.764, 0.784, 0.058]);
  for (let i = 0; i < 7; i++) {
    const h = [0.232, 0.136, 0.275, 0.361, 0.276, 0.433, 0.492][i];
    screen.box(m.cyan, [-0.714 + i * 0.108, h / 2 - 0.286, 0.04], [0.069, h, 0.026]);
  }
  for (let i = 0; i < 4; i++)
    screen.box(m.amber, [0.409, 0.2 - i * 0.134, 0.04], [0.617 - i * 0.078, 0.044, 0.026]);
  screen.finish('console');
}

function residences(p: MachineParts, m: Palette, prefix: string) {
  // The saved building ID survives reconnects and rebases. No per-frame RNG.
  let seed = 2166136261;
  for (let i = 0; i < prefix.length; i++)
    seed = Math.imul(seed ^ prefix.charCodeAt(i), 16777619) >>> 0;
  const setback = 5 + (seed % 4);
  const crown = 2.49 + ((seed >>> 8) % 5) * 0.24;
  const balcony = (seed >>> 4) % 4;
  const mast = (seed >>> 12) % 3;
  const fascia = seed & 1 ? m.shell : m.steel;
  const trim = seed & 2 ? m.hazard : m.steel;
  for (const side of [-1, 1]) {
    // Glazed lobby perimeter with opaque lower impact panels.
    p.box(m.windows, [side * 4.096, 2.1, 0], [0.13, 2.35, 7.7]);
    p.box(m.windows, [side * 1.9, 2.1, -4.093], [3.58, 2.35, 0.14]);
    p.box(trim, [side * 4.158, 0.92, 0], [0.22, 0.16, 7.71]);
    p.box(trim, [side * 1.9, 0.92, -4.168], [3.73, 0.16, 0.19]);
    for (let i = -2; i <= 2; i++) {
      p.box(m.shell, [side * 4.142, 2, i * 1.785], [0.23, 4, 0.165]);
      if (i >= 0) p.box(m.shell, [side * (0.12 + i * 1.79), 2, -4.14], [0.161, 4, 0.24]);
    }
    p.panel(m.hazard, [side * 2.64, 3.62, -4.205], 1.49, 0.233);
  }

  for (let floor = 0; floor < 9; floor++) {
    const radius = floor < setback ? 3.866 : crown;
    const y = 4.052 + floor * 2.82;
    // Pressure decks overhang the dark ribbon windows. Clipped corners
    // carry the glass around the building without a joint at the silhouette.
    const span = radius * 2;
    p.casing(m.shell, [0, y + 0.188, 0], [span + 0.21, span + 0.21, 1.11], 0.62, 0, true);
    p.casing(m.frame, [0, y + 0.74, 0], [span + 0.01, span + 0.01, 0.105], 0.56, 0, true);
    p.casing(m.windows, [0, y + 1.6, 0], [span - 0.25, span - 0.25, 1.81], 0.49, 0, true);
    for (let side = 0; side < 4; side++) {
      const angle = (side * Math.PI) / 2,
        dx = Math.sin(angle),
        dz = Math.cos(angle);
      const face = (
        mat: PBRMaterial,
        x: number,
        h: number,
        out: number,
        w: number,
        height: number,
        depth: number
      ) =>
        p.box(
          mat,
          [dx * out + dz * x, y + h, dz * out - dx * x],
          [w, height, depth],
          [0, angle, 0]
        );
      // Vary shutters and warm occupied rooms instead of lighting every pane.
      const bay = (radius - 0.615) / 2;
      for (const s of [-1, 1]) {
        face(m.steel, s * bay, 1.618, radius - 0.103, 0.068, 1.694, 0.135);
        face(fascia, s * (2 * bay - 0.069), 1.618, radius - 0.104, 0.128, 1.743, 0.172);
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const room = seed >>> 28;
        const center = s * bay * (seed & 256 ? 0.5 : 1.5);
        if (room < 3) {
          face(m.amber, center, 1.6, radius - 0.116, bay - 0.1, 1.55, 0.021);
          face(m.frame, center - 0.14, 1.6, radius - 0.085, 0.044, 1.56, 0.055);
        }
        if (room < 7) {
          const h = 0.19 + ((seed >> 3) & 3) * 0.16;
          face(m.steel, center, 2.45 - h / 2, radius - 0.044, bay - 0.084, h, 0.075);
        }
      }
      face(m.frame, 0, 1.618, radius - 0.071, 0.123, 1.703, 0.224);
      if ((floor + side + balcony) % 4 === 0) {
        face(trim, 0, 0.422, radius + 0.116, bay * 3.81, 0.127, 0.032);
        face(m.frame, 0, 2.41, radius + 0.074, bay * 3.98, 0.096, 0.56);
        for (let i = -2; i <= 2; i++)
          face(m.steel, bay * 0.663 * i, 2.324, radius + 0.202, 0.092, 0.136, 0.25);
      }
    }
  }
  for (const s of [-1, 1]) {
    // Lift housings with a high contrast rescue stripe and pressure collars.
    const lift = setback * 2.82 + 0.68;
    p.box(m.steel, [s * 3.837, 4 + lift / 2, 0], [0.839, lift, 1.838]);
    p.box(trim, [s * 4.271, 4 + lift / 2, 0], [0.058, lift - 0.52, 0.51]);
    for (let y = 4.48; y < 4 + lift; y += 5.64)
      p.box(m.frame, [s * 3.851, y, 0], [0.972, 0.33, 1.925]);
    // Lobby seating and planter islands leave a two-metre central passage.
    p.casing(m.steel, [s * 2.651, 0.331, -0.339], [1.109, 0.521, 4.529], 0.088);
    p.box(m.hazard, [s * 3.004, 0.831, -0.339], [0.298, 0.744, 4.488]);
    for (let i = 0; i < 4; i++)
      p.box(m.shell, [s * 2.486, 0.654, -1.96 + i * 1.08], [0.753, 0.134, 1.004]);
    p.drum(m.frame, [s * 2.584, 0.434, 2.615], 1.04, 0.761, 0.941);
    p.drum(m.soil, [s * 2.584, 0.837, 2.615], 0.927, 0.051);
    // Suspend the light above the large socket, clear of its mature crown.
    for (const dz of [-0.28, 0.28])
      p.box(m.steel, [s * 2.584, 3.54, 2.615 + dz], [0.016, 0.67, 0.016]);
    p.drum(m.frame, [s * 2.584, 3.19, 2.615], 0.82, 0.064);
    p.drum(m.growLight, [s * 2.584, 3.15, 2.615], 0.69, 0.018);
  }
  p.casing(m.shell, [0, 29.275, 0], [crown * 2 + 0.3, crown * 2 + 0.3, 0.782], 0.56, 0, true);
  p.box(m.frame, [0, 30.033, 0], [4.789, 0.883, 4.779]);
  p.drum(m.steel, [0, 30.638, 0], 4.29, 0.405, 3.817, 24);
  p.drum(m.cyan, [0, 30.887, 0], 3.591, 0.105, undefined, 24);
  p.drum(m.shell, [0, 31.059, 0], 3.711, 0.282, 2.494, 24);
  if (mast === 2)
    for (const side of [-1, 1]) {
      p.box(fascia, [side * 2.24, 30.74, 0], [0.429, 2.154, 2.366]);
      p.box(trim, [side * 2.24, 31.89, 0], [0.44, 0.18, 2.4]);
    }
  for (const x of mast === 0 ? [0] : [-0.838, 0.838]) {
    p.drum(m.steel, [x, 32.09, 0], 0.218, 1.91, 0.098);
    p.drum(m.amber, [x, 33.049, 0], 0.158, 0.2);
  }
}

// Batch the two decorative rosettes into the existing porcelain draw. Inventory
// transplants trim only the appended indices, leaving the building intact.
function lobbyPlants(root: TransformNode, m: Palette) {
  const shell = root.getChildMeshes(true).find((mesh) => mesh.material === m.shell);
  if (!(shell instanceof Mesh)) return;
  const layer = new Layer();
  const fronts: number[] = [];
  const start = shell.getTotalIndices();
  const planters = lobbySlots.map(({ id }, i): PlanterSpan => {
    const x = i ? -2.584 : 2.584,
      y = 0.86,
      z = 2.615;
    const origin = new Vector3(x, y, z);
    const first = layer.indices.length;
    for (let k = 0; k < 8; k++) {
      petal(
        layer,
        origin,
        2.4 * k + i,
        0.47 - k * 0.041,
        0.37 + 0.107 * k,
        0.104,
        '#375927',
        k % 2 ? '#bcdd68' : '#89c258'
      );
    }
    // Unlike the garden material the porcelain culls back faces.
    const face = layer.indices.slice(first);
    fronts.push(...face);
    layer.indices.push(...face.reverse());
    return {
      id,
      first: start + first,
      end: start + layer.indices.length,
      x,
      y,
      z,
      yaw: i ? 1.08 : -1.08,
      height: 2.2,
      radius: 0.61,
    };
  });
  const leaves = new VertexData();
  leaves.positions = layer.positions;
  leaves.colors = layer.colors;
  leaves.uvs = layer.uvs;
  leaves.indices = layer.indices;
  leaves.normals = [];
  // Use the upper face to shade both sides of a thin leaf.
  VertexData.ComputeNormals(layer.positions, fronts, leaves.normals);
  VertexData.ExtractFromMesh(shell, true, true).merge([leaves]).applyToMesh(shell);
  shell.metadata = { ...shell.metadata, planters };
  // Updating an attached mesh computes its parent transform before placement.
  root.markAsDirty('position');
}

function serviceWall(p: MachineParts, m: Palette) {
  // Recessed loading shutter and coolant reservoirs face the freight road.
  p.casing(m.frame, [0, 2.21, -5.471], [5.049, 4.42, 0.28], 0.36);
  // Recessed loading dock. The sealed inner panel stays behind the roller
  // door and the freight cradle fits between the two reservoir plinths.
  for (let i = 5; i < 11; i++) p.panel(m.steel, [0, 0.21 + i * 0.336, -5.642], 4.29, 0.295);
  p.box(m.frame, [0, 1.719, -5.714], [4.368, 0.18, 0.312]);
  p.box(m.amber, [0, 1.612, -5.798], [3.76, 0.049, 0.096]);
  p.box(m.frame, [0, 0.084, -6.178], [4.08, 0.167, 1.204]);
  for (const x of [-1.792, -0.108, 1.792])
    p.box(m.hazard, [x, 0.213, -6.159], [0.112, 0.106, 1.302]);
  for (let i = 0; i < 7; i++) p.box(m.steel, [0, 0.193, -5.715 - 0.154 * i], [3.454, 0.065, 0.074]);
  for (const [x, height] of [
    [-0.873, 1.097],
    [0.817, 0.74],
  ]) {
    const y = 0.237 + height / 2;
    p.casing(m.hazard, [x, y, -6.191], [1.384, height, 1.02], 0.083);
    p.panel(m.frame, [x, y, -6.713], 1.181, height - 0.163);
    for (const sign of [-1, 1]) {
      p.box(m.steel, [x + sign * 0.428, y, -6.189], [0.076, height + 0.034, 1.075]);
      p.box(m.frame, [x + sign * 0.55, 0.255, -6.183], [0.24, 0.112, 1.092]);
    }
    p.panel(m.shell, [x, y + 0.081, -6.724], 0.539, 0.18);
    p.panel(m.hazard, [x, y - 0.091, -6.724], 0.281, 0.072);
  }
  p.box(m.hazard, [0, 3.953, -5.658], [4.588, 0.308, 0.123]);
  p.box(m.shell, [0, 4.39, -5.804], [5.403, 0.198, 1.144]);
  p.box(m.amber, [0, 4.23, -6.061], [3.844, 0.125, 0.188]);
  p.box(m.windows, [0, 5.131, -5.451], [12.42, 1.015, 0.165]);
  for (let i = -4; i <= 4; i++) p.box(m.shell, [i * 1.49, 5.165, -5.57], [0.102, 1.153, 0.214]);

  // Inside, a ribbed ventilation bulkhead frames the operations station.
  p.casing(m.frame, [0, 2.844, -5.016], [4.255, 5.415, 0.35], 0.433);
  p.casing(m.steel, [0, 2.362, -4.79], [3.687, 4.097, 0.138], 0.353);
  p.casing(m.windows, [0, 2.605, -4.679], [3.384, 2.942, 0.149], 0.258);
  for (let i = 0; i < 8; i++)
    p.box(m.steel, [0, 1.432 + i * 0.223, -4.56], [3.15, 0.084, 0.19], [0.38, 0, 0]);
  for (let i = -3; i <= 3; i++)
    p.box(
      i === 0 ? m.amber : m.hazard,
      [i * 0.386, 3.626, -4.584],
      [0.198, 0.536, 0.091],
      [0, 0, -0.445]
    );
  p.box(m.hazard, [0, 4.831, -4.841], [3.827, 0.388, 0.176]);
  p.box(m.shell, [0, 4.844, -4.741], [2.147, 0.083, 0.06]);
  for (const s of [-1, 1]) {
    p.box(m.shell, [s * 6.107, 2.919, -5.517], [0.384, 5.838, 0.422]);
    p.box(m.hazard, [s * 2.374, 2.011, -5.686], [0.257, 3.836, 0.26]);
    p.box(m.cyan, [s * 2.371, 2.799, -5.827], [0.116, 1.329, 0.089]);
    const x = s * 4.165;
    p.box(m.frame, [x, 2.114, -5.493], [3.14, 4.228, 0.265]);
    p.box(m.steel, [x, 0.255, -5.971], [2.847, 0.51, 1.596]);
    p.drum(m.shell, [x, 2.139, -6.105], 1.516, 3.291, 1.516, 12, undefined, Mesh.NO_CAP);
    p.drum(m.steel, [x, 3.988, -6.105], 1.532, 0.429, 0.766, 12, undefined, Mesh.CAP_END);
    for (const y of [0.885, 2.693, 3.504])
      p.drum(
        y === 2.693 ? m.hazard : m.frame,
        [x, y, -6.105],
        1.559,
        0.184,
        1.559,
        12,
        undefined,
        Mesh.NO_CAP
      );
    p.link(m.hazard, [x, 4.118, -6.105], [x, 4.81, -6.105], 0.304);
    p.link(m.hazard, [x, 4.747, -6.105], [s * 5.511, 4.747, -6.105], 0.279);
    p.drum(m.steel, [s * 5.511, 2.509, -6.105], 0.292, 4.704);
    for (const y of [0.794, 2.243, 3.774])
      p.box(m.frame, [s * 5.511, y, -5.856], [0.434, 0.143, 0.941]);
    p.box(m.shell, [s * 1.953, 2.34, -4.729], [0.178, 4.029, 0.27]);
    p.box(m.cyan, [s * 1.953, 3.259, -4.575], [0.067, 1.648, 0.068]);
    for (let j = 0; j < 2; j++) {
      const tx = s * (2.374 + 0.322 * j);
      const ty = 4.652 + 0.435 * j;
      p.drum(j ? m.hazard : m.frame, [tx, ty / 2, -4.713], 0.227, ty, undefined, 8);
      p.link(j ? m.hazard : m.frame, [tx, ty, -4.713], [s * 5.938, ty, -4.713], 0.227);
      for (const y of [0.712, 2.325, 4.112])
        p.drum(m.shell, [tx, y, -4.713], 0.269, 0.116, undefined, 8);
    }
    p.link(m.steel, [s * 2.133, 5.411, -4.854], [s * 1.641, 5.411, 5.141], 0.202, 0.255);
  }
}

function factory(p: MachineParts, m: Palette, blank: boolean, extra: number) {
  serviceWall(p, m);
  // Three sawtooth roof monitors, glazed clerestories and roof exhaust manifolds.
  for (let n = -1; n <= 1; n++) {
    const z = n * 3.49;
    p.box(m.windows, [0, 6.362, z - 1.487], [11.956 + extra * 2, 1.254, 0.166]);
    p.box(m.steel, [0, 6.405, z], [12.574 + extra * 2, 0.243, 3.611], [0.356, 0, 0]);
    for (let i = -2; i <= 2; i++) {
      p.box(m.shell, [i * (2.99 + extra / 2), 6.564, z], [0.143, 0.156, 3.577], [0.356, 0, 0]);
      p.box(m.hazard, [i * (2.99 + extra / 2), 6.427, z - 1.539], [0.167, 0.972, 0.196]);
    }
  }
  for (const side of [-1, 1]) {
    const x = side * (6.428 + extra);
    p.box(m.windows, [x, 4.406, 0], [0.122, 1.621, 9.89]);
    p.box(m.hazard, [x, 3.478, 0], [0.192, 0.256, 10.51]);
    for (let i = -2; i <= 2; i++) {
      const z = i * 2.37;
      p.box(m.shell, [x, 0.5 * 5.91, z], [0.32, 5.91, 0.293]);
      p.box(m.steel, [x, 0.7, z], [0.671, 1.394, 0.631]);
      if (i < 2)
        p.link(m.steel, [x * 1.017, 0.832, z], [x * 1.017, 3.436, z + 2.358], 0.173, 0.181);
    }
    p.box(m.windows, [side * 3.911, 4.424, 5.432], [4.414, 1.244, 0.11]);
    for (let i = -2; i <= 2; i++)
      p.box(m.steel, [side * 3.911 + 0.837 * i, 4.421, 5.493], [0.089, 1.334, 0.141]);
    p.box(m.hazard, [side * 3.96, 3.538, 5.48], [4.757, 0.235, 0.198]);
    p.box(m.shell, [side * 3.97, 5.517, 5.471], [4.81, 0.934, 0.232]);
    p.box(m.shell, [side * 3.981, 3.106, 5.436], [4.74, 0.547, 0.172]);
    p.box(m.frame, [side * 2.235, 3.763, 5.7], [0.287, 4.457, 0.453]);
    p.link(m.steel, [side * 5.72, 0.17, 6.48], [side * 5.72, 5.92, 5.606], 0.384, 0.422);
    p.box(m.shell, [side * 5.72, 0.413, 6.409], [0.711, 0.826, 0.795]);

    // Opposing automated workcells. Overhead supply rail and offset tool heads
    // frame a clear aisle between the conveyors and the control plinth.
    const lane = side * millLane;
    if (blank) {
      // Painted docking corners stay flush with the floor. The aisle and
      // operations station remain accessible even with all six bays filled.
      for (const z of extra ? [0, 1, 2, 6].map((i) => compactPose(i).z) : bayZ) {
        for (const dx of [-1, 1])
          for (const dz of [-1, 1]) {
            p.box(m.hazard, [lane + dx * 1.19, 0.079, z + dz * 0.99], [0.065, 0.014, 0.45]);
            p.box(m.hazard, [lane + dx * 0.94, 0.079, z + dz * 1.18], [0.44, 0.014, 0.065]);
          }
      }
      continue;
    }
    p.casing(m.steel, [lane, 0.558, -0.236], [2.21, 0.972, 7.931], 0.143);
    p.box(m.frame, [lane, 1.098, -0.236], [2.118, 0.203, 7.801]);
    for (let i = 0; i < 13; i++)
      p.drum(
        m.steel,
        [lane, 1.238, -3.749 + i * 0.583],
        0.212,
        1.993,
        undefined,
        8,
        [0, 0, Math.PI / 2],
        Mesh.NO_CAP
      );
    for (const sign of [-1, 1])
      p.box(m.frame, [lane + sign * 1.008, 1.228, -0.236], [0.067, 0.233, 7.51]);
    // Guard stripe and service covers on the side facing the operator.
    p.box(m.hazard, [lane - side * 1.116, 0.889, -0.236], [0.052, 0.116, 7.448]);
    for (const z of [-3.435, millStation, 2.489]) {
      p.box(m.frame, [lane - side * 1.126, 0.538, z + 0.811], [0.074, 0.419, 1.013]);
      p.box(m.steel, [lane - side * 1.162, 0.538, z + 0.811], [0.049, 0.338, 0.945]);
      p.box(m.hazard, [lane + side * 1.154, 2.345, z], [0.23, 4.64, 0.376]);
      p.box(m.steel, [lane, 4.505, z], [2.537, 0.347, 0.463]);
      p.drum(m.frame, [lane, 3.76, z], 0.748, 1.203, 0.884, 10, undefined, Mesh.NO_CAP);
      p.drum(m.cyan, [lane, 3.132, z], 0.742, 0.107, 0.742, 10, undefined, Mesh.CAP_START);
      p.drum(m.steel, [lane, 2.805, z], 0.232, 0.58, 0.612, 10, undefined, Mesh.CAP_START);
      p.drum(m.steel, [lane, 3.992, z], 0.907, 0.116, undefined, 8);
      if (z === millStation) {
        // Cantilever the feed head so the service hatch can open into the aisle.
        p.link(
          m.hazard,
          [lane + side * 1.154, 3.61, z],
          [lane + side * 0.48, 4.38, z],
          0.127,
          0.169
        );
        p.box(m.amber, [lane - side * 0.918, 4.301, z], [0.621, 0.074, 0.212]);
        // The low-detail cabinet fits inside the close-up mill. Its front
        // points across the aisle and the base rests directly on the rollers.
        p.casing(m.frame, [lane, rollerTop + 0.37, z], [0.88, 0.74, 1.02], 0.048);
        p.box(m.shell, [lane - side * 0.39, rollerTop + 0.44, z], [0.118, 0.56, 0.96]);
        p.drum(
          m.hazard,
          [lane - side * 0.452, rollerTop + 0.47, z - 0.09 * side],
          0.45,
          0.067,
          undefined,
          12,
          [0, 0, Math.PI / 2]
        );
        // Feed-line unions and inspection collars above the hopper.
        for (const dir of [-1, 1]) {
          p.drum(m.hazard, [lane, 3.67 + dir * 0.284, z], 0.92, 0.071, undefined, 12);
          p.link(
            m.steel,
            [lane + side * 0.73, 4.372, z + dir * 0.19],
            [lane + side * 0.73, 3.31, z + dir * 0.19],
            0.092
          );
          p.link(
            m.steel,
            [lane + side * 0.73, 3.31, z + dir * 0.19],
            [lane + side * 0.27, 3.31, z + dir * 0.19],
            0.092
          );
        }
        continue;
      }
      p.box(m.hazard, [lane - side * 1.154, 2.345, z], [0.23, 4.64, 0.376]);
      p.box(m.frame, [lane - side * 1.154, 2.378, z + 0.197], [0.092, 3.947, 0.059]);
      p.box(m.steel, [lane - side * 1.154, 3.883, z + 0.226], [0.284, 0.356, 0.081]);
      for (const pin of [-1, 1])
        p.box(m.frame, [lane + pin * 0.364, 1.721, z], [0.069, 0.766, 1.104]);
      p.box(m.steel, [lane, 1.714, z + 0.559], [0.203, 0.18, 0.038]);
      p.box(m.frame, [lane, 1.714, z + 0.581], [0.159, 0.061, 0.024]);
      p.casing(m.shell, [lane, 1.719, z], [1.184, 0.755, 1.02], 0.096);
      p.box(m.hazard, [lane, 1.72, z + 0.523], [1.023, 0.124, 0.041]);
    }
    p.box(m.frame, [lane, 4.842, 0], [1.015, 0.366, 9.559]);
    p.box(m.amber, [lane - side * 0.526, 4.835, 0], [0.067, 0.082, 9.179]);
  }
  p.casing(m.shell, [0, 4.732, 5.536], [3.963, 2.53, 0.42], 0.166);
  p.panel(m.hazard, [0, 3.718, 5.753], 3.88, 0.126, Math.PI);
  // Punched steel ORE stencil. Open counters leave enough material to
  // hold the mask together. Paint and rivets share existing wall batches.
  const bar = (x: number, y: number, w: number, h: number) =>
    p.panel(m.frame, [-x, y + 4.85, 5.771], w, h, Math.PI);
  for (const side of [-1, 1]) {
    bar(-1.04 + side * 0.34, 0, 0.207, 1.08);
    for (const y of [-0.533, 0.533]) bar(-1.04 + side * 0.166, y, 0.246, 0.204);
    for (const y of [3.99, 5.616]) bar(1.73 * side, y - 4.85, 0.054, 0.054);
  }
  bar(-0.302, 0, 0.201, 1.26);
  bar(0.019, 0.53, 0.364, 0.2);
  bar(0.288, 0.306, 0.19, 0.472);
  bar(0.065, 0.02, 0.464, 0.19);
  p.panel(m.frame, [-0.212, 4.498, 5.777], 0.195, 0.616, Math.PI, 0.526);
  bar(0.735, 0, 0.206, 1.26);
  for (const y of [-0.534, 0.534]) bar(1.154, y, 0.558, 0.192);
  bar(1.071, 0, 0.39, 0.18);

  // Twin cyclone separators drain into a common hopper. Return duct runs
  // from the two clean-air outlets to a louvred condenser on a steel raft.
  p.box(m.frame, [0, 6.947, -3.832], [11.75, 0.508, 2.445]);
  p.box(m.steel, [0, 7.27, -3.832], [12.02, 0.148, 2.61]);
  for (const x of [-4.37, -2.29]) {
    p.drum(m.steel, [x, 8.192, -3.973], 0.43, 1.825, 1.718, 12, undefined, Mesh.NO_CAP);
    p.drum(m.shell, [x, 10.015, -3.973], 1.718, 1.822, 1.718, 12, undefined, Mesh.CAP_END);
    p.drum(m.hazard, [x, 9.399, -3.973], 1.751, 0.32, 1.751, 12, undefined, Mesh.NO_CAP);
    for (const y of [9.097, 10.93]) p.drum(m.frame, [x, y, -3.973], 1.816, 0.104, 1.816, 12);
    for (const sign of [-1, 1]) {
      p.box(m.frame, [x + sign * 0.79, 8.23, -4.5], [0.122, 1.86, 0.15]);
      p.link(m.steel, [x + sign * 0.74, 7.37, -4.52], [x, 8.34, -4.52], 0.085, 0.093);
    }
    const h = x < -3 ? 0.32 : 1;
    p.drum(m.steel, [x, 10.9 + h / 2, -3.973], 0.722, h, 0.722, 12, undefined, Mesh.NO_CAP);
    p.drum(m.frame, [x, 11.06, -3.973], 0.821, 0.103, 0.821, 12);
  }
  p.elbow(m.steel, [-3.71, 11.22, -3.973], -1, 0.66, 0.722);
  p.elbow(m.steel, [1.07, 11.22, -3.973], 1, 0.66, 0.722);
  const turn: [number, number, number] = [0, 0, Math.PI / 2];
  p.drum(m.steel, [-1.32, 11.88, -3.973], 0.722, 4.78, 0.722, 12, turn, Mesh.NO_CAP);
  p.drum(m.steel, [1.73, 10.06, -3.973], 0.722, 2.32, 0.722, 12, undefined, Mesh.NO_CAP);
  for (const x of [-3.66, -1.84, -0.43, 1.02])
    p.drum(m.frame, [x, 11.88, -3.973], 0.774, 0.082, 0.774, 12, turn, Mesh.NO_CAP);
  for (const y of [9.12, 10.1, 11.16])
    p.drum(m.frame, [1.73, y, -3.973], 0.802, 0.084, 0.802, 12, undefined, Mesh.NO_CAP);
  p.casing(m.steel, [3.125, 8.145, -3.913], [4.976, 1.661, 1.961], 0.186);
  p.box(m.frame, [3.125, 8.096, -4.916], [4.684, 1.297, 0.088]);
  for (let i = 0; i < 7; i++) p.panel(m.steel, [3.125, 7.56 + i * 0.18, -4.97], 4.56, 0.084);
  for (let i = 0; i < 9; i++)
    p.box(m.hazard, [-5.732 + 1.433 * i, 7.83, -5.06], [0.054, 1.028, 0.062]);
  for (const y of [7.843, 8.314]) p.box(m.hazard, [0, y, -5.072], [11.52, 0.055, 0.054]);
}

function shell(
  root: TransformNode,
  prefix: string,
  type: Type,
  m: Palette,
  blank: boolean,
  extra = 0
) {
  const tower = type === 'residential_tower';
  const p = new MachineParts(root);
  groundFloor(p, m, tower, extra);
  if (tower) residences(p, m, prefix);
  else factory(p, m, blank, extra);
  // Bake a warm soot deposit into flues and nearby roof surfaces at creation.
  p.finish(
    type,
    tower
      ? undefined
      : (material, xyz, i, colors, j) => {
          if (material !== m.steel || xyz[i + 1] <= 6.15 || xyz[i + 2] > -2.5) return;
          const dx = Math.min(Math.abs(xyz[i] + 4.37), Math.abs(xyz[i] + 2.29)),
            dz = xyz[i + 2] + 3.984;
          const soot =
            Math.max(0, 1 - (dx * dx + dz * dz) * 0.42) * Math.min(1, (xyz[i + 1] - 6.15) * 0.42);
          colors[j] *= 1 - soot * 0.58;
          colors[j + 1] *= 1 - soot * 0.69;
          colors[j + 2] *= 1 - soot * 0.74;
        },
    // Graphite rails and safety bands use the same surface maps as their
    // substrates. Save the separate draws for real loam and emissive lamps.
    tower
      ? [
          [m.frame, m.steel],
          [m.hazard, m.shell],
        ]
      : []
  );
  if (tower) lobbyPlants(root, m);
}

// The scene owns the source meshes. Individual buildings own their transforms,
// collision and interaction identities. Tower geometry depends on the site seed.
interface Kit {
  palette: Palette;
  sources: Map<string, Mesh[]>;
}
const kits = new WeakMap<Scene, Kit>();
// A factory can also own live signals and workcells. Only the shell belongs
// to the resize operation, even if other systems attach meshes to this root.
const factoryShells = new WeakSet<AbstractMesh>();
export function isFactoryShell(mesh: AbstractMesh) { return factoryShells.has(mesh); }

function assemble(
  parent: TransformNode,
  key: string,
  kit: Kit | undefined,
  build: (node: TransformNode) => void
) {
  if (!kit) return build(parent);
  let sources = kit.sources.get(key);
  const name = 'master_arcology_' + key;
  if (!sources) {
    const master = new TransformNode(name, parent.getScene());
    build(master);
    sources = master.getChildMeshes(true).filter((m): m is Mesh => m instanceof Mesh);
    for (const source of sources) {
      source.isVisible = source.isPickable = false;
      source.receiveShadows = true;
    }
    kit.sources.set(key, sources);
  }
  for (const source of sources) {
    const instance = source.createInstance(parent.name + source.name.slice(name.length));
    if (key === 'factory' || key === 'empty_factory' || key.startsWith('expanded_factory'))
      factoryShells.add(instance);
    instance.parent = parent;
    instance.isPickable = instance.isVisible = true;
  }
}

export function buildArcology(
  root: TransformNode,
  prefix: string,
  type: Type,
  kit?: Kit,
  blank = prefix.startsWith('ghost_'),
  expanded: FactoryExpansion = false
) {
  const tower = type === 'residential_tower';
  const m = kit?.palette ?? finishes(root, prefix);
  const front = tower ? 4.05 : 5.4;
  addEntranceAnchor(
    root,
    prefix,
    { x: 0, y: 0, z: front },
    tower ? 'Tower airlock' : 'Factory airlock'
  );
  const panels: TransformNode[] = [];
  for (const side of [-1, 1]) {
    const panel = new TransformNode(prefix + '_airlock_' + side, root.getScene());
    panel.parent = root;
    panel.position.z = front;
    assemble(panel, 'panel_' + side, kit, (node) => hatch(node, m, side));
    for (const mesh of panel.getChildMeshes()) mesh.metadata = { airlockDoor: true, side };
    panels.push(panel);
  }
  if (kit && !tower) trackFactoryRoom(root, panels);
  if (!prefix.startsWith('ghost_')) animateDoor({ root, panels, z: front, offset: 0 });
  const station = new TransformNode(prefix + '_operations', root.getScene());
  station.parent = root;
  station.position.set(0, 1.505, (tower ? -1.66 : -2.32) + 0.202);
  assemble(station, 'screen', kit, (node) => consoleScreen(node, m));
  for (const mesh of station.getChildMeshes()) {
    mesh.isPickable = true;
    mesh.metadata = { controlConsole: true, interactionZone: 'automation', isInteractable: true };
  }
  assemble(root, blank ? 'empty_factory' : 'factory', tower ? undefined : kit, (node) =>
    shell(node, prefix, type, m, blank, tower ? 0 : floorExtension(expanded))
  );
}

/** Placed sites have a level base at y=0. Previews retain private materials. */
export function createPlacedArcology(scene: Scene, prefix: string, type: Type, blank = false) {
  scene = toRaw(scene);
  const root = new TransformNode(prefix + '_root', scene);
  root.metadata = { modelSource: 'procedural' };
  let kit = kits.get(scene);
  if (!kit) {
    kit = { palette: finishes(root, 'master_arcology', true), sources: new Map() };
    kits.set(scene, kit);
    scene.onDisposeObservable.addOnce(() => kits.delete(scene));
  }
  buildArcology(root, prefix, type, kit, blank);
  if (type === 'industrial_factory') equipFactory(root, blank ? [] : undefined);
  return root;
}

const workcells = new WeakMap<TransformNode, Map<number, TransformNode>>();

function unregister(retired: Set<AbstractMesh>) {
  const list = globalThis.collisions?.listCollisions;
  if (!list) return;
  let count = 0;
  for (const mesh of list) {
    if (retired.has(toRaw(mesh))) continue;
    if (list[count] !== mesh) list[count] = mesh;
    count++;
  }
  list.length = count;
}

export function mountFactoryParts(parent: TransformNode, meshes: AbstractMesh[]) {
  for (const mesh of meshes) {
    mesh.metadata = { ...parent.metadata, ...mesh.metadata };
    mesh.checkCollisions = mesh.receiveShadows = true;
    mesh.computeWorldMatrix(true);
    registerObjectShadow(mesh);
  }
  if (globalThis.collisions) {
    globalThis.collisions.appendCollisionByMeshes(meshes, true);
    const retired = new Set(meshes);
    parent.onDisposeObservable.addOnce(() => unregister(retired));
  }
}

// Replace only the slab, wall and roof batches. The console, doors, fittings
// and their interaction identities all survive the floor upgrade.
function resizeFloor(root: TransformNode, kit: Kit, expanded: FactoryExpansion) {
  if (moduleCount(root.metadata?.expanded) === moduleCount(expanded)) return;
  const retired = new Set(root.getChildMeshes(true).filter((m) => factoryShells.has(m)));
  unregister(retired);
  for (const mesh of retired) mesh.dispose(false, false);
  root.metadata.expanded = expanded;
  assemble(
    root,
    expanded ? 'expanded_factory_' + moduleCount(expanded) : 'empty_factory',
    kit,
    (node) =>
      shell(node, root.name, 'industrial_factory', kit.palette, true, floorExtension(expanded))
  );
  mountFactoryParts(
    root,
    root.getChildMeshes(true).filter((m) => factoryShells.has(m))
  );
}

/** Machine identity is independent of its mount. Moving and rotating keeps
 * the same instances, motion groups, shadow entries and collision references. */
export function arrangeFactory(
  root: TransformNode,
  bays: readonly (FactoryBay | null)[],
  expanded: FactoryExpansion = false
) {
  const scene = root.getScene();
  const kit = kits.get(scene);
  if (!kit || root.isDisposed()) return;
  resizeFloor(root, kit, expanded);
  const installed = workcells.get(root) ?? new Map<number, TransformNode>();
  workcells.set(root, installed);
  const mills: (MachinePose & { index: number })[] = [];
  for (
    let i = 0;
    i < Math.max(bays.length, installed.size ? Math.max(...installed.keys()) + 1 : 0);
    i++
  ) {
    const bay = bays[i];
    let cell = installed.get(i);
    if (cell && cell.metadata.kind !== bay?.kind) {
      cell.dispose(false, false);
      installed.delete(i);
      cell = undefined;
    }
    if (!bay) continue;
    const { kind } = bay;
    const { x, z, turn } = machinePose(i, bay);
    if (kind === 'mill') mills.push({ index: i, x, z, turn });
    const yaw = (turn * Math.PI) / 2;
    if (cell) {
      if (cell.position.x !== x || cell.position.z !== z || cell.rotation.y !== yaw) {
        cell.position.set(x, 0, z);
        cell.rotation.y = yaw;
        cell.computeWorldMatrix(true);
        for (const mesh of cell.getChildMeshes()) mesh.computeWorldMatrix(true);
      }
      continue;
    }
    cell = new TransformNode(root.name + '_bay_' + i, scene);
    installed.set(i, cell);
    cell.parent = root;
    cell.metadata = { ...root.metadata, factoryBay: i, kind };
    cell.position.set(x, 0, z);
    cell.rotation.y = yaw;
    assemble(cell, kind, kit, (master) =>
      buildWorkcell(new MachineParts(master), kit.palette, kind)
    );
    const meshes = cell.getChildMeshes();
    setupFactoryMotion(cell, kind, meshes);
    trackEquipment(root, cell, meshes);
    mountFactoryParts(cell, meshes);
  }
  setMillSlots(root, mills);
  return installed;
}
