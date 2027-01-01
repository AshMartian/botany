import { HOSE_RANGE, EXTRACTOR, PIPE, TANK, SEEDER, FARM } from '@/models/machines/Irrigation';
import { rootLinks } from '@/models/biology/RootNetwork';
import { chartAt, projectTerrain } from '@/models/terrain/PlanetTopology';
import { presenceDistance } from './SpatialPresence.mjs';
import type { ProductionDraft } from '@/stores/inventoryStore';
import type { ProductionSite, ProductionState } from '@/models/machines/Production';
import { worldPosition, type Point2 } from '@/models/machines/Spatial';
import { chunkOrigin, chunkSize } from '@/models/biology/ForestGrid';
export const SHARED_ACTIVITY_RADIUS = 192;
/** Union player neighbourhoods, then close over actual resource dependencies.
 * This is simulation activity, independent of rendering and camera distance. */
export function sharedActivity(
  sites: readonly ProductionSite[],
  state: ProductionState,
  players: readonly Point2[],
  origin: Point2
) {
  const all = [
    ...sites,
    ...Object.values(state.worksites ?? {}).map((w) => w.building),
    ...(state.conveyorJunctions ?? []).map((j) => ({
      id: j.id,
      globalPosition: j.globalPosition,
      position: j.globalPosition,
      blueprintId: '',
      anchorVersion: 2,
    })),
  ];
  const points = new Map(
    all.map((s) => {
      const p = worldPosition(s, origin);
      return [
        s.id,
        {
          ...p,
          chart:
            p.chart ??
            ((s as ProductionSite & { anchorVersion?: number }).anchorVersion === 2
              ? chartAt(p)
              : 'raster'),
        },
      ] as const;
    })
  );
  const active = new Set(
    all
      .filter((s) => players.some((p) => distance(p, points.get(s.id)!) <= SHARED_ACTIVITY_RADIUS))
      .map((s) => s.id)
  );
  const edges: string[][] = [];
  for (const line of [
    ...(state.lines ?? []),
    ...Object.values(state.lineSites ?? {}).map((s) => s.line),
  ])
    edges.push([line.id, line.from, line.to]);
  for (const [id, u] of Object.entries(state.units)) {
    const refs = [
      id,
      u.sourceId,
      u.destinationId,
      u.manualRoute?.sourceId,
      u.manualRoute?.destinationId,
    ].filter((v): v is string => !!v);
    if (refs.length > 1) edges.push(refs);
  }
  for (const trade of Object.values(state.trades ?? {}))
    if (trade.enabled || trade.phase === 'flying')
      edges.push([
        trade.sourceId,
        trade.destinationId,
        ...(trade.shipment ? [trade.shipment.padId] : []),
      ]);
  for (const order of state.buildFreight ?? [])
    edges.push([...(order.siteId ? [order.siteId] : []), ...order.area, ...order.stores]);
  for (const job of state.quarryFreight ?? [])
    edges.push([job.sourceId, job.destinationId, job.truckId, job.replacementId]);
  for (const site of sites) {
    const foundation = (site as ProductionSite & { foundationId?: string }).foundationId;
    if (foundation) edges.push([site.id, foundation]);
    if (site.parentDomeId) edges.push([site.id, site.parentDomeId]);
  }
  // Automatic hoses and welded living roots are actual resource links too.
  // Nearby unrelated factories never become a route merely by being adjacent.
  const water = new Map<string, ProductionSite[]>();
  for (const site of sites) {
    if (![EXTRACTOR, PIPE, TANK, SEEDER, FARM].includes(site.blueprintId)) continue;
    const p = points.get(site.id)!;
    const projected = projectTerrain(p, p.chart!);
    const cx = Math.floor(projected.x / HOSE_RANGE),
      cz = Math.floor(projected.z / HOSE_RANGE);
    const hub = (s: ProductionSite) => [EXTRACTOR, PIPE, TANK].includes(s.blueprintId);
    for (let x = cx - 1; x <= cx + 1; x++)
      for (let z = cz - 1; z <= cz + 1; z++)
        for (const peer of water.get(`${p.chart}:${x},${z}`) ?? []) {
          const q = points.get(peer.id)!;
          if ((hub(site) || hub(peer)) && Math.hypot(distance(p, q), p.y - q.y) <= HOSE_RANGE)
            edges.push([site.id, peer.id]);
        }
    const key = `${p.chart}:${cx},${cz}`;
    if (!water.has(key)) water.set(key, []);
    water.get(key)!.push(site);
  }
  if (state.biology)
    for (const [id, links] of rootLinks(sites, state.biology.beds))
      for (const peer of links) edges.push([id, peer]);
  // Union dependencies without materializing a dense clique for a busy district.
  const parents = new Map<string, string>();
  function find(id: string): string {
    let root = id;
    while (parents.has(root) && parents.get(root) !== root) root = parents.get(root)!;
    parents.set(root, root);
    let cursor = id;
    while (cursor !== root) {
      const next = parents.get(cursor);
      parents.set(cursor, root);
      if (next === undefined || next === cursor) break;
      cursor = next;
    }
    return root;
  }
  function join(a: string, b: string) {
    const x = find(a),
      y = find(b);
    if (x !== y) parents.set(x, y);
  }
  for (const edge of edges) for (const id of edge.slice(1)) join(edge[0], id);
  // A route endpoint wakes its compact local service area. Proximity alone
  // must not percolate across a chain of unrelated buildings around the map.
  const buckets = new Map<string, string[]>();
  function bucketAt(point: Point2) {
    const bucket = point.chart ? projectTerrain(point, point.chart) : point;
    return {
      x: Math.floor(bucket.x / 80),
      z: Math.floor(bucket.z / 80),
      chart: point.chart ?? 'raster',
    };
  }
  for (const site of all) {
    const cell = bucketAt(points.get(site.id)!);
    const key = `${cell.chart}:${cell.x},${cell.z}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key)!.push(site.id);
  }
  const components = new Map<string, string[]>();
  for (const id of parents.keys()) {
    const root = find(id);
    if (!components.has(root)) components.set(root, []);
    components.get(root)!.push(id);
  }
  const queue = [...active],
    visited = new Set<string>();
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const id = queue[cursor];
    if (!parents.has(id)) continue;
    const root = find(id);
    if (visited.has(root)) continue;
    visited.add(root);
    for (const endpoint of components.get(root) ?? []) {
      active.add(endpoint);
      const point = points.get(endpoint);
      if (!point) continue;
      const cell = bucketAt(point);
      for (let x = cell.x - 1; x <= cell.x + 1; x++)
        for (let z = cell.z - 1; z <= cell.z + 1; z++)
          for (const neighbour of buckets.get(`${cell.chart}:${x},${z}`) ?? [])
            if (!active.has(neighbour) && distance(point, points.get(neighbour)!) <= 80) {
              active.add(neighbour);
              queue.push(neighbour);
            }
    }
  }
  const centers = [
    ...players,
    ...[...active].flatMap((id) => (points.has(id) ? [points.get(id)!] : [])),
  ];
  return {
    ids: active,
    near: (p: Point2) => centers.some((c) => distance(c, p) <= SHARED_ACTIVITY_RADIUS),
  };
}
function distance(a: Point2, b: Point2) {
  return presenceDistance(a, b);
}
/** Isolate mutable entity ledgers, and merge them back in the SAME transaction.
 * Excluding a site from the live list alone is unsafe: biology removes missing
 * beds, and freight settles from its own ledgers. Never delete sleeping state. */
export function withSharedActivity<T>(
  draft: ProductionDraft,
  sites: readonly ProductionSite[],
  players: readonly Point2[],
  origin: Point2,
  work: (sites: ProductionSite[]) => T
): T {
  const original = draft.production,
    scope = sharedActivity(sites, original, players, origin),
    ids = scope.ids;
  const state: ProductionState = { ...original };
  const restore: (() => void)[] = [];
  function map(obj: any, key: string, keep: (key: string, value: any) => boolean) {
    if (!obj?.[key]) return;
    const previous = obj[key],
      selected = Object.fromEntries(Object.entries(previous).filter(([k, v]) => keep(k, v)));
    obj[key] = selected;
    restore.push(() => {
      obj[key] = {
        ...obj[key],
        // A newly planned spread or job cannot overwrite an excluded ledger.
        ...Object.fromEntries(Object.entries(previous).filter(([k, v]) => !keep(k, v))),
      };
    });
  }
  function list(obj: any, key: string, keep: (value: any) => boolean) {
    if (!obj?.[key]) return;
    const sleeping = obj[key].filter((v: any) => !keep(v));
    obj[key] = obj[key].filter(keep);
    restore.push(() => {
      obj[key] = [...sleeping, ...(obj[key] ?? [])];
    });
  }
  for (const key of ['units', 'soy', 'soyKits', 'planetCycles', 'ventedCoolant', 'worksites'])
    map(state, key, (id) => ids.has(id));
  map(state, 'trades', (_id, t) => ids.has(t.sourceId) && ids.has(t.destinationId));
  map(state, 'lineSites', (_id, s) => ids.has(s.line.from) && ids.has(s.line.to));
  list(state, 'lines', (l) => ids.has(l.from) && ids.has(l.to));
  list(state, 'conveyorJunctions', (j) => ids.has(j.id));
  list(state, 'conveyorParcels', (p) => ids.has(p.from) && ids.has(p.to));
  list(state, 'buildFreight', (f) => [f.siteId, ...f.area, ...f.stores].some((id) => ids.has(id)));
  list(state, 'quarryFreight', (f) => ids.has(f.sourceId));
  if (state.surveyEquipment) {
    state.surveyEquipment = { ...state.surveyEquipment };
    map(state.surveyEquipment, 'devices', (_id, device) =>
      device.mission
        ? scope.near(device.mission.origin)
        : !device.chargeStationId || ids.has(device.chargeStationId)
    );
  }
  if (state.quarries) {
    state.quarries = { ...state.quarries };
    list(state.quarries, 'orders', (o) => ids.has(o.sourceId));
  }
  if (state.biology) {
    state.biology = { ...state.biology };
    for (const key of ['beds', 'stands', 'planters', 'planterProduce'])
      map(state.biology, key, (id) => ids.has(id));
    map(state.biology, 'patches', (_id, p) => scope.near(p));
    map(state.biology, 'wild', (key, p) => {
      const [x, z] = key.split('_').map(Number);
      return scope.near(Number.isFinite(p.x) ? p : { x, z });
    });
    if (state.biology.forest) {
      state.biology.forest = { ...state.biology.forest };
      map(state.biology.forest, 'chunks', (key) => {
        const p = chunkOrigin(key);
        return scope.near({ x: p.x + chunkSize / 2, z: p.z + chunkSize / 2 });
      });
    }
  }
  // Residents in sleeping homes retain their health, route and inventory. The
  // shared clock/climate remain aggregates; no absent resident gets another turn.
  const colony = draft.colony.data;
  for (const key of ['flights', 'mines', 'stored', 'waterProduced'])
    map(colony, key, (id) => ids.has(id));
  const sleeping = colony.residents.filter((r) => r.home && !ids.has(r.home));
  const sleepers = sleeping.length;
  colony.residents = colony.residents.filter((r) => !r.home || ids.has(r.home));
  colony.settlers = Math.max(0, colony.settlers - sleepers);
  draft.production = state;
  try {
    return work(sites.filter((s) => ids.has(s.id)));
  } finally {
    for (const merge of restore) merge();
    draft.production = state;
    colony.residents.push(...sleeping);
    colony.settlers += sleepers;
  }
}
