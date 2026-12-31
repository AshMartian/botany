import { siteSolar, SOL_SECONDS } from '@/models/MarsClimate';

// Keep the existing 288-second reward and soil clocks independent of
// the inhabited world's 24-minute sol. Tours without a climate also use this loop.
export const BLOCK = 48;
export const SOL = BLOCK * 6;
export const MEAL_PICKUP = 16;
export const MEAL_RETURN = BLOCK - MEAL_PICKUP;
export const duties = {
  tend: 'Hydroponics',
  operate: 'Flight control',
  gather: 'Commons',
  rest: 'Rest',
  patrol: 'Field rounds',
};
export type Duty = keyof typeof duties;
export type Role = 'tend' | 'operate';
export interface Resident {
  id: number;
  name: string;
  home: string;
  bed: number;
  role: Role;
  nutrition: number;
  hydration: number;
  energy: number;
  social: number;
  bonds: Record<number, number>;
  /** Reassigned each shift. Never restored without a valid walking route. */
  dome?: string;
  /** Untrusted until the live colony has checked access and staffing. */
  resumeDome?: string;
  /** A paid portion supplies 300 simulation seconds, independently of the pantry. */
  mealSeconds?: number;
  meal?: { site: string; seat: number; started: number; served: boolean; takeaway: boolean };
  harvest: number;
  dispatch: number;
  charge: number;
}
const names = [
  'Iris',
  'Kenji',
  'Amina',
  'Ravi',
  'Sol',
  'Mina',
  'Noor',
  'Leo',
  'June',
  'Teo',
  'Yara',
  'Ari',
];
function newcomer(id: number): Resident {
  return {
    id,
    name:
      names[(id - 1) % names.length] +
      (id > names.length ? ' ' + Math.ceil(id / names.length) : ''),
    home: '',
    bed: -1,
    role: 'tend',
    nutrition: 85,
    hydration: 90,
    energy: 80,
    social: 65,
    bonds: {},
    harvest: 0,
    dispatch: 0,
    charge: 0,
  };
}
export function restoreResidents(raw: unknown, count: number) {
  const list: Resident[] = [];
  const valid = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  if (!Array.isArray(raw)) return list;
  const ids = new Set<number>();
  for (const item of raw) {
    // A damaged or duplicate record must not evict a valid later arrival.
    if (list.length >= count) break;
    if (
      !item ||
      !Number.isSafeInteger(item.id) ||
      item.id <= 0 ||
      item.id > 1e9 ||
      ids.has(item.id)
    )
      continue;
    ids.add(item.id);
    const r = newcomer(item.id);
    if (
      typeof item.home === 'string' &&
      Number.isInteger(item.bed) &&
      item.bed >= 0 &&
      item.bed < 4
    ) {
      r.home = item.home;
      r.bed = item.bed;
      if (typeof item.dome === 'string' && item.dome) r.resumeDome = item.dome;
    }
    if (Number.isInteger(item.mealSeconds) && item.mealSeconds > 0 && item.mealSeconds < 600)
      r.mealSeconds = item.mealSeconds;
    const trip = item.meal;
    if (
      r.home &&
      trip &&
      typeof trip.site === 'string' &&
      trip.site &&
      Number.isSafeInteger(trip.started) &&
      trip.started >= 0 &&
      typeof trip.served === 'boolean' &&
      typeof trip.takeaway === 'boolean' &&
      Number.isInteger(trip.seat) &&
      trip.seat >= 0 &&
      trip.seat < (trip.takeaway ? 2 : 4)
    )
      r.meal = {
        site: trip.site,
        seat: trip.seat,
        started: trip.started,
        served: trip.served,
        takeaway: trip.takeaway,
      };
    if (item.role === 'operate') r.role = 'operate';
    for (const k of [
      'nutrition',
      'hydration',
      'energy',
      'social',
      'harvest',
      'dispatch',
      'charge',
    ] as const)
      if (valid(item[k]) && (['harvest', 'dispatch', 'charge'].includes(k) || item[k] <= 100))
        r[k] = item[k];
    if (item.bonds && typeof item.bonds === 'object')
      for (const [key, value] of Object.entries(item.bonds))
        if (
          Number.isSafeInteger(+key) &&
          +key > 0 &&
          +key !== item.id &&
          valid(value) &&
          value <= 100
        )
          r.bonds[+key] = value;
    list.push(r);
  }
  return list;
}
export interface Population {
  food?: number;
  settlers: number;
  residents: Resident[];
  nextResident: number;
  clock: number;
}
export function allocateBeds(d: Population, homes: string[]) {
  // Keep a four-slot index per available building. Filling a district after
  // restoration or displacement must not rescan all homes and peers per arrival.
  const beds = new Map<string, (Resident | undefined)[]>();
  for (const id of homes) if (id && !beds.has(id)) beds.set(id, new Array(4));
  const roster = d.residents;
  if (roster.length > d.settlers) roster.length = d.settlers;
  for (const r of roster) {
    const slots = beds.get(r.home);
    if (!slots || r.bed < 0 || r.bed >= 4 || slots[r.bed]) {
      r.home = '';
      r.bed = -1;
      continue;
    }
    slots[r.bed] = r;
    // Repair legacy saves that assigned both people to the same workstation.
    const partner = slots[r.bed ^ 1];
    if (partner?.role === r.role) r.role = partner.role === 'tend' ? 'operate' : 'tend';
  }
  // Keep displaced people on the roster without allocating unbounded missing save data.
  const occupied = Math.min(d.settlers, beds.size * 4);
  while (roster.length < occupied) roster.push(newcomer(d.nextResident++));
  let index = 0;
  for (const [home, slots] of beds) {
    for (let bed = 0; bed < 4; bed++) {
      if (slots[bed]) continue;
      while (index < roster.length && roster[index].home) index++;
      if (index === roster.length) return;
      const r = roster[index++];
      r.home = home;
      r.bed = bed;
      r.role = slots[bed ^ 1]?.role === 'tend' ? 'operate' : 'tend';
      slots[bed] = r;
    }
  }
}
export function swapRole(roster: Resident[], r: Resident) {
  const peer = roster.find((p) => p.home === r.home && p.bed === (r.bed ^ 1));
  if (peer) peer.role = r.role;
  r.role = r.role === 'tend' ? 'operate' : 'tend';
}
export function duty(r: Resident, block: number): Duty {
  const offset = r.bed >= 2 ? 3 : 0;
  const shift = (block + offset) % 6;
  if (shift < 2) return r.role;
  if (shift === 2) return 'gather';
  if (shift === (r.bed % 2 ? 4 : 3)) return 'rest';
  return 'patrol';
}
const wake = SOL_SECONDS / 4; // 06:00 home time
const awake = (2 * SOL_SECONDS) / 3;
const sleep = SOL_SECONDS - awake;

// Anchor travel to integer ticks so a 48-second outing starts on phase 0
// even when longitude gives fractional local minutes. Check the whole
// window once by its start, never reroute a walker midway through a trip.
function solarDuty(r: Resident, block: number, start: number) {
  if (block >= awake / BLOCK) return { task: 'rest' as const, outdoors: false };
  const sun = siteSolar(r.home, start);
  const outdoors = !!sun?.daylight && sun.secondsToSunset >= BLOCK;
  // Two staggered pairs share the grow tray, controls and two commons seats.
  const shift = (block + (r.bed >= 2 ? 2 : 0)) % 4;
  const task: Duty = shift < 2 ? r.role : shift === 3 && outdoors ? 'patrol' : 'gather';
  return { task, outdoors };
}
export function schedule(r: Resident, seconds: number) {
  const sun = siteSolar(r.home, seconds);
  if (sun) {
    const offset = Math.round(sun.localHour * (SOL_SECONDS / 24) - seconds);
    const elapsed = (seconds + offset + SOL_SECONDS - wake - r.bed * 4) % SOL_SECONDS;
    const resting = elapsed >= awake;
    const duration = resting ? sleep : BLOCK;
    const phase = resting ? elapsed - awake : elapsed % BLOCK;
    const block = Math.floor(elapsed / BLOCK);
    const start = seconds - phase;
    return {
      ...solarDuty(r, block, start),
      get next() {
        return solarDuty(r, resting ? 0 : block + 1, start + duration).task;
      },
      duration,
      phase,
      active: phase >= 11 && phase < duration - 11,
      solar: true,
    };
  }
  const local = seconds + SOL - r.bed * 4;
  const phase = local % BLOCK;
  const block = Math.floor(local / BLOCK) % 6;
  return {
    task: duty(r, block),
    next: duty(r, block + 1),
    phase,
    duration: BLOCK,
    active: phase >= 11 && phase < BLOCK - 11,
    outdoors: true,
    solar: false,
  };
}
export function solTime(seconds: number, home?: string) {
  const sun = home === undefined ? undefined : siteSolar(home, seconds);
  const minutes = sun
    ? Math.floor(sun.localHour * 60 + 1e-7) % 1440
    : Math.floor(((((seconds % SOL) + SOL) % SOL) * 1440) / SOL);
  return [Math.floor(minutes / 60), minutes % 60].map((n) => String(n).padStart(2, '0')).join(':');
}
const limit = (v: number) => Math.min(100, Math.max(0, v));
export type CrewPower = boolean | ((id: string) => boolean);

// A priority branch can keep a home online in a brownout, or starve it
// while the rest of the grid is at full power.
export function crewPower(
  disabled: Record<string, boolean>,
  grid: number,
  site?: ReadonlyMap<string, number>
) {
  return (id: string) => !disabled[id] && (site?.get(id) ?? grid) >= 1 - 1e-8;
}

export function supplied(power: CrewPower, id: string) {
  return typeof power === 'boolean' ? power : power(id);
}

export function liveShift(
  d: Population,
  powered: CrewPower,
  foodFraction: number,
  waterFraction: number,
  prepaid?: ReadonlySet<number>
) {
  const growers: Resident[] = [],
    operators: Resident[] = [];
  const tables = new Map<string, Resident>();
  for (const r of d.residents) {
    const { task, active, phase, solar } = schedule(r, d.clock);
    const inside = !!r.home && active && supplied(powered, r.home);
    r.nutrition = limit(r.nutrition - 0.32 + 0.36 * (prepaid?.has(r.id) ? 1 : foodFraction));
    r.hydration = limit(r.hydration - 0.45 + 0.5 * waterFraction);
    // Sixteen waking hours cost ~39 energy. A full powered night restores
    // ~69, enough to recover after a previous outage. Rations never pause.
    const recovering = inside && !r.meal && task === 'rest';
    const change = solar ? (recovering ? 0.15 : -0.04) : recovering ? 1.6 : -0.13;
    r.energy = limit(r.energy + change);
    r.social = limit(r.social - 0.08);
    const seated =
      r.meal && !r.meal.takeaway && r.meal.served && d.clock - r.meal.started < MEAL_RETURN;
    if (r.meal ? !seated : !inside) continue;
    if (seated || task === 'gather') {
      r.social = limit(r.social + 0.46);
      if (r.dome && phase >= 18 && phase < 30) r.social = limit(r.social + 0.8);
      const table = r.meal?.site ?? r.dome ?? r.home;
      const friend = tables.get(table);
      if (friend) {
        const affinity = limit((r.bonds[friend.id] ?? 0) + 1);
        r.bonds[friend.id] = friend.bonds[r.id] = affinity;
        const bonus = seated ? 1.8 : 1;
        r.social = limit(r.social + bonus);
        friend.social = limit(friend.social + bonus);
      } else tables.set(table, r);
    }
    if (r.meal || Math.min(r.energy, r.hydration, r.nutrition) < 10) continue;
    if (task === 'tend') growers.push(r);
    if (task === 'operate') operators.push(r);
  }
  return { growers, operators };
}
export function performanceBonus(r: Resident) {
  const condition = Math.min(r.energy, r.hydration, r.nutrition) / 100;
  const support = Math.max(0, ...Object.values(r.bonds));
  return condition * (0.3 + r.social * 0.001 + support * 0.001);
}
