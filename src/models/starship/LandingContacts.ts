export interface LandingPoint {
  x: number;
  y: number;
  z: number;
}
export interface LandingContactLimits {
  maxSlopeDegrees: number;
  maxRoughness: number;
  minStroke: number;
  maxStroke: number;
  embedDepth: number;
  maxEmbedDepth: number;
  footRadius: number;
  minSupportMargin: number;
  hullClearance: number;
  comHeight: number;
  friction: number;
  anchorShearForce: number;
  maxLegForce: number;
  spring: number;
  damping: number;
  maxTouchdownSpeed: number;
}
export const LANDING_CONTACT_LIMITS: Readonly<LandingContactLimits> = Object.freeze({
  maxSlopeDegrees: 6,
  maxRoughness: 0.16,
  minStroke: 1.2,
  maxStroke: 2.2,
  embedDepth: 0.18,
  maxEmbedDepth: 0.24,
  footRadius: 0.18,
  minSupportMargin: 0.2,
  hullClearance: 0.16,
  comHeight: 3.1,
  friction: 0.65,
  anchorShearForce: 8000,
  maxLegForce: 65000,
  spring: 90000,
  damping: 13000,
  maxTouchdownSpeed: 3,
});
/** Articulated pylons fit the existing 3.5 m usable landing deck. The wider
 * aerodynamic fins remain above the deck and are not contact feet. */
export const LANDING_FEET = Object.freeze([
  { id: 'port', x: -2.75, z: -1.15, attachmentY: 1.1 },
  { id: 'starboard', x: 2.75, z: -1.15, attachmentY: 1.1 },
  { id: 'dorsal', x: 0, z: 2.75, attachmentY: 1.1 },
]);
export interface LandingLegContact extends LandingPoint {
  id: string;
  stroke: number;
  embed: number;
  supported: boolean;
  attachmentY: number;
}
export interface LandingContactAssessment {
  safe: boolean;
  reason: 'ready' | 'unloaded' | 'slope' | 'roughness' | 'reach' | 'cavity' | 'unstable';
  position: LandingPoint;
  yaw: number;
  slopeDegrees: number;
  roughness: number;
  plane: { dx: number; dz: number; y: number };
  supportMargin: number;
  legs: LandingLegContact[];
}
export interface ContactRequest {
  x: number;
  z: number;
  yaw?: number;
  height(x: number, z: number): number | null;
  /** False means missing or excavated load-bearing material below a foot. */
  support?(point: LandingPoint, radius: number, depth: number): boolean;
  deckY?: number;
  limits?: Partial<LandingContactLimits>;
}
export function rotateLandingOffset(x: number, z: number, yaw: number) {
  return { x: x * Math.cos(yaw) + z * Math.sin(yaw), z: z * Math.cos(yaw) - x * Math.sin(yaw) };
}
/** Signed distance of a projected COM from every triangle edge; positive is inside. */
export function landingSupportMargin(
  points: readonly { x: number; z: number }[],
  com = { x: 0, z: 0 }
): number {
  if (points.length < 3) return -1;
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i],
      b = points[(i + 1) % points.length];
    area += a.x * b.z - b.x * a.z;
  }
  const sign = Math.sign(area);
  return Math.min(
    ...points.map((a, i) => {
      const b = points[(i + 1) % points.length],
        length = Math.hypot(b.x - a.x, b.z - a.z);
      return length > 0
        ? (sign * ((b.x - a.x) * (com.z - a.z) - (b.z - a.z) * (com.x - a.x))) / length
        : -1;
    })
  );
}
/** Nine-point plane fit and three independent load-bearing columns. Unknown
 * fine terrain is rejected; the coarse globe cannot certify a landing. */
export function assessLandingContacts(r: ContactRequest): LandingContactAssessment {
  const l = { ...LANDING_CONTACT_LIMITS, ...r.limits },
    yaw = r.yaw ?? 0;
  const offsets = [-3, 0, 3].flatMap((x) => [-3, 0, 3].map((z) => rotateLandingOffset(x, z, yaw)));
  const samples = offsets.map((p) => ({ ...p, y: r.deckY ?? r.height(r.x + p.x, r.z + p.z) }));
  const empty: LandingContactAssessment = {
    safe: false,
    reason: 'unloaded',
    position: { x: r.x, y: 0, z: r.z },
    yaw,
    slopeDegrees: 0,
    roughness: 0,
    plane: { dx: 0, dz: 0, y: 0 },
    supportMargin: 0,
    legs: [],
  };
  if (samples.some((p) => p.y === null || !Number.isFinite(p.y))) return empty;
  const y = samples.reduce((s, p) => s + p.y!, 0) / samples.length;
  // Rotated square grid has equal x/z moments and zero cross moment.
  const moment = samples.reduce((s, p) => s + p.x * p.x, 0);
  const dx = samples.reduce((s, p) => s + p.x * (p.y! - y), 0) / moment;
  const dz = samples.reduce((s, p) => s + p.z * (p.y! - y), 0) / moment;
  const roughness = Math.max(...samples.map((p) => Math.abs(p.y! - y - dx * p.x - dz * p.z)));
  const feet = LANDING_FEET.map((f) => {
    const p = rotateLandingOffset(f.x, f.z, yaw);
    return { ...f, x: r.x + p.x, z: r.z + p.z, y: r.deckY ?? r.height(r.x + p.x, r.z + p.z) };
  });
  if (feet.some((f) => f.y === null || !Number.isFinite(f.y))) return empty;
  const embed = r.deckY === undefined ? Math.min(l.embedDepth, l.maxEmbedDepth) : 0;
  const rootY = Math.max(...feet.map((f) => f.y!)) + l.hullClearance;
  const legs: LandingLegContact[] = feet.map((f) => ({
    ...f,
    y: f.y!,
    embed,
    stroke: rootY + f.attachmentY - f.y! + embed,
    supported:
      r.support?.({ x: f.x, y: f.y!, z: f.z }, l.footRadius, Math.max(embed, 0.5)) !== false,
  }));
  const slopeDegrees = (Math.atan(Math.hypot(dx, dz)) * 180) / Math.PI;
  const margin = landingSupportMargin(legs, { x: r.x, z: r.z });
  const reason =
    slopeDegrees > l.maxSlopeDegrees
      ? 'slope'
      : roughness > l.maxRoughness
        ? 'roughness'
        : legs.some((f) => f.stroke < l.minStroke - 1e-6 || f.stroke > l.maxStroke)
          ? 'reach'
          : legs.some((f) => !f.supported)
            ? 'cavity'
            : margin < l.minSupportMargin
              ? 'unstable'
              : 'ready';
  return {
    safe: reason === 'ready',
    reason,
    position: { x: r.x, y: rootY, z: r.z },
    yaw,
    slopeDegrees,
    roughness,
    plane: { dx, dz, y },
    supportMargin: margin,
    legs,
  };
}
export interface LandingTouchdownRequest {
  contacts: LandingContactAssessment;
  mass: number;
  gravity: number;
  velocity: LandingPoint;
  /** Actual tilt and angular rates must be retained by the caller. */
  pitch: number;
  roll: number;
  bodyUp?: LandingPoint;
  dt: number;
  anchored?: boolean;
  limits?: Partial<LandingContactLimits>;
}
/** Contact impulse assessment, not a rigid-body simulation. Supplies forces and
 * overturn acceleration to the flight integrator, which retains attitude. */
export function evaluateLandingTouchdown(r: LandingTouchdownRequest) {
  const l = { ...LANDING_CONTACT_LIMITS, ...r.limits };
  const finite =
    [
      r.mass,
      r.gravity,
      r.velocity.x,
      r.velocity.y,
      r.velocity.z,
      r.pitch,
      r.roll,
      r.dt,
      r.contacts.position.x,
      r.contacts.position.y,
      r.contacts.position.z,
    ].every(Number.isFinite) &&
    r.mass > 0 &&
    r.mass < 1e8 &&
    r.gravity >= 0 &&
    r.gravity < 1000 &&
    Math.hypot(r.velocity.x, r.velocity.y, r.velocity.z) < 1e7;
  const mass = finite ? Math.max(1, r.mass) : 1,
    gravity = finite ? Math.max(0, r.gravity) : 0;
  const localUp = rotateLandingOffset(
    -Math.sin(finite ? r.roll : 0) * Math.cos(finite ? r.pitch : 0),
    Math.sin(finite ? r.pitch : 0),
    r.contacts.yaw
  );
  const up =
    r.bodyUp && [r.bodyUp.x, r.bodyUp.y, r.bodyUp.z].every(Number.isFinite)
      ? r.bodyUp
      : { ...localUp, y: Math.cos(finite ? r.pitch : 0) * Math.cos(finite ? r.roll : 0) };
  const com = {
    x: (finite ? r.contacts.position.x : 0) + up.x * l.comHeight,
    z: (finite ? r.contacts.position.z : 0) + up.z * l.comHeight,
  };
  const active = r.contacts.legs.filter(
    (leg) => leg.supported && [leg.x, leg.y, leg.z].every(Number.isFinite)
  );
  const margin = landingSupportMargin(active, com);
  const descent = finite ? Math.max(0, -r.velocity.y) : 0;
  const totalForce = Math.min(
    l.maxLegForce * active.length,
    mass * gravity + descent * l.damping + descent * Math.min(0.1, Math.max(0, r.dt)) * l.spring
  );
  const area =
    active.length === 3
      ? (active[1].z - active[2].z) * (active[0].x - active[2].x) +
        (active[2].x - active[1].x) * (active[0].z - active[2].z)
      : 0;
  const weights =
    active.length === 3 && Math.abs(area) > 1e-9
      ? [
          ((active[1].z - active[2].z) * (com.x - active[2].x) +
            (active[2].x - active[1].x) * (com.z - active[2].z)) /
            area,
          ((active[2].z - active[0].z) * (com.x - active[2].x) +
            (active[0].x - active[2].x) * (com.z - active[2].z)) /
            area,
        ]
      : [0, 0];
  weights.push(1 - weights[0] - weights[1]);
  const positiveWeight = weights.reduce((sum, w) => sum + Math.max(0, w), 0) || 1;
  const normalForces = r.contacts.legs.map((leg) => ({
    id: leg.id,
    force:
      active.includes(leg) && active.length === 3
        ? (Math.max(0, weights[active.indexOf(leg)]) / positiveWeight) * totalForce
        : 0,
  }));
  const horizontalSpeed = finite ? Math.hypot(r.velocity.x, r.velocity.z) : 0;
  const anchoring =
    r.anchored && descent < 0.3
      ? active.reduce(
          (s, leg) =>
            s + (leg.embed > 0 ? l.anchorShearForce * Math.min(1, leg.embed / l.embedDepth) : 0),
          0
        )
      : 0;
  const frictionForce = l.friction * totalForce + anchoring;
  const lateralDemand = (mass * horizontalSpeed) / Math.max(0.25, finite ? r.dt : 0.25);
  const lateralExcess = Math.max(0, lateralDemand - frictionForce);
  const overturnTorque = Math.max(0, -margin) * mass * gravity + lateralExcess * l.comHeight;
  const inertia = (mass * (l.comHeight ** 2 + 3 ** 2)) / 3;
  const toppled =
    !finite ||
    up.y <= 0 ||
    active.length < 3 ||
    margin < 0 ||
    descent > l.maxTouchdownSpeed ||
    normalForces.some((leg) => leg.force >= l.maxLegForce) ||
    overturnTorque > Math.max(0, margin) * mass * gravity;
  const torque = {
    x:
      normalForces.reduce(
        (sum, f, i) => sum - (f.force ? (r.contacts.legs[i].z - com.z) * f.force : 0),
        0
      ) +
      (horizontalSpeed > 0 ? (r.velocity.z / horizontalSpeed) * lateralExcess * l.comHeight : 0),
    z:
      normalForces.reduce(
        (sum, f, i) => sum + (f.force ? (r.contacts.legs[i].x - com.x) * f.force : 0),
        0
      ) -
      (horizontalSpeed > 0 ? (r.velocity.x / horizontalSpeed) * lateralExcess * l.comHeight : 0),
  };
  return {
    torque,
    angularAccelerationVector: { x: torque.x / inertia, z: torque.z / inertia },
    stable: r.contacts.safe && !toppled && margin >= l.minSupportMargin,
    toppled,
    supportMargin: margin,
    normalForces,
    frictionForce,
    overturnTorque,
    angularAcceleration: overturnTorque / inertia,
    verticalAcceleration: totalForce / mass - gravity,
    horizontalDeceleration: Math.min(lateralDemand, frictionForce) / mass,
    impactSpeed: descent,
  };
}
