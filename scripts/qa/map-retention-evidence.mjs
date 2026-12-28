/** Painter-order imagery evidence, not resident-cache presence or perceived sharpness. */
export function densityAt(draw) {
  const b = draw?.bounds;
  if (
    !b ||
    ![b.x, b.z, b.width, b.height, draw.width, draw.height, draw.opacity].every(Number.isFinite) ||
    b.width <= 0 ||
    b.height <= 0 ||
    draw.width <= 0 ||
    draw.height <= 0 ||
    draw.opacity < 0 ||
    draw.opacity > 1
  )
    throw Error('Invalid rendered tile evidence');
  return Math.min(draw.width / b.width, draw.height / b.height);
}
export function retainedCoverage(draws, point, minimumDensity) {
  if (
    !Array.isArray(draws) ||
    !draws.length ||
    ![point.x, point.z, minimumDensity].every(Number.isFinite) ||
    minimumDensity <= 0
  )
    throw Error('Missing rendered tile evidence');
  let transmission = 1,
    adequate = 0;
  for (const draw of [...draws].reverse()) {
    const density = densityAt(draw),
      b = draw.bounds;
    if (point.x < b.x || point.x >= b.x + b.width || point.z < b.z || point.z >= b.z + b.height)
      continue;
    const contribution = transmission * draw.opacity;
    if (!draw.stale && density + 1e-9 >= minimumDensity) adequate += contribution;
    transmission *= 1 - draw.opacity;
  }
  return adequate;
}
export function referenceAnchors(draws, center, spacing) {
  return [-1, 0, 1].flatMap((z) =>
    [-1, 0, 1].map((x) => {
      const point = { x: center.x + x * spacing, z: center.z + z * spacing };
      const candidates = [...new Set(draws.map(densityAt))].sort((a, b) => b - a);
      const density = candidates.find((d) => retainedCoverage(draws, point, d) >= 0.95);
      if (!density) throw Error('Reference region is not visibly sharpened');
      return { ...point, density };
    })
  );
}
export function retentionFailures(draws, anchors) {
  return anchors.flatMap((point) => {
    const coverage = retainedCoverage(draws, point, point.density);
    return coverage + 0.000001 < 0.95 ? [{ ...point, coverage }] : [];
  });
}
