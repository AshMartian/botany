import { hydrateRecords } from '@/services/GameRecords';
import { seedColony, freshStorage } from '../persistence/gameStorage';
import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { test, expect, beforeEach } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  EXTRACTOR,
  SEEDER,
  PIPE,
  TANK,
  LANDER,
  FARM,
  Site,
  survey,
  CELL,
  routeWater,
} from '@/models/machines/Irrigation';
import { useColonyStore, readiness } from '@/stores/colonyStore';

freshStorage();
const site = (id: string, blueprintId: string, x = 0): Site => ({
  id,
  blueprintId,
  position: { x, y: 0, z: 0 },
});
beforeEach(async () => {
  localStorage.removeItem('terraform-colony-v1');
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('colony-test');
  await useInventoryStore().initializeInventory('colony-test');
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  await db.put('player-inventories', [], 'colony-test');
  db.close();
  useInventoryStore().items = [];
});
test('two wells share a finite deposit and cannot duplicate the last water', async () => {
  const c = useColonyStore(),
    d = c.data;
  const sites = [site('p1', EXTRACTOR, -2), site('p2', EXTRACTOR, 2), site('t', TANK, 7)];
  // Isolate one finite lens within the shared nine-cell intake.
  for (let z = -1; z <= 1; z++)
    for (let x = -1; x <= 1; x++) {
      if (!x && !z) continue;
      const cell = survey({ x: x * CELL, z: z * CELL });
      d.spent[cell.key] = cell.capacity;
    }
  await seedColony();
  for (let i = 0; i < 120; i++)
    await c.tick(sites, routeWater(sites, {}, 1, d.spent, d.stored), 1, 0);
  expect(d.stored.t).toBeCloseTo(12);
  expect(survey({ x: -1, z: 0 }, d.spent).left).toBe(0);
  expect(d.stored.t).toBeCloseTo(d.spent['0,0']);
});
test('junction cut isolates downstream tank, which supplies a bed until empty', async () => {
  const c = useColonyStore(),
    d = c.data;
  const sites = [
    site('p', EXTRACTOR),
    site('j', PIPE, 16),
    site('t', TANK, 32),
    site('b', SEEDER, 48),
  ];
  for (let i = 0; i < 10; i++)
    await c.tick(sites, routeWater(sites, {}, 1, d.spent, d.stored), 1, 0);
  expect(d.stored.t).toBeCloseTo(2 / 3);
  d.disabled.j = true;
  await seedColony();
  for (let i = 0; i < 40; i++)
    await c.tick(sites, routeWater(sites, d.disabled, 1, d.spent, d.stored), 1, 0);
  expect(d.stored.t).toBeCloseTo(0);
  expect(sites[3].irrigatedLitres).toBeCloseTo(1);
  expect(Object.values(d.spent).reduce((sum, amount) => sum + amount, 0)).toBeCloseTo(1);
});
test('storage stops pumping at capacity and no power stops production', () => {
  const sites = [site('p', EXTRACTOR), site('t', TANK, 6)];
  expect(routeWater(sites, {}, 1, {}, { t: 96 }).get('p')?.drawn).toBe(0);
  expect(routeWater(sites, {}, 0).get('p')?.drawn).toBe(0);
});
test('growth awards XP once and upgrades require a parent', async () => {
  const c = useColonyStore(),
    d = c.data;
  const sites = [site('p', EXTRACTOR), site('b', SEEDER, 4)];
  for (let i = 0; i < 100; i++) await c.tick(sites, routeWater(sites, {}, 1, d.spent), 1, 0);
  expect(d.xp).toBe(10);
  await c.earn(10);
  await c.upgrade('pumping');
  expect(d.upgrades).toEqual([]);
  await c.upgrade('prospecting');
  await c.upgrade('pumping');
  expect(d.xp).toBe(0);
});
test('flights pause without power, wait for unloading and settlers require services', async () => {
  const c = useColonyStore(),
    d = c.data;
  const sites = [
    site('l', LANDER),
    site('h', 'habitat_dome_01'),
    site('f', FARM),
    site('r', 'commons_01'),
    site('t', TANK),
  ];
  await c.setRoute('l', 'iron');
  d.stored.t = 10;
  d.food = 4;
  await seedColony();
  for (let i = 0; i < 60; i++) await c.tick(sites, new Map(), 0, 0);
  expect(d.flights.l.elapsed).toBe(0);
  expect(d.settlers).toBe(0);
  expect(readiness(sites, { r: true }, d.stored, d.food, 1).capacity).toBe(0);
  for (let i = 0; i < 125; i++) await c.tick(sites, new Map(), 1, 4);
  expect(d.flights.l.waiting).toBe(4);
  expect(d.settlers).toBe(3);
  expect(d.food).toBeLessThan(4);
  setActivePinia(createPinia());
  expect(useColonyStore().data.flights.l.waiting).toBe(4);
});

test('pinned pipe inlets stay isolated when their source goes offline', () => {
  const sites = [site('a', EXTRACTOR), site('b', EXTRACTOR, 10), site('s', SEEDER, 1)];
  const flow = (disabled: Record<string, boolean>) =>
    routeWater(sites, disabled, 1, {}, {}, 1, true, { s: 'b' }).get('s');
  expect(flow({})?.source?.id).toBe('b');
  expect(flow({ b: true })?.litresPerMinute).toBe(0);
});
test('foundation snaps domes, bounds smaller modules and rejects stacking pads', async () => {
  const { snapFoundation } = await import('@/services/BuildingPlacementService');
  const { Vector3 } = await import('@babylonjs/core');
  const pad = site('deck', 'terrain_pad_01', 10);
  const hit = new Vector3(14, 5, 0);
  const dome = snapFoundation([pad], { id: 'habitat_dome_01', footprintRadius: 3.5 }, hit);
  expect(dome?.point.asArray()).toEqual([10, 0.32, 0]);
  expect(snapFoundation([pad], { id: TANK, footprintRadius: 1.5 }, hit)?.point.x).toBe(12.25);
  expect(snapFoundation([pad], { id: 'terrain_pad_01' }, hit)).toBeUndefined();
  expect(snapFoundation([pad], { id: TANK }, Vector3.Zero())).toBeUndefined();
});

test('a full hold blocks unloading and digging without destroying cargo or charge', async () => {
  const c = useColonyStore();
  const { useInventoryStore } = await import('@/stores/inventoryStore');
  const inv = useInventoryStore();
  inv.maxInventorySize = 0;
  c.data.charge = 120;
  await seedColony();
  await c.setRoute('pad', 'wire');
  c.data.flights.pad.waiting = 4;
  await seedColony();
  await c.unload('pad');
  await c.dig('shaft', 0, 0);
  expect(c.data.flights.pad.waiting).toBe(4);
  expect(c.data.mines.shaft).toBeUndefined();
  expect(c.data.charge).toBe(120);
});

test('one shipment clears the runway and exhausts starter aid', async () => {
  const c = useColonyStore();
  const { useInventoryStore } = await import('@/stores/inventoryStore');
  const inv = useInventoryStore();
  await c.setRoute('pad', 'iron');
  const sites = [site('pad', LANDER)];
  for (let i = 0; i < 60; i++) await c.tick(sites, new Map(), 1, 0);
  await c.unload('pad');
  await c.unload('pad');
  expect(inv.items.find((item) => item.id === 'iron')?.quantity).toBe(4);
  expect(c.equipment.pack.Jets).toBe('');
  await c.tick(sites, new Map(), 1, 0);
  expect(c.data.flights.pad.elapsed).toBe(0);
  expect(c.data.aidState).toBe('used');
});

test('restores a tank holding more than the old 24 L limit', async () => {
  const colony = useColonyStore();
  colony.data.stored.tank = 80;
  await seedColony();
  setActivePinia(createPinia());
  expect(useColonyStore().data.stored.tank).toBe(80);
});

test('old saves count installed upgrades and retain arm unlocks after spending XP', async () => {
  localStorage.setItem(
    'terraform-colony-v1',
    JSON.stringify({ xp: 5, upgrades: ['prospecting'], paint: '#ff5500' })
  );
  await hydrateRecords();
  useColonyStore().$reset();
  const c = useColonyStore();
  expect(c.level).toBe(2);
  expect(c.equipment.left.Scanner).toBe('');
  expect(c.equipment.pack.Jets).toBeTruthy();
  c.data.left = 'Scanner';
  await seedColony();
  await c.upgrade('mining');
  expect(c.data.xp).toBe(0);
  setActivePinia(createPinia());
  const restored = useColonyStore();
  expect(restored.level).toBe(2);
  expect(restored.data).toMatchObject({ paint: '#ff5500', left: 'Scanner', width: 100 });
});

test('helmet removal requires the powered interior and respects airlock heading', async () => {
  const { crewRoute } = await import('@/services/CrewRoute');
  for (let berth = 0; berth < 4; berth++) {
    const time = 36 - 6 * berth;
    expect(crewRoute(time, berth, 0, true)).toMatchObject({
      sealed: false,
      floor: 1,
      moving: false,
    });
    expect(crewRoute(time, berth, 0, false).sealed).toBe(true);
    const outdoor = crewRoute(time + 12, berth, Math.PI / 2, true);
    expect(outdoor.sealed).toBe(true);
    expect(outdoor.x).toBeCloseTo(5.5);
  }
});

test('failed durable grants preserve waiting cargo and drill charge until a successful retry', async () => {
  const colony = useColonyStore();
  const { useInventoryStore } = await import('@/stores/inventoryStore');
  const { vi } = await import('vitest');
  const inventory = useInventoryStore();
  // addItem reports zero when a full-hold race or storage failure rejects the grant.
  const add = vi.spyOn(inventory, 'addItem').mockResolvedValue(0);
  const transaction = vi
    .spyOn(inventory, 'productionTransaction')
    .mockResolvedValue({ success: false, message: 'Storage failed; retry.' });
  try {
    await colony.setRoute('pad', 'iron');
    colony.data.flights.pad.waiting = 4;
    colony.data.charge = 120;
    await seedColony();
    await colony.unload('pad');
    expect(colony.data.flights.pad.waiting).toBe(4);
    expect(colony.data.landed).toBe(false);
    expect(colony.message).toMatch(/save|storage|retry/i);
    expect(colony.busy).toBe(false);
    await colony.dig('shaft', 0, 0);
    expect(colony.data.charge).toBe(120);
    expect(colony.data.mines.shaft).toBeUndefined();
    expect(colony.data.xp).toBe(0);
    add.mockResolvedValue(4);
    transaction.mockRestore();
    await colony.unload('pad');
    expect(colony.data.flights.pad.waiting).toBe(0);
    expect(colony.data.landed).toBe(true);
    expect(colony.message).toContain('Received 4');
  } finally {
    add.mockRestore();
    transaction.mockRestore();
  }
});
