import type { AssetSettings } from './AssetSettings';
import { cloneFurnishing, validFurnishingSettings } from './FurnitureSettings';
import { bill, type BuildResourceCost } from './BuildObject';
import { BAY, CORE, GRID, cell, neighbour, portCell } from './FloorGrid';

export const furniture = {
  sofa: { label: 'Sofa', w: 3, d: 1, color: '#edac72' },
  bunk: { label: 'Bunk bed', w: 3, d: 1, color: '#b9abf0' },
  bench: { label: 'Workstation', w: 3, d: 1, color: '#83c7df' },
  grow: { label: 'Grow bed', w: 3, d: 1, color: '#9ed492' },
  locker: { label: 'Locker', w: 0.8, d: 0.7, color: '#aac5db' },
  table: { label: 'Table', w: 1.5, d: 1, color: '#e5c6a0' },
  seat: { label: 'Chair', w: 0.8, d: 0.8, color: '#f3bb8e' },
  lamp: { label: 'Reading lamp', w: 0.65, d: 0.65, color: '#fbe197' },
  footstool: { label: 'Ottoman', w: 0.75, d: 0.75, color: '#d695b3' },
  shelf: { label: 'Bookcase', w: 1.6, d: 0.55, color: '#d89569' },
  screen: { label: 'Media wall', w: 2, d: 0.6, color: '#68c6d5' },
  sink: { label: 'Wash station', w: 1.5, d: 0.9, color: '#95c8ed' },
  stove: { label: 'Galley range', w: 1.5, d: 0.9, color: '#eb957b' },
  pot: { label: 'Planter', w: 0.8, d: 0.8, color: '#85c892' },
} as const;
export type Furnishing = keyof typeof furniture;
export const furnishingCosts: Record<Furnishing, BuildResourceCost> = {
  sofa: { 'Alloy Frame': 1, 'Fiber Roll': 2 },
  bunk: { 'Alloy Frame': 1, 'Fiber Roll': 1 },
  bench: { 'Alloy Frame': 1, Wire: 1 },
  grow: { 'Alloy Frame': 1, Water: 1 },
  locker: { Iron: 1 },
  table: { 'Alloy Frame': 1 },
  seat: { Iron: 1 },
  pot: { Regolith: 1 },
  lamp: { Iron: 1, Wire: 1, Silicon: 1 },
  footstool: { Regolith: 2, Wire: 1 },
  shelf: { Iron: 2, Regolith: 1 },
  screen: { Iron: 1, Wire: 2, 'Silicon Wafer': 2 },
  sink: { Iron: 2, Wire: 1, Water: 1 },
  stove: { Iron: 2, Wire: 2, 'Power Core': 1 },
};

// Reuse complete pieces anywhere within a tower. Removing a chair cannot
// pay for a locker, even though both need one iron. Nothing refunds scrap.
export function furnishingCost(parts: Furnishing[], existing: Furnishing[] = []) {
  const needed = new Map<Furnishing, number>();
  for (const part of parts) needed.set(part, (needed.get(part) ?? 0) + 1);
  for (const part of existing) needed.set(part, (needed.get(part) ?? 0) - 1);
  const cost: BuildResourceCost = {};
  for (const [part, count] of needed) {
    if (count <= 0) continue;
    const inputs = bill({ inputs: furnishingCosts[part] }, count);
    for (const [resource, amount] of Object.entries(inputs)) {
      cost[resource] = (cost[resource] ?? 0) + amount;
    }
  }
  return cost;
}
export type Position = { x: number; z: number };
export type Item = Position & { kind: Furnishing; turn: number; settings?: AssetSettings };
// All dimensions are local metres from the lift. The door value measures from
// the lesser endpoint to the middle of a pair of sliding pressure panels.
export type Wall = Position & { axis: 'x' | 'z'; length: number; door?: number };
export type Interior = { walls: Wall[]; items: Item[] };
export type Kit = 'L' | 'B' | 'W' | 'G';
export const kits: Record<Kit, Furnishing[]> = {
  L: ['sofa', 'seat', 'pot'],
  B: ['bunk', 'locker', 'locker'],
  W: ['bench', 'seat', 'locker'],
  G: ['grow', 'pot', 'pot'],
};
const half = BAY / 2;
const edge = GRID * half;
export function cloneInterior({ walls, items }: Interior): Interior {
  return {
    walls: walls.map(({ x, z, axis, length, door }) => ({
      x,
      z,
      axis,
      length,
      ...(door === undefined ? {} : { door }),
    })),
    items: items.map(cloneFurnishing),
  };
}
export function bayAt({ x, z }: Position) {
  if (Math.abs(x) >= edge || Math.abs(z) >= edge) return -1;
  return Math.floor((x + edge) / BAY) + GRID * Math.floor((z + edge) / BAY);
}
export function end(w: Wall, distance = w.length) {
  return { x: w.x + (w.axis === 'x' ? distance : 0), z: w.z + (w.axis === 'z' ? distance : 0) };
}
export function wallFrom(start: Position, finish: Position): Wall {
  const axis = Math.abs(start.x - finish.x) >= Math.abs(start.z - finish.z) ? 'x' : 'z';
  return {
    ...start,
    [axis]: Math.min(start[axis], finish[axis]),
    axis,
    length: Math.abs(start[axis] - finish[axis]),
  };
}
type Box = Position & { w: number; d: number };
export function bounds(item: Item): Box {
  const { w, d } = furniture[item.kind];
  return { x: item.x, z: item.z, w: item.turn % 2 ? d : w, d: item.turn % 2 ? w : d };
}
const crossing = (a: Box, b: Box, margin = 0) =>
  Math.abs(a.x - b.x) < (a.w + b.w) / 2 + margin && Math.abs(a.z - b.z) < (a.d + b.d) / 2 + margin;
const along = (wall: Wall, at: number, length: number, depth: number): Box => ({
  ...end(wall, at),
  w: wall.axis === 'x' ? length : depth,
  d: wall.axis === 'z' ? length : depth,
});

// Draw the same exterior berth reservations and protected lift walls as the
// tower renderer. A berth can become the only street entrance after a reroute.
export function partitions(floor: string) {
  const fixed: Wall[] = [],
    auto: Wall[] = [];
  const ports = [0, 1, 2, 3].map((side) => portCell(floor, side));
  for (const [i, room] of [...floor].entries()) {
    if (room === '.') continue;
    const { x, z } = cell(i);
    for (let side = 0; side < 4; side++) {
      const j = neighbour(i, side);
      const outer = j < 0 || floor[j] === '.';
      if (!outer && (j < i || floor[j] === room)) continue;
      const wall: Wall = {
        x: x + (side === 1 ? half : -half),
        z: z + (side === 0 ? half : -half),
        axis: side % 2 ? 'z' : 'x',
        length: BAY,
      };
      if (!outer || ports[side] === i) wall.door = half;
      if (outer || j === CORE || i === CORE) fixed.push(wall);
      else auto.push(wall);
    }
  }
  return { fixed, auto };
}
function inside(floor: string, p: Position) {
  const i = bayAt(p);
  return i >= 0 && i !== CORE && floor[i] !== '.';
}
function supported(floor: string, w: Wall) {
  for (let n = 0; n < w.length; n++) {
    const p = end(w, n + 0.5);
    const axis = w.axis === 'x' ? 'z' : 'x';
    for (const offset of [-0.2, 0.2])
      if (!inside(floor, { ...p, [axis]: p[axis] + offset })) return false;
  }
  return true;
}
function occupiedWall(a: Wall, b: Wall) {
  const u = a.axis,
    v = u === 'x' ? 'z' : 'x';
  if (u === b.axis) return a[v] === b[v] && a[u] < b[u] + b.length && b[u] < a[u] + a.length;
  const i = b[u] - a[u],
    j = a[v] - b[v];
  if (i < 0 || j < 0 || i > a.length || j > b.length) return false;
  // Allow T junctions on solid wall, never through a door.
  return (
    (i > 0 && i < a.length && j > 0 && j < b.length) ||
    (a.door !== undefined && Math.abs(i - a.door) <= 1) ||
    (b.door !== undefined && Math.abs(j - b.door) <= 1)
  );
}
function furnitureIssue(floor: string, item: Item, other: Item[], walls: Wall[]) {
  const box = bounds(item);
  for (const dx of [-1, 1])
    for (const dz of [-1, 1]) {
      if (
        !inside(floor, { x: item.x + dx * (box.w / 2 + 0.18), z: item.z + dz * (box.d / 2 + 0.18) })
      )
        return 'Place inside a room, clear of the lift.';
    }
  if (other.some((o) => crossing(box, bounds(o), 0.05))) return 'Another item occupies that space.';
  for (const wall of walls) {
    if (crossing(box, along(wall, wall.length / 2, wall.length, 0.36)))
      return 'Leave space along the wall.';
    if (wall.door !== undefined && crossing(box, along(wall, wall.door, 1.4, 1.5)))
      return 'Keep the doorway clear.';
  }
  return '';
}
export function layoutIssue(floor: string, layout: Interior) {
  if (
    !layout ||
    !Array.isArray(layout.walls) ||
    !Array.isArray(layout.items) ||
    layout.walls.length > 96 ||
    layout.items.length > 128
  )
    return 'Use at most 96 walls and 128 furnishings per floor.';
  const walls = partitions(floor).fixed;
  for (const w of layout.walls) {
    if (
      !w ||
      !['x', 'z'].includes(w.axis) ||
      ![w.x, w.z, w.length].every(Number.isInteger) ||
      w.length < 1 ||
      w.length > 2 * edge ||
      !supported(floor, w)
    )
      return 'Draw on the floor between rooms, clear of the lift.';
    if (w.door !== undefined && (!Number.isInteger(w.door) || w.door < 2 || w.door > w.length - 2))
      return 'A sliding door needs 4 m of continuous wall.';
    if (walls.some((other) => occupiedWall(w, other)))
      return 'Join a wall at its edge, away from a door.';
    walls.push(w);
  }
  const items: Item[] = [];
  for (const item of layout.items) {
    if (
      !item ||
      typeof item.kind !== 'string' ||
      !Object.hasOwn(furniture, item.kind) ||
      !validFurnishingSettings(item) ||
      ![item.x, item.z].every((v) => Number.isFinite(v) && Number.isInteger(v * 4)) ||
      !Number.isInteger(item.turn) ||
      item.turn < 0 ||
      item.turn > 3
    )
      return 'Invalid furnishing.';
    const issue = furnitureIssue(floor, item, items, walls);
    if (issue) return issue;
    items.push(item);
  }
  return '';
}

// Rasterise wall jambs and furniture on a 25 cm grid. Inflate by the player
// collider's radius plus a small steering margin, leaving all gate centres open.
export function blockedBays(floor: string, layout: Interior) {
  const cells = edge * 8 + 1;
  const map = new Uint8Array(cells * cells);
  const index = (x: number, z: number) =>
    Math.round((x + edge) * 4) + cells * Math.round((z + edge) * 4);
  const paint = (b: Box, margin: number, value: number) => {
    const left = Math.max(0, Math.ceil((edge + b.x - b.w / 2 - margin) * 4));
    const right = Math.min(cells - 1, Math.floor((edge + b.x + b.w / 2 + margin) * 4));
    const top = Math.max(0, Math.ceil((edge + b.z - b.d / 2 - margin) * 4));
    const bottom = Math.min(cells - 1, Math.floor((edge + b.z + b.d / 2 + margin) * 4));
    for (let z = top; z <= bottom; z++) map.fill(value, z * cells + left, z * cells + right + 1);
  };
  for (const [i, v] of [...floor].entries())
    if (v !== '.') paint({ ...cell(i), w: BAY, d: BAY }, 0, 1);
  const doors: Position[] = [];
  for (const w of [...partitions(floor).fixed, ...layout.walls]) {
    if (w.door === undefined) paint(along(w, w.length / 2, w.length, 0.22), 0.34, 0);
    else {
      const left = w.door - 0.92,
        right = w.length - w.door - 0.92;
      paint(along(w, left / 2, left, 0.3), 0.34, 0);
      paint(along(w, w.length - right / 2, right, 0.3), 0.34, 0);
      doors.push(end(w, w.door));
    }
  }
  for (const item of layout.items) paint(bounds(item), 0.34, 0);
  const reached = new Set<number>();
  const queue = [index(0, 0)];
  map[queue[0]] = 2;
  for (const i of queue) {
    const x = i % cells,
      z = Math.floor(i / cells);
    const bay = bayAt({ x: x / 4 - edge, z: z / 4 - edge });
    // Require a landing in each bay, not merely its neighbour's boundary.
    if (x % 16 >= 2 && x % 16 <= 14 && z % 16 >= 2 && z % 16 <= 14) reached.add(bay);
    for (const next of [i - cells, i + cells, x > 0 ? i - 1 : -1, x < cells - 1 ? i + 1 : -1]) {
      if (map[next] !== 1) continue;
      map[next] = 2;
      queue.push(next);
    }
  }
  const blocked = new Set<number>();
  for (const [i, v] of [...floor].entries()) if (v !== '.' && !reached.has(i)) blocked.add(i);
  for (const { x, z } of doors) {
    if (map[index(x, z)] === 2) continue;
    // A transit gate on the outer edge may round into an empty bay.
    const bay = bayAt({ x, z });
    blocked.add(bay >= 0 && floor[bay] !== '.' ? bay : bayAt({ x: x - 0.125, z: z - 0.125 }));
  }
  // A closed room inside one bay must also have a way out. Ignore thin
  // inaccessible strips behind fixtures where no occupant could stand.
  for (let i = 0; i < map.length - cells; i++)
    if (
      i % cells !== cells - 1 &&
      map[i] === 1 &&
      map[i + 1] === 1 &&
      map[i + cells] === 1 &&
      map[i + cells + 1] === 1
    )
      blocked.add(
        bayAt({ x: ((i % cells) + 0.5) / 4 - edge, z: (Math.floor(i / cells) + 0.5) / 4 - edge })
      );
  return blocked;
}
export function interiorIssue(floor: string, layout: Interior) {
  return (
    layoutIssue(floor, layout) ||
    (blockedBays(floor, layout).size ? 'Reconnect all rooms and doors to the lift.' : '')
  );
}
function placeInBay(i: number, kind: Furnishing, turn: number, u: number, v: number): Item {
  const { x, z } = cell(i),
    s = [0, 1, 0, -1][turn],
    c = [1, 0, -1, 0][turn];
  return { kind, turn, x: x + c * u + s * v, z: z + c * v - s * u };
}
function priority(floor: string, i: number) {
  return [0, 1, 2, 3].sort((a, b) => Number(exposed(b)) - Number(exposed(a)));
  function exposed(side: number) {
    const j = neighbour(i, side);
    return j < 0 || floor[j] === '.';
  }
}
// Make the legacy room choices individually editable. Leave the full docking
// reservation free even when its outer cover is currently closed.
export function firstInterior(floor: string): Interior {
  const { auto: walls, fixed } = partitions(floor);
  const items: Item[] = [];
  for (const [i, v] of [...floor].entries()) {
    if (v === '.' || i === CORE) continue;
    const side = priority(floor, i).find((n) => {
      const j = neighbour(i, n);
      return (j < 0 || floor[j] === '.') && portCell(floor, n) !== i;
    });
    const item =
      side === undefined
        ? placeInBay(i, v === 'L' ? 'seat' : v === 'G' ? 'pot' : 'locker', 2, -1.25, 1.25)
        : placeInBay(i, kits[v as Kit][0], side, 0, 1.25);
    if (!furnitureIssue(floor, item, items, [...fixed, ...walls])) items.push(item);
  }
  return { walls, items };
}
export function roomKit(
  floor: string,
  interior: Interior,
  index: number,
  kit: Kit | 'empty',
  parts?: readonly Furnishing[]
) {
  if (index < 0 || index === CORE || floor[index] === '.') return;
  const items = interior.items.filter((item) => bayAt(item) !== index);
  if (kit === 'empty') return { items, walls: interior.walls };
  const [main, left, right] = parts ?? kits[kit];
  for (const side of priority(floor, index)) {
    const candidate = {
      walls: interior.walls,
      items: [
        ...items,
        placeInBay(index, main, side, 0, 1.25),
        { ...placeInBay(index, left, side, -1.25, -1.25), turn: (side + 2) % 4 },
        { ...placeInBay(index, right, side, 1.25, -1.25), turn: (side + 2) % 4 },
      ],
    };
    if (!layoutIssue(floor, candidate)) return candidate;
  }
}
// Repaint the tower footprint without wiping custom work on unrelated bays.
// Removed supports also remove walls and fixtures that depended on that floor.
export function adaptInterior(floor: string, previous: Interior, index: number): Interior {
  const walls = previous.walls.filter((w) => supported(floor, w));
  const all = [...partitions(floor).fixed, ...walls];
  const items: Item[] = [];
  for (const item of previous.items) {
    if (bayAt(item) !== index && !furnitureIssue(floor, item, items, all)) items.push(item);
  }
  if (floor[index] !== '.') {
    const item = firstInterior(floor).items.find((item) => bayAt(item) === index);
    if (item && !furnitureIssue(floor, item, items, all)) items.push(item);
  }
  return { walls, items };
}
