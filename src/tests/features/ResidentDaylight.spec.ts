import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { afterEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { render } from '@testing-library/vue';
import { bindClimate, siteSolar, SOL_SECONDS } from '@/models/MarsClimate';
import { PLANET_HEIGHT, PLANET_WIDTH } from '@/models/terrain/PlanetTopology';
import { DOME, newBiosphere, newHabitat, researchers } from '@/models/biology/Biosphere';
import {
  allocateBeds,
  crewPower,
  liveShift,
  type Population,
  restoreResidents,
  schedule,
  solTime,
} from '@/services/Residents';
import { assignVisits } from '@/services/DomeVisits';
import { crewRoute } from '@/services/CrewRoute';
import { useColonyStore } from '@/stores/colonyStore';
import ResidentRoster from '@/views/gui/ResidentRoster.vue';
import { freshStorage } from '../persistence/gameStorage';

freshStorage();
const landing = { x: 0, z: PLANET_HEIGHT / 2 };
const far = { x: PLANET_WIDTH / 2, z: landing.z };
let stop: () => void;
function colony(point = landing) {
  stop = bindClimate({
    clock: () => 0,
    landing: () => landing,
    observer: () => far,
    site: (id) => (id === 'home' ? point : far),
    dustFactor: () => 1,
    channel: () => 0,
  });
  const pop: Population = { clock: 0, settlers: 4, nextResident: 1, residents: [] };
  allocateBeds(pop, ['home']);
  return pop;
}
afterEach(() => stop());

it('keeps bedtime local to each habitat, across midnight and save restoration', () => {
  const pop = colony(),
    person = pop.residents[0];
  const remote = { ...person, home: 'far' };
  expect(solTime(20, person.home)).toBe('10:20');
  expect(schedule(person, 20)).toMatchObject({ task: 'tend', active: true });
  expect(schedule(remote, 20)).toMatchObject({ task: 'rest', phase: 20, active: true });
  expect(schedule(person, 840.25)).toMatchObject({ task: 'rest', phase: 120.25, next: 'tend' });
  expect(schedule(restoreResidents(pop.residents, 4)[0], 1199)).toMatchObject({
    task: 'rest',
    phase: 479,
    next: 'tend',
  });
  expect(schedule(person, 1200)).toMatchObject({ task: 'tend', phase: 0 });
  expect(crewRoute(1190, 0, 0, true, '0123', person).job).toBe('rest');
  pop.clock = 840;
  expect(researchers(pop)).toEqual([]);
  const [r] = pop.residents;
  const { nutrition, hydration, energy } = r;
  liveShift(pop, false, 0, 0);
  expect(r.energy).toBeLessThan(energy);
  liveShift(pop, true, 0, 0);
  expect(r.energy).toBeGreaterThan(energy);
  expect(r.hydration).toBeLessThan(hydration);
  expect(r.nutrition).toBeLessThan(nutrition);
});

it('uses power at each berth for overnight recovery even when the rest of the grid differs', () => {
  const pop = colony();
  pop.clock = 840;
  const [a, b] = pop.residents;
  b.home = 'other';
  // Both homes share the same night here.
  stop();
  stop = bindClimate({
    clock: () => 840,
    landing: () => landing,
    observer: () => landing,
    site: () => landing,
    dustFactor: () => 1,
    channel: () => 0,
  });
  for (const grid of [0.5, 1]) {
    a.energy = b.energy = 60;
    const powered = crewPower(
      {},
      grid,
      new Map([
        ['home', 1],
        ['other', 0.5],
      ])
    );
    liveShift(pop, powered, 1, 1);
    expect(a.energy).toBeGreaterThan(60);
    expect(b.energy).toBeLessThan(60);
  }
});

it('keeps supplied workers rested, shares each job and finishes field rounds in daylight', () => {
  const pop = colony({ ...landing, x: 423.21 });
  const jobs = [0, 0, 0, 0];
  let patrol = 0,
    min = 100,
    duplicates = 0;
  for (let t = 0; t < 2 * SOL_SECONDS; t++) {
    pop.clock = t;
    const { growers, operators } = liveShift(pop, true, 1, 1);
    if (growers.length > 1 || operators.length > 1) duplicates++;
    for (const r of [...growers, ...operators]) jobs[r.bed]++;
    for (const r of pop.residents) {
      const plan = schedule(r, t);
      if (plan.task === 'patrol') {
        patrol++;
        if (!siteSolar(r.home, t)?.daylight) throw Error('Outdoor round after sunset');
      }
      min = Math.min(min, r.energy);
    }
  }
  expect(min).toBeGreaterThan(40);
  expect(duplicates).toBe(0);
  expect(jobs).toEqual([520, 520, 520, 520]);
  expect(patrol).toBeGreaterThan(0);
});

it('sends daylight visits only, rejecting a stale overnight assignment on load', () => {
  const pop = colony();
  const site = (id: string, blueprintId: string, x: number) => ({
    id,
    blueprintId,
    position: { x, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'crew',
  });
  const sites = [site('home', 'habitat_dome_01', 0), site('garden', DOME, 22)];
  const bio = newBiosphere();
  bio.research = 96;
  bio.beds.garden = { ...newHabitat('garden'), growth: 1, nutrients: 60, forest: 1 };
  const assign = () => assignVisits(pop, sites, bio, {}, new Set(), true);
  assign();
  expect(pop.residents[0].dome).toBe('garden');
  pop.residents = restoreResidents(pop.residents, 4);
  pop.clock = 590;
  assign();
  expect(pop.residents.every((person) => !person.dome)).toBe(true);
});

it('maintains indoor shifts in polar night and rest under the midnight sun', () => {
  const pop = colony({ x: 0, z: PLANET_HEIGHT - 1 });
  const r = pop.residents[0];
  const winter = 167 * SOL_SECONDS;
  expect(siteSolar(r.home, winter)?.daylight).toBe(false);
  expect(schedule(r, winter + 19)).toMatchObject({ task: 'tend', active: true, outdoors: false });
  expect(schedule(pop.residents[2], winter + 19)).toMatchObject({
    task: 'gather',
    outdoors: false,
  });
  const summer = 501 * SOL_SECONDS;
  expect(siteSolar(r.home, summer + 840)?.daylight).toBe(true);
  expect(schedule(r, summer + 840)).toMatchObject({ task: 'rest', active: true });
});

it('shows the local crew clock and the wake-up time in the log', () => {
  const pop = colony();
  const pinia = createPinia();
  setActivePinia(pinia);
  Object.assign(useColonyStore().data, pop, { clock: 840 });
  const screen = render(ResidentRoster, {
    props: { powered: true, home: 'home' },
    global: { plugins: [pinia] },
  });
  expect(screen.getByText(/Sol 1 · 00:00 · Night/)).toBeTruthy();
  expect(screen.getByText(/Next · Hydroponics in 6m 0s/)).toBeTruthy();
  expect(screen.getByText(/06:00 · Hydroponics/)).toBeTruthy();
  screen.unmount();
});
