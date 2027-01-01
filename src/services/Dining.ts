import { consumeFood } from '@/models/machines/Freshness';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { rotationYaw } from '@/models/building/FoundationFootprint';
import { RATION_SECONDS } from '@/models/machines/Irrigation';
import type { ProductionSite, ProductionState } from '@/models/machines/Production';
import { smooth, type CrewPose } from './CrewRoute';
import { approach, doorstep, walkLength } from './DomeVisits';
import {
  BLOCK,
  SOL,
  MEAL_PICKUP as PICKUP,
  MEAL_RETURN as RETURN,
  schedule,
  type Population,
  type Resident,
} from './Residents';

const grocery = (s: ProductionSite) => s.blueprintId === 'grocery_01';
const seats = (s: ProductionSite) => (grocery(s) ? 2 : 4);
const radius = (s: ProductionSite) =>
  BuildRegistry.getById(s.blueprintId)?.footprintRadius ?? (grocery(s) ? 2.3 : 3.3);

export function diningVenue(site: ProductionSite) {
  return site.blueprintId === 'restaurant_01' || grocery(site);
}

function distance(
  home: ProductionSite,
  venue: ProductionSite,
  bed: number,
  sites: readonly ProductionSite[]
) {
  const r = radius(venue);
  return walkLength(home, venue, { bed }, sites, r + 0.55, r);
}

export function mealReservations(id: string, residents: readonly Resident[]) {
  return residents.filter((r) => r.meal?.site === id && !r.meal.served).length;
}

function reachableHome(
  home: ProductionSite,
  site: ProductionSite,
  sites: readonly ProductionSite[],
  disabled: Record<string, boolean>
) {
  return (
    (home.blueprintId === 'habitat_dome_01' || home.blueprintId === 'residential_tower_01') &&
    !disabled[home.id] &&
    [0, 1, 2, 3].some((bed) => Number.isFinite(distance(home, site, bed, sites)))
  );
}

/** Uses exactly the same entrance, obstruction and range tests as a resident. */
export function diningStatus(
  site: ProductionSite,
  sites: readonly ProductionSite[],
  residents: readonly Resident[],
  disabled: Record<string, boolean>
) {
  const homes = sites.filter((home) => reachableHome(home, site, sites, disabled)).length;
  return {
    homes,
    seats: seats(site),
    reserved: mealReservations(site.id, residents),
    guests: residents.filter((r) => r.meal?.site === site.id && !(r.meal.takeaway && r.meal.served))
      .length,
  };
}

type DiningPopulation = Population & { food: number; disabled: Record<string, boolean> };
export type DiningPower = (site: ProductionSite) => number;

function openVenue(
  s: ProductionSite,
  d: DiningPopulation,
  production: ProductionState,
  power: DiningPower
) {
  return (
    diningVenue(s) &&
    !d.disabled[s.id] &&
    production.recovery?.['building:' + s.id]?.phase !== 'reserved' &&
    (grocery(s) || power(s) >= 1)
  );
}

/** Count only reachable service stock. A reservation is still in stock until
 * service, then the remaining portion lives exclusively with its guest.
 * Private food beyond one ration cannot qualify another person for arrival. */
export function availableRations(
  d: DiningPopulation,
  sites: readonly ProductionSite[],
  production: ProductionState,
  power: DiningPower
) {
  let food = d.food;
  for (const site of sites) {
    if (!openVenue(site, d, production, power)) continue;
    const stock = production.units[site.id]?.stock.food ?? 0;
    if (stock && sites.some((home) => reachableHome(home, site, sites, d.disabled))) food += stock;
  }
  let total = food;
  for (const r of d.residents) {
    if (!r.mealSeconds) continue;
    const balance = r.mealSeconds / RATION_SECONDS;
    total += balance;
    food += Math.min(1, balance);
  }
  return { total, admission: food };
}

/** Only the combined production + colony transaction owns both sides of a meal.
 * Reservations stay in the venue until pickup. A served ration belongs to the
 * resident even if the building closes while they are walking home. */
export function advanceMeals(
  d: DiningPopulation,
  sites: readonly ProductionSite[],
  production: ProductionState,
  power?: DiningPower
) {
  const venues = power ? sites.filter((s) => openVenue(s, d, production, power)) : [];
  if (venues.length) {
    const byId = new Map(sites.map((s) => [s.id, s]));
    const open = new Map(venues.map((s) => [s.id, s]));
    const taken = new Map(venues.map((s) => [s.id, new Set<number>()]));
    const remaining = new Map(venues.map((s) => [s.id, production.units[s.id]?.stock.food ?? 0]));
    // Reconcile saved reservations before assigning any new guests.
    for (const r of d.residents) {
      const trip = r.meal;
      if (!trip) continue;
      const site = open.get(trip.site);
      const home = byId.get(r.home);
      const elapsed = d.clock - trip.started;
      const available = remaining.get(trip.site) ?? 0;
      const occupied = taken.get(trip.site);
      if (
        !site ||
        !home ||
        !occupied ||
        elapsed < 0 ||
        elapsed >= BLOCK ||
        grocery(site) !== trip.takeaway ||
        !Number.isFinite(distance(home, site, r.bed, sites))
      ) {
        delete r.meal;
        continue;
      }
      if (trip.served && trip.takeaway) continue;
      if (occupied.has(trip.seat) || (!trip.served && available < 1)) {
        delete r.meal;
        continue;
      }
      if (!trip.served) {
        remaining.set(site.id, available - 1);
        if (elapsed >= PICKUP) {
          consumeFood(production.units[site.id], 1);
          production.units[site.id].stock.food--;
          r.mealSeconds = (r.mealSeconds ?? 0) + RATION_SECONDS;
          trip.served = true;
        }
      }
      if (!trip.served || !trip.takeaway) occupied.add(trip.seat);
    }
    // Social breaks follow home daylight. Keep a reserve across the night and
    // use the pantry if a resident cannot take a normal daytime trip.
    for (const r of d.residents) {
      if (!r.home || r.meal) continue;
      const { task, phase, outdoors } = schedule(r, d.clock);
      const balance = r.mealSeconds ?? 0;
      const emergency = d.food * RATION_SECONDS < d.settlers * RETURN && balance <= RETURN;
      if (!(outdoors && task === 'gather' && phase === 0) && !emergency) continue;
      const home = byId.get(r.home);
      if (!home) continue;
      let best = Infinity;
      let next: ProductionSite | undefined;
      for (const site of venues) {
        if (
          !remaining.get(site.id) ||
          taken.get(site.id)!.size >= seats(site) ||
          balance >= SOL + PICKUP
        )
          continue;
        const meters = distance(home, site, r.bed, sites);
        if (meters < best) {
          best = meters;
          next = site;
        }
      }
      if (!next) continue;
      const occupied = taken.get(next.id)!;
      let seat = 0;
      while (occupied.has(seat)) seat++;
      occupied.add(seat);
      remaining.set(next.id, remaining.get(next.id)! - 1);
      r.meal = { site: next.id, seat, started: d.clock, served: false, takeaway: grocery(next) };
      delete r.dome;
    }
  } else {
    for (const r of d.residents) if (r.meal) delete r.meal;
  }
  const prepaid = new Set<number>();
  for (const r of d.residents) {
    if (!r.mealSeconds) continue;
    // A grocery ration is carried home before it is eaten. Previously paid
    // credit remains usable on the walk back.
    if (
      r.meal?.takeaway &&
      r.meal.served &&
      d.clock - r.meal.started < RETURN &&
      r.mealSeconds <= RATION_SECONDS
    )
      continue;
    prepaid.add(r.id);
    if (!--r.mealSeconds) delete r.mealSeconds;
  }
  return prepaid;
}

/** Same +Z front door and bench positions as the restaurant and grocery meshes. */
export function mealRoute(
  home: ProductionSite,
  site: ProductionSite,
  person: Resident,
  time: number
): CrewPose {
  const trip = person.meal!;
  const elapsed = time - trip.started;
  const side = trip.seat % 2 ? 1 : -1;
  const start = doorstep(home, person);
  const door = radius(site) + 0.55;
  const entrance = approach(site, side * 0.3, door);
  const lane = trip.takeaway ? 0.5 : 1.05;
  const stop = trip.takeaway ? 1.2 : trip.seat < 2 ? -0.5 : 0.5;
  const duration = trip.takeaway ? RETURN : BLOCK;
  const t = Math.min(elapsed, duration - elapsed);
  function point(at: number) {
    const phase = Math.max(0, Math.min(at, duration - at));
    if (phase < 12) {
      const f = phase / 12;
      return { x: start.x + (entrance.x - start.x) * f, z: start.z + (entrance.z - start.z) * f };
    }
    // Pass the front pair of seats along the outside aisle before turning
    // in to sit. Returning guests retrace the same side of the table.
    const aisle = !trip.takeaway && trip.seat < 2 ? 0.58 : 0;
    return approach(
      site,
      side *
        (0.3 +
          (lane + aisle - 0.3) * smooth((phase - 12) / 1.4) -
          aisle * smooth((phase - 15.1) / 0.6)),
      door + (stop - door) * smooth((phase - 12) / (aisle ? 3.25 : 3.7))
    );
  }
  const p = point(elapsed),
    a = point(elapsed - 0.01),
    b = point(elapsed + 0.01);
  const speed = Math.hypot(b.x - a.x, b.z - a.z) / 0.02;
  const activity = trip.takeaway ? 0 : smooth((t - 15.7) / 0.7);
  return {
    x: p.x - home.position.x,
    z: p.z - home.position.z,
    facing:
      speed > 0.01
        ? Math.atan2(b.x - a.x, b.z - a.z)
        : rotationYaw(site.rotation) + (trip.takeaway ? Math.PI : (-side * Math.PI) / 2),
    speed,
    moving: speed > 0.01,
    floor: smooth((t - 12.3) / 0.8),
    sealed: true,
    removal: 0,
    job: 'gather',
    seatSide: side,
    station: -1,
    activity,
    phase: 12 + 1.1 * Math.sin(elapsed),
  };
}
