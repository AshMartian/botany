import {
  AbstractMesh,
  InstancedMesh,
  Mesh,
  TransformNode,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import type { FlowerPlot } from '@/models/biology/FlowerGenes';
import { crown, growingRoom, type Obstacle } from '@/models/biology/PlantSpace';
import { indoorHeight, type PlanterSpan } from '@/models/biology/HomePlanters';
import { buildSpecimen, specimenHeight } from '@/models/biology/Specimen';
import { applyCondition, fruitStage } from '@/models/biology/PlantCondition';

type Plots = Record<string, FlowerPlot>;
type Slot = {
  span: PlanterSpan;
  source: AbstractMesh;
  distance: number;
  samples: Array<() => Obstacle[]>;
  shade?: Obstacle[];
};

// Stock plants can share one mesh with furniture or span two colours. Use
// the original index ranges to sample nearby leaves just once per fixture.
// Distances are in the pot's local frame, so a rotating room needs no rescan.
function sampleFixture(source: AbstractMesh) {
  const original = source.getIndices();
  const points = source.getVerticesData('position');
  return (span: PlanterSpan) => {
    if (!original || !points) return [];
    const bins = new Map<number, Obstacle>();
    const c = Math.cos(span.yaw),
      s = Math.sin(span.yaw);
    const r = span.radius + 0.028;
    for (let i = 0; i < original.length; i++) {
      if (i >= span.first && i < span.end) continue;
      const j = original[i] * 3;
      const dy = points[j + 1] - span.y;
      if (dy < 0.018 || dy > span.height) continue;
      const dx = points[j] - span.x,
        dz = points[j + 2] - span.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > r * r || d2 < 0.0001) continue;
      const bin = Math.round((Math.atan2(dx, dz) * 8) / Math.PI);
      const prev = bins.get(bin);
      if (!prev || prev.x ** 2 + prev.z ** 2 > d2)
        bins.set(bin, {
          x: c * dx - s * dz,
          z: s * dx + c * dz,
          radius: 0.008,
          top: Math.max(dy, prev?.top ?? 0),
        });
      else prev.top = Math.max(dy, prev.top ?? 0);
    }
    return [...bins.values()];
  };
}

// Never change the template shared by every glazed home or hydroponics unit.
// A private index mask removes only the transplanted cups, retaining the
// building's batched leaves and its original number of foliage draws.
function foliage(source: AbstractMesh, ranges: PlanterSpan[]) {
  const model = source instanceof InstancedMesh ? source.sourceMesh : source;
  if (!(model instanceof Mesh)) throw Error('Missing planter batch.');
  const original = model.getIndices();
  const visible = source.isVisible;
  let mask = '',
    local: Mesh | undefined;
  return (active: Set<string>) => {
    const omit = ranges.filter((r) => active.has(r.id));
    const key = omit.map((r) => r.id).join('/');
    if (key === mask || source.isDisposed() || !original) return;
    mask = key;
    if (!omit.length) {
      if (local === source) local.setIndices(original);
      else local?.dispose();
      local = undefined;
      source.isVisible = visible;
      return;
    }
    if (!local) {
      if (source === model) local = model;
      else {
        // Templates are small. Only copy on the first local transplant.
        local = new Mesh(source.name + '_remaining', source.getScene());
        VertexData.ExtractFromMesh(model, true, true).applyToMesh(local);
        local.parent = source;
        local.material = source.material;
        local.metadata = { decorative: true };
        local.isPickable = local.checkCollisions = false;
        local.receiveShadows = true;
        source.isVisible = false;
      }
    }
    // The span list follows the builder's append order.
    const kept: number[] = [];
    let i = 0;
    for (const r of omit) {
      while (i < r.first) kept.push(original[i++]);
      i = r.end;
    }
    while (i < original.length) kept.push(original[i++]);
    local.isVisible = kept.length > 0;
    if (kept.length) local.setIndices(kept);
  };
}

function fixtures(root: TransformNode) {
  const slots = new Map<string, Slot>();
  const groups: ReturnType<typeof foliage>[] = [];
  for (const source of root.getChildMeshes()) {
    const spans: PlanterSpan[] | undefined = source.metadata?.planters;
    if (!spans?.length) continue;
    if (spans.some((s) => s.end > s.first)) groups.push(foliage(source, spans));
    const sample = sampleFixture(source);
    for (const span of spans) {
      const slot: Slot = slots.get(span.id) ?? { span, source, distance: 0, samples: [] };
      slot.samples.push(() => sample(span));
      slots.set(span.id, slot);
    }
  }
  const plants = new Map<string, { node: TransformNode; key: string; height: number }>();
  const spot = new Vector3();
  const update = (eye: Vector3, plots: Plots) => {
    const nearby: Slot[] = [];
    for (const slot of slots.values()) {
      const { source, span } = slot;
      if (!plots[span.id] || !source.isEnabled()) continue;
      Vector3.TransformCoordinatesFromFloatsToRef(
        span.x,
        span.y,
        span.z,
        source.computeWorldMatrix(),
        spot
      );
      slot.distance = Vector3.DistanceSquared(spot, eye);
      // The extra metre on exit prevents rebuilding at the distance boundary.
      if (slot.distance <= (plants.has(span.id) ? 15 ** 2 : 14 ** 2)) nearby.push(slot);
    }
    // Keep a dense multi-storey custom tower within an interior budget.
    const shown = nearby.sort((a, b) => a.distance - b.distance).slice(0, 8);
    const active = new Set(shown.map(({ span }) => span.id));
    for (const group of groups) group(active);
    for (const [id, plant] of plants)
      if (!active.has(id)) {
        plant.node.dispose();
        plants.delete(id);
      }
    for (const slot of shown) {
      const { source, span, distance } = slot;
      const plot = plots[span.id];
      const { genes, growth } = plot;
      const fruit = fruitStage(plot);
      const stage = Math.round(growth * 32);
      const low = distance > 6 ** 2;
      const key = genes.key + '/' + stage + '/' + low + '/' + fruit;
      const old = plants.get(span.id);
      if (old?.key === key) {
        applyCondition(old.node, plot, old.height);
        continue;
      }
      old?.node.dispose();
      const plant = crown({ x: 0, z: 0 }, genes);
      const rise = Math.min(span.height, indoorHeight(genes)) / specimenHeight(genes);
      const width = Math.min(rise, span.radius / plant.radius);
      slot.shade ??= slot.samples.flatMap((sample) => sample());
      const barriers = slot.shade.map((p) => ({
        x: p.x / width,
        z: p.z / width,
        radius: p.radius / width,
        top: (p.top ?? 0) / rise,
      }));
      const room = growingRoom(plant, [], barriers);
      const node = buildSpecimen(source, genes, stage / 32, low, room, undefined, fruit);
      node.metadata = { planterId: span.id };
      node.position.set(span.x, span.y, span.z);
      node.rotation.y = span.yaw;
      // The tallest graft may overshoot its estimated height. Use the actual
      // top as a final hard stop under lamps, including on older saved plants.
      const top = node.getChildMeshes()[0].getBoundingInfo().boundingBox.maximum.y;
      node.scaling.set(width, Math.min(rise, span.height / Math.max(0.001, top)), width);
      const height = node.scaling.y;
      applyCondition(node, plot, height);
      plants.set(span.id, { node, key, height });
    }
  };
  return {
    source: slots.values().next().value?.source,
    update,
    clear() {
      for (const plant of plants.values()) plant.node.dispose();
      const none = new Set<string>();
      for (const group of groups) group(none);
    },
  };
}

// HabitatLOD destroys its interior whenever the opaque exterior replaces it.
// Parenting to the actual fixture handles unloading and bay rotation together.
export function mountHomePlanters(root: TransformNode, read: () => Plots | undefined) {
  const scene = root.getScene();
  let room: ReturnType<typeof fixtures> | undefined;
  let elapsed = 1;
  const observer = scene.onBeforeRenderObservable.add(() => {
    if (room?.source?.isDisposed()) {
      room = undefined;
      elapsed = 1;
    }
    const plots = read();
    const camera = scene.activeCamera;
    if (!plots || !camera || !root.isEnabled()) {
      room?.clear();
      room = undefined;
      elapsed = 1;
      return;
    }
    elapsed += scene.getEngine().getDeltaTime() / 1000;
    if (elapsed < 0.18) return;
    elapsed = 0;
    const eye = camera.parent ? camera.globalPosition : camera.position;
    if (Vector3.DistanceSquared(root.position, eye) > 43 ** 2) {
      room?.clear();
      room = undefined;
      return;
    }
    room ??= fixtures(root);
    if (!room.source) {
      room = undefined;
      return;
    }
    room.update(eye, plots);
  });
  root.onDisposeObservable.addOnce(() => scene.onBeforeRenderObservable.remove(observer));
}
