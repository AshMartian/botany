import '@/stores/terrainStore';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { render } from '@testing-library/vue';
import { nextTick } from 'vue';
import { useQuestStore } from '@/stores/questStore';
import { useSupplyStore } from '@/stores/supplyStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useAppStore } from '@/stores/appStore';
import { newOreState, type OreItemId } from '@/models/terrain/UndergroundOre';
import type { SupplySource } from '@/models/machines/SupplyRunway';
import FieldSurvey from '@/views/gui/FieldSurvey.vue';
const source = (id: string, blueprintId: string, kind: string, extra = {}): SupplySource => ({
  id,
  blueprintId,
  kind,
  key: id,
  left: 0,
  capacity: 48,
  seconds: 0,
  active: true,
  critical: true,
  position: { x: 100, y: 0, z: 100 },
  ...extra,
});
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  vi.stubGlobal('scene', undefined);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {
        return undefined;
      }
      disconnect() {
        return undefined;
      }
    }
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it('prioritizes essential replacement over an earlier ore replacement and an uncharged rover', () => {
  const supply = useSupplyStore(),
    c = useColonyStore(),
    q = useQuestStore();
  const ore = source('ore', 'excavator_01', 'Iron Ore'),
    water = source('water', 'water_extractor_01', 'Buried water');
  vi.spyOn(supply, 'sources', 'get').mockReturnValue([ore, water]);
  vi.spyOn(supply, 'replacements', 'get').mockReturnValue(
    [ore, water].map((source) => ({ source, point: undefined }))
  );
  useBuildingStore().placedBuildings = [
    {
      id: 'rover',
      blueprintId: 'hauler_01',
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'test',
    },
  ];
  useProductionStore().data.units.rover = { stock: {}, progress: 0, batches: 0, energyWh: 40 };
  q.completed = q.objectives.filter((row) => !row.optional).map((row) => row.id);
  expect(q.next?.id).toBe('service');
  c.data.shortage = { active: true, remaining: 21, elapsed: 39, evacuated: 0 };
  c.data.shortageReasons = ['Drinking water'];
  expect(q.next?.id).toBe('replace:water');
  c.data.shortageReasons = ['Food'];
  expect(q.next).toMatchObject({ id: 'food', title: 'Restore food supply' });
  c.data.shortageReasons = ['Drinking water', 'Food'];
  expect(q.next?.id).toBe('replace:water');
  c.data.shortage.active = false;
  expect(q.next?.id).toBe('service');
  expect(q.objectives.filter((row) => !row.optional)).toHaveLength(11);
});
it('offers existing water and food goals as transient recovery guidance after their lessons were remembered', () => {
  const c = useColonyStore(),
    q = useQuestStore();
  q.completed = ['water', 'food'];
  c.data.shortage.active = true;
  c.data.shortageReasons = ['Drinking water'];
  expect(q.next).toMatchObject({ id: 'water', title: 'Restore drinking water', complete: false });
  c.data.shortageReasons = ['Food'];
  expect(q.next).toMatchObject({ id: 'food', title: 'Restore food supply', complete: false });
  q.remember();
  expect(q.completed).toEqual(['water', 'food']);
  expect(q.objectives.find((row) => row.id === 'food')?.complete).toBe(true);
  expect(q.objectives.filter((row) => !row.optional)).toHaveLength(11);
  c.data.shortage.active = false;
  expect(q.next?.id).toBe('gather');
});
it.each<OreItemId>(['iron_ore', 'silica_ore'])(
  'requires recovered %s rather than overburden or a different ore for replacement completion',
  (itemId) => {
    const p = useProductionStore(),
      q = useQuestStore(),
      supply = useSupplyStore();
    const old = source('old', 'excavator_01', itemId === 'iron_ore' ? 'Iron Ore' : 'Silica Ore', {
      oreDepositId: 'old-vein',
    });
    const fresh = source('fresh', 'excavator_01', old.kind, {
      key: 'fresh-vein',
      left: 48,
      oreDepositId: 'fresh-vein',
    });
    vi.spyOn(supply, 'sources', 'get').mockReturnValue([old, fresh]);
    vi.spyOn(supply, 'replacements', 'get').mockReturnValue([{ source: old, point: undefined }]);
    p.data.ore = newOreState();
    p.data.ore.deposits['fresh-vein'] = {
      id: 'fresh-vein',
      itemId,
      center: { x: 100, y: -8, z: 100 },
      radius: 3.7,
      capacity: 48,
      spent: 0,
      surfaceY: 0,
    };
    p.data.units.fresh = {
      stock: { [itemId]: 3 },
      progress: 0,
      batches: 0,
      produced: { regolith: 10, [itemId === 'iron_ore' ? 'silica_ore' : 'iron_ore']: 1 },
    };
    const complete = () => q.objectives.find((row) => row.id === 'replace:old')?.complete;
    expect(complete()).toBe(false);
    const produced = p.data.units.fresh.produced;
    if (!produced) throw Error('Missing production fixture');
    produced[itemId] = 1;
    expect(complete()).toBe(true);
    delete p.data.ore.deposits['fresh-vein'];
    expect(complete()).toBe(false);
  }
);
it('replaces ordinary Next text with live shortage reasons and countdown, then returns to the normal HUD', async () => {
  const c = useColonyStore();
  useAppStore().isWorldLoading = false;
  const view = render(FieldSurvey);
  expect(view.queryByTestId('essential-shortage-alert')).toBeNull();
  expect(view.container.textContent).toContain('Next:');
  c.data.shortage = { active: true, remaining: 21, elapsed: 39, evacuated: 0 };
  c.data.shortageReasons = ['Drinking water', 'Food'];
  await nextTick();
  expect(view.getByRole('alert').textContent).toContain('Drinking water · Food unavailable');
  expect(view.getByRole('alert').textContent).toContain('Evacuation in 00:21');
  expect(view.getByRole('alert').textContent).toContain('B for guide');
  expect(view.container.textContent).not.toContain('Next:');
  c.data.shortage.remaining = 1;
  await nextTick();
  expect(view.getByRole('alert').textContent).toContain('00:01');
  c.data.shortage.active = false;
  await nextTick();
  expect(view.queryByRole('alert')).toBeNull();
  expect(view.container.textContent).toContain('Next:');
});
