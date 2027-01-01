// Same metric charts as PlanetTopology. Inputs are stable geographic addresses,
// never floating-origin engine coordinates. The server caps each roster at32.
export function presenceDistance(a, b) {
  const width = 18432,
    height = 9216;
  const polar =
    a.chart === 'north' || b.chart === 'north'
      ? 'north'
      : a.chart === 'south' || b.chart === 'south'
        ? 'south'
        : null;
  if (polar) {
    const project = (p) => {
      const r = polar === 'north' ? p.z : height - p.z,
        angle = (p.x / width) * Math.PI * 2;
      return { x: r * Math.sin(angle), z: r * Math.cos(angle) };
    };
    const p = project(a),
      q = project(b);
    return Math.hypot(p.x - q.x, p.z - q.z);
  }
  let dx = a.x - b.x;
  dx -= Math.round(dx / width) * width;
  return Math.hypot(dx, a.z - b.z);
}
