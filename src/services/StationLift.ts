import { type Scene, Vector3 } from '@babylonjs/core';
import { toRaw } from 'vue';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import { rotationYaw } from '@/models/building/FoundationFootprint';
import { BAY, GRID, roomNames, type Room, floorY } from '@/models/building/FloorPlan';
import { lanes, point, TOWER } from './DistrictRoutes';

type Stop = { name: string; position: Vector3 };
export type Lift = { site: string; current: number; stops: Stop[] };
const near = (p: Vector3, q: Vector3) =>
  Math.abs(p.y - q.y) < 1.35 && (p.x - q.x) ** 2 + (p.z - q.z) ** 2 < 1.48 ** 2;

// The player collider is 1.78 m high and centres on the foot mesh.
// A small landing allowance lets the normal grounded ray settle on the deck.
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
      site.floorPlan.floors.forEach((_, i) =>
        stops.push({
          name: i === 0 ? '1 · Street' : i === 1 ? '2 · Transit' : String(i + 1),
          position: new Vector3(p.x, p.y + floorY(i) + 0.98, p.z),
        })
      );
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
export function roomAt(sites: PlacedBuildingData[], position: Vector3) {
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
    if (level < 0) continue;
    const floor = site.floorPlan.floors[level];
    if (floor[index] !== '.') return { level, index, floor, name: roomNames[floor[index] as Room] };
  }
}
