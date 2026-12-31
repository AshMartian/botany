/** Geographic name placement only. It never changes destinations or terrain. */
export interface MarsLabelCandidate {
  id: string | number;
  name: string;
  /** Projected geographic centre, in CSS pixels. */
  x: number;
  y: number;
  /** Projected physical feature diameter, not a camera zoom index. */
  diameterPixels: number;
  /** Optional semantic importance; zero retains size-based ordering. */
  priority?: number;
  horizonAlpha?: number;
}

export interface MarsLabelRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface MarsLabelOptions {
  width: number;
  height: number;
  mobile?: boolean;
  exclusionRects?: readonly MarsLabelRect[];
  measureText: (name: string, fontSize: number) => number;
  /** May reduce, but never increase, the device's label budget. */
  maxLabels?: number;
}

export interface MarsLabel extends MarsLabelRect {
  id: string | number;
  name: string;
  /** Exact projected geographic centre, retained when text moves vertically. */
  anchorX: number;
  anchorY: number;
  /** Canvas textAlign=center, textBaseline=middle at this text position. */
  x: number;
  y: number;
  fontSize: number;
  alpha: number;
}

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
const smoothstep = (from: number, to: number, value: number) => {
  const t = clamp01((value - from) / (to - from));
  return t * t * (3 - 2 * t);
};

/** A name needs enough feature footprint to read, then yields the close-up to
 * terrain and structures when its feature grows far larger than the view.
 * Both ends have zero slope, avoiding abrupt camera-zoom thresholds.
 */
export function marsLabelScaleOpacity(
  diameterPixels: number,
  viewportWidth: number,
  viewportHeight: number,
  textWidth = 80
): number {
  if (
    ![diameterPixels, viewportWidth, viewportHeight, textWidth].every(Number.isFinite) ||
    diameterPixels <= 0 ||
    viewportWidth <= 0 ||
    viewportHeight <= 0 ||
    textWidth < 0
  )
    return 0;
  const start = Math.max(30, Math.min(72, textWidth * 0.45));
  const enter = smoothstep(start, start * 2.2, diameterPixels);
  const longest = Math.max(viewportWidth, viewportHeight);
  const leave = 1 - smoothstep(longest * 1.6, longest * 3.2, diameterPixels);
  return enter * leave;
}

const validRect = (rect: MarsLabelRect) =>
  [rect.left, rect.top, rect.width, rect.height].every(Number.isFinite) &&
  rect.width > 0 &&
  rect.height > 0;
const intersects = (a: MarsLabelRect, b: MarsLabelRect, gap: number) =>
  a.left < b.left + b.width + gap &&
  a.left + a.width + gap > b.left &&
  a.top < b.top + b.height + gap &&
  a.top + a.height + gap > b.top;
const compareId = (a: string | number, b: string | number) => {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const first = String(a),
    second = String(b);
  return first < second ? -1 : first > second ? 1 : 0;
};

/** Bounded, stateless placement over already projected anchors. The caller owns
 * projection/occlusion and any temporal fade between consecutive layouts. Cache
 * measureText by name/font: the font is deliberately fixed across zoom levels.
 */
export function layoutMarsLabels(
  candidates: readonly MarsLabelCandidate[],
  options: MarsLabelOptions
): MarsLabel[] {
  const { width, height } = options;
  if (![width, height].every(Number.isFinite) || width <= 0 || height <= 0) return [];
  const cap = options.mobile ? 12 : 24;
  const limit =
    options.maxLabels !== undefined && Number.isFinite(options.maxLabels)
      ? Math.min(cap, Math.max(0, Math.floor(options.maxLabels)))
      : cap;
  if (!limit) return [];
  const fontSize = options.mobile ? 12 : 13;
  const margin = options.mobile ? 6 : 8;
  const gap = 4;
  const exclusions = (options.exclusionRects ?? []).filter(validRect);
  const prepared: {
    label: MarsLabel;
    alternatives: MarsLabel[];
    score: number;
    distance: number;
  }[] = [];
  for (const candidate of candidates) {
    const { id, name, x, y, diameterPixels } = candidate;
    if (
      !name ||
      ![x, y, diameterPixels].every(Number.isFinite) ||
      diameterPixels < 30 ||
      x < margin ||
      x > width - margin ||
      y < margin ||
      y > height - margin
    )
      continue;
    const horizon = candidate.horizonAlpha === undefined ? 1 : candidate.horizonAlpha;
    if (!Number.isFinite(horizon) || horizon <= 0) continue;
    const measured = options.measureText(name, fontSize);
    if (!Number.isFinite(measured) || measured <= 0) continue;
    const rect = {
      left: x - measured / 2 - 6,
      top: y - fontSize * 0.65 - 3,
      width: measured + 12,
      height: fontSize * 1.3 + 6,
    };
    // Only move a label to recover from a protected control/body/waypoint.
    // Do not clamp geographical anchors to the viewport or shift clear labels.
    const blocked = exclusions.some((exclusion) => intersects(rect, exclusion, 0));
    const offset = Math.min(36, diameterPixels * 0.25);
    const offsets = blocked ? [-offset, offset] : [0];
    const alternatives: MarsLabel[] = [];
    for (const dy of offsets) {
      const placement = { ...rect, top: rect.top + dy };
      const edgeRoom = Math.min(
        placement.left - margin,
        placement.top - margin,
        width - margin - placement.left - placement.width,
        height - margin - placement.top - placement.height
      );
      if (edgeRoom <= 0 || exclusions.some((exclusion) => intersects(placement, exclusion, 0)))
        continue;
      const alpha =
        marsLabelScaleOpacity(diameterPixels, width, height, measured) *
        clamp01(horizon) *
        smoothstep(0, 18, edgeRoom);
      if (alpha < 0.025) continue;
      alternatives.push({
        id,
        name,
        anchorX: x,
        anchorY: y,
        x,
        y: y + dy,
        ...placement,
        fontSize,
        alpha,
      });
    }
    if (!alternatives.length) continue;
    const priority = Number.isFinite(candidate.priority) ? Math.max(0, candidate.priority ?? 0) : 0;
    // A nearly faded regional name must not starve an opaque smaller feature.
    const score =
      (1 + priority) *
      Math.max(...alternatives.map((label) => label.alpha)) *
      Math.log2(1 + diameterPixels);
    prepared.push({
      label: alternatives[0],
      alternatives,
      score,
      distance: (x - width / 2) ** 2 + (y - height / 2) ** 2,
    });
  }
  prepared.sort(
    (a, b) =>
      b.score - a.score ||
      compareId(a.label.id, b.label.id) ||
      a.distance - b.distance ||
      a.label.x - b.label.x ||
      a.label.y - b.label.y
  );
  const placed: MarsLabel[] = [];
  const ids = new Set<string | number>();
  for (const { label: anchor, alternatives } of prepared) {
    if (ids.has(anchor.id)) continue;
    const label = alternatives.find(
      (option) => !placed.some((previous) => intersects(option, previous, gap))
    );
    if (!label) continue;
    placed.push(label);
    ids.add(label.id);
    if (placed.length === limit) break;
  }
  return placed;
}
