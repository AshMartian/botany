import { seedColony, failRecord, freshStorage } from '../persistence/gameStorage';
import '@/stores/terrainStore';
import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useColonyStore } from '@/stores/colonyStore';

freshStorage();
const sites = [
  { id: 'home', blueprintId: 'habitat_dome_01', position: { x: 0, y: 0, z: 0 } },
  { id: 'tank', blueprintId: 'water_tank_01', position: { x: 6, y: 0, z: 0 } },
];
beforeEach(async () => {
  localStorage.clear();
  setActivePinia(createPinia());
  const c = useColonyStore();
  c.data.settlers = 3;
  c.data.food = 20;
  c.data.stored.tank = 20;
  await seedColony();
});
it('announces power shortage, preserves people before sixty ticks and evacuates at bounded intervals', async () => {
  const c = useColonyStore();
  for (let i = 0; i < 59; i++) await c.tick(sites, new Map(), 0, 0);
  expect(c.data.settlers).toBe(3);
  expect(c.data.shortage.remaining).toBe(1);
  expect(c.data.shortageReasons).toContain('Habitat power');
  await c.tick(sites, new Map(), 0, 0);
  expect(c.data.settlers).toBe(2);
  for (let i = 0; i < 30; i++) await c.tick(sites, new Map(), 0, 0);
  expect(c.data.settlers).toBe(1);
});
it('reload preserves fifteen seconds of grace, while missing jobs or a pad do not evict people', async () => {
  let c = useColonyStore();
  for (let i = 0; i < 45; i++) await c.tick(sites, new Map(), 0, 0);
  setActivePinia(createPinia());
  c = useColonyStore();
  expect(c.data.shortage.remaining).toBe(15);
  await c.tick(sites, new Map(), 1, 0);
  expect(c.data.shortage.active).toBe(false);
  for (let i = 0; i < 90; i++) await c.tick(sites, new Map(), 1, 0);
  expect(c.data.settlers).toBe(3);
});
it('does not apply an evacuation that cannot be saved', async () => {
  const c = useColonyStore();
  for (let i = 0; i < 59; i++) await c.tick(sites, new Map(), 0, 0);
  const save = failRecord();
  try {
    await c.tick(sites, new Map(), 0, 0);
    expect(c.data.settlers).toBe(3);
    expect(c.data.shortage.remaining).toBe(1);
  } finally {
    save.mockRestore();
  }
  await c.tick(sites, new Map(), 0, 0);
  expect(c.data.settlers).toBe(2);
});
