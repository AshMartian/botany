import { ColonyDraft } from '@/services/ColonySession';
import { initial } from '@/models/ColonyState';
import { expect, it } from 'vitest';
import { stageMaterials, localStorageSites } from '@/models/machines/MaterialAccess';
import { newProduction, unitFor } from '@/models/machines/Production';
import type { ProductionDraft } from '@/stores/inventoryStore';
const zone = {
  id: 'zone',
  blueprintId: 'storage_depot_01',
  position: { x: 0, y: 0, z: 0 },
  globalPosition: { x: 100, y: 0, z: 200 },
};
function draft(): ProductionDraft {
  const production = newProduction();
  unitFor(production, 'zone').stock = { iron: 3, regolith: 10 };
  return { production, items: [], colony: new ColonyDraft(initial()), polarSpent: {} };
}
it('stages the complete funded order once and never counts distant or machine buffers', () => {
  const d = draft();
  stageMaterials(d, { Iron: 2, Regolith: 3 }, [zone], 81);
  expect(d.items.map((i) => [i.id, i.quantity])).toEqual([
    ['iron', 2],
    ['regolith', 3],
  ]);
  expect(d.production.units.zone.stock).toEqual({ iron: 1, regolith: 7 });
  expect(
    localStorageSites(
      [zone, { ...zone, id: 'machine', blueprintId: 'replicator_01' }],
      { x: 401, y: 0, z: 200 },
      { x: 0, z: 0 }
    )
  ).toEqual([]);
});
it('rejects a partial-capacity or insufficient order without withdrawing any stock', () => {
  for (const [cost, capacity] of [
    [{ Iron: 2, Regolith: 3 }, 1],
    [{ Iron: 4 }, 81],
  ] as const) {
    const d = draft();
    expect(() => stageMaterials(d, cost, [zone], capacity)).toThrow();
    expect(d.items).toEqual([]);
    expect(d.production.units.zone.stock).toEqual({ iron: 3, regolith: 10 });
  }
});
