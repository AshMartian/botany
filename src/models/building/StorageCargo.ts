import { Mesh, Scene, TransformNode, Vector3 } from '@babylonjs/core';
import { CargoParts } from './FactoryMotion';

const teal = '#397879',
  ink = '#2e424a',
  steel = '#b4c1c3',
  copper = '#ee883f';
const straps: Record<string, string> = {
  maintenance_kit: copper,
  solar_array_kit: '#4666a6',
  wind_turbine_kit: teal,
  power_pylon_kit: '#d7a346',
  replicator_kit: '#845689',
  pickaxe: '#75453b',
  shovel: '#d55431',
  nutrient_can: '#63985c',
  impact_armor: '#436a7c',
  jetpack: '#4597bb',
  glide_wings: '#bba25c',
  jetpack_mk2: '#4050b6',
};
const minerals: Record<string, string> = {
  regolith: '#c2613e',
  iron_ore: '#94523d',
  silica_ore: '#ead8b6',
  water_ice: '#9de6ed',
  frozen_co2: '#ece7fb',
};

// Twelve 20-unit bins across two cases. Show each different item before filling spare
// slots with repeats. The inventory UI remains authoritative for exact quantities.
function bins(stock: Record<string, number>) {
  const remaining = Object.entries(stock)
    .filter(([, q]) => q > 0 && Number.isFinite(q))
    .sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1));
  const slots: { id: string; level: number }[] = [];
  while (slots.length < 12) {
    let more = false;
    for (const entry of remaining) {
      if (entry[1] <= 0) continue;
      slots.push({ id: entry[0], level: Math.min(3, Math.ceil((entry[1] * 3) / 20)) });
      entry[1] -= 20;
      more ||= entry[1] > 0;
      if (slots.length === 12) break;
    }
    if (!more) break;
  }
  return slots;
}

export function tote(p: CargoParts, x: number, z: number, id: string, n: number, y = 1.42) {
  // Rest the shoes on the two lid rails. Open sides keep small loads visible.
  p.box(ink, [x, y + 0.025, z], [0.54, 0.05, 0.54]);
  for (const s of [-1, 1]) {
    p.box(teal, [x + s * 0.251, y + 0.13, z], [0.038, 0.197, 0.535]);
    p.box(teal, [x, y + 0.086, z + s * 0.25], [0.467, 0.09, 0.037]);
    p.box('#ffbd57', [x, y + 0.088, z + s * 0.27], [0.071 * n, 0.028, 0.008]);
  }
  if (Object.hasOwn(minerals, id)) {
    for (let i = 0; i < n + 2; i++) {
      const a = (i * Math.PI * 2) / 3;
      p.drum(
        minerals[id],
        [x + Math.cos(a) * 0.114, y + 0.134 + Math.floor(i / 3) * 0.135, z + Math.sin(a) * 0.114],
        0.241,
        0.177,
        0.113,
        5,
        [0.17, a, 0.27]
      );
    }
  } else if (id === 'wire' || id === 'power_core' || id === 'water') {
    const width = id === 'wire' ? 0.394 : 0.32;
    p.drum(ink, [x, y + 0.073, z], 0.428, 0.046);
    for (let i = 0; i < n; i++)
      p.drum(
        id === 'wire' ? copper : id === 'water' ? '#60bbee' : '#52ddd0',
        [x, y + 0.136 + i * 0.079, z],
        width,
        0.078
      );
    p.drum(steel, [x, y + 0.117 + n * 0.079, z], width + 0.035, 0.042);
    p.drum(ink, [x, y + 0.151 + n * 0.079, z], 0.13, 0.026);
  } else if (id === 'silicon_wafer' || id === 'solar_cell') {
    for (let i = 0; i < n; i++) {
      p.drum(ink, [x, y + 0.093 + i * 0.101, z], 0.42, 0.088, undefined, 8);
      p.drum('#677de1', [x, y + 0.143 + i * 0.101, z], 0.407, 0.017, undefined, 8);
    }
    for (const side of [-1, 1]) {
      p.box(
        id === 'solar_cell' ? copper : steel,
        [x + side * 0.066, y + 0.055 + n * 0.101, z],
        [0.012, 0.009, 0.32]
      );
    }
  } else if (['iron', 'concrete', 'silicon', 'rotor_blade'].includes(id)) {
    const paint =
      id === 'iron' || id === 'rotor_blade' ? steel : id === 'concrete' ? '#c4b8ac' : '#4b6daa';
    for (let i = 0; i < n; i++)
      p.box(
        paint,
        [x, y + 0.105 + i * 0.096, z],
        [0.432 - i * 0.017, 0.106, 0.353 - i * 0.013],
        [0, i * 0.082, 0]
      );
    p.box(ink, [x, y + 0.065 + n * 0.096, z], [0.056, 0.021, 0.346]);
  } else {
    const h = 0.165 + 0.05 * n;
    const strap = Object.hasOwn(straps, id) ? straps[id] : ink;
    p.box('#d6d5be', [x, y + 0.05 + h / 2, z], [0.44, h, 0.41]);
    for (const s of [-1, 1])
      p.box(strap, [x + s * 0.12, y + 0.05 + h / 2, z], [0.054, h + 0.009, 0.425]);
    p.box(ink, [x, y + 0.067 + h, z], [0.163, 0.04, 0.043]);
  }
}

type Rack = { root: TransformNode; slots: ReturnType<typeof bins>; mesh?: Mesh; dirty: boolean };
const scenes = new WeakMap<Scene, Map<TransformNode, Rack>>();

function present(rack: Rack) {
  const { root, slots } = rack;
  const scene = root.getScene(),
    camera = scene.activeCamera;
  if (!slots.length) return;
  if (
    camera &&
    Vector3.DistanceSquared(
      camera.parent ? camera.globalPosition : camera.position,
      root.getAbsolutePosition()
    ) >
      36 * 36
  ) {
    if (rack.mesh?.isEnabled()) rack.mesh.setEnabled(false);
    return;
  }
  if (rack.dirty) {
    const p = new CargoParts();
    slots.forEach(({ id, level }, i) => {
      const side = i % 2 === 0 ? -1 : 1;
      tote(p, side * (i % 4 < 2 ? 0.563 : 1.137), 0.57 - 0.57 * Math.floor(i / 4), id, level);
    });
    rack.mesh?.dispose(false, false);
    const mesh = p.finish(root.name + '_storageCargo', scene);
    mesh.parent = root;
    mesh.metadata = { storageCargo: true, presentationOnly: true, slots };
    mesh.isPickable = mesh.checkCollisions = false;
    rack.mesh = mesh;
    rack.dirty = false;
  }
  if (rack.mesh && !rack.mesh.isEnabled(false)) rack.mesh.setEnabled(true);
}

function storageRacks(scene: Scene) {
  const existing = scenes.get(scene);
  if (existing) return existing;
  const active = new Map<TransformNode, Rack>();
  scenes.set(scene, active);
  scene.onBeforeRenderObservable.add(() => active.forEach(present));
  return active;
}

export function arrangeStorage(root: TransformNode, stock: Record<string, number>) {
  if (root.isDisposed()) return;
  const racks = storageRacks(root.getScene());
  const slots = bins(stock);
  const rack = racks.get(root);
  if (!rack) {
    if (!slots.length) return;
    const created = { root, slots, dirty: true };
    racks.set(root, created);
    root.onDisposeObservable.addOnce(() => racks.delete(root));
    present(created);
    return;
  }
  if (
    slots.length === rack.slots.length &&
    slots.every(({ id, level }, i) => id === rack.slots[i].id && level === rack.slots[i].level)
  )
    return;
  rack.slots = slots;
  if (!slots.length) {
    rack.mesh?.dispose(false, false);
    rack.mesh = undefined;
    return;
  }
  rack.dirty = true;
  present(rack);
}
