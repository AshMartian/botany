import { BLOCK, schedule, type Resident } from './Residents';
// Furniture and route targets share one polar coordinate system. +Z is the airlock.
export const rooms = [
  { job: 'tend', angle: 66, radius: 1.49 },
  { job: 'operate', angle: 142, radius: 1.44 },
  { job: 'rest', angle: -142, radius: 1.83 },
  { job: 'gather', angle: -66, radius: 1.79 },
] as const;
export const defaultLayout = '0123';
export function validLayout(value: unknown): value is string {
  return typeof value === 'string' && value.split('').sort().join('') === defaultLayout;
}
export function swapBay(layout: string, slot: number, module: number) {
  const order = layout.split('');
  const other = order.indexOf(String(module));
  if (other < 0 || slot < 0 || slot >= order.length) return layout;
  [order[slot], order[other]] = [order[other], order[slot]];
  return order.join('');
}
export const smooth = (n: number) => {
  const t = Math.max(0, Math.min(1, n));
  return t * t * (3 - 2 * t);
};
export function turn(current: number, target: number, dt: number) {
  const d = target - current;
  return current + Math.atan2(Math.sin(d), Math.cos(d)) * (1 - Math.exp(-12 * dt));
}
export function crewRoute(
  seconds: number,
  berth: number,
  yaw: number,
  powered: boolean,
  layout = defaultLayout,
  resident?: Resident
) {
  const clock = seconds + berth * 6;
  const plan = resident && schedule(resident, seconds);
  const elapsed = plan?.phase ?? 0;
  const phase = plan ? Math.min(elapsed, 11) + Math.max(0, elapsed - (BLOCK - 13)) : clock % 24;
  if (plan?.task === 'patrol') {
    const a = (elapsed * 2 * Math.PI) / BLOCK;
    const x = berth - 1.5 + 0.25 * Math.sin(a);
    const z = 5.5 + 2 * (1 - Math.cos(a));
    const sin = Math.sin(yaw),
      cos = Math.cos(yaw);
    return {
      x: x * cos + z * sin,
      z: z * cos - x * sin,
      facing: yaw + Math.atan2(0.25 * Math.cos(a), 2 * Math.sin(a)),
      floor: 0,
      speed: (Math.hypot(0.25 * Math.cos(a), 2 * Math.sin(a)) * 2 * Math.PI) / BLOCK,
      moving: true,
      sealed: true,
      removal: 0,
      activity: 0,
      job: 'patrol' as const,
      station: -1,
      phase,
    };
  }
  const returning = phase > 12;
  const t = Math.min(phase, 24 - phase);
  const station = plan
    ? layout.indexOf(String(rooms.findIndex((r) => r.job === plan.task)))
    : (((berth - Math.floor(clock / 24)) % 4) + 4) % 4;
  const room = rooms[Number(layout[station])];
  const angle = (rooms[station].angle * Math.PI) / 180;
  const sitting = room.job === 'rest' || room.job === 'gather';
  const lane = returning ? 0.34 : -0.34;
  // Pause just inside the airlock to lift the helmet. Separate walking lanes
  // keep entering and departing residents apart.
  function point(u: number) {
    const entry = smooth((u - 0.7) / 4.35);
    const inside = smooth((u - 7) / 2.6);
    const bend = Math.sin(Math.PI * inside);
    const radius = room.radius - (sitting ? 0.37 : 0);
    const sidestep = plan && room.job === 'gather' ? (berth % 2 ? 1 : -1) * 0.39 * inside : 0;
    return {
      x:
        ((berth - 1.5) * (1 - smooth(entry * 2)) + lane * smooth(entry * 2)) * (1 - inside) +
        radius * Math.sin(angle) * inside +
        sidestep * Math.cos(angle) +
        0.23 * Math.sin(angle) * bend,
      z:
        5.5 -
        4.01 * entry +
        (radius * Math.cos(angle) - 1.49) * inside -
        0.34 * bend -
        sidestep * Math.sin(angle),
    };
  }
  const activity = powered ? smooth((t - 9.72) / 0.76) : 0;
  const slide = sitting ? 0.37 * activity : 0;
  const side =
    plan && room.job === 'gather' ? (berth % 2 ? 1 : -1) * 0.39 * smooth((t - 7) / 2.6) : 0;
  const stop = point(t),
    x = stop.x + slide * Math.sin(angle),
    z = stop.z + slide * Math.cos(angle);
  const a = point(t - 0.015),
    b = point(t + 0.015);
  const speed = Math.hypot(b.x - a.x, b.z - a.z) / 0.03;
  const heading =
    speed > 0.025
      ? Math.atan2(b.x - a.x, b.z - a.z) + (returning ? Math.PI : 0)
      : t >= 9.5
        ? angle + (sitting ? Math.PI : 0)
        : t < 0.7
          ? returning
            ? 0
            : Math.PI
          : Math.PI;
  const sin = Math.sin(yaw),
    cos = Math.cos(yaw);
  return {
    x: x * cos + z * sin,
    z: z * cos - x * sin,
    facing: yaw + heading + side * 0.69 * activity,
    floor: smooth((3.85 - z) / 0.86),
    speed,
    moving: speed > 0.025,
    sealed: !powered || t < 6.8,
    removal: powered ? smooth((t - 5.1) / 1.68) : 0,
    activity,
    job: room.job,
    seatSide: Math.sign(side),
    station,
    phase:
      plan && elapsed >= 11 && elapsed < 37
        ? 12 - 1.1 * Math.cos(((elapsed - 11) * Math.PI) / 3)
        : phase,
  };
}
export type CrewPose = ReturnType<typeof crewRoute>;
