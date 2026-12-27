import { lightGrowth } from './GroveLight';
import { type TransformNode, type Mesh, Vector3 } from '@babylonjs/core';
import alea from 'alea';
import { bulb, mushroom, petal } from './FungalGeometry';
import { gardenBeds, gardenThreshold, type Crop } from './Garden';
import type { Habitat } from './Biosphere';
import { Layer } from './OrganicLayer';

const turn = Math.PI * 2;
const offset = (p: Vector3, angle: number, r: number, y = 0) =>
  p.add(new Vector3(Math.sin(angle) * r, y, Math.cos(angle) * r));

function finish(root: TransformNode, l: Layer, suffix: string) {
  const mesh = l.finish(root, root.name + '_garden_' + suffix, 'tissue');
  mesh.isPickable = mesh.checkCollisions = false;
  mesh.receiveShadows = true;
  lightGrowth(mesh);
  const material = mesh.material;
  mesh.onDisposeObservable.addOnce(() => material?.dispose(false, false));
  return mesh;
}

function beds(root: TransformNode) {
  const l = new Layer();
  for (const bed of gardenBeds) {
    const center = new Vector3(bed.x, 0.11, bed.z);
    // A dark planting pocket held by two intertwined living cords.
    l.ring(center, 0.79, '#42311f', 32);
    l.ring(offset(center, 0, 0, 0.23), 0.81, '#70452c', 32);
    l.stitch(l.count - 64, 32);
    l.lid(offset(center, 0, 0, 0.25), '#483424', 32);
    for (const sign of [-1, 1]) {
      const cord = Array.from({ length: 65 }, (_, i) => {
        const a = (turn * i) / 64;
        return offset(
          center,
          a,
          0.797 + sign * 0.043 * Math.cos(a * 10),
          0.22 + sign * 0.043 * Math.sin(a * 10)
        );
      });
      l.vein(
        cord,
        cord.map(() => 0.051),
        sign === 1 ? '#d4ad74' : '#95613a',
        6
      );
    }
  }
  return finish(root, l, 'beds');
}

function plants(root: TransformNode, index: number, crop: Crop, ripe: boolean) {
  const rand = alea(root.name + '/plant/' + index + '/' + crop);
  const l = new Layer();
  const center = Vector3.Zero();
  if (crop === 'cap') {
    for (let i = 0; i < 17; i++) {
      const a = i * 2.4;
      const r = 0.64 * Math.sqrt(i / 17);
      const p = offset(center, a, r);
      const size = (0.62 + rand() * 0.29) * (1 - 0.72 * r);
      mushroom(l, p, size, a, ripe ? (i % 3 ? '#f5a337' : '#bd552c') : '#b99864');
      mushroom(l, offset(p, a + 2, 0.11), size * 0.62, a + 2, ripe ? '#f7c861' : '#dbc499');
    }
  } else if (crop === 'berry') {
    for (let i = 0; i < 6; i++) {
      const a = i * 2.4;
      const p = offset(center, a, 0.18 * Math.sqrt(i));
      const height = 0.94 + rand() * 0.56;
      const branch = Array.from({ length: 10 }, (_, k) =>
        offset(p, a + k * 0.58, (0.19 * k) / 9, (height * k) / 9)
      );
      l.vein(
        branch,
        branch.map((_, k) => 0.029 - 0.002 * k),
        '#61763a'
      );
      for (let k = 1; k < branch.length; k++) {
        const yaw = a + 2.4 * k;
        petal(l, branch[k], yaw, 0.24, 0.15, 0.078, '#3c6a46', '#b2c862');
        petal(l, branch[k], yaw - 1.7, 0.27, 0.04, 0.095, '#29553b', '#83a24d');
        if (k < 4 || k % 2) continue;
        const end = offset(branch[k], yaw + 0.9, 0.115, -0.068);
        l.vein([branch[k], end], [0.016, 0.009], '#868638');
        for (let j = 0; j < 4; j++)
          bulb(
            l,
            offset(end, j * 2.4, 0.048, -j * 0.047),
            0.052,
            0.071,
            ripe ? (j % 2 ? '#fa7836' : '#d7372e') : '#a9b04d',
            6
          );
      }
    }
  } else {
    for (let i = 0; i < 5; i++) {
      const a = i * 2.4;
      const p = offset(center, a, 0.24 * Math.sqrt(i));
      const radius = 0.19 + rand() * 0.063;
      const fruit = offset(p, 0, 0, radius);
      const vine = Array.from({ length: 9 }, (_, k) =>
        offset(p, a + k * 0.65, 0.3, 0.029 + 0.016 * Math.sin(k))
      );
      l.vein(
        vine,
        vine.map(() => 0.021),
        '#639047'
      );
      for (let k = 0; k < 8; k++)
        petal(l, vine[k], a + k * 0.65, 0.17, 0.14 + rand() * 0.1, 0.114, '#215d43', '#8da94e');
      bulb(l, fruit, radius, radius * 1.09, ripe ? '#f1b843' : '#7ca550', 16);
      for (let k = 0; k < 9; k++) {
        const ribs = Array.from({ length: 10 }, (_, j) => {
          const lat = (j * Math.PI) / 9;
          return offset(
            fruit,
            a + (k * turn) / 9 + 0.19 * Math.sin(lat),
            radius * Math.sin(lat),
            1.09 * radius * Math.cos(lat)
          );
        });
        l.vein(
          ribs,
          ribs.map(() => 0.019),
          ripe ? '#a65a29' : '#456839',
          4
        );
      }
      l.vein(
        [offset(fruit, 0, 0, radius), offset(fruit, a, 0.042, radius + 0.09)],
        [0.026, 0.015],
        '#54752b'
      );
    }
  }
  const mesh = finish(root, l, index + '_' + crop);
  const bed = gardenBeds[index];
  mesh.position.set(bed.x, 0.35, bed.z);
  return mesh;
}

// A single batch for all three beds, one per planted crop. Rebuild a plant
// only on a change of cultivar, ripeness or occupancy.
export function gardenView(root: TransformNode) {
  let soil: Mesh | undefined;
  const plots = gardenBeds.map((): { mesh?: Mesh; crop?: Crop; ripe?: boolean } => ({}));
  return (h: Habitat, clock: number) => {
    const garden = h.garden;
    if (!garden || h.health === 0 || h.growth < gardenThreshold) {
      if (soil) {
        soil.dispose();
        soil = undefined;
        for (const p of plots) {
          p.mesh?.dispose();
          p.mesh = undefined;
        }
      }
      return;
    }
    soil ??= beds(root);
    for (const [i, p] of plots.entries()) {
      const plant = garden.plots[i];
      if (!plant) {
        p.mesh?.dispose();
        p.mesh = undefined;
        continue;
      }
      const ripe = plant.growth === 1;
      if (!p.mesh || p.crop !== plant.crop || p.ripe !== ripe) {
        p.mesh?.dispose();
        p.mesh = plants(root, i, plant.crop, ripe);
        p.crop = plant.crop;
        p.ripe = ripe;
      }
      const width = 0.45 + 0.55 * Math.sqrt(plant.growth);
      p.mesh.scaling.set(width, 0.11 + 0.89 * plant.growth, width);
      if (plant.crop === 'berry') p.mesh.rotation.z = 0.015 * Math.sin(clock * 1.8 + i);
    }
  };
}
