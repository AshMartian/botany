// Pure validation and measurement shared by the runner and its contract tests.
export function validateScenario(scenario) {
  if (!scenario || !['fixture', 'fresh'].includes(scenario.mode))
    throw Error('Scenario mode must be fixture or fresh');
  if (!scenario.hypothesis || typeof scenario.run !== 'function')
    throw Error('Provide a hypothesis and async run(qa)');
  if (scenario.input !== undefined && scenario.input !== 'gamepad')
    throw Error('Optional input mode must be gamepad');
  if (scenario.traceScreenshots !== undefined && typeof scenario.traceScreenshots !== 'boolean')
    throw Error('Optional traceScreenshots capture flag must be boolean');
  if (
    scenario.controller !== undefined &&
    (scenario.input !== 'gamepad' || !['xbox', 'playstation'].includes(scenario.controller))
  )
    throw Error('Controller family requires gamepad input and xbox or playstation');
  if (
    scenario.onArrival !== undefined &&
    (scenario.mode !== 'fresh' || typeof scenario.onArrival !== 'function')
  )
    throw Error('onArrival must be an input callback for a fresh save');
  if (scenario.clock !== undefined && (!Number.isFinite(scenario.clock) || scenario.clock < 0))
    throw Error('Fixture clock must be finite nonnegative simulation seconds');
  if (scenario.timeout != null && (!Number.isFinite(scenario.timeout) || scenario.timeout < 1000))
    throw Error('Scenario timeout must be at least 1000 ms');
  if ((scenario.layout?.length ?? 0) > 100)
    throw Error('Use the mature-colony runner for more than 100 structures');
  if (
    scenario.mode === 'fresh' &&
    (scenario.clock !== undefined ||
      scenario.terrain ||
      scenario.location ||
      scenario.prepared !== undefined ||
      scenario.layout?.length ||
      Object.keys(scenario.inventory ?? {}).length)
  )
    throw Error('Fresh runs cannot seed a location, structures or inventory; use player UI');
  if (scenario.startingFuel !== undefined) {
    const fuel = scenario.startingFuel;
    if (scenario.mode !== 'fixture' || !Number.isFinite(fuel) || fuel < 0 || fuel > 1)
      throw Error('Use startingFuel only in fixtures, as a fraction from 0 to 1');
  }
  if (scenario.terrain !== undefined && scenario.terrain !== 'flat')
    throw Error('Fixture terrain must be flat or omitted for natural terrain');
  if (scenario.location) {
    const { latitude, longitude } = scenario.location;
    if (
      !Number.isFinite(latitude) ||
      Math.abs(latitude) > 90 ||
      !Number.isFinite(longitude) ||
      longitude < -180 ||
      longitude >= 180
    )
      throw Error('Location requires latitude [-90,90] and longitude [-180,180)');
  }
  const names = new Set();
  for (const site of scenario.layout ?? []) {
    if (!/^[a-zA-Z][\w-]*$/.test(site.name) || names.has(site.name))
      throw Error('Layout names must be unique simple identifiers');
    names.add(site.name);
    if (
      !site.blueprint ||
      ![site.x, site.z, site.yaw ?? 0, site.supportOffset ?? 0].every(Number.isFinite) ||
      Math.abs(site.supportOffset ?? 0) > 1 ||
      Math.hypot(site.x, site.z) > 512
    )
      throw Error(
        'Layout needs a blueprint, finite metre offsets within 512 m, optional yaw in degrees and support offset within 1 m'
      );
  }
  for (const quantity of Object.values(scenario.inventory ?? {}))
    if (!Number.isInteger(quantity) || quantity < 1)
      throw Error('Inventory grants must be positive integers');
  validatePrepared(scenario.prepared, scenario.layout ?? []);
  return scenario;
}

// Fixture declarations are deliberately smaller than a save: no orders,
// progress, balances, generated outputs or edits after player input starts.
export function validatePrepared(prepared, layout = []) {
  if (prepared === undefined) return;
  const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const keys = (value, allowed) => Object.keys(value).every((key) => allowed.includes(key));
  if (!object(prepared) || !keys(prepared, ['nodes', 'lines', 'stock']))
    throw Error('Prepared fixtures allow only nodes, lines and stock');
  const { nodes = [], lines = [], stock = {} } = prepared;
  if (!Array.isArray(nodes) || nodes.length > 100 || !Array.isArray(lines) || lines.length > 200)
    throw Error('Prepared fixtures allow at most 100 nodes and 200 lines');
  if (!object(stock)) throw Error('Prepared stock must map structure aliases to item quantities');
  const references = new Map(layout.map((site) => [site.name, { ...site, node: false }]));
  for (const node of nodes) {
    if (
      !object(node) ||
      !keys(node, ['name', 'x', 'z', 'lift']) ||
      !/^[a-zA-Z][\w-]*$/.test(node.name) ||
      references.has(node.name)
    )
      throw Error('Prepared node names must be unique simple identifiers distinct from structures');
    if (
      ![node.x, node.z, node.lift ?? 0].every(Number.isFinite) ||
      Math.hypot(node.x, node.z) > 512 ||
      (node.lift ?? 0) < 0 ||
      (node.lift ?? 0) > 32
    )
      throw Error('Prepared nodes need finite offsets within 512 m and lift within 0–32 m');
    references.set(node.name, { ...node, node: true });
  }
  const connections = new Set();
  for (const line of lines) {
    if (
      !object(line) ||
      !keys(line, ['kind', 'from', 'to', 'auto', 'item']) ||
      !['wire', 'belt'].includes(line.kind) ||
      !references.has(line.from) ||
      !references.has(line.to) ||
      line.from === line.to
    )
      throw Error('Prepared lines need wire/belt kind and two distinct known references');
    const from = references.get(line.from),
      to = references.get(line.to);
    if (
      line.kind === 'wire' &&
      (from.node || to.node || line.auto !== undefined || line.item !== undefined)
    )
      throw Error('Prepared wires connect structures and cannot declare cargo');
    if (
      line.kind === 'belt' &&
      ((line.auto !== undefined && typeof line.auto !== 'boolean') ||
        (line.item !== undefined &&
          (typeof line.item !== 'string' || !/^[a-z][a-z0-9_]*$/.test(line.item))) ||
        (line.auto === false && line.item === undefined))
    )
      throw Error(
        'Prepared belts need a boolean auto flag and canonical cargo ID; filtered belts need an item'
      );
    const pair = line.kind === 'wire' ? [line.from, line.to].sort() : [line.from, line.to];
    const signature = JSON.stringify([line.kind, ...pair]);
    if (connections.has(signature)) throw Error('Prepared lines cannot duplicate a connection');
    connections.add(signature);
    const distance = Math.hypot(from.x - to.x, from.z - to.z);
    if (distance < 0.5 || distance > (line.kind === 'wire' ? 24 : 48))
      throw Error('Prepared straight spans must be 0.5–24 m for wires or 0.5–48 m for belts');
  }
  for (const [name, items] of Object.entries(stock)) {
    if (!references.has(name) || references.get(name).node)
      throw Error('Prepared stock requires a structure alias; junction nodes have no stock');
    if (!object(items) || Object.keys(items).length > 100)
      throw Error('Prepared stock must declare at most 100 resource IDs per structure');
    let total = 0;
    for (const [id, quantity] of Object.entries(items)) {
      if (!/^[a-z][a-z0-9_]*$/.test(id) || !Number.isSafeInteger(quantity) || quantity < 1)
        throw Error('Prepared stock needs canonical item IDs and positive safe integer quantities');
      total += quantity;
    }
    if (total > 240) throw Error('Prepared stock exceeds the largest physical buffer (240 items)');
  }
}

export function measureLayout(sites) {
  const pairs = [];
  for (let i = 0; i < sites.length; i++)
    for (let j = i + 1; j < sites.length; j++) {
      const a = sites[i],
        b = sites[j];
      pairs.push({
        from: a.name ?? a.id,
        to: b.name ?? b.id,
        horizontalMetres: Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z),
        heightDifferenceMetres: b.position.y - a.position.y,
      });
    }
  return pairs;
}

// Compare durable anchors, not engine coordinates which can rebase on reload.
export function durableLayout(sites) {
  return sites
    .map(({ id, blueprintId, globalPosition, rotation }) => ({
      id,
      blueprintId,
      globalPosition,
      rotation,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}
