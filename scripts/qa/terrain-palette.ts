/** Daylight Mars visual oracle. Strong red/black checker placeholders are not
 * ordinary rust-brown regolith. Use only pixels ray-confirmed as visible terrain;
 * this is not a universal color rule for night lighting, lava or UI/avatars. */
export function terrainPalette(rgb: readonly (readonly number[])[]) {
  let red = 0;
  const colors = new Set<string>();
  for (const [r, g, b] of rgb) {
    if (r > 90 && g < 40 && b < 40 && r > 2.2 * g && r > 2.2 * b) red++;
    colors.add(`${r >> 3}:${g >> 3}:${b >> 3}`);
  }
  return {
    samples: rgb.length,
    suspiciousRedFraction: red / Math.max(1, rgb.length),
    colors: colors.size,
  };
}
