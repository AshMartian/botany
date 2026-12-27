import { Color3, Mesh, TransformNode, Vector3 } from '@babylonjs/core';
import { toRaw } from 'vue';
import alea from 'alea';
import { DOME, MAT, GLASSHOUSE, type Habitat } from '@/models/biology/Biosphere';
import { models, buildForest, floweringCohort, portal } from '@/models/biology/FungalGeometry';
import { understory } from '@/models/biology/ForestFloor';
import { Layer } from '@/models/biology/OrganicLayer';
import { gardenBeds, gardenThreshold } from '@/models/biology/Garden';
import { airlock } from '@/models/biology/Airlock';
import { flowerBeds } from '@/models/biology/FlowerGenes';
import { groundPlan } from '@/models/biology/GroundPlan';
import { flowerView } from '@/models/biology/FlowerView';
import { gardenView } from '@/models/biology/GardenView';
import { grafts } from '@/models/biology/Grafts';
import { domeNeighbors, inJoint, growthTimeline } from '@/models/biology/Union';
import { growPassage, contacts } from '@/models/biology/Fusion';
import { budStart, domeProfile, archWidth } from '@/models/biology/DomeProfile';
import { trimLivingPort } from '@/models/biology/Ports';
import { crewVisitors } from '@/models/building/PressureDoors';
import { linePoints } from '@/models/building/SitePlan';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { lanes } from './DistrictRoutes';
import { sporeDrift } from './SporeDrift';

const clamp = (t: number) => Math.max(0, Math.min(1, t));
function decorate(root: TransformNode) {
  for (const mesh of root.getChildMeshes()) {
    mesh.isPickable = false;
    mesh.checkCollisions = false;
    mesh.receiveShadows = true;
    const material = mesh.material;
    mesh.onDisposeObservable.addOnce(() => material?.dispose(false, false));
  }
}
function surfaceThreads(root: TransformNode, site: PlacedBuildingData, radius: number) {
  const rand = alea(site.id);
  const l = new Layer();
  const { x, y, z } = site.position;
  const yaw = root.rotationQuaternion?.toEulerAngles().y ?? 0;
  const local = (angle: number, distance: number) => {
    const dx = Math.sin(angle) * distance,
      dz = Math.cos(angle) * distance;
    const h = window.terrainManager?.sampleHeightAtEngine(x + dx, z + dz)?.y;
    if (h === undefined) return;
    return new Vector3(
      Math.sin(angle - yaw) * distance,
      h - y + 0.016,
      Math.cos(angle - yaw) * distance
    );
  };
  for (let i = 0; i < 27; i++) {
    const a = i * 2.39996,
      limit = radius * (0.71 + 0.29 * rand());
    const path: Vector3[] = [];
    for (let d = 0.65; d <= limit; d += 0.75) {
      const angle = a + 0.07 * Math.sin(d * 0.67 + i) + 0.17 * Math.sin(0.2 * d);
      const p = local(angle, d);
      if (!p) break;
      path.push(p);
      if (path.length % 3 !== 1 || d < 2) continue;
      for (const side of [-1, 1]) {
        const fork = [p];
        for (let j = 1; j < 5 && d + j * 0.47 <= limit; j++) {
          const q = local(angle + (side * j * 0.52) / d, d + j * 0.47);
          if (q) fork.push(q);
        }
        if (fork.length > 1) l.vein(fork, [0.043, 0.035, 0.028, 0.02, 0.009], '#b59b70', 3);
      }
    }
    if (path.length > 1)
      l.vein(
        path,
        path.map((_, k) => 0.061 - (0.055 * k) / path.length),
        i % 3 ? '#cfb17f' : '#9d855f',
        4
      );
  }
  if (!l.count) return;
  const mesh = l.finish(root, root.name + '_hyphae', 'tissue');
  mesh.isPickable = false;
  const material = mesh.material;
  mesh.onDisposeObservable.addOnce(() => material?.dispose(false, false));
  return mesh;
}

function moth(root: TransformNode, id: string, i: number, h: Habitat) {
  const rand = alea(id + '/moth/' + i + '/' + h.cycles);
  const body = new TransformNode(root.name + '_moth_' + i, root.getScene());
  body.parent = root;
  const pigment = Color3.FromHSV((h.pollinatorHue + rand() * 42) % 360, 0.39, 0.81).toHexString();
  const span = 0.135 + rand() * 0.123,
    tail = 0.07 + rand() * 0.16;
  const wings = [-1, 1].map((sign) => {
    const layer = new Layer();
    for (const side of [-1, 1]) {
      const p = layer.point(new Vector3(0, 0.02, 0), '#ffd37e');
      for (let j = 0; j <= 9; j++) {
        const a = (j * Math.PI) / 9;
        layer.point(
          new Vector3(
            sign * span * Math.sin(a) * (side === 1 ? 1 : 0.64),
            0.05 * Math.sin(a * 2),
            side * (1 - Math.cos(a)) * (side === 1 ? 0.13 : tail * 0.47)
          ),
          j % 3 ? pigment : '#fff6bc'
        );
        if (j) layer.indices.push(p, p + j, p + j + 1);
      }
    }
    layer.vein(
      [new Vector3(0, 0, -0.18), Vector3.Zero(), new Vector3(0, 0, 0.1)],
      [0.008, 0.042, 0.024],
      '#ffd376'
    );
    return layer.finish(body, body.name + sign, 'tissue');
  });
  decorate(body);
  const t0 = rand() * 10,
    speed = 0.38 + rand() * 0.39,
    orbit = 1.8 + rand() * 2.4;
  return {
    body,
    fly(t: number, habitat: Habitat) {
      const a = t * speed + t0;
      body.position.set(
        orbit * Math.cos(a),
        1.74 + 0.43 * Math.sin(a * 3) + 0.18 * Math.cos(4 * t + t0),
        orbit * Math.sin(a) * 0.83
      );
      body.rotation.y = -a;
      const index = i % gardenBeds.length;
      const crop = habitat.garden?.plots[index];
      const flower = habitat.flowers?.[index];
      if (flower && flower.growth > 0.55 && (!crop || i >= gardenBeds.length)) {
        const bed = flowerBeds[index];
        const visit = Math.max(0, Math.cos(a * 0.53)) ** 2;
        const height = flower.genes.size * (flower.genes.form === 'fan' ? 1.24 : 1.35);
        body.position.x += visit * (bed.x + 0.22 * Math.cos(4 * a) - body.position.x);
        body.position.z += visit * (bed.z + 0.22 * Math.sin(4 * a) - body.position.z);
        body.position.y += visit * (height + 0.37 + 0.1 * Math.sin(8 * a) - body.position.y);
      } else if (crop) {
        // This individual periodically leaves its orbit to visit a ripening bed.
        const bed = gardenBeds[index];
        const visit = Math.max(0, Math.cos(a * 0.53)) ** 2 * Math.min(1, crop.growth * 3);
        const height = crop.crop === 'berry' ? 1.65 : 0.8;
        body.position.x += visit * (bed.x + 0.39 * Math.cos(4 * a) - body.position.x);
        body.position.z += visit * (bed.z + 0.39 * Math.sin(4 * a) - body.position.z);
        body.position.y +=
          visit * (0.66 + height * crop.growth + 0.1 * Math.sin(8 * a) - body.position.y);
      }
      for (let j = 0; j < 2; j++)
        wings[j].rotation.z = (j ? 1 : -1) * (0.33 + 0.84 * Math.sin(t * 22 + t0));
    },
  };
}

export function animateBiosphere(root: TransformNode, site: PlacedBuildingData) {
  const { id, blueprintId: type } = site;
  if (![DOME, MAT, GLASSHOUSE].includes(type)) return;
  const scene = root.getScene(),
    production = useProductionStore(),
    buildings = useBuildingStore();
  const player = usePlayerStore();
  const model = models.get(root);
  const garden = model && gardenView(root);
  const flowers =
    model || type === GLASSHOUSE
      ? flowerView(root, type === GLASSHOUSE, (bed) =>
          groundPlan(site, bed, type === GLASSHOUSE, toRaw(buildings.placedBuildings))
        )
      : undefined;
  const drift = model && sporeDrift(root, site);
  let forest = model?.forest;
  let threads: Mesh | undefined,
    stamp = '',
    refresh = 0,
    clock = 0,
    lastBreath = 0;
  let progress = 0,
    foliage = 0,
    ports = '',
    nextScan = 0,
    generation = -1;
  let moths: ReturnType<typeof moth>[] = [];
  let cohort: Mesh | undefined;
  let flowerPaths: readonly number[] | undefined;
  let pores: TransformNode[] = [];
  let locks = model ? [model.lock] : [];
  let doorCheck = 0;
  // Keep the original indices for when a belt is disconnected or rerouted.
  const shell =
    model &&
    [
      ...model.bell
        .getChildMeshes(true)
        .filter((mesh) => mesh.name.startsWith(model.bell.name + '_')),
      ...model.forest.trees.getChildMeshes(),
      ...model.forest.flowers.getChildMeshes(),
      ...model.forest.fungi.getChildMeshes(),
    ].flatMap((mesh) => {
      if (!(mesh instanceof Mesh)) return [];
      const indices = mesh.getIndices()?.slice();
      return indices ? [{ mesh, indices, canopy: mesh.parent !== model.bell }] : [];
    });
  const film = shell?.find(({ mesh }) => mesh.name.endsWith('_film'))?.mesh;
  const floor = model?.bell.getChildMeshes(true).find((m) => m.name.endsWith('_floor_tissue'));
  const ground =
    model && floor instanceof Mesh ? understory(floor, model.forest.trunkBases) : undefined;
  let walks: number[] = [];
  let siteCount = 0;
  let neighbors: PlacedBuildingData[] = [];
  let adjacent: ReturnType<typeof domeNeighbors> = { neighbors: [], joints: [] };
  const ages = model && growthTimeline(scene, () => toRaw(production.data).biology);
  const connect = grafts(root, site);
  function syncPores() {
    if (!model || !shell) return;
    const data = toRaw(production.data);
    const beds = data.biology?.beds;
    const paths = connect(toRaw(buildings.placedBuildings), data.biology, data.lines ?? []);
    const yaw = root.rotationQuaternion?.toEulerAngles().y ?? 0;
    const angles: [
      angle: number,
      height: number,
      span?: number,
      grade?: number,
      reverse?: boolean,
    ][] = [];
    for (const angle of paths) angles.push([angle, 0]);
    for (const link of progress >= 0.63 ? (lanes.get(scene) ?? []) : []) {
      if (link.a.id !== id && link.b.id !== id) continue;
      const reverse = link.b.id === id;
      const other = reverse ? link.a : link.b;
      const angle = link.yaw + (reverse ? Math.PI : 0) - yaw;
      if (beds?.[id]?.health === 0 || beds?.[other.id]?.health === 0) continue;
      const joined =
        other.blueprintId === DOME && progress > 0.999 && beds?.[other.id]?.growth === 1;
      if (joined)
        angles.push([
          angle,
          domeProfile.deckHeight,
          link.length,
          reverse ? -link.slope : link.slope,
          reverse,
        ]);
      else angles.push([angle, domeProfile.deckHeight]);
    }
    for (const line of progress >= 0.63 ? (data.lines ?? []) : []) {
      if (line.kind !== 'belt' || (line.from !== id && line.to !== id)) continue;
      const other = buildings.placedBuildings.find(
        (s) => s.id === (line.from === id ? line.to : line.from)
      );
      if (!other) continue;
      const points =
        line.from === id
          ? linePoints(line, site.position, other.position)
          : linePoints(line, other.position, site.position).reverse();
      const angle = trimLivingPort(points);
      if (angle !== undefined) angles.push([angle - yaw, 0]);
    }
    const key = JSON.stringify([paths.length, angles, adjacent.joints.map((j) => j.column)]);
    if (ports === key || (!ports && !angles.length && !adjacent.joints.length)) return;
    ports = key;
    const newWalks = [
      ...adjacent.joints.map((j) => j.angle),
      ...angles.filter(([, height]) => !height).map(([a]) => a),
    ];
    if (newWalks.length !== walks.length || newWalks.some((v, i) => Math.abs(v - walks[i]) > 0.001))
      walks = newWalks;
    pores.forEach((p) => p.dispose());
    locks = [model.lock];
    pores = angles.map(([a, h, length, slope, reverse]) => {
      // Joined walkways live in the fixed root frame, independent of breathing.
      const node = portal(length ? root : model.bell, a, h);
      if (length) growPassage(node, length, slope ?? 0, !!reverse);
      const lock = h && !length ? airlock(node) : undefined;
      decorate(node);
      if (lock) {
        locks.push(lock);
        for (const seal of lock.folds) seal.checkCollisions = true;
      }
      return node;
    });
    for (const { mesh, indices, canopy } of shell) {
      const vertices = mesh.getVerticesData('position');
      if (!vertices) continue;
      if (!angles.length && !adjacent.joints.length) {
        mesh.setIndices(indices);
        continue;
      }
      const filtered: number[] = [];
      for (let i = 0; i < indices.length; i += 3) {
        // Cut the membrane and supporting roots along the same passage.
        const at = indices[i] * 3,
          next = indices[i + 1] * 3,
          last = indices[i + 2] * 3;
        const y = (vertices[at + 1] + vertices[next + 1] + vertices[last + 1]) / 3;
        const x = (vertices[at] + vertices[next] + vertices[last]) / 3;
        const z = (vertices[at + 2] + vertices[next + 2] + vertices[last + 2]) / 3;
        const a = Math.atan2(x, z);
        if (
          adjacent.joints.some((joint) => inJoint(joint, i, mesh === film, canopy, x, y, z)) ||
          angles.some(([angle, h], index) => {
            // Reserve the landing all the way to the inside pressure seal.
            if (canopy) {
              const across = x * Math.cos(angle) - z * Math.sin(angle);
              const along = x * Math.sin(angle) + z * Math.cos(angle);
              if (index < paths.length) return y < 3.15 && Math.abs(across) < 1.63 && along > 1.1;
              return !!h && y > h - 0.48 && y < h + 3.4 && Math.abs(across) < 1.85 && along > 4.08;
            }
            const level = (y - h) / (h ? domeProfile.deckArchScale : 1);
            return (
              level >= -0.21 &&
              level < domeProfile.archHeight &&
              Math.cos(a - angle) > 0.95 &&
              Math.abs(Math.sin(a - angle)) * domeProfile.radius < archWidth(level) + 0.07
            );
          })
        )
          continue;
        filtered.push(indices[i], indices[i + 1], indices[i + 2]);
      }
      mesh.setIndices(filtered);
    }
  }
  function update(initial = false) {
    const dt = Math.min(0.12, scene.getEngine().getDeltaTime() * 0.001 || 0.016);
    clock += dt;
    const data = toRaw(production.data).biology;
    const bed = data?.beds[id];
    const eye = scene.activeCamera?.globalPosition;
    const distance = eye ? Vector3.DistanceSquared(eye, root.position) : Infinity;
    const near = distance < 110 ** 2;
    if (type === MAT) {
      if (!near || clock < refresh) return;
      const patch = data?.patches[id];
      if (!patch) return;
      const r = Math.floor(patch.radius);
      const key = [r, site.position.x, site.position.y, site.position.z].join('/');
      if (key === stamp && clock < nextScan) return;
      stamp = key;
      refresh = clock + 0.8;
      nextScan = clock + 8;
      threads?.dispose();
      threads = surfaceThreads(root, site, r);
      return;
    }
    if (!model && !forest && bed?.forest) {
      const beds = new TransformNode(root.name + '_crops', scene);
      beds.parent = root;
      beds.position.y = 0.13;
      forest = buildForest(beds, bed.genes, true);
      decorate(beds);
    }
    const lerp = initial || !near ? 1 : clamp(dt * 4);
    const maturity = bed?.growth ?? (site.parentDomeId ? budStart : 0);
    foliage += ((bed?.forest ?? 0) - foliage) * lerp;
    if (model) {
      model.veins.health = bed?.health ?? 1;
      if (ages && !ages.has(id)) ages.set(id, maturity);
      progress = ages?.get(id) ?? maturity;
      const before = adjacent.joints;
      // Discover topology periodically. Only the touching shells have to
      // follow each other's interpolated growth on every render frame.
      const rescan = clock >= nextScan || initial || buildings.placedBuildings.length !== siteCount;
      if (rescan) {
        const sites = toRaw(buildings.placedBuildings);
        siteCount = sites.length;
        neighbors = sites.filter(
          (other) =>
            other.id !== id &&
            other.blueprintId === DOME &&
            Math.hypot(other.position.x - site.position.x, other.position.z - site.position.z) <=
              2 * domeProfile.radius
        );
      }
      if (rescan || neighbors.length) {
        adjacent = domeNeighbors(site, neighbors, data, ages);
        if (film) contacts.set(film, adjacent.joints);
        if (floor instanceof Mesh) contacts.set(floor, adjacent.joints);
      }
      const scan = clock >= nextScan || before.length !== adjacent.joints.length;
      model.grow(
        progress,
        clock,
        adjacent.neighbors,
        !!adjacent.joints.length,
        !!site.parentDomeId
      );
      model.pods.forEach((pod, i) => {
        const ripe = (bed?.pods ?? 0) > i;
        const filling = model.veins.health > 0 && i === (bed?.pods ?? 0) && progress > 0.65;
        const size = ripe
          ? 1
          : progress < 0.999
            ? clamp((progress - 0.65) * 2.8)
            : clamp((bed?.fruit ?? 0) / (bed?.pollinators ? 45 : 60)) * 0.72;
        pod.setEnabled(ripe || (filling && size > 0.04));
        pod.scaling.setAll(Math.max(0.001, size) * (1 + 0.055 * Math.sin(clock * 3 + i)));
      });
      if (scan) {
        nextScan = clock + 0.45;
        syncPores();
      }
      if (progress >= gardenThreshold || model.veins.health === 0)
        ground?.(walks, Math.sqrt(distance), foliage, model.veins.health > 0);
      // A dead shell must never trap a visitor. Its seals retract completely.
      if (model.veins.health === 0) {
        for (const lock of locks) for (const seal of lock.folds) seal.setEnabled(false);
      } else if (near && model.doors.isEnabled()) {
        if (clock >= doorCheck) {
          doorCheck = clock + 0.15;
          const playerPosition = scene.getMeshByName('playerFoot_' + player.selfPlayerId)?.position;
          const visitors = crewVisitors(scene).map((p) => new Vector3(p.x, p.y, p.z));
          if (playerPosition) visitors.push(playerPosition);
          else if (eye) visitors.push(eye);
          for (const lock of locks) lock.sense(visitors);
        }
        if (clock - lastBreath >= (distance < 26 ** 2 ? 1 / 30 : 0.12)) {
          for (const lock of locks) lock.update(clock, Math.min(0.12, clock - lastBreath));
          lastBreath = clock;
        }
      }
    }
    if (forest) {
      for (const [node, scale] of [
        [forest.fungi, foliage * 3],
        [forest.flowers, (foliage - 0.09) * 1.7],
        [forest.trees, (foliage - 0.25) / 0.75],
      ] as const) {
        node.setEnabled(scale > 0.001);
        node.scaling.y = Math.max(0.001, clamp(scale));
      }
    }
    flowers?.(bed, distance, walks, clock);
    if (!bed || !near) return;
    garden?.(bed, clock);
    if (data && drift) drift(data, dt, clock, toRaw(buildings.placedBuildings));
    if (bed.cycles !== generation || walks !== flowerPaths) {
      flowerPaths = walks;
      cohort?.dispose();
      cohort = undefined;
      if (forest && bed.cycles) {
        cohort = floweringCohort(forest.flowers, bed, walks);
        cohort.isPickable = false;
        const material = cohort.material;
        cohort.onDisposeObservable.addOnce(() => material?.dispose(false, false));
      }
    }
    if (bed.cycles !== generation || moths.length !== bed.pollinators) {
      generation = bed.cycles;
      moths.forEach((m) => m.body.dispose());
      moths = Array.from({ length: bed.pollinators }, (_, i) => moth(root, id, i, bed));
    }
    if (cohort) cohort.scaling.y = 0.42 + 0.58 * clamp(bed.fruit / 12);
    moths.forEach((m) => m.fly(clock, bed));
  }
  update(true);
  const observer = scene.onBeforeRenderObservable.add(() => update());
  root.onDisposeObservable.addOnce(() => scene.onBeforeRenderObservable.remove(observer));
}
