import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { readPolarRouteDiagnostic } from './polar-route-diagnostic.mjs';

// Navigation now imports the road network. Bundle its real dependency graph;
// transpiling only the entry leaves relative imports unresolved in a data URL.
const bundle = await build({
  configFile: false,
  logLevel: 'silent',
  resolve: { alias: { '@': fileURLToPath(new URL('../../src', import.meta.url)) } },
  build: {
    write: false,
    minify: false,
    lib: {
      entry: fileURLToPath(
        new URL('../../src/models/machines/GroundNavigation.ts', import.meta.url)
      ),
      formats: ['es'],
    },
  },
});
const code = [bundle]
  .flat()
  .flatMap((result) => result.output)
  .find((file) => file.type === 'chunk' && file.isEntry).code;
const navigation = await import(
  'data:text/javascript;base64,' + Buffer.from(code).toString('base64')
);
function fixture(kind = 'player') {
  const frame = {
    id: 'north',
    project: (p) => ({ x: (p.x - 5000) / 100, z: p.z }),
    unproject: (p) => ({ x: p.x * 100 + 5000, z: p.z }),
  };
  const address = (x, z) => ({ ...frame.unproject({ x, z }), y: 0 });
  const sites = [
    { id: 'd', blueprintId: 'hauler_01', position: address(0, 0), globalPosition: address(0, 0) },
    {
      id: 'c',
      blueprintId: 'excavator_01',
      position: address(0, 12),
      globalPosition: address(0, 12),
    },
  ];
  const state = {
    units: {
      d: {
        sourceId: 'c',
        destinationId: 'c',
        status: 'Dock blocked',
        motion: { position: address(0, 0) },
      },
      c: { stock: { iron_ore: 6 } },
    },
  };
  const actor = {
    id: kind === 'resident' ? 'resident-1' : kind,
    ...address(kind === 'far' ? 50 : 0, kind === 'far' ? 50 : 0),
    radius: kind === 'player' ? 0.65 : 1,
  };
  const modules = {
    '/src/stores/productionStore.ts': { useProductionStore: () => ({ data: state }) },
    '/src/stores/buildingStore.ts': { useBuildingStore: () => ({ placedBuildings: sites }) },
    '/src/models/building/BuildRegistry.ts': {
      BuildRegistry: { getById: () => ({ footprintRadius: 2 }) },
    },
    '/src/models/machines/Spatial.ts': { worldPosition: (s) => ({ ...s.globalPosition }) },
    '/src/models/machines/GroundNavigation.ts': navigation,
    '/src/services/RoverService.ts': {
      sceneGroundNavigation: () => ({
        engineOrigin: { x: 5000, z: 0, chart: 'north' },
        ground: { frame, sample: () => 0, obstacles: [actor] },
      }),
    },
  };
  const scene = {
    transformNodes:
      kind === 'resident'
        ? [{ id: actor.id, metadata: { resident: true }, isEnabled: () => true }]
        : [],
  };
  const page = {
    evaluate: async (fn, id) => {
      const replaced = fn
        .toString()
        .replace(/import\('([^']+)'\)/g, (_, path) => `__modules[${JSON.stringify(path)}]`);
      return new Function('window', '__modules', 'id', `return (${replaced})(id);`)(
        { scene, fetch: async () => ({ ok: true, text: async () => code }) },
        modules,
        id
      );
    },
  };
  return { page, state, sites };
}
test('projects every obstacle and separates a player block without modifying gameplay', async () => {
  const f = fixture(),
    before = JSON.stringify({ state: f.state, sites: f.sites });
  const result = await readPolarRouteDiagnostic(f.page, 'd');
  assert.equal(result.actualPlan.status, 'blocked');
  assert.equal(result.variants.current.plan.status, 'blocked');
  assert.equal(result.variants.noPlayer.plan.status, 'ready');
  assert.equal(result.variants.noResidents.plan.status, 'blocked');
  assert.equal(result.variants.staticOnly.plan.status, 'ready');
  assert.equal(result.allObstacles.find((o) => o.kind === 'player').roverGap, -2.6);
  assert.equal(result.dock.metric.z, 12);
  assert.equal(result.variants.current.candidates.length, 12);
  assert.equal(result.terrainProbes.radial.length, 80);
  assert.equal(result.terrainProbes.grid.points.length, 289);
  assert.equal(result.terrainProbes.plannerVariants.error, undefined);
  assert.equal(JSON.stringify({ state: f.state, sites: f.sites }), before);
});
test('private margin and grid variants preserve collision/grade and validate their returned edges', async () => {
  const result = await readPolarRouteDiagnostic(fixture('far').page, 'd');
  for (const name of ['widerMargin', 'finerGrid']) {
    const variant = result.terrainProbes.plannerVariants[name];
    assert.equal(variant.plan.status, 'ready');
    assert.equal(variant.allEdgesValidated, true);
    assert.ok(variant.edges.length > 0);
  }
  assert.ok(result.terrainProbes.radial.some((probe) => probe.clear && probe.terrainClear));
});
test('distinguishes resident clearance from player clearance', async () => {
  const result = await readPolarRouteDiagnostic(fixture('resident').page, 'd');
  assert.equal(result.variants.current.plan.status, 'blocked');
  assert.equal(result.variants.noPlayer.plan.status, 'blocked');
  assert.equal(result.variants.noResidents.plan.status, 'ready');
  assert.equal(result.variants.staticOnly.plan.status, 'ready');
});
test('retains a static resource obstruction in every plan variant', async () => {
  const result = await readPolarRouteDiagnostic(fixture('rock').page, 'd');
  for (const variant of Object.values(result.variants))
    assert.equal(variant.plan.status, 'blocked');
  assert.equal(result.allObstacles.find((o) => o.id === 'rock').kind, 'resource');
});
