import { expect, it } from 'vitest';
import {
  newProduction,
  unitFor,
  productionItem,
  type ProductionSite,
} from '@/models/machines/Production';
import { planInventoryAddition } from '@/stores/inventoryStore';
import {
  planEarthworkMaterials,
  applyEarthworkMaterials,
} from '@/models/machines/EarthworkMaterials';
const sources = [{ id: 'store', blueprintId: 'storage_depot_01' }] as ProductionSite[];
const draft = () => ({
  production: newProduction(),
  items: planInventoryAddition([], productionItem('regolith', 2), 1).items,
  polarSpent: {},
});
it('uses pack before nearby storage and publishes exact deltas', () => {
  const d = draft();
  unitFor(d.production, 'store').stock.regolith = 10;
  const p = planEarthworkMaterials(d, 5, 0, sources, 1);
  applyEarthworkMaterials(d, p);
  expect(d.items).toHaveLength(0);
  expect(d.production.units.store.stock.regolith).toBe(7);
});
it('puts yield into pack before storage and never partially accepts overflow', () => {
  const d = draft();
  const before = JSON.stringify(d);
  const p = planEarthworkMaterials(d, 0, 1, sources, 1);
  expect(p.storage).toHaveLength(0);
  expect(JSON.stringify(d)).toBe(before);
  const full = draft();
  full.items = planInventoryAddition([], productionItem('iron', 100000), 1).items;
  unitFor(full.production, 'store').stock.iron = 240;
  expect(() => planEarthworkMaterials(full, 0, 1, sources, 1)).toThrow('hold all');
});
it('rejects missing funds without touching any inventory or buffer', () => {
  const d = draft(),
    before = JSON.stringify(d);
  expect(() => planEarthworkMaterials(d, 10, 0, [], 1)).toThrow('Not enough');
  expect(JSON.stringify(d)).toBe(before);
});
