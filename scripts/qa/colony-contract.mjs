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
  return scenario;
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
