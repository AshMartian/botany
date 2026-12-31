import { hydrateRecords } from '@/services/GameRecords';
import { seedColony, freshStorage } from '../persistence/gameStorage';
import { beforeEach, test, expect } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { useColonyStore, useMemoryColony } from '@/stores/colonyStore';
import { FARM, TANK, LANDER, type Site, type Circuit } from '@/models/machines/Irrigation';
import { allocateBeds, duty, schedule, swapRole, SOL } from '@/services/Residents';
import { crewRoute } from '@/services/CrewRoute';

freshStorage();
const sites: Site[] = ['habitat_dome_01', TANK, FARM, LANDER].map((blueprintId) => ({
  id: blueprintId,
  blueprintId,
  position: { x: 0, y: 0, z: 0 },
}));
const flow = new Map<string, Circuit>([
  [FARM, { clients: 1, litresPerMinute: 1, links: [], status: 'online', storedDelta: 0, drawn: 0 }],
]);
async function base(memory = false) {
  const c = useColonyStore();
  if (memory) useMemoryColony(c);
  const d = c.data;
  d.settlers = 4;
  d.food = 4;
  d.stored[TANK] = 8;
  d.clock = 20;
  await seedColony();
  await c.setRoute(LANDER, 'iron');
  return c;
}
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});
test('only workers at powered, supplied stations can improve actual output', async () => {
  const c = await base(),
    d = c.data;
  await c.tick(sites, flow, 1, 0);
  const [farmer, pilot, rest, patrol] = d.residents;
  expect(farmer.harvest).toBeGreaterThan(0);
  expect(d.food).toBeCloseTo(4 + 1 / 30 + farmer.harvest - 4 / 300);
  expect(pilot.dispatch).toBeGreaterThan(0);
  expect(d.flights[LANDER].elapsed).toBeCloseTo(1 + pilot.dispatch);
  expect(rest.energy).toBeGreaterThan(patrol.energy);
  const earned = [farmer.harvest, pilot.dispatch];
  await c.tick(sites, new Map(), 0, 0);
  expect([farmer.harvest, pilot.dispatch]).toEqual(earned);
  d.flights[LANDER].enabled = false;
  await seedColony();
  await c.tick(sites, new Map(), 1, 1);
  expect(pilot.charge).toBeGreaterThan(0);
  expect(d.charge).toBeCloseTo(1 + pilot.charge);
  expect(farmer.harvest).toBe(earned[0]);
  swapRole(d.residents, pilot);
  await seedColony();
  await c.tick(sites, flow, 1, 0);
  expect(pilot.harvest).toBeGreaterThan(0);
  expect(farmer.role).toBe('operate');
});
test('all shifts match the rendered task even after module swaps, without double booking', async () => {
  const c = await base(),
    d = c.data;
  await c.tick(sites, flow, 1, 0);
  for (let t = 0; t < SOL; t++) {
    const busy = new Set();
    for (const r of d.residents) {
      const plan = schedule(r, t);
      const pose = crewRoute(t, r.bed, 0.8, true, '2301', r);
      expect(plan.task).toBe(pose.job);
      if (plan.active && !['gather', 'patrol'].includes(plan.task)) {
        expect(pose.activity).toBe(1);
        expect(busy.has(plan.task)).toBe(false);
        busy.add(plan.task);
      }
    }
  }
});
test('keeps beds stable across building order changes and restores relationships and needs', async () => {
  const c = await base(),
    d = c.data;
  d.clock = 110;
  await seedColony();
  await c.tick(sites, flow, 1, 0);
  const [a, b] = d.residents;
  expect(a.bonds[b.id]).toBe(1);
  expect(b.bonds[a.id]).toBe(1);
  expect(a.social).toBeGreaterThan(65);
  allocateBeds(d, ['new', a.home]);
  expect(a.home).toBe('habitat_dome_01');
  expect(new Set(d.residents.map((r) => r.bed)).size).toBe(4);
  await seedColony();
  setActivePinia(createPinia());
  expect(useColonyStore().data.residents).toEqual(d.residents);
  allocateBeds(d, ['new']);
  expect(d.residents.every((r) => r.home === 'new')).toBe(true);
  expect(duty(a, 3)).toBe('rest');
});
test('shortages retain personal reserves through grace and clear evacuated friends', async () => {
  const c = await base(),
    d = c.data;
  d.clock = 110;
  await seedColony();
  await c.tick(sites, flow, 1, 0);
  d.stored[TANK] = 0;
  const [a, b] = d.residents;
  a.hydration = 0.6;
  await seedColony();
  await c.tick(sites, new Map(), 1, 0);
  expect(d.settlers).toBe(4);
  for(let i=0;i<59;i++)await c.tick(sites,new Map(),1,0);
  expect(d.settlers).toBe(3);
  expect(b.bonds[a.id]).toBeUndefined();
  expect(d.residents[0].bed).toBe(1);
});

test('a supplied sol improves a friendship and credits one worker per farm with a capped pantry', async () => {
  // Exercise every simulation tick without hundreds of unrelated asynchronous
  // IndexedDB commits. A timed-out durable loop otherwise outlives the test and
  // can publish into the next test's freshly hydrated colony.
  const c = await base(true),
    d = c.data;
  d.food = 24;
  d.flights[LANDER].elapsed = 59.9;
  await seedColony();
  await c.tick(sites, flow, 1, 0);
  expect(d.flights[LANDER].waiting).toBe(4);
  expect(d.residents[1].dispatch).toBe(0);
  for (let i = 0; i < 2 * SOL; i++) {
    await c.tick(sites, flow, 1, 0);
    expect(d.food).toBeLessThanOrEqual(24);
    expect(d.residents.every((p) => p.energy > 10)).toBe(true);
  }
  const [a, b] = d.residents;
  expect(a.bonds[b.id]).toBeGreaterThanOrEqual(35);
  expect(a.bonds[b.id]).toBe(b.bonds[a.id]);
  expect(d.stored[TANK]).toBeCloseTo(8 - ((2 * SOL + 1) * 4) / 300);
  // Keep a real durable checkpoint and reload of the simulated result. The
  // preceding worker/output and bed-restoration cases still use durable ticks.
  const checkpoint = JSON.parse(JSON.stringify(d));
  setActivePinia(createPinia());
  Object.assign(useColonyStore().data, checkpoint);
  await seedColony();
  setActivePinia(createPinia());
  const restored = useColonyStore().data;
  expect(restored.residents).toEqual(checkpoint.residents);
  expect(restored.clock).toBe(checkpoint.clock);
  expect(restored.food).toBe(checkpoint.food);
  expect(restored.stored[TANK]).toBe(checkpoint.stored[TANK]);
  expect(restored.flights[LANDER]).toEqual(checkpoint.flights[LANDER]);
});

test('invalid resident save fields are repaired without allocating beds twice', async () => {
  localStorage.setItem(
    'terraform-colony-v1',
    JSON.stringify({
      food: 5,
      stored: { [TANK]: 8 },
      settlers: 3,
      clock: -10,
      nextResident: 1,
      residents: [
        { id: 9, home: 'habitat_dome_01', bed: 0, energy: 'bad', bonds: { x: 200 } },
        { id: 9, bed: 3 },
        { id: 2, home: 'habitat_dome_01', bed: 0, role: 'invalid' },
      ],
    })
  );
  await hydrateRecords();
  const c = useColonyStore();
  await c.tick(sites, new Map(), 1, 0);
  expect(c.data.clock).toBe(1);
  expect(c.data.residents.map((r) => r.id)).toEqual([9, 2, 10]);
  expect(c.data.residents.map((r) => r.bed)).toEqual([0, 1, 2]);
  expect(c.data.residents[0].energy).toBeGreaterThan(0);
  expect(c.data.residents[0].bonds).toEqual({});
});
