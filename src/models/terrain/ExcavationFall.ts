/** Mars gravity; presentation integrates the committed, collision-tested drop.
 * No interpolation of Boolean topology and no second resource authority. */
export const MARS_GRAVITY = 3.71;
export function fallingTerrainPose(drop: number, elapsed: number) {
  const distance = Math.min(Math.max(0, drop), 0.5 * MARS_GRAVITY * Math.max(0, elapsed) ** 2);
  return {
    distance,
    landed: distance >= drop,
    velocity: distance >= drop ? 0 : MARS_GRAVITY * Math.max(0, elapsed),
  };
}
