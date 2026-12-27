import type { ProductionSite } from '../machines/Production';
import type { VolumeBrush, VolumePoint, VolumeProtectedColumn } from '../terrain/VolumeTypes';
import { brushHitsColumn } from '../terrain/ExcavationSupport';
import { DOME, type Biosphere } from './Biosphere';
import { budCenter, budStart, domeProfile, domeShape } from './DomeProfile';
import { domeOverlapIssue, maxDomeSpacing } from './DomeSpacing';
import { injureDome } from './DomeHealth';

type Beds = Biosphere['beds'];

function shape(site: ProductionSite, beds: Beds) {
  const child = !!site.parentDomeId;
  return domeShape(Math.max(child ? budStart : 0, beds[site.id].growth), child);
}

function living(site: ProductionSite, beds: Beds) {
  return site.blueprintId === DOME && !!beds[site.id] && beds[site.id].health !== 0;
}

// Match the weld in Union.domeNeighbors, including a daughter as it moves
// outward from the bud. Two adjacent seeds do not share a network yet.
function joined(a: ProductionSite, b: ProductionSite, beds: Beds) {
  if (beds[a.id].rootIntegrity === 0 || beds[b.id].rootIntegrity === 0 || domeOverlapIssue(a, b))
    return false;
  const left = shape(a, beds),
    right = shape(b, beds);
  const d = Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z);
  const travel = a.parentDomeId === b.id ? left.travel : b.parentDomeId === a.id ? right.travel : 1;
  return (
    !left.neck &&
    !right.neck &&
    domeProfile.radius * (left.width + right.width) + 0.38 >= budCenter + (d - budCenter) * travel
  );
}

export function rootLinks(sites: readonly ProductionSite[], beds: Beds) {
  const grid = new Map<string, ProductionSite[]>();
  const neighbors = new Map<string, string[]>();
  for (const site of sites) {
    if (!living(site, beds)) continue;
    const ix = Math.floor(site.position.x / maxDomeSpacing);
    const iz = Math.floor(site.position.z / maxDomeSpacing);
    if (!Number.isSafeInteger(ix) || !Number.isSafeInteger(iz)) continue;
    const links: string[] = [];
    for (let dx = -1; dx <= 1; ++dx)
      for (let dz = -1; dz <= 1; ++dz) {
        for (const peer of grid.get(`${ix + dx},${iz + dz}`) ?? []) {
          if (!joined(site, peer, beds)) continue;
          neighbors.get(peer.id)?.push(site.id);
          links.push(peer.id);
        }
      }
    const key = ix + ',' + iz;
    const cell = grid.get(key);
    if (cell) cell.push(site);
    else grid.set(key, [site]);
    neighbors.set(site.id, links);
  }
  return neighbors;
}

/** Derive components from live positions, never stale parent pointers or persisted group IDs. */
export function rootGroups(sites: readonly ProductionSite[], beds: Beds) {
  const neighbors = rootLinks(sites, beds);
  const groups = new Map<string, string[]>();
  for (const id of neighbors.keys()) {
    if (groups.has(id)) continue;
    const group = [id];
    groups.set(id, group);
    for (let i = 0; i < group.length; i++)
      for (const peer of neighbors.get(group[i]) ?? []) {
        if (groups.has(peer)) continue;
        group.push(peer);
        groups.set(peer, group);
      }
    group.sort();
  }
  return groups;
}

export interface RootZone extends VolumeProtectedColumn {
  id: string;
}
export const rootDepth = 3;
export const rootRadius = 12;

// The caller supplies the conversion so all points belong to the same
// metric chart as the cut, including after a floating-origin shift.
export function rootsNear(
  sites: readonly ProductionSite[],
  bio: Biosphere | undefined,
  brush: VolumeBrush,
  locate: (site: ProductionSite) => VolumePoint
): RootZone[] {
  if (!bio) return [];
  const zones: RootZone[] = [];
  for (const site of sites) {
    if (!living(site, bio.beds)) continue;
    const p = locate(site);
    const reach = rootRadius + brush.radius + maxDomeSpacing - budCenter;
    if (Math.abs(p.x - brush.center.x) > reach || Math.abs(p.z - brush.center.z) > reach) continue;
    const { width, travel } = shape(site, bio.beds);
    let { x, z } = p;
    if (site.parentDomeId && travel < 1) {
      const parent = sites.find((s) => s.id === site.parentDomeId);
      if (parent) {
        const from = locate(parent);
        const distance = Math.hypot(from.x - x, from.z - z);
        if (distance > budCenter && distance <= maxDomeSpacing) {
          const fraction = (1 - travel) * (1 - budCenter / distance);
          x += (from.x - x) * fraction;
          z += (from.z - z) * fraction;
        }
      }
    }
    const zone = {
      id: site.id,
      x,
      z,
      radius: rootRadius * width,
      top: p.y + 0.3,
      bottom: p.y - rootDepth * width,
    };
    if (brushHitsColumn(brush, zone)) zones.push(zone);
  }
  return zones;
}

export function rootWarning(count: number) {
  return count === 1
    ? 'Risk to living roots'
    : count > 1
      ? 'Risk to roots of ' + count + ' domes'
      : '';
}

/** Amounts are measured after air and supports have been removed from the tool volume. */
export function cutRoots(bio: Biosphere | undefined, removed?: ReadonlyMap<string, number>) {
  if (!bio || !removed) return 0;
  let count = 0;
  for (const [id, volume] of removed) {
    const dome = bio.beds[id];
    if (dome && dome.health !== 0 && volume > 1e-6 && Number.isFinite(volume)) {
      injureDome(dome, volume);
      count++;
    }
  }
  return count;
}
