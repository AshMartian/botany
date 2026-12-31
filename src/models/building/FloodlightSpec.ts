// Local metres about the foot of the post. Babylon uses the full cone angle.
export const FLOODLIGHT = {
  id: 'floodlight_01',
  kw: 0.3,
  origin: { x: 0, y: 4.2, z: 0.9 },
  direction: { x: 0, y: -0.8, z: 0.6 },
  angle: (94 * Math.PI) / 180,
  range: 16,
} as const;
