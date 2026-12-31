import { gasPipe, gases } from '@/models/machines/PipeMedia';
import { utilityBatches } from './UtilityBatches';
import { utilityPath } from './UtilityPorts';
import { utilityMeshes } from './UtilityMesh';
import type { Circuit } from '@/models/machines/Irrigation';
import { conveyor } from './ConveyorMesh';
import { useMachineGlanceStore } from '@/stores/machineGlanceStore';
import { DOME } from '@/models/biology/Biosphere';
import { trimLivingPort } from '@/models/biology/Ports';
import { trimFactoryPort } from '@/models/building/FactoryPorts';
import { isModular } from '@/models/machines/FactoryEnergy';
import { machineSignals } from './MachineSignals';
import { Color3, Mesh, StandardMaterial, Vector3, type Scene } from '@babylonjs/core';
import { routeSignals } from './RouteSignals';
import { useProductionStore } from '@/stores/productionStore';
import { coatedMetal } from '@/models/scene/SurfaceMaterials';
import { linePath, linePoints, lineTools, type SiteLine } from '@/models/building/SitePlan';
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
export function siteLineMeshes(scene: Scene) {
  const signals = routeSignals(scene);
  const renderMachines = machineSignals(scene);
  const steel = coatedMetal(scene, 'conveyor-graphite', '#364450', 'utility');
  const metal = coatedMetal(scene, 'utility-coupler', '#aabec6', 'utility');
  const gasket = coatedMetal(scene, 'utility-gasket', '#253139', 'utility');
  const hose = coatedMetal(scene, 'utility-hose', '#287f90', 'utility');
  const materials = new Map<string, ReturnType<typeof coatedMetal>>();
  // The edge light is readable in the orange daylight as well as at night.
  const strips = new Map<string, StandardMaterial>();
  function strip(state: string) {
    let mat = strips.get(state);
    if (!mat) {
      mat = new StandardMaterial('belt-' + state, scene);
      mat.disableLighting = true;
      mat.emissiveColor = Color3.FromHexString(
        state === 'running'
          ? '#69ffd0'
          : state === 'blocked'
            ? '#ff9f30'
            : state === 'paused'
              ? '#bd99ff'
              : '#80c8f8'
      );
      strips.set(state, mat);
    }
    return mat;
  }
  const cache = new Map<string, Mesh[]>();
  const batch = utilityBatches(scene);
  return (
    sites: readonly ProductionSite[],
    lines: readonly SiteLine[],
    circuits: ReadonlyMap<string, Circuit>
  ) => {
    renderMachines(sites);
    if (!lines.length && !cache.size && !circuits.size) return;
    const live = new Set<string>(),
      active = new Set<string>();
    const { network } = useMachineGlanceStore();
    const data = useProductionStore().data;
    const all = new Map(sites.map((s) => [s.id, s]));
    const paid = new Set<string>();
    function installed(key: string, path: Vector3[], kind: SiteLine['kind'] | 'hose', id?: string) {
      live.add(key);
      let meshes = cache.get(key);
      if (!meshes) {
        meshes = kind === 'belt' ? conveyor(path, scene) : utilityMeshes(scene, path, kind);
        for (const m of meshes) {
          m.isPickable = false;
          if (id) m.metadata = { siteLineId: id };
        }
        meshes[1].material = kind === 'belt' ? steel : metal;
        if (meshes[2]) meshes[2].material = gasket;
        cache.set(key, meshes);
      }
      return meshes;
    }
    const expanded = (id: string) => !!data.units[id]?.expanded;
    function keyFor(id: string, kind: string, path: Vector3[]) {
      return JSON.stringify([
        id,
        kind,
        path.map((p) => [Math.round(p.x * 100), Math.round(p.y * 100), Math.round(p.z * 100)]),
      ]);
    }
    for (const line of lines) {
      if (line.kind === 'pipe' && !gasPipe(line) && !line.paused)
        paid.add(JSON.stringify([line.from, line.to].sort()));
      const a = all.get(line.from),
        b = all.get(line.to);
      if (!a || !b) continue;
      const points = (line.kind === 'belt' ? linePath : linePoints)(line, a.position, b.position);
      if (line.kind === 'belt' && a.blueprintId === DOME) trimLivingPort(points);
      if (line.kind === 'belt' && b.blueprintId === DOME) {
        trimLivingPort(points.reverse());
        points.reverse();
      }
      if (line.kind === 'belt' && isModular(a))
        trimFactoryPort(points, a, data.units[a.id]?.expanded);
      if (line.kind === 'belt' && isModular(b)) {
        trimFactoryPort(points.reverse(), b, data.units[b.id]?.expanded);
        points.reverse();
      }
      if (points.length < 2) continue;
      // Keep the mesh in sync with excavations and origin changes.
      const path =
        line.kind === 'belt'
          ? terrainPath(points, 0.29)
          : utilityPath(scene, line.kind, points, a, b, expanded, gasPipe(line) ? line.item : undefined);
      if (!path) continue;
      const meshes = installed(keyFor(line.id, line.kind, path), path, line.kind, line.id);
      const medium = gasPipe(line) ? line.item : line.kind;
      if (line.kind !== 'belt' && !materials.has(medium)) {
        const color = gasPipe(line) ? gases[line.item].color : lineTools[line.kind].color;
        const mat = coatedMetal(scene, 'site-' + medium, color, 'utility');
        mat.emissiveColor = Color3.FromHexString(color).scale(0.24);
        materials.set(medium, mat);
      }
      const signal = network.lines.get(line.id);
      const state = signal?.state ?? 'ready';
      if (signal?.speed) {
        active.add(line.id);
        signals.show(line, path, signal.speed);
      }
      if (line.kind === 'belt') meshes[0].material = strip(state);
      else {
        meshes[0].material = materials.get(medium) ?? metal;
        meshes[3].material = strip(state);
      }
    }
    // Automatic hoses share the same sockets but cannot be edited like paid runs.
    for (const [id, route] of circuits) {
      const a = all.get(id);
      if (!a) continue;
      for (const target of route.links) {
        const pair = JSON.stringify([id, target.id].sort());
        if (paid.has(pair)) continue;
        const b = all.get(target.id);
        if (!b) continue;
        const path = utilityPath(scene, 'hose', [a.position, b.position], a, b);
        if (!path) continue;
        const meshes = installed(keyFor(pair, 'hose', path), path, 'hose');
        meshes[0].material = hose;
        meshes[3].material = strip(network.water(id, b.id) ? 'running' : 'ready');
      }
    }
    signals.finish(active);
    for (const [key, meshes] of cache)
      if (!live.has(key)) {
        for (const m of meshes) m.dispose();
        cache.delete(key);
      }
    batch(cache.values());
  };
}
