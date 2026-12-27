/** Pure QA contracts: no runtime imports and no save mutation. */
export function stablePolarJSON(value) {
  const sort = (item) =>
    Array.isArray(item)
      ? item.map(sort)
      : item && typeof item === 'object'
        ? Object.fromEntries(
            Object.keys(item)
              .sort()
              .map((key) => [key, sort(item[key])])
          )
        : item;
  return JSON.stringify(sort(value));
}
const clone = (value) => (value === undefined ? null : structuredClone(value));
const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const stock = (items) =>
  Object.fromEntries(
    Object.entries(items ?? {})
      .filter(([, q]) => q !== 0)
      .sort(([a], [b]) => a.localeCompare(b))
  );

/** Migration can preserve or consume resources through real elapsed time, but
 * cannot refill old finite sources, reset spent ledgers or reinterpret raster ore. */
export function comparePolarMigration(before, after, { patchKeyMap = {} } = {}) {
  const failures = [];
  for (const [id, old] of Object.entries(before.production?.ore?.deposits ?? {})) {
    const next = after.production?.ore?.deposits?.[id];
    if (!next) {
      failures.push(`Missing existing ore reserve ${id}`);
      continue;
    }
    if (
      next.itemId !== old.itemId ||
      next.capacity !== old.capacity ||
      !finite(next.spent) ||
      next.spent < old.spent ||
      next.spent > next.capacity
    )
      failures.push(`Reset ore reserve ${id}`);
    if (
      (next.frame ?? 'raster') !== (old.frame ?? 'raster') ||
      stablePolarJSON(next.center) !== stablePolarJSON(old.center)
    )
      failures.push(`Reinterpreted archived ore ${id}`);
    if ((after.production.ore.loose?.[id] ?? 0) > (before.production.ore.loose?.[id] ?? 0) + 1e-7)
      failures.push(`Created ore rubble ${id}`);
  }
  for (const field of ['groundSpent', 'groundCapacity'])
    for (const [id, q] of Object.entries(before.production?.[field] ?? {})) {
      const next = after.production?.[field]?.[id];
      if (!finite(next) || (field === 'groundSpent' ? next < q : next !== q))
        failures.push(`Reset ${field} ${id}`);
    }
  for (const [id, q] of Object.entries(before.colony?.spent ?? {}))
    if (!finite(after.colony?.spent?.[id]) || after.colony.spent[id] < q)
      failures.push(`Reset buried water ${id}`);
  for (const [id, q] of Object.entries(before.surfaceIceSpent ?? {}))
    if (!finite(after.surfaceIceSpent?.[id]) || after.surfaceIceSpent[id] < q)
      failures.push(`Reset surface ice ${id}`);
  for (const old of before.sources ?? []) {
    if (!['water_extractor_01', 'polar_harvester_01'].includes(old.blueprintId)) continue;
    const next = (after.sources ?? []).find((source) => source.id === old.id);
    if (
      !next ||
      next.capacity !== old.capacity ||
      !finite(next.left) ||
      next.left < 0 ||
      next.left > old.left + 1e-7
    )
      failures.push(`Refilled or lost finite source ${old.id}`);
  }
  for (const [item, q] of Object.entries(after.counts ?? {}))
    if (q > (before.counts?.[item] ?? 0)) failures.push(`Migration granted inventory ${item}`);
  for (const [id, unit] of Object.entries(after.production?.units ?? {}))
    for (const [item, q] of Object.entries(unit.stock ?? {}))
      if (q > (before.production?.units?.[id]?.stock?.[item] ?? 0))
        failures.push(`Migration granted buffered ${item} at ${id}`);
  const mapped = Object.values(patchKeyMap);
  if (new Set(mapped).size !== mapped.length) failures.push('Patch migration is not one-to-one');
  for (const [id, old] of Object.entries(before.production?.excavation?.patches ?? {})) {
    const key = patchKeyMap[id] ?? id,
      next = after.production?.excavation?.patches?.[key];
    if (!next) {
      failures.push(`Lost archived CSG ${id}`);
      continue;
    }
    if (
      (old.frame ?? 'raster') === 'raster' &&
      ((next.frame ?? 'raster') !== 'raster' || key.startsWith('cap-aeqd-v1:'))
    )
      failures.push(`Reinterpreted archived raster CSG ${id}`);
    for (const field of ['origin', 'width', 'depth', 'nx', 'nz', 'heights', 'cuts'])
      if (stablePolarJSON(old[field]) !== stablePolarJSON(next[field]))
        failures.push(`Changed archived CSG ${id}.${field}`);
  }
  return { pass: failures.length === 0, failures };
}
export function qualifyPolarBaseline(observation, qualification) {
  if (observation.spatial)
    observation = {
      chart: observation.spatial.chart,
      projectedAPI: observation.spatial.projected,
      terrainOrigin: observation.spatial.terrainOrigin,
      geographicOrigin: observation.spatial.playerGeographic ?? observation.spatial.engineOrigin,
      state: observation,
    };
  const failures = [];
  if (!['north', 'south'].includes(observation.chart))
    failures.push('Baseline is not on a projected cap chart');
  if (
    !observation.projectedAPI ||
    ![
      observation.terrainOrigin?.x,
      observation.terrainOrigin?.z,
      observation.geographicOrigin?.x,
      observation.geographicOrigin?.z,
    ].every(finite)
  )
    failures.push('Missing projected coordinate contract');
  if (!/^[a-f0-9]{64}$/i.test(qualification?.inputSaveSha256 ?? ''))
    failures.push('Missing paid input-save hash');
  if (qualification?.targetFrame !== observation.chart)
    failures.push('Qualified frame differs from active cap');
  if (!qualification?.before || !qualification?.after)
    failures.push('Missing migration before/after observations');
  else {
    failures.push(
      ...comparePolarMigration(qualification.before, qualification.after, qualification).failures
    );
    if (observation.state)
      failures.push(...comparePolarMigration(qualification.after, observation.state).failures);
  }
  return { pass: failures.length === 0, failures };
}
/** Capture only after workers and the loaded rover are paused and queues settle. */
export function polarCustodySnapshot(snapshot, ids) {
  const miner = snapshot.production?.units?.[ids.miner],
    rover = snapshot.production?.units?.[ids.rover],
    storage = snapshot.production?.units?.[ids.storage],
    vein = snapshot.production?.ore?.deposits?.[ids.vein];
  if (!miner || !rover || !storage || !vein)
    throw Error('Missing paid cap resource/custody records');
  return {
    ore: clone(snapshot.production.ore),
    excavation: clone(snapshot.production.excavation),
    surfaceIceSpent: clone(snapshot.surfaceIceSpent ?? {}),
    miner: {
      id: ids.miner,
      oreDepositId: miner.oreDepositId ?? null,
      oreCursor: miner.oreCursor ?? null,
      stock: stock(miner.stock),
      produced: stock(miner.produced),
    },
    rover: {
      id: ids.rover,
      cargo: clone(rover.cargo),
      sourceId: rover.sourceId ?? null,
      destinationId: rover.destinationId ?? null,
      itemId: rover.itemId ?? null,
      energyWh: rover.energyWh ?? null,
      chargedWh: rover.chargedWh ?? 0,
      motion: clone(rover.motion),
      service: clone(rover.service),
    },
    storage: {
      id: ids.storage,
      iron_ore: storage.stock.iron_ore ?? 0,
      silica_ore: storage.stock.silica_ore ?? 0,
    },
    inventory: {
      iron_ore: snapshot.counts?.['Iron Ore'] ?? 0,
      silica_ore: snapshot.counts?.['Silica Ore'] ?? 0,
    },
  };
}
export function comparePolarCustody(before, after) {
  const failures = [];
  for (const key of [
    'ore',
    'excavation',
    'surfaceIceSpent',
    'miner',
    'rover',
    'storage',
    'inventory',
  ])
    if (stablePolarJSON(before[key]) !== stablePolarJSON(after[key]))
      failures.push(`Changed paused ${key}`);
  return { pass: failures.length === 0, failures };
}

/** An inactive region remains exact even while another pole legitimately mines. */
export function polarFrameLedger(snapshot, frame) {
  const ore = snapshot.production.ore ?? {},
    exc = snapshot.production.excavation ?? {};
  const deposits = Object.fromEntries(
    Object.entries(ore.deposits ?? {}).filter(([, d]) => (d.frame ?? 'raster') === frame)
  );
  const keys = new Set(Object.keys(deposits));
  const belongs = (key) =>
    frame === 'raster' ? !key.startsWith('cap-aeqd-v1:') : key.startsWith(`cap-aeqd-v1:${frame}:`);
  return {
    ore: {
      deposits: clone(deposits),
      loose: clone(
        Object.fromEntries(Object.entries(ore.loose ?? {}).filter(([id]) => keys.has(id)))
      ),
    },
    excavation: {
      patches: clone(
        Object.fromEntries(
          Object.entries(exc.patches ?? {}).filter(([, p]) => (p.frame ?? 'raster') === frame)
        )
      ),
      autoOrdinal: clone(
        Object.fromEntries(Object.entries(exc.autoOrdinal ?? {}).filter(([id]) => belongs(id)))
      ),
      autoRemainder: clone(
        Object.fromEntries(Object.entries(exc.autoRemainder ?? {}).filter(([id]) => belongs(id)))
      ),
    },
    surfaceIceSpent: clone(snapshot.surfaceIceSpent ?? {}),
  };
}
export function polarRegionalCustody(snapshot, ids, frame) {
  const frozen = polarCustodySnapshot(snapshot, ids),
    regional = polarFrameLedger(snapshot, frame);
  frozen.ore = regional.ore;
  frozen.excavation = regional.excavation;
  // Surface deposit IDs retain geographic 16 m raster bands at both poles.
  frozen.surfaceIceSpent = Object.fromEntries(
    Object.entries(snapshot.surfaceIceSpent ?? {}).filter(([key]) => {
      const row = Number(key.split(':').at(-1));
      return frame === 'north' ? row < 80 : frame === 'south' ? row >= 496 : row >= 80 && row < 496;
    })
  );
  frozen.regionDelivered = {
    itemId: snapshot.production.ore.deposits[ids.vein].itemId,
    count:
      snapshot.production.ore.delivered[snapshot.production.ore.deposits[ids.vein].itemId] ?? 0,
  };
  return frozen;
}
export function comparePolarRegionalCustody(before, after) {
  const result = comparePolarCustody(before, after);
  if (stablePolarJSON(before.regionDelivered) !== stablePolarJSON(after.regionDelivered))
    result.failures.push('Changed inactive region delivery receipt');
  return { pass: result.failures.length === 0, failures: result.failures };
}
export function comparePolarFiniteBudgets(before, after) {
  const select = (s) => ({
    colony: { spent: s.colony?.spent ?? {} },
    sources: s.sources ?? [],
    surfaceIceSpent: s.surfaceIceSpent ?? {},
    production: {
      groundSpent: s.production?.groundSpent ?? {},
      groundCapacity: s.production?.groundCapacity ?? {},
    },
  });
  return comparePolarMigration(select(before), select(after));
}

/** Geography changes must not disconnect an unchanged water network. */
export function comparePolarIrrigation(before, after) {
  const failures = [];
  if (!Array.isArray(before.irrigation) || !Array.isArray(after.irrigation))
    return { pass: false, failures: ['Missing irrigation observations'] };
  const next = new Map(after.irrigation.map((c) => [c.id, c]));
  const sites = new Map(before.sites.map((s) => [s.id, s.blueprintId]));
  for (const old of before.irrigation) {
    const current = next.get(old.id);
    if (!current) {
      failures.push('Lost water circuit ' + old.id);
      continue;
    }
    if (old.depositKey !== null && old.depositKey !== current.depositKey)
      failures.push('Changed water lens address ' + old.id);
    const bed = ['hydroponics_01', 'moss_seeder_01'].includes(sites.get(old.id));
    const stoppedBed =
      bed && ['Pantry full', 'Mature · flow stopped'].includes(current.status);
    // Demand can resume after a full pantry. Existing active connections and
    // all pump/tank/pipe trunks must survive travel independently of consumption.
    if (!stoppedBed && (!bed || old.links.length > 0)) {
      if (stablePolarJSON(old.links) !== stablePolarJSON(current.links))
        failures.push('Disconnected water links ' + old.id);
      if (old.sourceId !== current.sourceId)
        failures.push('Changed water inlet ' + old.id);
    }
  }
  return { pass: failures.length === 0, failures };
}

/** Only loaded regions can qualify support repairs. Remote static anchors stay exact. */
export function compareInactiveSiteAnchors(before, after) {
  const failures = [], checked = [];
  const active = after.spatial?.chart;
  if (!['north', 'south', 'raster'].includes(active))
    return { pass: false, failures: ['Missing active chart observation'], checked };
  const next = new Map(after.sites.map((site) => [site.id, site]));
  for (const old of before.sites) {
    if (!old.globalPosition || old.blueprintId === 'hauler_01' ||
        before.production?.units?.[old.id]?.motion) continue;
    if (!['north', 'south', 'raster'].includes(old.geographicChart)) {
      failures.push('Missing static anchor chart ' + old.id);
      continue;
    }
    if (old.geographicChart === active) continue;
    const current = next.get(old.id);
    checked.push(old.id);
    if (!current?.globalPosition ||
        stablePolarJSON(old.globalPosition) !== stablePolarJSON(current.globalPosition))
      failures.push('Changed inactive static anchor ' + old.id);
  }
  return { pass: failures.length === 0, failures, checked };
}
