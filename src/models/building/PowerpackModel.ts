import { Mesh, type AbstractMesh, type PBRMaterial, type TransformNode } from '@babylonjs/core';
import { POWERPACK, powerpackModules } from '../machines/Powerpack';
import type { ProductionUnit } from '../machines/Production';
import { MachineParts } from './MachineParts';

const pitch = POWERPACK.pitch;
const stacks = new WeakMap<TransformNode, { base: Mesh[]; levels: AbstractMesh[][] }>();

/** One 12-cell module. The four keys stand proud of the lid and fit inside
 * the open shoes of the unit above. Each shoe, not the cover, carries the load. */
export function buildPowerpack(
  root: TransformNode,
  {
    hull,
    darkMetal: frame,
    accentMetal: steel,
    cyanGlow,
  }: {
    hull: PBRMaterial;
    darkMetal: PBRMaterial;
    accentMetal: PBRMaterial;
    cyanGlow: PBRMaterial;
  },
  copper: PBRMaterial,
  cell: PBRMaterial
) {
  const p = new MachineParts(root);
  const fill = new MachineParts(root);
  // Tray, insulated bus spine and upper shroud. Horizontal casings use X,Z,Y.
  p.casing(frame, [0, 0.19, 0], [3.13, 1.86, 0.18], 0.13, 0, true);
  p.casing(hull, [0, 0.28, 0], [3.18, 1.89, 0.12], 0.15, 0, true);
  p.box(frame, [0, 0.73, 0], [2.7, 0.8, 0.94]);
  p.casing(frame, [0, 1.14, 0], [3.1, 1.84, 0.12], 0.1, 0, true);
  p.casing(hull, [0, 1.25, 0], [3.18, 1.89, 0.15], 0.15, 0, true);

  for (const side of [-1, 1]) {
    for (const end of [-1, 1]) {
      const x = end * 1.41,
        z = side * 0.78;
      // Twin fork cheeks leave a 160 mm socket for the 140 mm locating key.
      for (const edge of [-1, 1]) p.box(frame, [x + edge * 0.13, 0.05, z], [0.1, 0.1, 0.32]);
      p.box(steel, [x, 1.36, z], [0.36, 0.08, 0.32]);
      p.box(copper, [x, 1.44, z], [0.14, 0.08, 0.23]);
      p.casing(hull, [x, 0.73, z], [0.25, 0.76, 0.33], 0.065);
      for (const y of [0.35, 1.1]) {
        p.box(copper, [x, y, z], [0.29, 0.13, 0.36]);
        p.drum(frame, [x, y, side * 0.963], 0.072, 0.02, 0.072, 6, [Math.PI / 2, 0, 0]);
      }

      // Three positive terminals on a common rail per half-bank.
      for (const offset of [0.426, 0.762, 1.098]) {
        const at = end * offset;
        p.drum(steel, [at, 0.4, side * 0.65], 0.319, 0.12, 0.319);
        p.drum(cell, [at, 0.71, side * 0.65], 0.31, 0.54);
        p.drum(copper, [at, 0.964, side * 0.65], 0.32, 0.097, 0.32);
        p.drum(steel, [at, 1.05, side * 0.65], 0.143, 0.09, 0.143);
        p.box(hull, [at, 0.831, side * 0.807], [0.094, 0.024, 0.009]);
        p.box(hull, [at, 0.831, side * 0.811], [0.024, 0.094, 0.009]);
      }
      p.box(steel, [end * 0.76, 0.515, side * 0.865], [1.09, 0.059, 0.065]);

      // Finned radiator on each end and paired cooling slots in the lid.
      for (let i = 0; i < 6; i++) {
        p.box(steel, [end * 1.554, 0.46 + i * 0.106, side * 0.434], [0.04, 0.041, 0.277]);
        p.box(frame, [end * (0.58 + i * 0.117), 1.33, side * 0.333], [0.069, 0.016, 0.52]);
      }
    }
    p.casing(frame, [side * 1.42, 0.723, 0], [0.25, 0.83, 1.35], 0.05);
    p.box(hull, [0, 0.728, side * 0.68], [0.457, 0.82, 0.43]);
    p.box(hull, [side * 1.556, 0.728, 0], [0.055, 0.82, 0.457]);
    // Battery-shaped bezels with four divisions. A single emissive batch
    // rises from the same local datum on all faces, including the narrow ends.
    p.casing(frame, [0, 0.718, side * 0.9], [0.322, 0.675, 0.027], 0.037);
    p.box(frame, [side * 1.586, 0.718, 0], [0.024, 0.675, 0.322]);
    p.box(frame, [0, 1.067, side * 0.9], [0.136, 0.05, 0.025]);
    p.box(frame, [side * 1.586, 1.067, 0], [0.022, 0.05, 0.136]);
    for (const y of [0.568, 0.718, 0.868]) {
      p.box(steel, [0, y, side * 0.923], [0.254, 0.017, 0.012]);
      p.box(steel, [side * 1.608, y, 0], [0.012, 0.017, 0.254]);
    }
    fill.box(cyanGlow, [0, 0.3, side * 0.915], [0.248, 0.6, 0.007]);
    fill.box(cyanGlow, [side * 1.6, 0.3, 0], [0.007, 0.6, 0.248]);
  }
  // High-voltage hatch is readable even straight down from the drone.
  p.casing(frame, [0, 1.34, 0], [0.91, 1.29, 0.039], 0.127, 0, true);
  p.casing(copper, [0, 1.362, 0], [0.84, 1.22, 0.023], 0.105, 0, true);
  p.stencil(
    frame,
    [0, 1.378, 0],
    [
      [0.2, -0.52],
      [-0.31, 0.077],
      [-0.03, 0.077],
      [-0.2, 0.52],
      [0.31, -0.077],
      [0.03, -0.077],
    ],
    [0, 5, 1, 1, 5, 2, 2, 5, 4, 2, 4, 3]
  );
  p.finish('powerpack');
  fill.finish('charge');
  const base = root.getChildMeshes().filter((mesh): mesh is Mesh => mesh instanceof Mesh);
  const gauge = base.find((mesh) => mesh.material === cyanGlow);
  if (!gauge) throw Error('Powerpack requires a charge gauge.');
  gauge.position.y = 0.418;
  gauge.metadata = { decorative: true, powerpackGauge: true };
  stacks.set(root, { base, levels: [base] });
  syncPowerpack(root);
}

/** Additional tiers share the original GPU buffers. A production tick changes
 * only the readouts. Placement ghosts use clones so their materials stay editable. */
export function syncPowerpack(
  root: TransformNode,
  unit?: Pick<ProductionUnit, 'powerpackModules' | 'reserveKwh'>,
  attach?: (meshes: AbstractMesh[]) => void
) {
  const stack = stacks.get(root);
  if (!stack) return;
  const { base, levels } = stack;
  const count = powerpackModules(unit);
  while (levels.length > count) for (const mesh of levels.pop() ?? []) mesh.dispose();
  while (levels.length < count) {
    const tier = levels.length;
    const parts = base.map((source) => {
      const name = source.name + '_tier_' + (tier + 1);
      const mesh = attach ? source.createInstance(name) : source.clone(name, root, true);
      mesh.parent = root;
      mesh.position.y = source.position.y + tier * pitch;
      mesh.metadata = { ...source.metadata };
      mesh.computeWorldMatrix(true);
      return mesh;
    });
    levels.push(parts);
    attach?.(parts);
  }
  const ratio = Math.min(1, Math.max(0, (unit?.reserveKwh || 0) / (POWERPACK.capacityKwh * count)));
  for (const level of levels)
    for (const part of level)
      if (part.metadata?.powerpackGauge) {
        part.scaling.y = Math.max(ratio, 0.001);
        part.isVisible = ratio > 0;
      }
}
