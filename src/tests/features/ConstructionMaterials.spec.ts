import { ColonyDraft } from '@/services/ColonySession';
import { initial } from '@/models/ColonyState';
import { expect, it } from 'vitest';
import {
  canFund,
  localStorageSites,
  payConstructionMaterials,
  refundConstructionMaterials,
  STORAGE_ACCESS_RADIUS,
} from '@/models/machines/MaterialAccess';
import { restoreConstructionPayments } from '@/models/machines/ConstructionPayment';
import { newProduction, productionItem, unitFor } from '@/models/machines/Production';
import type { ProductionDraft, InventoryItemWithPosition } from '@/stores/inventoryStore';
const zone = (id: string, x = 0) => ({
  id,
  blueprintId: 'storage_depot_01',
  position: { x, y: 0, z: 0 },
  globalPosition: { x, y: 0, z: 0 },
});
const stack = (id: string, q: number, index = 0): InventoryItemWithPosition => ({
  ...productionItem(id, q),
  stackId: id + '-' + index,
  position: { type: 'inventory', index },
});
function draft(): ProductionDraft {
  return {
    production: newProduction(),
    items: [],
    colony: new ColonyDraft(initial()),
    polarSpent: {},
    constructionPayments: {},
  };
}
const identity = { id: 'paid-building', playerId: 'builder' };
it('pays directly from storage with a completely full unrelated personal inventory', () => {
  const d = draft();
  d.items = [stack('water', 1)];
  unitFor(d.production, 'a').stock = { iron: 4, regolith: 3 };
  payConstructionMaterials(d, { Iron: 4, Regolith: 3 }, [zone('a')], identity);
  expect(d.items).toEqual([stack('water', 1)]);
  expect(d.production.units.a.stock).toEqual({ iron: 0, regolith: 0 });
  expect(d.constructionPayments?.[identity.id].personal).toEqual([]);
});
it('splits one exact debit across personal stacks and deterministic nearby storage sources', () => {
  const d = draft();
  d.items = [stack('iron', 1), stack('water', 1, 1)];
  unitFor(d.production, 'a').stock = { iron: 2 };
  unitFor(d.production, 'b').stock = { iron: 3 };
  const receipt = payConstructionMaterials(
    d,
    { Iron: 4 },
    [zone('b'), zone('a'), zone('a')],
    identity
  );
  expect(receipt.personal.map((i) => [i.stackId, i.quantity])).toEqual([['iron-0', 1]]);
  expect(receipt.storage).toEqual([
    { source: 'a', itemId: 'iron', quantity: 2 },
    { source: 'b', itemId: 'iron', quantity: 1 },
  ]);
  expect(d.production.units.a.stock.iron).toBe(0);
  expect(d.production.units.b.stock.iron).toBe(2);
  expect(d.items).toEqual([stack('water', 1, 1)]);
  expect(() => payConstructionMaterials(d, { Iron: 1 }, [zone('b')], identity)).toThrow(
    /already pending/
  );
});
it('uses 300 metres and excludes disabled, distant and non-storage buffers', () => {
  expect(STORAGE_ACCESS_RADIUS).toBe(300);
  const sites = [
    zone('edge', 300),
    zone('far', 300.1),
    zone('off', 20),
    { ...zone('machine', 2), blueprintId: 'replicator_01' },
  ];
  expect(
    localStorageSites(sites, { x: 0, y: 0, z: 0 }, { x: 0, z: 0 }, { off: true }).map((s) => s.id)
  ).toEqual(['edge']);
});
it('validates the whole cost and aliases before debiting any source', () => {
  const d = draft();
  unitFor(d.production, 'a').stock = { iron: 3 };
  const original = structuredClone(d);
  expect(canFund({ Iron: 2, iron: 2 }, [], d.production, [zone('a')])).toBe(false);
  expect(() => payConstructionMaterials(d, { Iron: 2, iron: 2 }, [zone('a')], identity)).toThrow();
  expect(d).toEqual(original);
});
it('refunds source deltas while preserving later stock instead of restoring a stale whole snapshot', () => {
  const d = draft();
  d.items = [stack('iron', 1)];
  unitFor(d.production, 'a').stock = { iron: 3 };
  const receipt = payConstructionMaterials(d, { Iron: 3 }, [zone('a')], identity);
  d.production.units.a.stock.iron += 4;
  refundConstructionMaterials(d, receipt, new Set(['a']), 1);
  expect(d.items).toEqual([stack('iron', 1)]);
  expect(d.production.units.a.stock.iron).toBe(7);
  refundConstructionMaterials(d, receipt, new Set(['a']), 1);
  expect(d.production.units.a.stock.iron).toBe(7);
  expect(d.items).toEqual([stack('iron', 1)]);
  expect(d.constructionPayments).toEqual({});
});
it('retains a durable claim if the original storage was deleted; never recreates it', () => {
  const d = draft();
  unitFor(d.production, 'a').stock = { iron: 3 };
  const r = payConstructionMaterials(d, { Iron: 2 }, [zone('a')], identity);
  delete d.production.units.a;
  expect(() => refundConstructionMaterials(d, r, new Set(), 1)).toThrow(/original Storage/);
  expect(d.production.units.a).toBeUndefined();
  expect(
    restoreConstructionPayments(JSON.parse(JSON.stringify(d.constructionPayments)))[r.id]
  ).toEqual(r);
});
it('retains full-pack recovery until a slot is free, preserving the original personal stack identity', () => {
  const d = draft();
  d.items = [stack('iron', 1)];
  const receipt = payConstructionMaterials(d, { Iron: 1 }, [], identity);
  d.items = [stack('water', 1)];
  expect(() => refundConstructionMaterials(d, receipt, new Set(), 1)).toThrow(/clear a personal/);
  expect(d.constructionPayments?.[receipt.id]).toEqual(receipt);
  expect(d.items).toEqual([stack('water', 1)]);
  d.items = [];
  refundConstructionMaterials(d, receipt, new Set(), 1);
  expect(d.items).toEqual([stack('iron', 1)]);
  expect(d.constructionPayments).toEqual({});
});
it('keeps a paid kit personal while fill material comes directly from storage', () => {
  const d = draft();
  d.items = [stack('wind_turbine_kit', 1)];
  unitFor(d.production, 'a').stock = { regolith: 3 };
  const r = payConstructionMaterials(d, { Regolith: 3 }, [zone('a')], {
    ...identity,
    kit: { stackId: d.items[0].stackId, blueprintId: 'wind_turbine_01' },
  });
  expect(d.items).toEqual([]);
  expect(r.personal[0].placeableBlueprintId).toBe('wind_turbine_01');
  refundConstructionMaterials(d, r, new Set(['a']), 1);
  expect(d.items[0].id).toBe('wind_turbine_kit');
  expect(d.production.units.a.stock.regolith).toBe(3);
});

it('keeps compensation durable when inventory capacity cannot accept even the original personal slot', () => {
  const d = draft();
  d.items = [stack('iron', 1)];
  const receipt = payConstructionMaterials(d, { Iron: 1 }, [], identity);
  expect(() => refundConstructionMaterials(d, receipt, new Set(), 0)).toThrow(/clear a personal/);
  expect(d.items).toEqual([]);
  expect(d.constructionPayments?.[receipt.id]).toEqual(receipt);
});
