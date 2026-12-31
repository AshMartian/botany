import { BuildRegistry } from '@/models/building/BuildRegistry';
import { rotationYaw } from '@/models/building/FoundationFootprint';
import { DOME, type Biosphere } from '@/models/biology/Biosphere';
import type { ProductionSite } from '@/models/machines/Production';
import { gardenStop, sowCost } from '@/models/biology/Garden';
import { smooth, type CrewPose } from './CrewRoute';
import {
  BLOCK,
  schedule,
  supplied,
  type CrewPower,
  type Population,
  type Resident,
} from './Residents';

export function approach(site: ProductionSite, x: number, z: number) {
  const a = rotationYaw(site.rotation);
  return {
    x: site.position.x + x * Math.cos(a) + z * Math.sin(a),
    z: site.position.z + z * Math.cos(a) - x * Math.sin(a),
  };
}
export function doorstep(home: ProductionSite, person: Pick<Resident, 'bed'>) {
  return approach(home, person.bed - 1.5, home.blueprintId === 'residential_tower_01' ? 7 : 5.5);
}

// Look for a short, clear walk between the two exterior doors. Fall back to
// the usual habitat schedule if the approach runs through another building.
export function walkLength(
  home: ProductionSite,
  dome: ProductionSite,
  r: Pick<Resident, 'bed'>,
  sites: readonly ProductionSite[],
  door = 10.5,
  radius = 9
) {
  const start = doorstep(home, r),
    end = approach(dome, 0, door);
  const dx = end.x - start.x,
    dz = end.z - start.z;
  const length = Math.hypot(dx, dz);
  if (length > 30 || Math.abs(home.position.y - dome.position.y) > 5) return Infinity;
  for (const s of sites) {
    if (s.blueprintId === 'terrain_pad_01') continue;
    const x = s.position.x - start.x,
      z = s.position.z - start.z;
    const t = Math.max(0, Math.min(1, (x * dx + z * dz) / (length * length || 1)));
    const clearance =
      s.id === home.id
        ? home.blueprintId === 'residential_tower_01'
          ? 6
          : 4.4
        : s.id === dome.id
          ? radius
          : (BuildRegistry.getById(s.blueprintId)?.footprintRadius ?? 2) + 0.35;
    if (Math.hypot(x - dx * t, z - dz * t) < clearance) return Infinity;
  }
  return length;
}

export function assignVisits(
  population: Population,
  sites: readonly ProductionSite[],
  bio: Biosphere | undefined,
  disabled: Record<string, boolean>,
  studying: Set<number>,
  online: CrewPower
) {
  const gardens = sites.filter((s) => {
    const h = bio?.beds[s.id];
    return (
      s.blueprintId === DOME &&
      supplied(online, s.id) &&
      !disabled[s.id] &&
      h?.growth === 1 &&
      h.health !== 0
    );
  });
  const occupied = new Set<string>();
  const starting: Resident[] = [];
  for (const person of population.residents) {
    const resume = person.resumeDome;
    if (resume) delete person.resumeDome;
    if (!gardens.length || !person.home || !supplied(online, person.home)) {
      if (person.dome) delete person.dome;
      continue;
    }
    const { task, phase, outdoors } = schedule(person, population.clock);
    const available =
      outdoors &&
      person.home &&
      !person.meal &&
      (task === 'tend' || task === 'gather') &&
      !studying.has(person.id) &&
      Math.min(person.energy, person.hydration, person.nutrition) >= 10;
    if (resume && available && phase > 0 && !occupied.has(resume)) {
      const destination = gardens.find((g) => g.id === resume);
      const home = sites.find((s) => s.id === person.home);
      if (
        home &&
        destination &&
        Number.isFinite(walkLength(home, destination, person, sites)) &&
        (task !== 'tend' || !bio?.beds[resume]?.garden?.manual)
      )
        person.dome = resume;
    }
    // Do not redirect workers in mid-stride if a closer plot ripens.
    if (available && phase > 0 && person.dome && gardens.some((g) => g.id === person.dome)) {
      occupied.add(person.dome);
      continue;
    }
    if (person.dome) delete person.dome;
    if (available && phase === 0) starting.push(person);
  }
  for (const person of starting) {
    const { task } = schedule(person, population.clock);
    const home = sites.find((s) => s.id === person.home);
    if (!home) continue;
    let best = Infinity;
    for (const g of gardens) {
      if (occupied.has(g.id)) continue;
      const h = bio?.beds[g.id];
      if (!h) continue;
      if (task === 'gather' && h.forest < 0.25) continue;
      const distance = walkLength(home, g, person, sites);
      const plots = h.garden?.plots;
      const ripe = plots?.some((p) => p?.growth === 1);
      const planted = plots?.some(Boolean);
      if (
        task === 'tend' &&
        (h.garden?.manual ||
          (bio?.research ?? 0) < 70 ||
          (!planted && (h.nutrients < sowCost + 12 || (h.health ?? 1) < 0.75)))
      )
        continue;
      const score = distance - (task === 'gather' ? 8 * h.forest : ripe ? 60 : planted ? 30 : 0);
      if (score < best) {
        best = score;
        person.dome = g.id;
      }
    }
    if (person.dome) occupied.add(person.dome);
  }
}

// The same 48 s duty clock drives walking, both pressure seals and tending.
// Coordinates are recalculated from current anchors after an origin shift.
export function visitRoute(
  home: ProductionSite,
  dome: ProductionSite,
  r: Resident,
  time: number
): CrewPose {
  const { phase, task } = schedule(r, time);
  const t = Math.min(phase, BLOCK - phase);
  const start = doorstep(home, r),
    end = approach(dome, 0, 10.5);
  const yaw = rotationYaw(dome.rotation);
  const work = task === 'tend';
  const stop = gardenStop(phase);
  function at(local: number) {
    const s = Math.min(local, BLOCK - local);
    if (s < 11.5) {
      const f = Math.max(0, s / 11.5);
      return { x: start.x + (end.x - start.x) * f, z: start.z + (end.z - start.z) * f };
    }
    // Hold in the throat for both diaphragms to cycle.
    const z =
      10.5 -
      4.28 * Math.min(1, (s - 11.5) / 2.5) -
      3.62 * Math.max(0, Math.min(1, (s - 14.95) / 2.45));
    const bed = gardenStop(local);
    return approach(
      dome,
      (work ? bed.x : -1.6) * smooth((s - 16) / 1.8),
      work && s >= 18 ? bed.z : z
    );
  }
  const p = at(phase),
    a = at(phase - 0.01),
    b = at(phase + 0.01);
  const speed = Math.hypot(b.x - a.x, b.z - a.z) / 0.02;
  const returning = phase > BLOCK / 2;
  const facing =
    speed > 0.01
      ? Math.atan2(b.x - a.x, b.z - a.z)
      : yaw +
        (t >= 17.8
          ? task === 'tend'
            ? stop.facing
            : Math.PI + 0.6 * Math.sin(phase * 0.55)
          : returning
            ? 0
            : Math.PI);
  return {
    x: p.x - home.position.x,
    z: p.z - home.position.z,
    facing,
    speed,
    moving: speed > 0.01,
    floor: smooth((t - 12.6) / 0.75),
    sealed: true,
    removal: 0,
    job: task === 'tend' ? 'tend' : 'gather',
    seatSide: 0,
    station: -1,
    activity: work && stop.index !== undefined ? smooth((t - 17.8) / 0.5) : 0,
    phase: 12 + 1.1 * Math.sin(phase * 1.15),
  };
}
