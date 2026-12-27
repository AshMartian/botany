import { DOME } from '@/models/biology/Biosphere';
import { trimLivingPort } from '@/models/biology/Ports';
import { trimFactoryPort } from '@/models/building/FactoryPorts';
import { isModular } from '@/models/machines/FactoryEnergy';
import { machineSignals } from './MachineSignals';
import { Color3, Mesh, MeshBuilder, Vector3, type Scene } from '@babylonjs/core';
import { routeSignals } from './RouteSignals';
import { readRoute } from '@/models/machines/AutomationFlow';
import { useProductionStore } from '@/stores/productionStore';
import { waterSpans } from '@/models/machines/WaterSpans';
import { useMachineStore } from '@/stores/machineStore';
import { coatedMetal } from '@/models/scene/SurfaceMaterials';
import { linePoints, lineTools, type SiteLine } from '@/models/building/SitePlan';
import type { ProductionSite } from '@/models/machines/Production';
import type { Point2 } from '@/models/machines/Spatial';

function terrainPath(points: Point2[], height: number) {
  const path: Vector3[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i];
    const n = Math.max(1, Math.ceil(Math.hypot(a.x - b.x, a.z - b.z) * 1.5));
    for (let j = i === 1 ? 0 : 1; j <= n; j++) {
      const x = a.x + ((b.x - a.x) * j) / n,
        z = a.z + ((b.z - a.z) * j) / n;
      const ground = window.terrainManager?.sampleHeightAtEngine(x, z);
      if (!ground) return;
      path.push(new Vector3(x, ground.y + height, z));
    }
  }
  return path;
}
// Batch the tread plates and twin rails separately so running lights can
// change without rebuilding the belt or creating a mesh per metre at rest.
function conveyor(path: Vector3[], scene: Scene) {
  const plates: Mesh[] = [],
    rails: Mesh[] = [];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1],
      b = path[i],
      d = b.subtract(a);
    const yaw = Math.atan2(d.x, d.z),
      pitch = -Math.atan2(d.y, Math.hypot(d.x, d.z));
    const add = (side: number, width: number, height: number, depth: number, rise: number) => {
      const m = MeshBuilder.CreateBox('conveyor-part', { width, height, depth }, scene);
      m.rotation.set(pitch, yaw, 0);
      m.position
        .copyFrom(Vector3.Center(a, b))
        .addInPlaceFromFloats(side * Math.cos(yaw), rise, -side * Math.sin(yaw));
      return m;
    };
    plates.push(add(0, 0.82, 0.22, d.length() - 0.015, 0));
    for (const sign of [-1, 1]) rails.push(add(sign * 0.38, 0.07, 0.08, d.length() + 0.04, 0.13));
    for (const sign of [-1, 1]) {
      const mark = add(sign * 0.11, 0.26, 0.015, 0.045, 0.116);
      mark.rotation.y += sign * 0.5;
      rails.push(mark);
    }
  }
  const railMesh = Mesh.MergeMeshes(rails, true),
    plateMesh = Mesh.MergeMeshes(plates, true);
  if (!railMesh || !plateMesh) throw Error('Cannot create conveyor');
  return [railMesh, plateMesh];
}

export function siteLineMeshes(scene: Scene) {
  const signals = routeSignals(scene);
  const renderMachines = machineSignals(scene);
  const steel = coatedMetal(scene, 'conveyor-graphite', '#364450', 'utility');
  const idle = coatedMetal(scene, 'utility-paused', '#866957', 'utility');
  const stalled = coatedMetal(scene, 'utility-stalled', '#e87638', 'utility');
  stalled.emissiveColor = Color3.FromHexString('#ff7c38').scale(0.32);
  const materials = new Map<string, ReturnType<typeof coatedMetal>>();
  const cache = new Map<string, Mesh[]>();
  return (
    sites: readonly ProductionSite[],
    lines: readonly SiteLine[],
    wired: Set<string>,
    disabled: Record<string, boolean>
  ) => {
    renderMachines(sites);
    if (!lines.length && !cache.size) return;
    const live = new Set<string>(),
      active = new Set<string>();
    const machines = useMachineStore();
    const circuits = lines.some((l) => l.kind === 'pipe') ? machines.irrigation : new Map();
    const all = new Map(sites.map((s) => [s.id, s]));
    const context = {
      all,
      disabled,
      links: wired,
      data: useProductionStore().data,
      efficiency: machines.powerGridStats.efficiency,
      circuits,
      water: waterSpans(circuits),
    };
    for (const line of lines) {
      const a = all.get(line.from),
        b = all.get(line.to);
      if (!a || !b) continue;
      const points = linePoints(line, a.position, b.position);
      if (line.kind === 'belt' && a.blueprintId === DOME) trimLivingPort(points);
      if (line.kind === 'belt' && b.blueprintId === DOME) {
        trimLivingPort(points.reverse());
        points.reverse();
      }
      if (isModular(a)) trimFactoryPort(points, a, context.data.units[a.id]?.expanded);
      if (isModular(b)) {
        trimFactoryPort(points.reverse(), b, context.data.units[b.id]?.expanded);
        points.reverse();
      }
      if (points.length < 2) continue;
      // Keep the mesh in sync with excavations and origin changes.
      const path = terrainPath(
        points,
        line.kind === 'belt' ? 0.29 : line.kind === 'pipe' ? 0.15 : 0.09
      );
      if (!path) continue;
      const key = JSON.stringify([line.id, points, path.map((p) => Math.round(p.y * 100))]);
      live.add(key);
      let meshes = cache.get(key);
      if (!meshes) {
        meshes =
          line.kind === 'belt'
            ? conveyor(path, scene)
            : [
                MeshBuilder.CreateTube(
                  'site-' + line.kind,
                  { path, radius: line.kind === 'pipe' ? 0.12 : 0.065, tessellation: 8 },
                  scene
                ),
              ];
        for (const m of meshes) {
          m.isPickable = false;
          m.metadata = { siteLineId: line.id };
        }
        if (meshes[1]) meshes[1].material = steel;
        cache.set(key, meshes);
      }
      if (!materials.has(line.kind)) {
        const color = lineTools[line.kind].color;
        const mat = coatedMetal(scene, 'site-' + line.kind, color, 'utility');
        mat.emissiveColor = Color3.FromHexString(color).scale(0.24);
        materials.set(line.kind, mat);
      }
      const state = readRoute(line, context).state,
        on = state === 'running';
      if (on) {
        active.add(line.id);
        const speed =
          line.kind === 'belt'
            ? (isModular(a) || isModular(b) ? 1 : context.efficiency) / (line.fast ? 2 : 4)
            : line.kind === 'wire'
              ? 0.48
              : Math.sign(context.water(line.from, line.to)) * 0.32;
        signals.show(line, path, speed);
      }
      meshes[0].material = on
        ? (materials.get(line.kind) ?? idle)
        : state === 'blocked'
          ? stalled
          : idle;
    }
    signals.finish(active);
    for (const [key, meshes] of cache)
      if (!live.has(key)) {
        for (const m of meshes) m.dispose();
        cache.delete(key);
      }
  };
}
