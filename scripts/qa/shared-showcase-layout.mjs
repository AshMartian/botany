import { factoryDistrict } from './factory-district.mjs';

/** Prepared tour, not an earned progression or construction-cost claim. Metres from room home. */
export function showcaseLayout() {
  const rows = [],
    names = {};
  const add = (id, blueprint, x, z, name, extra = {}) => {
    rows.push({
      id,
      blueprintId: blueprint + '_01',
      position: { x, z },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      anchorVersion: 2,
      surfaceFrameVersion: 2,
      ...extra,
    });
    names[id] = name;
    return id;
  };
  for (const [id, x, z] of [
    ['west', -34, -42],
    ['north', 0, -54],
    ['east', 34, -42],
  ])
    add('tower-' + id, 'residential_tower', x, z, 'Skyline Residence · ' + id);
  for (const [i, x, z] of [
    [0, -56, -8],
    [1, -34, -10],
    [2, -56, 18],
    [3, -34, 16],
  ])
    add('home-' + i, 'habitat_dome', x, z, 'Habitat ' + (i + 1));
  add('commons', 'commons', -34, 39, 'Commons and crew recreation');
  add('farm-west', 'hydroponics', -56, 46, 'Soy garden · west');
  add('farm-south', 'hydroponics', -34, 65, 'Soy garden · south');
  for (const [id, x, z] of [
    ['a', 32, 32],
    ['b', 54, 32],
    ['c', 43, 56],
  ])
    add('living-' + id, 'living_dome', x, z, 'Mature living forest · ' + id);
  add('glass-west', 'mycelium_dome', 12, 79, 'Glasshouse forest · west');
  add('glass-east', 'mycelium_dome', 70, 62, 'Glasshouse forest · east');
  add('lab', 'biology_lab', 72, 34, 'Biology and seed research');
  add('soil', 'soil_reclaimer', 72, 9, 'Soil recovery');
  add('seeder-west', 'moss_seeder', -10, 29, 'Green plaza · west', { irrigatedLitres: 2 });
  add('seeder-east', 'moss_seeder', 13, 36, 'Green plaza · east', { irrigatedLitres: 2 });
  for (const [i, x, z] of [
    [0, -48, 43],
    [1, -12, 20],
    [2, 12, 62],
    [3, 65, 44],
  ])
    add('tank-' + i, 'water_tank', x, z, 'Water reserve ' + (i + 1), { upgradeLevel: 2 });
  for (const [i, x, z] of [
    [0, -70, 65],
    [1, -12, 78],
    [2, 75, 43],
  ])
    add('pump-' + i, 'water_extractor', x, z, 'Finite aquifer pump ' + (i + 1));
  add('air', 'air_terminal', -68, -57, 'Orbital air imports');
  add('carbon', 'carbon_vault', -50, -63, 'Atmospheric carbon vault');
  add('mirror', 'solar_mirror', -12, -72, 'Orbital mirror control');
  add('landing', 'landing_pad', 74, -56, 'Visitor and freight landing');
  add('depot', 'storage_depot', -58, -34, 'Colony supply depot');
  const district = factoryDistrict(rows, 'prepared-showcase');
  for (const site of rows)
    names[site.id] ??= site.id.startsWith('mill')
      ? 'Refining · ' + site.id
      : site.id.startsWith('press')
        ? 'Wire works · ' + site.id
        : 'Assembly · ' + site.id;
  for (const kind of ['mill', 'press', 'assembler']) {
    const factory = rows.find((r) => r.id === kind);
    const battery = add(
      kind + '-battery',
      'powerpack',
      factory.position.x,
      -74,
      kind + ' reserve',
      {}
    );
    district.units[battery] = {
      stock: {},
      batches: 0,
      progress: 0,
      powerpackModules: 2,
      reserveKwh: 240,
    };
    district.lines.push(line(battery, kind, 'wire', rows));
  }
  const main = [];
  for (const z of [-60, -40, -20, 0, 20, 40, 60, 80])
    main.push(add('grid-spine-' + z, 'power_pylon', -12, z, 'Main grid relay'));
  for (const z of [-20, 40])
    for (const x of [-72, -52, -32, 8, 28, 48, 68])
      main.push(add('grid-' + x + '-' + z, 'power_pylon', x, z, 'District grid relay'));
  for (const [i, x, z] of [
    [0, -76, -35],
    [1, -76, -10],
    [2, -76, 16],
    [3, -76, 42],
    [4, -62, 79],
    [5, -38, 88],
    [6, 0, 97],
    [7, 23, 97],
    [8, 49, 94],
    [9, 77, 86],
  ])
    add('colony-wind-' + i, 'wind_turbine', x, z, 'Renewable generation ' + (i + 1));
  add('solar-west', 'solar_array', -55, 69, 'Solar field · west');
  add('solar-east', 'solar_array', 75, -25, 'Solar field · east');
  const reserve = add('main-battery', 'powerpack', -8, -31, 'Central Powerpack', {});
  district.units[reserve] = {
    stock: {},
    batches: 0,
    progress: 0,
    powerpackModules: 4,
    reserveKwh: 480,
  };
  // Connect the relay backbone and attach every new station within legal cable length.
  const connected = [reserve];
  const connect = (from, to) => {
    const a = rows.find((r) => r.id === from),
      b = rows.find((r) => r.id === to);
    const distance = Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z);
    const segments = Math.ceil(distance / 20);
    let prior = from;
    for (let i = 1; i < segments; i++) {
      const id = add(
        'relay-' + rows.length,
        'power_pylon',
        a.position.x + ((b.position.x - a.position.x) * i) / segments,
        a.position.z + ((b.position.z - a.position.z) * i) / segments,
        'Cable relay'
      );
      district.lines.push(line(prior, id, 'wire', rows));
      connected.push(id);
      prior = id;
    }
    district.lines.push(line(prior, to, 'wire', rows));
  };
  const nearest = (id) =>
    connected.reduce(
      (best, key) => (distance(rows, key, id) < distance(rows, best, id) ? key : best),
      connected[0]
    );
  // Feed the root, then distribute outward. Power cables have directed ports.
  connect('colony-wind-0', reserve);
  while (main.length) {
    main.sort((a, b) => distance(rows, nearest(a), a) - distance(rows, nearest(b), b));
    const id = main.shift();
    connect(nearest(id), id);
    connected.push(id);
  }
  const industrial = new Set(
    rows.filter((r) => /^(mill|press|assembler)(-|$)/.test(r.id)).map((r) => r.id)
  );
  for (const site of [...rows])
    if (
      !industrial.has(site.id) &&
      ![reserve, 'colony-wind-0'].includes(site.id) &&
      !site.id.startsWith('grid-') &&
      !site.id.startsWith('relay-') &&
      !['water_tank_01', 'storage_depot_01'].includes(site.blueprintId)
    )
      if (['wind_turbine_01', 'solar_array_01'].includes(site.blueprintId))
        connect(site.id, nearest(site.id));
      else connect(nearest(site.id), site.id);
  // Visible, saved water runs use tanks as hubs. Dedicated garden inlets avoid accidental reassignment.
  const inlets = {};
  for (const [from, to] of [
    ['pump-0', 'tank-0'],
    ['pump-1', 'tank-2'],
    ['pump-2', 'tank-3'],
    ['tank-0', 'farm-west'],
    ['tank-0', 'farm-south'],
    ['tank-1', 'seeder-west'],
    ['tank-2', 'seeder-east'],
  ]) {
    const a = rows.find((r) => r.id === from),
      b = rows.find((r) => r.id === to);
    if (Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z) > 35) continue;
    district.lines.push(line(from, to, 'pipe', rows));
    inlets[to] = from;
  }
  return { rows, names, units: district.units, lines: district.lines, inlets };
}
function distance(rows, a, b) {
  const p = rows.find((r) => r.id === a).position,
    q = rows.find((r) => r.id === b).position;
  return Math.hypot(p.x - q.x, p.z - q.z);
}
function line(from, to, kind, rows) {
  const d = distance(rows, from, to);
  return {
    id: 'showcase-' + kind + '-' + from + '-' + to,
    from,
    to,
    kind,
    item: kind === 'pipe' ? 'water' : 'iron',
    fast: false,
    reserve: 0,
    sections: Math.ceil(d / (kind === 'pipe' ? 9 : 8)),
    progress: 0,
    paused: false,
    bends: [],
  };
}
