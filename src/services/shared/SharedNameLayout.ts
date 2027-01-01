export interface ScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

// Keep the vertical link to the head fixed. Avoid HUD/suit overlap locally
// along the horizontal axis; a crowded portrait view must never lift a name
// hundreds of pixels away from the player it identifies.
export function sharedNameLayout(
  anchor: { x: number; y: number },
  label: { width: number; height: number },
  viewport: { width: number; height: number },
  obstacles: ScreenRect[]
) {
  const margin = 6,
    gap = 8,
    top = anchor.y - gap - label.height,
    maxLeft = viewport.width - label.width - margin;
  if (top < margin || top + label.height > viewport.height - margin || maxLeft < margin)
    return null;
  const clamp = (x: number) => Math.max(margin, Math.min(maxLeft, x));
  const base = clamp(anchor.x - label.width / 2);
  const overlaps = (left: number, box: ScreenRect) =>
    left < box.right &&
    left + label.width > box.left &&
    top < box.bottom &&
    top + label.height > box.top;
  const blockers = obstacles.filter((box) => overlaps(base, box));
  const candidates = [
    base,
    ...blockers.flatMap((box) => [clamp(box.left - label.width - gap), clamp(box.right + gap)]),
  ].filter((x) => Math.abs(x - base) <= Math.min(144, viewport.width * 0.4));
  candidates.sort((a, b) => Math.abs(a - base) - Math.abs(b - base));
  const left = candidates.find((x) => obstacles.every((box) => !overlaps(x, box)));
  if (left === undefined) return null;
  const joinX = Math.max(left + 4, Math.min(left + label.width - 4, anchor.x));
  return {
    left,
    top,
    joinX,
    joinY: top + label.height,
    displaced: Math.abs(joinX - anchor.x) > 12,
  };
}
