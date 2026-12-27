import alea from 'alea';

export const parts = ['flower', 'leaf', 'stem'] as const;
export type Part = (typeof parts)[number];
export const patterns = ['smooth', 'veins', 'stripes', 'dots'] as const;
export const lights = ['wash', 'dots', 'lines', 'spores', 'off'] as const;
export interface Gradient {
  start: string;
  mid: string;
  end: string;
  pivot: number;
  pattern: (typeof patterns)[number];
}
export interface Glow {
  target: Part | 'all';
  pattern: (typeof lights)[number];
  color?: string;
}
export type PlantArt = Partial<Record<Part, Gradient>> & { glow?: Glow };
export const defaultLight = '#73ffcb';
export const palette: Record<Part, Gradient> = {
  flower: { start: '#702a77', mid: '#f67286', end: '#ffe894', pivot: 50, pattern: 'smooth' },
  leaf: { start: '#174540', mid: '#399865', end: '#b8de7d', pivot: 50, pattern: 'veins' },
  stem: { start: '#4b302a', mid: '#976149', end: '#c2ae66', pivot: 50, pattern: 'stripes' },
};
const color = (v: unknown) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
function fields(value: unknown, allowed: readonly string[]) {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).every((k) => allowed.includes(k))
  );
}
export function validArt(a: PlantArt | undefined) {
  if (a === undefined) return true;
  if (!fields(a, [...parts, 'glow'])) return false;
  for (const p of parts) {
    const g = a[p];
    if (
      g !== undefined &&
      (!fields(g, ['start', 'mid', 'end', 'pivot', 'pattern']) ||
        !color(g.start) ||
        !color(g.mid) ||
        !color(g.end) ||
        !Number.isInteger(g.pivot) ||
        g.pivot < 5 ||
        g.pivot > 95 ||
        !patterns.includes(g.pattern))
    )
      return false;
  }
  const l = a.glow;
  return (
    l === undefined ||
    (fields(l, ['pattern', 'target', 'color']) &&
      lights.includes(l.pattern) &&
      (l.target === 'all' || parts.includes(l.target)) &&
      (l.color === undefined || color(l.color)))
  );
}
// Canonical colour order and case keep the same edited specimen on one seed key.
// Inherited traits roll independently, with both parents contributing colour stops.
export function inheritArt(
  a: PlantArt | undefined,
  b: PlantArt | undefined,
  edit: PlantArt | undefined,
  seed: number
) {
  if (!a && !b && !edit) return;
  const child: PlantArt = {};
  for (const part of parts) {
    const left = a?.[part],
      right = b?.[part];
    const rng = alea(seed, part);
    const g =
      edit?.[part] ??
      (left && right
        ? {
            start: left.start,
            mid: rng() < 0.5 ? left.mid : right.mid,
            end: right.end,
            pivot: Math.round((left.pivot + right.pivot) / 2),
            pattern: rng() < 0.5 ? left.pattern : right.pattern,
          }
        : (left ?? right));
    if (g)
      child[part] = {
        start: g.start.toLowerCase(),
        mid: g.mid.toLowerCase(),
        end: g.end.toLowerCase(),
        pivot: g.pivot,
        pattern: g.pattern,
      };
  }
  const inherited =
    a?.glow && b?.glow ? (alea(seed, 'glow')() < 0.5 ? a.glow : b.glow) : (a?.glow ?? b?.glow);
  const light = edit?.glow ?? inherited;
  if (light && light.pattern !== 'off') {
    const c = light.color ?? inherited?.color;
    child.glow = {
      target: light.target,
      pattern: light.pattern,
      ...(c ? { color: c.toLowerCase() } : {}),
    };
  }
  return Object.keys(child).length ? child : undefined;
}
