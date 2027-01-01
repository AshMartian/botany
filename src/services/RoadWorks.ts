import { conveyorSites } from '@/models/machines/ConveyorNetwork';
import type { Mesh, Scene } from '@babylonjs/core';
import { toRaw } from 'vue';
import { v4 as generateUUID } from 'uuid';
import WorldManager from '@/models/terrain/WorldManager';
import type { IBuildObject } from '@/models/building/BuildObject';
import { edgeEnds, type RoadDraft } from '@/models/building/RoadLayout';
import {
  mapRoads,
  roadPoint,
  roadLength,
  roadJunctions,
  type RoadNetwork,
} from '@/models/building/RoadNetwork';
import type { ProductionState } from '@/models/machines/Production';
import { roadSurface } from '@/models/machines/RoadDriving';
import type { WorldPoint } from '@/models/machines/Spatial';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import { payConstruction, useProductionStore } from '@/stores/productionStore';
import { obstacles } from './DistrictObstacles';
import { lanes, overlaps, volume } from './DistrictRoutes';
import { envelopes } from './DistrictSupports';
import { quoteRoad, refitRoads, roadBarriers } from './RoadSurvey';
import { renderRoads } from './RoadRenderer';
import { sceneGroundNavigation } from './RoverService';

export function localRoads(network?: RoadNetwork) {
  if (!network) return { nodes: [], edges: [] };
  const origin = WorldManager.getGlobalPlayerPosition();
  return mapRoads(toRaw(network), (p) => ({ x: p.x - origin.x, z: p.z - origin.z }));
}

const natural = (x: number, z: number) => window.terrainManager?.sampleHeightAtEngine(x, z)?.y;
function roadGround(state: ProductionState) {
  if (!state.excavation?.patches || !Object.keys(state.excavation.patches).length) return natural;
  const { ground, engineOrigin } = sceneGroundNavigation(window.scene, false);
  const cache = new Map<string, number | undefined>();
  return (x: number, z: number) => {
    const key = x + ',' + z;
    if (!cache.has(key))
      cache.set(key, ground.sample({ x: x + engineOrigin.x, z: z + engineOrigin.z }) ?? undefined);
    return cache.get(key);
  };
}

function obstructions(state: ProductionState, sites: PlacedBuildingData[]) {
  // Flat power cables can run beneath paving. Pipework and conveyor cargo
  // need their own headroom. Existing district piers can be moved on refit.
  const lines = state.lines?.filter((l) => l.kind !== 'wire');
  const barriers = obstacles(
    [...sites, ...conveyorSites(state, WorldManager.getSpatialOrigin())],
    lines,
    natural,
    (id) => state.units[id]?.expanded ?? false
  );
  for (const route of lanes.get(toRaw(window.scene)) ?? []) {
    if (route.levelA === -1) continue;
    barriers.push(...envelopes(route, false));
    if (route.road.length) barriers.push(...envelopes(route, true));
  }

  // Preserve mineable deposits. Loose pickups and decorative scatter are
  // handled by their own placement/rendering systems.
  for (const mesh of window.scene.meshes) {
    if (
      !mesh.metadata?.isResource ||
      mesh.metadata.isLoose ||
      !mesh.isEnabled() ||
      !mesh.isVisible ||
      !mesh.getTotalVertices()
    )
      continue;
    const bounds = mesh.getBoundingInfo().boundingBox;
    const { x, z } = bounds.centerWorld;

    barriers.push({
      id: 'resource:' + mesh.id,
      x,
      z,
      yaw: 0,
      halfX: bounds.extendSizeWorld.x,
      halfZ: bounds.extendSizeWorld.z,
      bottom: bounds.minimumWorld.y,
      top: bounds.maximumWorld.y,
    });
  }
  return barriers;
}
export function roadEstimate(state: ProductionState, draft: RoadDraft | string) {
  const ground = roadGround(state);
  const sites = toRaw(useBuildingStore().placedBuildings);
  const barriers = obstructions(state, sites);
  return quoteRoad(localRoads(state.roads), draft, ground, barriers);
}

export function checkRoadTraffic(
  before: RoadNetwork | undefined,
  after: RoadNetwork,
  vehicles: WorldPoint[]
) {
  const prior = before && roadJunctions(before),
    nextJunctions = roadJunctions(after);
  const circles = [...nextJunctions.values(), ...(prior?.values() ?? [])].filter(
    ({ site, island }) =>
      island && prior?.get(site.id)?.island !== nextJunctions.get(site.id)?.island
  );
  for (const p of vehicles) {
    for (const [x, z] of [
      [0, 0],
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const q = { x: p.x + x, z: p.z + z };
      const y = roadSurface(before, q, p.y);
      const next = roadSurface(after, q, p.y);
      if (
        (y !== undefined && (next === undefined || Math.abs(next - y) > 0.2)) ||
        circles.some(
          ({ site: n, radius }) =>
            Math.hypot(n.x - q.x, n.z - q.z) < radius + 1.55 && Math.abs(n.y - p.y) < 2
        )
      ) {
        throw Error('A hauler is on the section being changed. Wait for it to clear.');
      }
    }
  }
}

export async function commitRoad(input: RoadDraft | string) {
  const production = useProductionStore();
  const draft =
    typeof input === 'string'
      ? input
      : {
          id: generateUUID(),
          a: { ...input.a },
          b: { ...input.b },
          lift: input.lift,
          waypoints: input.waypoints?.map((w) => ({ ...w })),
          editId: input.editId,
        };
  const origin = WorldManager.getGlobalPlayerPosition();
  const fingerprint = JSON.stringify(production.data.roads);
  return production.transact((state) => {
    const current = WorldManager.getGlobalPlayerPosition();
    if (
      current.x !== origin.x ||
      current.z !== origin.z ||
      fingerprint !== JSON.stringify(state.production.roads)
    )
      throw Error('Road network changed. Review the updated plan.');
    const quote = roadEstimate(state.production, draft);
    if (quote.issue) throw Error(quote.issue);
    const roads = mapRoads(quote.network, (p) => ({ x: p.x + origin.x, z: p.z + origin.z }));
    checkRoadTraffic(
      state.production.roads,
      roads,
      Object.values(state.production.units).flatMap((u) => (u.motion ? [u.motion.position] : []))
    );
    if (typeof draft !== 'string' && Object.keys(quote.cost).length)
      payConstruction(state, quote.cost);
    state.production.roads = roads;
    return typeof input === 'string'
      ? 'Road removed.'
      : quote.junctions
        ? 'Roundabout connected.'
        : 'Road built.';
  });
}

// Preview placement against the same 3D boxes used for route generation. Keep
// low buildings under flyovers legal if the supports can find new footing.
export function freightConflict(
  state: ProductionState,
  design: IBuildObject,
  p: WorldPoint,
  yaw: number,
  sites: PlacedBuildingData[]
) {
  if (!state.roads?.edges.length || design.id === 'hauler_01') return '';
  const net = localRoads(state.roads);
  const lanes = roadBarriers(net, false);
  const candidate: PlacedBuildingData = {
    id: 'preview',
    blueprintId: design.id,
    placedByPlayerId: '',
    position: p,
    rotation: { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) },
    floorPlan: design.floorPlan,
    factoryLayout: design.id === 'industrial_factory_01' ? 1 : undefined,
  };
  const shapes = obstacles([candidate]);
  if (!shapes.length) {
    const r = design.footprintRadius ?? 2;
    shapes.push({
      id: 'pad',
      x: p.x,
      z: p.z,
      halfX: r,
      halfZ: r,
      yaw,
      bottom: p.y - 0.25,
      top: p.y + 0.2,
    });
  }
  if (shapes.some((shape) => lanes.some((b) => overlaps(volume(shape), volume(b)))))
    return 'A freight road needs this space. Move the structure or the road.';
  const nearby = net.edges.filter(
    (e) =>
      e.piers.length &&
      net.nodes.some((n) => n.id === e.from && Math.hypot(n.x - p.x, n.z - p.z) < 145)
  );
  if (nearby.length) {
    try {
      refitRoads(
        net,
        natural,
        [...obstructions(state, sites), ...shapes],
        lanes,
        new Set(nearby.map((e) => e.id))
      );
    } catch {
      return 'No space for bridge supports. Move the structure away from the crossing.';
    }
  }
  return '';
}

/** Ignore sub-millimetre noise when changing the floating origin. */
export function relocatedPiers(before: RoadNetwork, after: RoadNetwork) {
  const moves = new Map<string, RoadNetwork['edges'][number]['piers']>();
  for (const edge of after.edges) {
    const old = before.edges.find((e) => e.id === edge.id)?.piers;
    if (!old) continue;
    if (
      old.length !== edge.piers.length ||
      edge.piers.some(
        (p, i) =>
          Math.abs(p.d - old[i].d) > 0.001 ||
          Math.abs(p.side - old[i].side) > 0.001 ||
          Math.abs(p.ground - old[i].ground) > 0.001 ||
          !!p.compact !== !!old[i].compact
      )
    )
      moves.set(edge.id, edge.piers);
  }
  return moves;
}

/** Refresh the geometry only when a survey or a fixed obstruction changes.
 * Production commits replace the whole snapshot, even on a quiet tick. */
export function startRoads(scene: Scene) {
  const production = useProductionStore(),
    buildings = useBuildingStore();
  let probes: { x: number; z: number; y?: number }[] = [];
  let mesh: Mesh | undefined,
    elapsed = 1,
    signature = '',
    shape = '';
  scene.onBeforeRenderObservable.add(() => {
    elapsed += scene.getEngine().getDeltaTime() / 1000;
    if (elapsed < 0.4 || !production.ready) return;
    elapsed = 0;
    const roads = toRaw(production.data.roads);
    if (!roads?.edges.length) {
      if (mesh) {
        mesh.dispose();
        mesh = undefined;
        signature = '';
        shape = '';
      }
      return;
    }
    const sites = toRaw(buildings.placedBuildings),
      origin = WorldManager.getGlobalPlayerPosition();
    const key = JSON.stringify([
      origin.x,
      origin.z,
      roads,
      sites.map((s) => [s.id, s.position, s.rotation, s.factoryLayout, s.floorPlan?.floors]),
      production.data.lines?.map((l) => [l.kind, l.from, l.to, l.bends]),
      production.data.transitPlans,
      production.data.excavation?.removedVolume,
    ]);
    if (signature === key && probes.every(({ x, z, y }) => natural(x, z) === y)) return;
    probes = [];
    const net = localRoads(roads);
    let fitted = net;
    try {
      const changed = new Set<string>();
      // Record only fixed samples, not every trial position from a failed
      // footing search. A tile loading or an earthwork wakes the survey.
      for (const edge of net.edges) {
        const [a, b] = edgeEnds(net, edge);
        const length = roadLength(a, b, edge);
        const count = Math.ceil(length / 5);
        let loaded = true;
        const inspect = ({ x, z }: { x: number; z: number }) => {
          const y = natural(x, z);
          probes.push({ x, z, y });
          if (y === undefined) loaded = false;
        };
        for (let i = 0; i <= count; i++) inspect(roadPoint(net, edge, i / count));
        for (const pier of edge.piers) inspect(roadPoint(net, edge, pier.d / length, pier.side));
        if (loaded) changed.add(edge.id);
      }
      if (changed.size)
        fitted = refitRoads(
          net,
          roadGround(production.data),
          obstructions(production.data, sites),
          undefined,
          changed
        );
      signature = key;
      // Navigation and district routing read the saved survey. Keep them in
      // step with the renderer when a building relocates bridge columns.
      const moves = relocatedPiers(net, fitted);
      if (moves.size) {
        if (production.busy) signature = '';
        else {
          const original = JSON.stringify(roads);
          void production
            .transact(({ production: state }) => {
              if (!state.roads || JSON.stringify(state.roads) !== original) return '';
              for (const edge of state.roads.edges) edge.piers = moves.get(edge.id) ?? edge.piers;
              return '';
            }, true)
            .then((saved) => {
              if (!saved) signature = '';
            });
        }
      }
    } catch {
      // A cold terrain tile can be unavailable while restoring a saved scene.
      // Preserve committed deck geometry and retry once samples are ready.
    }
    const next = JSON.stringify(fitted);
    if (shape === next) return;
    mesh?.dispose();
    mesh = renderRoads(scene, fitted);
    shape = next;
  });
}
