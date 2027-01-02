import WorldManager from '@/models/terrain/WorldManager';
import { conveyorCargo, conveyorSites, networkSpan } from '@/models/machines/ConveyorNetwork';
import { gasPipe, gases } from '@/models/machines/PipeMedia';
import { utilityBatches } from './UtilityBatches';
import { utilityPath } from './UtilityPorts';
import { utilityMeshes } from './UtilityMesh';
import type { Circuit } from '@/models/machines/Irrigation';
import { conveyor } from './ConveyorMesh';
import { useMachineGlanceStore } from '@/stores/machineGlanceStore';
import { conveyorLayouts, type ConveyorFoot } from '@/models/building/ConveyorGeometry';
import { machineSignals } from './MachineSignals';
import { Color3, Mesh, MeshBuilder, StandardMaterial, Vector3, type Scene } from '@babylonjs/core';
import { routeSignals } from './RouteSignals';
import { useProductionStore } from '@/stores/productionStore';
import { coatedMetal } from '@/models/scene/SurfaceMaterials';
import { linePoints, lineTools, type SiteLine } from '@/models/building/SitePlan';
import type { ProductionSite } from '@/models/machines/Production';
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
    const origin = WorldManager.getSpatialOrigin();
    const nodes = conveyorSites(data, origin);
    const all = new Map([...sites, ...nodes].map((s) => [s.id, s]));
    for (const { id, position } of nodes) {
      const key = JSON.stringify(['junction', id, position]);
      live.add(key);
      if (cache.has(key)) continue;
      const meshes = [0.3, 0.024].map((height, i) => {
        const disc = MeshBuilder.CreateCylinder(
          'conveyor-fitting',
          { height, diameter: i ? 0.68 : 0.896, tessellation: 20 },
          scene
        );
        disc.position.set(position.x, position.y + (i ? 0.122 : -0.04), position.z);
        disc.material = i ? strip('ready') : steel;
        disc.metadata = { conveyorJunctionId: id };
        disc.isPickable = false;
        return disc;
      });
      cache.set(key, meshes);
    }
    const paid = new Set<string>();
    function installed(
      key: string,
      path: Vector3[],
      kind: SiteLine['kind'] | 'hose',
      id?: string,
      feet?: ConveyorFoot[]
    ) {
      live.add(key);
      let meshes = cache.get(key);
      if (!meshes) {
        meshes = kind === 'belt' ? conveyor(path, scene, feet) : utilityMeshes(scene, path, kind);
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
    const expanded = (id: string) => data.units[id]?.expanded ?? false;
    function keyFor(id: string, kind: string, path: Vector3[]) {
      return JSON.stringify([
        id,
        kind,
        path.map((p) => [Math.round(p.x * 100), Math.round(p.y * 100), Math.round(p.z * 100)]),
      ]);
    }
    const decks = conveyorLayouts([...all.values()], lines, {
      origin,
      expanded,
      ground: (x, z) => window.terrainManager?.sampleHeightAtEngine(x, z)?.y,
    });
    for (const line of lines) {
      if (line.kind === 'pipe' && !gasPipe(line) && !line.paused)
        paid.add(JSON.stringify([line.from, line.to].sort()));
      const a = all.get(line.from),
        b = all.get(line.to);
      if (!a || !b) continue;
      const deck = decks.get(line.id);
      const path = deck
        ? deck.path.map((p) => new Vector3(p.x, p.y, p.z))
        : line.kind !== 'belt'
          ? utilityPath(
              scene,
              line.kind,
              linePoints(line, a.position, b.position, (x,z) => window.terrainManager?.sampleHeightAtEngine(x,z)?.y),
              a,
              b,
              expanded,
              gasPipe(line) ? line.item : undefined
            )
          : undefined;
      if (!path || path.length < 2) continue;
      // Include grounded feet: a lower belt can move without moving this deck.
      const key = keyFor(line.id, line.kind, path) + (deck?.feet ? JSON.stringify(deck.feet) : '');
      const meshes = installed(key, path, line.kind, line.id, deck?.feet);
      const medium = gasPipe(line) ? line.item : line.kind;
      if (line.kind !== 'belt' && !materials.has(medium)) {
        const color = gasPipe(line) ? gases[line.item].color : lineTools[line.kind].color;
        const mat = coatedMetal(scene, 'site-' + medium, color, 'utility');
        mat.emissiveColor = Color3.FromHexString(color).scale(0.24);
        materials.set(medium, mat);
      }
      const signal = network.lines.get(line.id);
      const state = signal?.state ?? 'ready';
      const cargo = conveyorCargo(data, line.id);
      if (cargo) {
        active.add(line.id);
        signals.show({ ...line, item: cargo.item }, path, signal?.speed ?? 0, cargo.progress);
      } else if (signal?.speed && !networkSpan(data, line)) {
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
