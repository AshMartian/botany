// Local metres about the foot of the post. Babylon uses the full cone angle.
export const FLOODLIGHT = {
  id: 'floodlight_01',
  kw: 0.3,
  origin: { x: 0, y: 4.2, z: 0.9 },
  direction: { x: 0, y: -0.8, z: 0.6 },
  angle: (94 * Math.PI) / 180,
  range: 16,
} as const;

export interface FloodlightSettings {
  color: string;
  strength: number;
  /** Local degrees about the pole, then degrees away from straight down. */
  yaw: number;
  tilt: number;
  mode: 'auto' | 'on' | 'off';
}

export function floodlightSettings(value?: Partial<FloodlightSettings>): FloodlightSettings {
  const clamp = (n: number | undefined, min: number, max: number, fallback: number) =>
    typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  const mode = value?.mode;
  return {
    color:
      typeof value?.color === 'string' && /^#[0-9a-f]{6}$/i.test(value.color)
        ? value.color
        : '#FFE1B5',
    strength: clamp(value?.strength, 0, 1, 1),
    yaw: clamp(value?.yaw, -180, 180, 0),
    tilt: clamp(value?.tilt, 0, 65, (Math.asin(FLOODLIGHT.direction.z) * 180) / Math.PI),
    mode: mode === 'on' || mode === 'off' ? mode : 'auto',
  };
}
