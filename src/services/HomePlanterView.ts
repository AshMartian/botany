import {
  AbstractMesh,
  InstancedMesh,
  Mesh,
  TransformNode,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import { kindOf, type FlowerPlot } from '@/models/biology/FlowerGenes';
import type { PlanterSpan } from '@/models/biology/HomePlanters';
import { buildSpecimen, specimenHeight } from '@/models/biology/Specimen';

type Plots = Record<string, FlowerPlot>;
type Slot = { span: PlanterSpan; source: AbstractMesh; distance: number };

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
    groups.push(foliage(source, spans));
    for (const span of spans) slots.set(span.id, { span, source, distance: 0 });
  }
  const plants = new Map<string, { node: TransformNode; key: string }>();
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
    for (const { source, span, distance } of shown) {
      const { genes, growth } = plots[span.id];
      const stage = Math.round(growth * 32);
      const low = distance > 6 ** 2;
      const key = genes.key + '/' + stage + '/' + low;
      const old = plants.get(span.id);
      if (old?.key === key) continue;
      old?.node.dispose();
      const node = buildSpecimen(source, genes, stage / 32, low);
      node.metadata = { planterId: span.id };
      node.position.set(span.x, span.y, span.z);
      node.rotation.y = span.yaw;
      // Grow into a mature envelope, including trees under low tray lights.
      // Scaling from current bounds would make a seedling as tall as a tree.
      const rise = Math.min(1, span.height / specimenHeight(genes));
      const width = Math.min(rise, span.radius / (kindOf(genes) === 'tree' ? 1.25 : 0.85));
      node.scaling.set(width, rise, width);
      plants.set(span.id, { node, key });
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
