import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useColonyStore } from '@/stores/colonyStore';
const sites = [
  { id: 'home', blueprintId: 'habitat_dome_01', position: { x: 0, y: 0, z: 0 } },
  { id: 'tank', blueprintId: 'water_tank_01', position: { x: 6, y: 0, z: 0 } },
];
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  const c = useColonyStore();
  c.data.settlers = 3;
  c.data.food = 20;
  c.data.stored.tank = 20;
});
it('announces power shortage, preserves people before sixty ticks and evacuates at bounded intervals', () => {
  const c = useColonyStore();
  for (let i = 0; i < 59; i++) c.tick(sites, new Map(), 0, 0);
  expect(c.data.settlers).toBe(3);
  expect(c.data.shortage.remaining).toBe(1);
  expect(c.data.shortageReasons).toContain('Habitat power');
  c.tick(sites, new Map(), 0, 0);
  expect(c.data.settlers).toBe(2);
  for (let i = 0; i < 30; i++) c.tick(sites, new Map(), 0, 0);
  expect(c.data.settlers).toBe(1);
});
it('reload preserves fifteen seconds of grace, while missing jobs or a pad do not evict people', () => {
  let c = useColonyStore();
  for (let i = 0; i < 45; i++) c.tick(sites, new Map(), 0, 0);
  setActivePinia(createPinia());
  c = useColonyStore();
  expect(c.data.shortage.remaining).toBe(15);
  c.tick(sites, new Map(), 1, 0);
  expect(c.data.shortage.active).toBe(false);
  for (let i = 0; i < 90; i++) c.tick(sites, new Map(), 1, 0);
  expect(c.data.settlers).toBe(3);
});
it('does not apply an evacuation that cannot be saved', () => {
  const c = useColonyStore();
  for (let i = 0; i < 59; i++) c.tick(sites, new Map(), 0, 0);
  const save = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('full');
  });
  try {
    c.tick(sites, new Map(), 0, 0);
    expect(c.data.settlers).toBe(3);
    expect(c.data.shortage.remaining).toBe(1);
  } finally {
    save.mockRestore();
  }
  c.tick(sites, new Map(), 0, 0);
  expect(c.data.settlers).toBe(2);
});
