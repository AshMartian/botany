import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateScenario,
  validatePrepared,
  measureLayout,
  durableLayout,
} from './colony-contract.mjs';
import scenario from './scenarios/colony-layout.mjs';

const fresh = () => ({
  mode: 'fresh',
  hypothesis: 'Starter kit can fund the next tool',
  async run() {
    // This test exercises validation only.
  },
});
test('controller-only input is explicit and cannot silently fall back to a misspelled mode', () => {
  assert.equal(validateScenario({ ...fresh(), input: 'gamepad' }).input, 'gamepad');
  assert.throws(() => validateScenario({ ...fresh(), input: 'game-pad' }), /input mode/);
  assert.equal(validateScenario({ ...fresh(), traceScreenshots: false }).traceScreenshots, false);
  assert.throws(() => validateScenario({ ...fresh(), traceScreenshots: 'false' }), /capture flag/);
});
test('fresh strategy trials reject each kind of setup assistance', () => {
  for (const setup of [
    { location: { latitude: 0, longitude: 0 } },
    { layout: [{ name: 'depot', blueprint: 'storage_depot_01', x: 0, z: 8 }] },
    { inventory: { iron: 1 } },
    { terrain: 'flat' },
    { clock: 0 },
    { prepared: {} },
  ])
    assert.throws(() => validateScenario({ ...fresh(), ...setup }), /Fresh runs cannot seed/);
  assert.equal(validateScenario(fresh()).mode, 'fresh');
});
test('starting fuel is a finite fixture-only tank fraction, including empty and full', () => {
  for (const startingFuel of [0, 0.1, 0.3, 0.6, 1]) {
    assert.throws(() => validateScenario({ ...fresh(), startingFuel }), /startingFuel/);
    assert.equal(validateScenario({ ...scenario(), startingFuel }).startingFuel, startingFuel);
  }
  for (const startingFuel of [null, '10', -0.1, 1.1, NaN, Infinity])
    assert.throws(() => validateScenario({ ...scenario(), startingFuel }), /startingFuel/);
});
test('fixtures reject ambiguous location and layout inputs before opening a browser', () => {
  const base = scenario();
  assert.equal(validateScenario({ ...base, terrain: 'flat' }).terrain, 'flat');
  assert.throws(() => validateScenario({ ...base, terrain: 'unknown' }), /Fixture terrain/);
  for (const location of [
    { latitude: 91, longitude: 0 },
    { latitude: 0, longitude: 180 },
    { latitude: NaN, longitude: 0 },
  ])
    assert.throws(() => validateScenario({ ...base, location }), /Location requires/);
  assert.throws(
    () => validateScenario({ ...base, layout: [base.layout[0], base.layout[0]] }),
    /unique/
  );
  assert.throws(
    () => validateScenario({ ...base, layout: [{ ...base.layout[0], x: Infinity }] }),
    /finite/
  );
  assert.throws(() => validateScenario({ ...base, inventory: { iron: -1 } }), /positive/);
  assert.equal(validateScenario(scenario({ variant: 'spread' })).layout[0].z, -24);
});
test('distance measurements use horizontal engine metres and retain slope separately', () => {
  const pairs = measureLayout([
    { name: 'a', position: { x: 0, y: 7, z: 0 } },
    { name: 'b', position: { x: 3, y: 19, z: 4 } },
  ]);
  assert.deepEqual(pairs, [
    { from: 'a', to: 'b', horizontalMetres: 5, heightDifferenceMetres: 12 },
  ]);
});
test('reload comparison tolerates rebasing but detects lost rotation and planetary anchors', () => {
  const site = {
    id: 'a',
    blueprintId: 'storage_depot_01',
    globalPosition: { x: 3744, y: 10, z: 3744 },
    position: { x: 5, y: 10, z: 5 },
    rotation: { x: 0, y: 1, z: 0, w: 0 },
  };
  assert.deepEqual(
    durableLayout([site]),
    durableLayout([{ ...site, position: { x: 0, y: 10, z: 0 } }])
  );
  assert.notDeepEqual(
    durableLayout([site]),
    durableLayout([{ ...site, rotation: { x: 0, y: 0, z: 0, w: 1 } }])
  );
  assert.notDeepEqual(
    durableLayout([site]),
    durableLayout([{ ...site, globalPosition: { x: 0, y: 10, z: 0 } }])
  );
});

test('optional first landing input is fresh-only', () => {
  const onArrival = async () => undefined;
  assert.equal(validateScenario({ ...fresh(), onArrival }).onArrival, onArrival);
  assert.throws(() => validateScenario({ ...scenario(), onArrival }), /onArrival/);
  assert.throws(() => validateScenario({ ...fresh(), onArrival: true }), /onArrival/);
});

test('declared gas fixtures use the crafting registry and unknown grants fail before adding', async () => {
  const { fixtureItems } = await import('./colony-session.mjs');
  const store = { createItemFromId: (id, quantity) => (id === 'iron' ? { id, quantity } : null) };
  const load = async () => ({
    createCraftedItem: (id, quantity) => ({ id, quantity, crafted: true }),
  });
  assert.deepEqual(await fixtureItems({ iron: 2, methane: 4, oxygen: 16 }, store, load), {
    iron: { id: 'iron', quantity: 2 },
    methane: { id: 'methane', quantity: 4, crafted: true },
    oxygen: { id: 'oxygen', quantity: 16, crafted: true },
  });
  await assert.rejects(
    fixtureItems({ missing: 1 }, store, load),
    /Unknown fixture inventory item: missing/
  );
  await assert.rejects(
    fixtureItems({ methane: 1 }, store, async () => ({ createCraftedItem: () => null })),
    /Unknown fixture inventory item: methane/
  );
});

test('prepared support deficits are bounded and fixture-only', () => {
  const base = scenario();
  assert.equal(
    validateScenario({ ...base, layout: [{ ...base.layout[0], supportOffset: -0.6 }] }).layout[0]
      .supportOffset,
    -0.6
  );
  for (const supportOffset of [NaN, -1.1, Infinity])
    assert.throws(
      () => validateScenario({ ...base, layout: [{ ...base.layout[0], supportOffset }] }),
      /finite/
    );
});

test('only fixtures may declare an initial durable clock', () => {
  const base = scenario();
  assert.equal(validateScenario({ ...base, clock: 840 }).clock, 840);
  for (const clock of [-1, NaN, Infinity])
    assert.throws(() => validateScenario({ ...base, clock }), /Fixture clock/);
});

const preparedFixture = () => ({
  ...fresh(),
  mode: 'fixture',
  layout: [
    { name: 'source', blueprint: 'storage_depot_01', x: 0, z: 8 },
    { name: 'factory', blueprint: 'replicator_01', x: 16, z: 8 },
  ],
  prepared: {
    nodes: [{ name: 'trunk', x: 8, z: 8, lift: 0 }],
    lines: [
      { kind: 'belt', from: 'source', to: 'trunk', auto: true },
      { kind: 'belt', from: 'trunk', to: 'factory', auto: false, item: 'iron' },
    ],
    stock: { source: { iron: 12, silicon: 8 }, factory: { wire: 3 } },
  },
});

test('prepared fixture declarations allow bounded shared trunks and finite initial buffers', () => {
  const fixture = preparedFixture();
  assert.equal(validateScenario(fixture), fixture);
  assert.equal(validateScenario({ ...fixture, prepared: {} }).prepared.nodes, undefined);
});

test('prepared fixtures reject ambiguous aliases, illegal links and unbounded geometry', () => {
  const fixture = preparedFixture();
  const invalid = [
    null,
    [],
    { queues: {} },
    { nodes: [{ name: 'source', x: 8, z: 8 }] },
    {
      nodes: [
        { name: 'n', x: 8, z: 8 },
        { name: 'n', x: 16, z: 8 },
      ],
    },
    { nodes: [{ name: 'n', x: Infinity, z: 8 }] },
    { nodes: [{ name: 'n', x: 513, z: 0 }] },
    { nodes: [{ name: 'n', x: 8, z: 8, lift: -1 }] },
    { nodes: [{ name: 'n', x: 8, z: 8, lift: 33 }] },
    { nodes: Array.from({ length: 101 }, (_, i) => ({ name: 'n' + i, x: i, z: 0 })) },
    { lines: Array.from({ length: 201 }, () => ({ kind: 'belt', from: 'source', to: 'factory' })) },
    { lines: [{ kind: 'pipe', from: 'source', to: 'factory' }] },
    { lines: [{ kind: 'belt', from: 'missing', to: 'factory' }] },
    { lines: [{ kind: 'belt', from: 'source', to: 'source' }] },
    { lines: [{ kind: 'belt', from: 'source', to: 'factory', auto: 'true' }] },
    { lines: [{ kind: 'belt', from: 'source', to: 'factory', auto: false }] },
    { lines: [{ kind: 'belt', from: 'source', to: 'factory', item: 'Iron Ore' }] },
    { lines: [{ kind: 'wire', from: 'source', to: 'factory', item: 'iron' }] },
    { nodes: fixture.prepared.nodes, lines: [{ kind: 'wire', from: 'source', to: 'trunk' }] },
    {
      lines: [fixture.prepared.lines[0], fixture.prepared.lines[0]],
      nodes: fixture.prepared.nodes,
    },
    {
      lines: [
        { kind: 'wire', from: 'source', to: 'factory' },
        { kind: 'wire', from: 'factory', to: 'source' },
      ],
    },
    { nodes: [{ name: 'far', x: 49, z: 8 }], lines: [{ kind: 'belt', from: 'source', to: 'far' }] },
    {
      nodes: [{ name: 'same', x: 0, z: 8 }],
      lines: [{ kind: 'belt', from: 'source', to: 'same' }],
    },
    { stock: { unknown: { iron: 1 } } },
    { nodes: fixture.prepared.nodes, stock: { trunk: { iron: 1 } } },
    { stock: { factory: { iron: 241 } } },
    { stock: { factory: { iron: 0 } } },
    { stock: { factory: { iron: -1 } } },
    { stock: { factory: { iron: 1.5 } } },
    { stock: { factory: { iron: Number.MAX_SAFE_INTEGER + 1 } } },
    { stock: { factory: { 'Iron Ore': 1 } } },
    { stock: { factory: [] } },
  ];
  for (const prepared of invalid)
    assert.throws(
      () => validateScenario({ ...fixture, prepared }),
      /Prepared/,
      JSON.stringify(prepared)
    );
});

function preparedEngine() {
  const data = { units: {}, lines: [], conveyorJunctions: [] };
  const quotes = [],
    calls = [];
  let next = 0;
  return {
    data,
    quotes,
    calls,
    engine: {
      validatePrepared,
      productionItemIds: () => ['iron', 'silicon', 'wire'],
      bufferCapacity: (blueprint) => (blueprint === 'storage_depot_01' ? 240 : 64),
      bufferPort: { offset: { y: 0.29 } },
      sites: [
        { id: 'a', blueprintId: 'storage_depot_01', position: { x: 100, y: 4, z: 208 } },
        { id: 'b', blueprintId: 'replicator_01', position: { x: 116, y: 4, z: 208 } },
      ],
      player: { x: 100, y: 4, z: 200 },
      ground: () => 4,
      geographic: ({ x, y, z }) => ({ x: x + 3000, y, z: z + 4000 }),
      id: () => String(++next),
      resolveConveyorPort: () => ({ id: 'buffer' }),
      quoteLine(draft, sites, existing, edit, context) {
        quotes.push({ draft, sites, existing: [...existing], edit, ground: context.ground(0, 0) });
        return { issue: '', length: 8, sections: 1 };
      },
      validLine: () => true,
      unitFor(production, id) {
        return (production.units[id] ??= { stock: {}, progress: 0, batches: 0 });
      },
      production: {
        data,
        async transact(operation) {
          calls.push('transact');
          operation({ production: data });
          return true;
        },
      },
    },
  };
}

test('prepared production resolves actual IDs, geographic anchors, quoted spans and stock in one setup transaction', async () => {
  const { fixtureProduction } = await import('./colony-session.mjs');
  const { engine, data, quotes, calls } = preparedEngine();
  const result = await fixtureProduction(
    { prepared: preparedFixture().prepared, aliases: { source: 'a', factory: 'b' } },
    engine
  );
  assert.deepEqual(calls, ['transact']);
  assert.deepEqual(result.nodes, [
    { id: 'prepared-node-1', globalPosition: { x: 3108, y: 4.29, z: 4208 } },
  ]);
  assert.equal(result.aliases.trunk, result.nodes[0].id);
  assert.deepEqual(data.units.a.stock, { iron: 12, silicon: 8 });
  assert.deepEqual(data.units.b.stock, { wire: 3 });
  assert.equal(data.units.a.recipeId, undefined);
  assert.equal(data.units.b.batches, 0);
  assert.equal(data.lines[0].from, 'a');
  assert.equal(data.lines[1].to, 'b');
  assert.equal(data.lines[0].to, data.lines[1].from);
  assert.equal(data.lines[0].auto, true);
  assert.equal(data.lines[1].auto, false);
  assert.equal(data.lines[1].item, 'iron');
  assert.equal(data.lines[0].surveyLength, 8);
  assert.equal(quotes.length, 2);
  assert.equal(quotes[1].existing.length, 1);
  assert.equal(quotes[0].ground, 4);
  assert.deepEqual(result.stock, { a: { iron: 12, silicon: 8 }, b: { wire: 3 } });
});

test('prepared production rejects unknown real items, per-class capacity and bad surveys before writing', async () => {
  const { fixtureProduction } = await import('./colony-session.mjs');
  for (const failure of [
    'stock-item',
    'cargo-item',
    'capacity',
    'port',
    'survey',
    'terrain',
    'anchor',
    'line',
  ]) {
    const { engine, calls } = preparedEngine();
    const fixture = preparedFixture();
    if (failure === 'stock-item') fixture.prepared.stock.factory = { unobtainium: 1 };
    if (failure === 'cargo-item') fixture.prepared.lines[0].item = 'unobtainium';
    if (failure === 'capacity') fixture.prepared.stock.factory = { iron: 65 };
    if (failure === 'port') engine.resolveConveyorPort = () => undefined;
    if (failure === 'survey') engine.quoteLine = () => ({ issue: 'Blocked by another structure' });
    if (failure === 'terrain') engine.ground = () => undefined;
    if (failure === 'anchor') engine.geographic = () => ({ x: Infinity, y: 4, z: 0 });
    if (failure === 'line') engine.validLine = () => false;
    await assert.rejects(
      fixtureProduction(
        { prepared: fixture.prepared, aliases: { source: 'a', factory: 'b' } },
        engine
      ),
      /prepared|Prepared|Terrain|Invalid|Unknown/
    );
    assert.deepEqual(calls, [], failure);
  }
});

test('prepared seeding preserves existing material and reports transaction failure', async () => {
  const { fixtureProduction } = await import('./colony-session.mjs');
  const occupied = preparedEngine();
  occupied.data.units.a = { stock: { iron: 1 } };
  await assert.rejects(
    fixtureProduction(
      { prepared: { stock: { source: { iron: 2 } } }, aliases: { source: 'a' } },
      occupied.engine
    ),
    /cannot replace existing material/
  );
  assert.deepEqual(occupied.data.units.a.stock, { iron: 1 });
  const failed = preparedEngine();
  failed.engine.production.transact = async () => false;
  failed.engine.production.message = 'save unavailable';
  await assert.rejects(
    fixtureProduction({ prepared: {}, aliases: {} }, failed.engine),
    /not saved: save unavailable/
  );
});
