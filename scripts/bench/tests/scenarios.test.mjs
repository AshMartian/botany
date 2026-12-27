import test from 'node:test';
import assert from 'node:assert/strict';
import { createFixturePlan, materializeFixture, setupScenario } from '../scenarios.mjs';

test('fixed scenario plans have reproducible IDs and workload counts independent of wall clock', () => {
  for (const [scenarioId, count] of [
    ['empty', 0],
    ['starter', 6],
    ['developed', 32],
  ]) {
    const first = createFixturePlan({ scenarioId, seed: 42 });
    assert.deepEqual(createFixturePlan({ scenarioId, seed: 42 }), first);
    assert.equal(first.structures.length, count);
    assert.equal(new Set(first.structures.map((row) => row.id)).size, count);
    assert.equal(first.expectedCounts.residents, 0);
  }
  assert.notDeepEqual(
    createFixturePlan({ scenarioId: 'starter', seed: 42 }).structures.map((row) => row.id),
    createFixturePlan({ scenarioId: 'starter', seed: 43 }).structures.map((row) => row.id)
  );
});
test('materialized fixture anchors match the sampled terrain and fingerprint the entire save fixture', () => {
  const plan = createFixturePlan({ scenarioId: 'starter', seed: 42 });
  const heights = plan.structures.map((_, index) => 100 + index);
  const fixture = materializeFixture(plan, heights);
  assert.equal(fixture.buildings[0].position.y, 100);
  assert.equal(fixture.buildings[0].globalPosition.x, 64 + plan.structures[0].offset.x);
  assert.equal(fixture.buildings[0].globalPosition.z, 64 + plan.structures[0].offset.z);
  assert.equal(fixture.fixtureFingerprint, materializeFixture(plan, heights).fixtureFingerprint);
  assert.notEqual(
    fixture.fixtureFingerprint,
    materializeFixture(
      plan,
      heights.map((height) => height + 1)
    ).fixtureFingerprint
  );
  assert.equal(
    fixture.inventory.reduce((sum, row) => sum + row.quantity, 0),
    40
  );
  assert.equal(fixture.colony.settlers, 0);
  assert.deepEqual(fixture.colony.residents, []);
});
test('invalid fixture identities and missing terrain samples fail instead of silently changing workload', () => {
  assert.throws(() => createFixturePlan({ scenarioId: 'unknown' }), /scenario/i);
  assert.throws(() => createFixturePlan({ scenarioId: 'starter', seed: NaN }), /seed/i);
  const plan = createFixturePlan({ scenarioId: 'starter', seed: 42 });
  assert.throws(() => materializeFixture(plan, []), /terrain/i);
  assert.throws(() => materializeFixture(plan, [0, 1, 2, 3, 4, NaN]), /terrain/i);
});
test('scenario setup refuses non-owned or pre-navigated contexts before writing any saves', async () => {
  const page = { url: () => 'about:blank', context: () => ({ pages: () => [page] }) };
  await assert.rejects(
    setupScenario(page, { scenarioId: 'starter', url: 'http://localhost:4175' }),
    /isolated/i
  );
  const navigated = { ...page, url: () => 'http://localhost:4175' };
  await assert.rejects(
    setupScenario(navigated, {
      scenarioId: 'starter',
      url: 'http://localhost:4175',
      isolatedContext: true,
    }),
    /blank/i
  );
});
