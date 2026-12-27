import { Color3, Mesh, TransformNode, Vector3 } from '@babylonjs/core';
import { toRaw } from 'vue';
import alea from 'alea';
import { DOME, MAT, GLASSHOUSE, type Habitat } from '@/models/biology/Biosphere';
import { models, buildForest, floweringCohort, portal } from '@/models/biology/FungalGeometry';
import { Layer } from '@/models/biology/OrganicLayer';
import { trimLivingPort } from '@/models/biology/Ports';
import { linePoints } from '@/models/building/SitePlan';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { lanes } from './DistrictRoutes';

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
      h - y + 0.035,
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
        if (fork.length > 1) l.vein(fork, [0.043, 0.035, 0.028, 0.02, 0.009], '#9ec594', 3);
      }
    }
    if (path.length > 1)
      l.vein(
        path,
        path.map((_, k) => 0.104 - (0.085 * k) / path.length),
        i % 3 ? '#ffe3a5' : '#5ce4b6',
        4
      );
  }
  if (!l.count) return;
  const mesh = l.finish(root, root.name + '_hyphae', 'glow');
  mesh.isPickable = false;
  const material = mesh.material;
  mesh.onDisposeObservable.addOnce(() => material?.dispose(false, false));
  return mesh;
}

function moth(root: TransformNode, id: string, i: number, h: Habitat) {
  const rand = alea(id + '/moth/' + i + '/' + h.cycles);
  const body = new TransformNode(root.name + '_moth_' + i, root.getScene());
  body.parent = root;
  const pigment = Color3.FromHSV((h.pollinatorHue + rand() * 42) % 360, 0.73, 1).toHexString();
  const span = 0.22 + rand() * 0.22,
    tail = 0.12 + rand() * 0.25;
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
    return layer.finish(body, body.name + sign, 'glow');
  });
  decorate(body);
  const t0 = rand() * 10,
    speed = 0.38 + rand() * 0.39,
    orbit = 1.8 + rand() * 2.4;
  return {
    body,
    fly(t: number) {
      const a = t * speed + t0;
      body.position.set(
        orbit * Math.cos(a),
        1.74 + 0.43 * Math.sin(a * 3) + 0.18 * Math.cos(4 * t + t0),
        orbit * Math.sin(a) * 0.83
      );
      body.rotation.y = -a;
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
  let forest = model?.forest;
  let threads: Mesh | undefined,
    stamp = '',
    refresh = 0,
    clock = 0,
    door = 0;
  let progress = 0,
    foliage = 0,
    ports = '',
    nextScan = 0,
    generation = -1;
  let moths: ReturnType<typeof moth>[] = [];
  let cohort: Mesh | undefined;
  let pores: TransformNode[] = [];
  let doorCheck = 0,
    open = false;
  // Keep the original indices for when a belt is disconnected or rerouted.
  const shell = model?.bell.getChildMeshes(true).flatMap((mesh) => {
    if (!(mesh instanceof Mesh) || !mesh.name.startsWith(model.bell.name + '_')) return [];
    const indices = mesh.getIndices()?.slice(),
      vertices = mesh.getVerticesData('position');
    return indices && vertices ? [{ mesh, indices, vertices }] : [];
  });
  function syncPores() {
    if (!model || !shell) return;
    const yaw = root.rotationQuaternion?.toEulerAngles().y ?? 0;
    const angles: [number, number][] = [];
    for (const link of lanes.get(scene) ?? []) {
      if (link.a.id === id || link.b.id === id)
        angles.push([link.yaw + (link.b.id === id ? Math.PI : 0) - yaw, 5.4]);
    }
    for (const line of toRaw(production.data).lines ?? []) {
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
    const key = JSON.stringify(angles);
    if (ports === key || (!ports && !angles.length)) return;
    ports = key;
    pores.forEach((p) => p.dispose());
    pores = angles.map(([a, h]) => {
      const node = portal(model.bell, a, h);
      if (h) node.scaling.set(1, 0.89, 1.14);
      decorate(node);
      return node;
    });
    for (const { mesh, indices, vertices } of shell) {
      if (!angles.length) {
        mesh.setIndices(indices);
        continue;
      }
      const filtered: number[] = [];
      for (let i = 0; i < indices.length; i += 3) {
        // Cut the membrane, gills and veins along the same passage.
        const at = indices[i] * 3,
          next = indices[i + 1] * 3,
          last = indices[i + 2] * 3;
        const y = (vertices[at + 1] + vertices[next + 1] + vertices[last + 1]) / 3;
        const a = Math.atan2(
          vertices[at] + vertices[next] + vertices[last],
          vertices[at + 2] + vertices[next + 2] + vertices[last + 2]
        );
        if (
          angles.some(([angle, h]) => Math.cos(a - angle) > 0.98 && y >= h - 0.25 && y < h + 2.95)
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
    const near = !!eye && Vector3.DistanceSquared(eye, root.position) < 110 ** 2;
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
    progress += ((bed?.growth ?? 0) - progress) * lerp;
    foliage += ((bed?.forest ?? 0) - foliage) * lerp;
    if (model) {
      const inflation = 0.12 + 0.88 * Math.sqrt(progress);
      model.bell.scaling.set(
        inflation,
        (0.09 + 0.91 * progress) * (1 + 0.006 * Math.sin(clock * 1.8)),
        inflation
      );
      model.brood.forEach((bud, i) => {
        const size = 0.29 * clamp((progress - 0.64 - i * 0.14) / 0.22);
        bud.setEnabled(size > 0.005);
        bud.scaling.setAll(Math.max(0.001, size));
      });
      model.pods.forEach((pod, i) => {
        const ripe = (bed?.pods ?? 0) > i;
        const filling = i === (bed?.pods ?? 0) && progress > 0.65;
        const size = ripe
          ? 1
          : progress < 0.999
            ? clamp((progress - 0.65) * 2.8)
            : clamp((bed?.fruit ?? 0) / (bed?.pollinators ? 45 : 60)) * 0.72;
        pod.setEnabled(ripe || (filling && size > 0.04));
        pod.scaling.setAll(Math.max(0.001, size) * (1 + 0.055 * Math.sin(clock * 3 + i)));
      });
      if (near && clock >= nextScan) {
        nextScan = clock + 0.45;
        syncPores();
      }
      if (near) {
        if (clock >= doorCheck) {
          doorCheck = clock + 0.15;
          const entry = Vector3.TransformCoordinates(
            new Vector3(0, 1, 7.8),
            model.bell.computeWorldMatrix(true)
          );
          const close = (p?: Vector3) => p && Vector3.DistanceSquared(p, entry) < 4.5 ** 2;
          open =
            close(eye) ||
            close(scene.getMeshByName('playerFoot_' + player.selfPlayerId)?.position) ||
            scene.transformNodes.some(
              (n) => n.metadata?.resident && n.isEnabled() && close(n.position)
            );
        }
        door += ((open ? 1 : 0) - door) * clamp(dt * 7);
        model.folds.forEach((m, i) => {
          m.position.x = (i ? 1 : -1) * 1.65 * door;
          m.scaling.x = 1 - 0.91 * door;
          m.setEnabled(door < 0.985);
        });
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
    if (!bed || !near) return;
    if (bed.cycles !== generation || moths.length !== bed.pollinators) {
      generation = bed.cycles;
      if (forest && bed.cycles) {
        cohort?.dispose();
        cohort = floweringCohort(forest.flowers, bed);
        cohort.isPickable = false;
        const material = cohort.material;
        cohort.onDisposeObservable.addOnce(() => material?.dispose(false, false));
      }
      moths.forEach((m) => m.body.dispose());
      moths = Array.from({ length: bed.pollinators }, (_, i) => moth(root, id, i, bed));
    }
    if (cohort) cohort.scaling.y = 0.42 + 0.58 * clamp(bed.fruit / 12);
    moths.forEach((m) => m.fly(clock));
  }
  update(true);
  const observer = scene.onBeforeRenderObservable.add(() => update());
  root.onDisposeObservable.addOnce(() => scene.onBeforeRenderObservable.remove(observer));
}
