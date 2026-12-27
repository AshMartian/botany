import { Mesh, PBRMaterial, TransformNode, Vector3 } from '@babylonjs/core';
import alea from 'alea';
import { sporeFlight, sporeSites, type Biosphere } from '@/models/biology/Biosphere';
import { mushroom } from '@/models/biology/FungalGeometry';
import { Layer } from '@/models/biology/OrganicLayer';
import type { PlacedBuildingData } from '@/stores/buildingStore';

function decoration(layer: Layer, node: TransformNode, part: string) {
  const mesh = layer.finish(node, node.name + part, 'tissue');
  mesh.checkCollisions = mesh.isPickable = false;
  mesh.receiveShadows = true;
  const material = mesh.material;
  mesh.onDisposeObservable.addOnce(() => material?.dispose(false, false));
  return mesh;
}

// One batch of tiny warm motes. Local +Z is the direction of travel, so
// their positions stay attached to the flight path across origin shifts.
function cloud(node: TransformNode, distance: number) {
  const rand = alea(node.name);
  const layer = new Layer();
  const motes = Array.from({ length: 146 }, () => {
    const r = 0.032 + rand() ** 3 * 0.108;
    const start = layer.count;
    const color = rand() < 0.38 ? '#fff3bd' : '#af6122';
    layer.ring(Vector3.Zero(), r, color, 4);
    layer.lid(new Vector3(0, r * 1.24, 0), color, 4);
    layer.underside(start, 4, new Vector3(0, -r * 1.24, 0), color);
    return {
      offset: start * 3,
      delay: rand() * 0.27,
      x: rand() - 0.5,
      y: rand() - 0.5,
      z: rand() - 0.5,
    };
  });
  const mesh = decoration(layer, node, '_spores');
  if (mesh.material instanceof PBRMaterial) mesh.material.emissiveColor.set(0.31, 0.178, 0.06);
  const points = new Float32Array(layer.positions);
  mesh.setVerticesData('position', points, true);
  function fly(age: number, height: number) {
    for (const m of motes) {
      const t = Math.min(1, Math.max(0, (age / sporeFlight - m.delay) / 0.73));
      const gust = Math.sin(t * Math.PI);
      const wave = 5 * t + m.x * 3;
      const x = m.x * (1 + 3 * t) + gust * (0.68 * Math.sin(wave) + m.y * 2.1);
      const y = 10.45 * (1 - t) + height * t + gust * (4.6 + 3.6 * m.y + Math.cos(wave) * 0.47);
      const z = 4.1 + (distance - 4.1) * t + m.z * (1 + 3 * t);
      const size = Math.min(1, gust * 5);
      for (let i = m.offset; i < m.offset + 18; i += 3) {
        points[i] = layer.positions[i] * size + x;
        points[i + 1] = layer.positions[i + 1] * size + y;
        points[i + 2] = layer.positions[i + 2] * size + z;
      }
    }
    mesh.updateVerticesData('position', points, true);
  }
  return { mesh, fly };
}

// Rebuild the rooted clump only as the edge crosses a metre of terrain.
// Each fork and fruiting body samples the actual surface underneath it.
function fruitingRing(
  node: TransformNode,
  distance: number,
  radius: number,
  ground: (x: number, z: number) => number | undefined
) {
  const layer = new Layer();
  const rand = alea(node.name + '/rings');
  function at(a: number, r: number) {
    const x = Math.sin(a) * r,
      z = Math.cos(a) * r;
    const y = ground(x, z);
    return y === undefined ? undefined : new Vector3(x, y, distance + z);
  }
  for (let i = 0; i < 22; i++) {
    const a = i * 2.39996,
      reach = 2 + rand() * 3.8;
    const trail: Vector3[] = [];
    for (let j = 0; j <= 12; j++) {
      const r = (reach * j) / 12;
      if (r > radius) break;
      const p = at(a + 0.1 * Math.sin(i + j * 0.94), r);
      if (!p) break;
      trail.push(p);
      if (j % 3 === 2) {
        const tip = at(a + 0.26, r + 0.24);
        if (tip) layer.vein([p, tip], [0.025, 0.003], '#c2ae84', 4);
      }
    }
    if (trail.length > 1)
      layer.vein(
        trail,
        trail.map((_, k) => 0.048 * (1 - k / 13)),
        '#d3ae76',
        4
      );
    for (let k = 0; k < 3; k++) {
      const d = reach * (0.34 + 0.18 * k);
      const p = at(a + k * 0.1, d);
      const h = (0.38 + rand() * 0.66) * (k === 1 ? 1.26 : 0.72);
      if (d <= radius && p) mushroom(layer, p, h, a + k, k === 1 ? '#e3b87c' : '#b37b45');
    }
  }
  return layer.count ? decoration(layer, node, '_nursery') : undefined;
}

export function sporeDrift(root: TransformNode, site: PlacedBuildingData) {
  const keys = sporeSites(site.id);
  type Landing = {
    node?: TransformNode;
    cloud?: ReturnType<typeof cloud>;
    bed?: Mesh;
    radius?: number;
    age?: number;
    nextCheck?: number;
    height?: number;
    sites?: number;
  };
  const patches = keys.map((): Landing => ({}));
  return (bio: Biosphere, dt: number, clock: number, sites: readonly PlacedBuildingData[]) => {
    const source = bio.patches[site.id];
    if (!source) return;
    patches.forEach((render, i) => {
      const patch = bio.patches[keys[i]];
      if (patch?.sporeAge === undefined) return;
      const radius = Math.ceil(patch.radius);
      if (
        (render.nextCheck ?? 0) > clock &&
        render.radius === radius &&
        render.sites === sites.length
      )
        return;
      const dx = patch.x - source.x,
        dz = patch.z - source.z;
      const distance = Math.hypot(dx, dz);
      const heading = Math.atan2(dx, dz);
      const sin = Math.sin(heading),
        cos = Math.cos(heading);
      const ground = (x: number, z: number) => {
        const y = window.terrainManager?.sampleHeightAtEngine(
          site.position.x + dx + x * cos + z * sin,
          site.position.z + dz + z * cos - x * sin
        )?.y;
        return y === undefined ? undefined : y - site.position.y + 0.017;
      };
      const height = ground(0, 0);
      render.sites = sites.length;
      const occupied =
        patch.sporeAge >= sporeFlight &&
        sites.some(
          (s) =>
            Math.hypot(s.position.x - site.position.x - dx, s.position.z - site.position.z - dz) <
            10
        );
      if (height === undefined || occupied) {
        render.node?.setEnabled(false);
        render.nextCheck = clock + 1;
        render.radius = radius;
        render.height = undefined;
        return;
      }
      const node = (render.node ??= new TransformNode(keys[i], root.getScene()));
      node.parent = root;
      node.rotation.y = heading - (root.rotationQuaternion?.toEulerAngles().y ?? root.rotation.y);
      node.setEnabled(true);
      const age = patch.sporeAge;
      if (age < sporeFlight) {
        render.age = Math.min(age + 0.99, Math.max(age, (render.age ?? age) + dt));
        (render.cloud ??= cloud(node, distance)).fly(render.age, height);
        return;
      }
      render.cloud?.mesh.dispose();
      render.cloud = undefined;
      render.nextCheck = clock + 2;
      if (render.radius === radius && render.height === height && render.bed) return;
      render.height = height;
      render.radius = radius;
      render.bed?.dispose();
      render.bed = radius ? fruitingRing(node, distance, radius, ground) : undefined;
    });
  };
}
