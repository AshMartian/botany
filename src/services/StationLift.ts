import { type Scene, Vector3 } from '@babylonjs/core';
import { toRaw } from 'vue';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import { rotationYaw } from '@/models/building/FoundationFootprint';
import {
  BASEMENT_FLOOR,
  BAY,
  GRID,
  roomNames,
  type Room,
  floorHeight,
  floorY,
  portCell,
} from '@/models/building/FloorPlan';
import { lanes, type Link, point, TOWER } from './DistrictRoutes';

type Stop = { name: string; position: Vector3 };
export type Lift = { site: string; current: number; stops: Stop[] };
type Port = { level: number; side: number; kind: 'bridge' | 'tube' };

// Doors, lift buttons and the indoor map must agree, including when a restored
// route reverses its endpoints or replaces a legacy second-floor connection.
export function connectedPorts(routes: Link[] | undefined, site: string) {
  const ports: Port[] = [];
  for (const line of routes ?? []) {
    const start = line.a.id === site;
    if (!start && line.b.id !== site) continue;
    const side = start ? line.sideA : line.sideB;
    if (side === undefined) continue;
    const level = (start ? line.levelA : line.levelB) ?? 1;
    ports.push({ level, side, kind: line.kind ?? 'bridge' });
  }
  return ports;
}

const near = (p: Vector3, q: Vector3) =>
  Math.abs(p.y - q.y) < 1.35 && (p.x - q.x) ** 2 + (p.z - q.z) ** 2 < 1.48 ** 2;

// The player collider is 1.78 m high and centres on the foot mesh.
// A small landing allowance lets the normal grounded ray settle on the deck.
function landing(site: PlacedBuildingData, level: number) {
  const { x, y, z } = site.position;
  return new Vector3(x, y + floorY(level) + 0.98, z);
}

function insideBasement(line: Link, position: Vector3) {
  if (line.levelA !== -1 || line.levelB !== -1) return false;
  for (const site of [line.a, line.b]) {
    const dx = position.x - site.position.x,
      dz = position.z - site.position.z;
    const height = position.y - site.position.y - floorY(-1);
    if (height < 0 || height > floorHeight(-1)) continue;
    const yaw = rotationYaw(site.rotation);
    if (
      Math.abs(dx * Math.cos(yaw) - dz * Math.sin(yaw)) <= BAY / 2 &&
      Math.abs(dx * Math.sin(yaw) + dz * Math.cos(yaw)) <= BAY / 2
    )
      return true;
  }
  const dx = position.x - line.start.x,
    dz = position.z - line.start.z;
  const along = dx * Math.sin(line.yaw) + dz * Math.cos(line.yaw);
  if (
    along < 0 ||
    along > line.length ||
    Math.abs(dx * Math.cos(line.yaw) - dz * Math.sin(line.yaw)) > 1.25
  )
    return false;
  const height = position.y - point(line, along).y;
  return height >= 0 && height <= 2.6;
}

// Replacing a commissioned tube can leave the player in a completely sealed
// excavation. Only evacuate a rider whose bay or passage actually disappeared.
export function recoverBasementRider(
  scene: Scene,
  playerId: string | undefined,
  sites: PlacedBuildingData[],
  previous: Link[],
  next: Link[]
) {
  if (!playerId || !previous.some((line) => line.levelA === -1)) return;
  const foot = scene.getMeshById('playerFoot_' + playerId);
  if (!foot) return;
  const lost = previous.find((line) => insideBasement(line, foot.position));
  if (!lost || next.some((line) => insideBasement(line, foot.position))) return;
  const [closest] = sites
    .filter((site) => site.floorPlan && (site.id === lost.a.id || site.id === lost.b.id))
    .map((site) => landing(site, 0))
    .sort(
      (a, b) =>
        Vector3.DistanceSquared(a, foot.position) - Vector3.DistanceSquared(b, foot.position)
    );
  if (!closest) return;
  foot.position.copyFrom(closest);
  foot.computeWorldMatrix(true);
}

// The surface minimap has no useful landmarks inside a sealed bore.
export function basementAt(scene: Scene, position: Vector3) {
  for (const link of lanes.get(toRaw(scene)) ?? []) {
    if (link.levelA !== -1 || !insideBasement(link, position)) continue;
    const d =
      (position.x - link.start.x) * Math.sin(link.yaw) +
      (position.z - link.start.z) * Math.cos(link.yaw);
    const along = Math.min(link.length, Math.max(0, d));
    return {
      a: link.a.id,
      b: link.b.id,
      progress: along / link.length,
      left: Math.round(along * Math.hypot(1, link.slope)),
      right: Math.round((link.length - along) * Math.hypot(1, link.slope)),
    };
  }
}

export function liftAt(
  scene: Scene,
  sites: PlacedBuildingData[],
  position: Vector3
): Lift | undefined {
  const routes = lanes.get(toRaw(scene));
  for (const site of sites) {
    const p = site.position;
    if (Math.abs(p.x - position.x) > 14 || Math.abs(p.z - position.z) > 14) continue;
    const stops: Stop[] = [];
    if (site.floorPlan) {
      if (Math.hypot(p.x - position.x, p.z - position.z) > 1.48) continue;
      const served = new Set(connectedPorts(routes, site.id).map((port) => port.level));
      if (served.has(-1)) stops.push({ name: 'B1 · Transit', position: landing(site, -1) });
      site.floorPlan.floors.forEach((_, level) => {
        const name = level === 0 ? '1 · Street' : String(level + 1);
        stops.push({
          name: served.has(level) ? name + ' · Transit' : name,
          position: landing(site, level),
        });
      });
    } else {
      const lines = routes?.filter((line) => line.a.id === site.id || line.b.id === site.id);
      if (!lines?.length) continue;
      const entry = site.blueprintId === TOWER || site.blueprintId === 'industrial_factory_01';
      const front = entry ? 1.35 : 5.5;
      const { y, w } = site.rotation;
      const yaw = 2 * Math.atan2(y, w);
      stops.push({
        name: 'Lobby',
        position: new Vector3(
          p.x + Math.sin(yaw) * front,
          p.y + (entry ? 1.02 : 1.29),
          p.z + Math.cos(yaw) * front
        ),
      });
      for (const [i, line] of lines.entries()) {
        const dest = point(line, line.a.id === site.id ? 1.05 : line.length - 1.05);
        dest.y += 0.94;
        stops.push({
          name: (line.kind === 'tube' ? 'Tube ' : 'Bridge ') + (i + 1),
          position: dest,
        });
      }
    }
    const current = stops.findIndex((s) => near(s.position, position));
    if (current !== -1) return { site: site.id, current, stops };
  }
}

// The little plan is building-relative, so the street always matches the
// bottom of the drawing even after a rotated placement or a world rebase.
export function roomAt(sites: PlacedBuildingData[], position: Vector3, scene?: Scene) {
  for (const site of sites) {
    if (!site.floorPlan) continue;
    const dx = position.x - site.position.x,
      dz = position.z - site.position.z;
    if (dx * dx + dz * dz > 212) continue;
    const yaw = rotationYaw(site.rotation);
    const col = Math.floor((dx * Math.cos(yaw) - dz * Math.sin(yaw)) / BAY + GRID / 2);
    const row = Math.floor((dx * Math.sin(yaw) + dz * Math.cos(yaw)) / BAY + GRID / 2);
    if (col < 0 || row < 0 || col >= GRID || row >= GRID) continue;
    const index = row * GRID + col;
    const height = position.y - site.position.y;
    const level = site.floorPlan.floors.findIndex(
      (_, i) => height >= floorY(i) && height < floorY(i + 1)
    );
    if (level < 0 && (height < floorY(-1) || height >= floorY(-1) + floorHeight(-1))) continue;
    const floor = level === -1 ? BASEMENT_FLOOR : site.floorPlan.floors[level];
    if (floor[index] === '.') continue;
    const exits = [-1, -1, -1, -1];
    if (scene)
      for (const port of connectedPorts(lanes.get(toRaw(scene)), site.id))
        if (port.level === level) exits[port.side] = portCell(floor, port.side);
    if (level === -1 && exits.every((exit) => exit === -1)) continue;
    return { level, index, floor, name: roomNames[floor[index] as Room], exits };
  }
}
