// Mature dimensions in metres, Y up, +Z entrance. The 12 m plot includes the
// buds and trailing roots. The equator sits above ground like the reference
// bubbles, with the wall crossing the 8.05 m walkway at deck height.
export const budAngles = [-2.14, 2.14];
export const domeProfile = {
  radius: 8.3,
  equator: 3.5,
  polarRadius: 7.85,
  archHeight: 3.3,
  archHalfWidth: 1.51,
  deckHeight: 5.4,
  deckRadius: 8.05,
  deckArchScale: 0.89,
  budScale: 0.29,
};

export function wallRadius(y: number) {
  const { radius, polarRadius, equator } = domeProfile;
  return radius * Math.sqrt(Math.max(0, 1 - ((y - equator) / polarRadius) ** 2));
}

export function archWidth(y: number) {
  return domeProfile.archHalfWidth * Math.sqrt(Math.max(0, 1 - (y / domeProfile.archHeight) ** 2));
}

export const shellSegments = 192;
export const budCenter = 8.76;
export const budStart = 0.22;
export const budSettled = 0.7;
export function ramp(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// A short, buried button, a stem with an overhanging cap, then an expanding
// foot. The threshold only opens once the stem has filled out to the wall.
export function mushroomForm(age: number) {
  const neck = ramp(0, 0.105, age) * (1 - ramp(0.265, 0.53, age));
  return {
    width: 0.07 + 0.93 * age ** 0.6,
    height: 0.02 + 0.98 * age ** 0.84,
    depth: 0.153 * (1 - ramp(0, 0.06, age)),
    neck,
    opening: ramp(0.53, 0.63, age),
    foot: 1 - 0.54 * neck,
  };
}

// A side bud already has a root connection and a round crown. Expand
// around that crown before moving out to the final anchor. The delayed
// travel keeps the base touching its parent as the two skins are joined.
export function domeShape(age: number, child: boolean) {
  const form = mushroomForm(age);
  if (!child) return { ...form, travel: 1 };
  const t = Math.min(1, Math.max(0, (age - budStart) / (budSettled - budStart)));
  const unfold = ramp(0, 0.68, t);
  const scale = domeProfile.budScale;
  return {
    ...form,
    width: scale + (form.width - scale) * unfold,
    height: scale + (form.height - scale) * unfold,
    travel: t ** 3 * (4 - 3 * t),
    depth: 0,
    neck: 0,
    foot: 1,
  };
}

export function juvenileRadius(y: number, neck: number) {
  const h = y / (domeProfile.equator + domeProfile.polarRadius);
  const r = wallRadius(y);
  const stem = 0.225 + 0.185 * (1 - ramp(0, 0.17, h)) + 0.045 * ramp(0.16, 0.315, h);
  const cap =
    h < 0.5 ? stem + (1 - stem) * ramp(0.3, 0.5, h) : Math.sqrt(Math.max(0, 1 - (h * 2 - 1) ** 2));
  return r + (domeProfile.radius * cap - r) * neck;
}
