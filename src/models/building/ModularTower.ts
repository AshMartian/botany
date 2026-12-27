import { Color3, PBRMaterial, type Scene, TransformNode, Vector3 } from '@babylonjs/core';
import { Layer } from '../biology/OrganicLayer';
import { petal } from '../biology/FungalGeometry';
import { detailSurface } from '../scene/SurfaceMaterials';
import { toRaw } from 'vue';
import { lanes } from '@/services/DistrictRoutes';
import { connectedPorts } from '@/services/StationLift';
import { finishes, type Palette } from './Arcology';
import { MachineParts } from './MachineParts';
import { slidingGate } from './SlidingGate';
import {
  BASEMENT_FLOOR,
  BAY,
  cell,
  floorHeight,
  floorY,
  neighbour,
  portCell,
  type FloorPlan,
} from './FloorPlan';

function furnish(
  p: MachineParts,
  m: Palette & { leaf: Palette['shell'] },
  room: string,
  x: number,
  y: number,
  z: number,
  side: number,
  foliage: Layer,
  seed = 0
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
  place(m.frame, 0, 0.12, 1.36, 2.92, 0.24, 0.7);
  if (room === 'B') {
    for (const h of [0.33, 1.52]) {
      place(m.shell, 0, h, 1.34, 2.84, 0.19, 0.87);
      place(m.steel, 0, h + 0.18, 1.34, 2.52, 0.17, 0.78);
      place(m.shell, -0.88, h + 0.32, 1.34, 0.49, 0.16, 0.62);
    }
    for (const u of [-1.36, 1.36]) place(m.frame, u, 1.02, 1.34, 0.09, 1.98, 0.89);
  } else if (room === 'L') {
    place(m.steel, 0, 0.56, 1.71, 2.96, 0.8, 0.17);
    for (const u of [-0.97, 0, 0.97]) place(m.shell, u, 0.36, 1.29, 0.94, 0.26, 0.78);
    for (const u of [-1.46, 1.46]) place(m.hazard, u, 0.44, 1.3, 0.09, 0.41, 0.8);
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
      p.drum(m.frame, [bud.x, y + 0.717, bud.z], 0.188, 0.012);
      const h = 0.67 + 0.22 * Math.cos(phase * 0.58);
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
    }
    for (const u of [-1.28, 1.28]) place(m.steel, u, 1.42, 1.65, 0.045, 1.59, 0.054);
    place(m.frame, 0, 2.2, 1.45, 2.74, 0.086, 0.46);
    place(m.amber, 0, 2.14, 1.45, 2.65, 0.052, 0.41);
  } else {
    place(m.shell, 0, 0.84, 1.38, 2.95, 0.15, 0.84);
    for (const u of [-1.28, 1.28]) place(m.steel, u, 0.48, 1.36, 0.14, 0.66, 0.77);
    for (const u of [-0.62, 0.62]) {
      place(m.frame, u, 1.33, 1.59, 1.08, 0.77, 0.11);
      place(m.cyan, u, 1.32, 1.523, 0.95, 0.55, 0.025);
      place(m.steel, u, 0.95, 1.16, 0.84, 0.05, 0.33);
    }
  }
}

function finishGarden(parent: TransformNode, foliage: Layer) {
  if (!foliage.count) return;
  const garden = foliage.finish(parent, parent.name + '_planters', 'tissue');
  const pigment = garden.material;
  // Growth lamps keep the shaded foliage readable behind the tinted glazing.
  if (pigment instanceof PBRMaterial) pigment.emissiveColor = new Color3(0.014, 0.045, 0.003);
  parent.onDisposeObservable.addOnce(() => pigment?.dispose(false, false));
  garden.metadata = { decorative: true };
}

export function modularTower(scene: Scene, prefix: string, plan: FloorPlan) {
  scene = toRaw(scene);
  const ghost = prefix.startsWith('ghost_');
  const root = new TransformNode(prefix + '_root', scene);
  root.metadata = { modelSource: 'procedural', floorCount: plan.floors.length };
  const palette = finishes(root, prefix);
  const leaf = palette.shell.clone(prefix + '_leaf');
  leaf.albedoColor = Color3.FromHexString('#78a74a').toLinearSpace();
  const m = { ...palette, leaf };
  const surface = new MachineParts(root);
  // Keep the sealed B1 shell separate from the batch for the surface floors.
  // This gives the normal spawn path all the meshes it needs for collision and
  // picking, while a route edit can enable the bay without replacing the tower.
  const basement = new TransformNode(prefix + '_B1', scene);
  basement.parent = root;
  basement.setEnabled(false);
  const foliage = new Layer();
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
    for (const mat of [...Object.values(m), panes]) mat.dispose(false, false);
  });
  for (let level = ghost ? 0 : -1; level < plan.floors.length; level++) {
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
      let furnished = false;
      const neighbours = [0, 1, 2, 3].map((side) => neighbour(i, side));
      const exposed = neighbours.map((next) => next < 0 || floor[next] === '.');
      for (let side = 0; side < 4; side++) {
        const next = neighbours[side];
        const outer = exposed[side];
        if (!outer && (next < i || room === floor[next])) continue;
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
          for (const s of [-1, 1]) {
            wall(outer ? m.frame : m.shell, s * 1.46, 1.22, 0, 1.08, 2.44, 0.23);
            wall(m.steel, s * 1.005, 1.22, 0, 0.17, 2.44, 0.3);
            wall(trim, s * 1.14, 1.19, 0, 0.092, 2.38, 0.254);
            if (!ghost) wall(m.cyan, s * 0.96, 1.47, 0, 0.045, 1.65, 0.32);
          }
          wall(m.frame, 0, (height + 2.2) / 2, 0, 4, height - 2.64, 0.24);
          wall(m.shell, 0, 2.56, 0, 2.7, 0.26, 0.34);
          wall(dock && !street ? m.amber : m.cyan, 0, 2.49, 0, 1.8, 0.064, 0.37);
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
                if (room !== 'C' && exposed.filter(Boolean).length === 1) {
                  const plants = new Layer();
                  furnish(parts, m, room, 0, 0, -BAY / 2, 0, plants, x + z * 2 + base);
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
            furnish(p, m, room, x, base, z, side, foliage);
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
