// Local metres about the foot of the post. Babylon uses the full cone angle.
export const STREET_LIGHT = {
  id: 'street_light_01',
  kw: 0.3,
  origin: { x: 0, y: 3.2, z: 0.9 },
  direction: { x: 0, y: -0.8, z: 0.6 },
  angle: Math.PI / 3,
  range: 9,
} as const;
