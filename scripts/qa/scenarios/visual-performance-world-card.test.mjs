import test from 'node:test';
import assert from 'node:assert/strict';
import scenario, { worldCardCustody, worldCardProfiles } from './visual-performance-world-card.mjs';
test('world-card continuation requires saved evidence and never seeds a layout or inventory', () => {
  assert.throws(() => scenario({}), /Requires exact/);
  const s = scenario({ resume: 'save.json', 'prior-report': 'report.json' });
  assert.equal(s.mode, 'fixture');
  assert.equal(s.timeout, 240000);
  assert.equal(s.layout, undefined);
  assert.equal(s.inventory, undefined);
});
test('world-card touch covers portrait then short landscape, compact is explicit', () => {
  assert.deepEqual(worldCardProfiles(false), [{ width: 1280, height: 820 }]);
  assert.deepEqual(worldCardProfiles(true), [
    { width: 390, height: 844 },
    { width: 844, height: 390 },
  ]);
  assert.deepEqual(worldCardProfiles(true, { compact: 'true' }).at(-1), {
    width: 320,
    height: 568,
  });
});
test('custody permits walking pose change but detects resources, drill, route and anchor changes', () => {
  const s = {
    inventory: { wire: 3 },
    production: {
      units: { c: { drill: { held: 1 } } },
      lines: [{ id: 'paid', fromId: 'a', toId: 'b' }],
    },
    sites: [{ id: 'c', blueprintId: 'terr_c', globalPosition: { x: 1, y: 2, z: 3 }, rotation: 90 }],
    geographicPlayer: { x: 1, z: 2 },
  };
  const moved = structuredClone(s);
  moved.geographicPlayer.x += 12;
  assert.deepEqual(worldCardCustody(s), worldCardCustody(moved));
  for (const alter of [
    (x) => x.inventory.wire++,
    (x) => x.production.units.c.drill.held++,
    (x) => (x.production.lines[0].toId = 'c'),
    (x) => x.sites[0].globalPosition.y++,
  ]) {
    const changed = structuredClone(s);
    alter(changed);
    assert.notDeepEqual(worldCardCustody(s), worldCardCustody(changed));
  }
});
test('alternate evidence disk preserves default and refuses existing labels before browser startup', async () => {
  const fs = await import('node:fs/promises'),
    path = await import('node:path'),
    { runColonyScenario } = await import('../colony-session.mjs'),
    root = await fs.mkdtemp('/dev/shm/tt-evidence-root-test-'),
    label = 'audit-evidence-refusal-' + process.pid,
    defaultOut = path.resolve('playtest-results/colony', label),
    scenario = { mode: 'fixture', hypothesis: 'Preflight only', async run() {} };
  for (const [out, options] of [
    [path.join(root, label), { 'evidence-root': root }],
    [defaultOut, {}],
  ]) {
    await fs.mkdir(out, { recursive: true });
    const sentinel = path.join(out, 'owned-sentinel');
    await fs.writeFile(sentinel, 'keep existing evidence');
    try {
      await assert.rejects(runColonyScenario(scenario, { label, ...options }), { code: 'EEXIST' });
      assert.equal(await fs.readFile(sentinel, 'utf8'), 'keep existing evidence');
    } finally {
      await fs.unlink(sentinel);
      await fs.rmdir(out);
    }
  }
  await fs.rmdir(root);
});
