/** Circular clamp and radial deadzone retain fine analogue attitude commands. */
export function flightStickInput(dx: number, dy: number, radius: number, deadzone = 0.12) {
  if (!Number.isFinite(dx + dy + radius) || radius <= 0) return { pitch: 0, yaw: 0 };
  const distance = Math.hypot(dx, dy) / radius;
  if (distance <= deadzone) return { pitch: 0, yaw: 0 };
  const amplitude = (Math.min(1, distance) - deadzone) / (1 - deadzone);
  const norm = Math.hypot(dx, dy);
  return { pitch: (-dy / norm) * amplitude, yaw: (dx / norm) * amplitude };
}
