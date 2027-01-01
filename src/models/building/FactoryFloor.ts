import { type AbstractMesh, Scene, TransformNode, Vector3 } from '@babylonjs/core';
import type { ProductionUnit } from '@/models/machines/Production';
import { BELT_SECONDS, type FactoryBay, type FactoryBelt } from '@/models/machines/FactoryBays';
import { beltKey } from '@/models/machines/FactoryEnergy';
import { arrangeFactory, mountFactoryParts } from './Arcology';
import { updateFactoryMotion } from './FactoryMotion';
import { buildFreight, createFreight } from './FactoryFreight';
import { beltPath, floorExtension, type FactoryExpansion, type FloorPoint } from './FactoryLayout';
import { hasCutaway, trackEquipment } from './FactoryVisibility';

interface Travel {
  mesh: AbstractMesh;
  inlet?: AbstractMesh;
  points: FloorPoint[];
  length: number;
  position: number;
  speed: number;
}
interface Motor {
  cell: TransformNode;
  kind: FactoryBay['kind'];
  progress: number;
  running: boolean;
}
const floors = new WeakMap<Scene, Set<FactoryFloor>>();
function register(scene: Scene) {
  const list = new Set<FactoryFloor>();
  floors.set(scene, list);
  scene.onBeforeRenderObservable.add(() => {
    const camera = scene.activeCamera;
    if (!camera) return;
    const eye = camera.parent ? camera.globalPosition : camera.position;
    const delta = Math.min(0.2, scene.getEngine().getDeltaTime() / 1000);
    for (const floor of list) {
      if (
        !floor.active ||
        (Vector3.DistanceSquared(eye, floor.root.position) >
          (18 + floorExtension(floor.root.metadata?.expanded)) ** 2 &&
          !hasCutaway(floor.root)) ||
        !floor.root.isEnabled()
      )
        continue;
      floor.animate(delta);
    }
  });
  return list;
}

/** The authoritative tick controls both ends of travel. Interpolate no more
 * than one tick beyond the latest receipt and never produce a second load. */
export function positionFreight(run: Travel, progress: number) {
  // Leave space at the end of a blocked spur for its unspent inlet tote.
  const end = run.inlet?.isEnabled() ? Math.max(0, run.length - 0.54) : run.length;
  let remaining = Math.min(end, run.length * Math.max(0, progress));
  for (let i = 1; i < run.points.length; i++) {
    const a = run.points[i - 1],
      b = run.points[i];
    const dx = b.x - a.x,
      dz = b.z - a.z;
    const length = Math.abs(dx) + Math.abs(dz);
    if (remaining <= length || i === run.points.length - 1) {
      const t = length ? remaining / length : 0;
      run.mesh.position.set(a.x + dx * t, 1.15, a.z + dz * t);
      run.mesh.rotation.y = Math.atan2(dx, dz);
      return;
    }
    remaining -= length;
  }
}

export class FactoryFloor {
  private shape = '';
  private frame?: TransformNode;
  private motors: Motor[] = [];
  private runs: Travel[] = [];
  private rack?: TransformNode;
  private items = '';
  private elapsed = 0;
  active = false;

  constructor(readonly root: TransformNode) {
    const scene = root.getScene();
    const list = floors.get(scene) ?? register(scene);
    list.add(this);
    root.onDisposeObservable.addOnce(() => list.delete(this));
  }
  private rebuild(bays: (FactoryBay | null)[], belts: FactoryBelt[], expanded: FactoryExpansion) {
    const installed = arrangeFactory(this.root, bays, expanded);
    this.motors = [];
    installed?.forEach((cell) => {
      this.motors.push({ cell, kind: cell.metadata.kind, progress: 0, running: false });
    });
    this.frame?.dispose(false, false);
    this.frame = undefined;
    this.rack = undefined;
    this.items = '';
    this.runs = [];
    if (!belts.length) return;
    const frame = new TransformNode(this.root.name + '_internal', this.root.getScene());
    frame.parent = this.root;
    frame.metadata = { ...this.root.metadata, internalConveyor: true };
    this.frame = frame;
    const paths = belts.map((b) => beltPath(b.from, b.to, bays));
    const parts = buildFreight(frame, paths);
    mountFactoryParts(frame, parts);
    const inlets = new Map<string, AbstractMesh>();
    this.runs = paths.map((points, i) => {
      const mesh = createFreight(frame, belts[i].item);
      mesh.metadata = {
        ...this.root.metadata,
        internalLoad: beltKey(belts[i]),
        item: belts[i].item,
      };
      let length = 0;
      for (let n = 1; n < points.length; n++)
        length += Math.abs(points[n].x - points[n - 1].x) + Math.abs(points[n].z - points[n - 1].z);
      const run: Travel = { mesh, points, length, position: -1, speed: 0 };
      if (belts[i].to !== -1) {
        const key = belts[i].to + ':' + belts[i].item;
        const existing = inlets.get(key);
        if (existing) {
          run.inlet = existing;
          return run;
        }
        const inlet = createFreight(frame, belts[i].item);
        inlets.set(key, inlet);
        inlet.metadata = { ...this.root.metadata, inlet: beltKey(belts[i]), item: belts[i].item };
        positionFreight({ ...run, mesh: inlet }, 1);
        run.inlet = inlet;
        trackEquipment(this.root, frame, [inlet]);
      }
      return run;
    });
    trackEquipment(this.root, frame, [...parts, ...this.runs.map((r) => r.mesh)]);
  }

  private showStock(stock: Record<string, number>) {
    if (!this.frame) return;
    const top = Object.keys(stock)
      .filter((k) => stock[k] > 0)
      .sort((a, b) => stock[b] - stock[a] || a.localeCompare(b))
      .slice(0, 3);
    const key = top.join(',');
    if (key === this.items) return;
    this.items = key;
    this.rack?.dispose(false, false);
    this.rack = undefined;
    if (!top.length) return;
    const rack = new TransformNode(this.root.name + '_stock', this.root.getScene());
    rack.parent = this.frame;
    this.rack = rack;
    const parts = top.map((id, i) => {
      const mesh = createFreight(rack, id);
      mesh.position.set((i - 1) * 0.605, 1.85, -4.07);
      mesh.metadata = { ...this.root.metadata, stockItem: id };
      return mesh;
    });
    trackEquipment(this.root, rack, parts);
  }
  private tick = '';
  sync(unit?: ProductionUnit) {
    const bays = unit?.bays ?? [],
      belts = unit?.belts ?? [];
    const shape = JSON.stringify([
      unit?.expanded,
      bays.map((b) => b && [b.kind, b.pose]),
      belts.map(beltKey),
    ]);
    if (shape !== this.shape) {
      this.rebuild(bays, belts, unit?.expanded ?? false);
      this.shape = shape;
      this.tick = '';
    }
    this.showStock(unit?.stock ?? {});
    const tick = JSON.stringify([
      bays.map((b) => b && [b.progress, b.status, b.off, b.received]),
      belts.map((b) => [b.off, b.cargo]),
      unit?.meter?.runningBelts,
    ]);
    if (tick === this.tick) return;
    this.tick = tick;
    this.active = false;
    this.elapsed = 0;
    for (const motor of this.motors) {
      const bay = bays[motor.cell.metadata.factoryBay];
      motor.progress = bay?.progress ?? 0;
      motor.running = !!bay && !bay.off && bay.status === 'Processing';
      this.active ||= motor.running;
      updateFactoryMotion(motor.cell, motor.kind, (motor.progress % 4) / 4);
    }
    for (let i = 0; i < this.runs.length; i++) {
      const run = this.runs[i],
        b = belts[i];
      if (run.inlet) {
        const waiting = bays[b.to]?.received?.[b.item] ?? 0;
        run.inlet.metadata.quantity = waiting;
        run.inlet.setEnabled(waiting > 0);
      }
      run.position = b.cargo?.progress ?? -1;
      run.mesh.setEnabled(!!b.cargo);
      run.mesh.metadata.quantity = b.cargo?.quantity ?? 0;
      run.speed =
        b.cargo && !b.off && run.position < 1 && unit?.meter?.runningBelts.includes(beltKey(b))
          ? 1 / BELT_SECONDS
          : 0;
      if (b.cargo) positionFreight(run, run.position);
      this.active ||= run.speed > 0;
    }
  }
  animate(delta: number) {
    if (this.elapsed >= 1) return;
    this.elapsed = Math.min(1, this.elapsed + delta);
    for (const motor of this.motors)
      if (motor.running)
        updateFactoryMotion(motor.cell, motor.kind, ((motor.progress + this.elapsed) % 4) / 4);
    for (const run of this.runs)
      if (run.speed) positionFreight(run, run.position + this.elapsed * run.speed);
  }
}
