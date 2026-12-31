/** A bounded terrain profile for a Pioneer impact, in metres. */
export interface ImpactCrater {
  radius: number;
  depth: number;
  rimHeight: number;
}

/** Gameplay-scale dimensions; speed is total contact speed in m/s. */
export function impactCrater(speed: number): ImpactCrater {
  if (!Number.isFinite(speed) || speed < 0) throw new Error('Invalid impact speed.');
  const intensity = Math.min(1, Math.max(0, (speed - 6) / 34));
  return { radius: 6 + 12 * intensity, depth: 1 + 4 * intensity, rimHeight: 0.4 + intensity };
}

/** Continuous cross-section: excavated bowl inside, raised rim outside. */
export function impactCraterHeight(distance: number, crater: ImpactCrater): number {
  if (!Number.isFinite(distance) || distance < 0) throw new Error('Invalid crater distance.');
  const r = distance / crater.radius;
  if (r < 1) return -crater.depth * (1 - r * r) ** 2;
  if (r < 1.5) return crater.rimHeight * Math.sin(Math.PI * (r - 1) / 0.5) ** 2;
  return 0;
}
