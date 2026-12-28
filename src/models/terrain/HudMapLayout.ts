/** Put the map beside the menu when it fits, and below the menu when it does not. */
export function hudMapLayout(
  viewportWidth: number,
  size: number,
  inset: { top: number; right: number },
  menu?: { left: number; right: number; bottom: number }
) {
  const left = viewportWidth - inset.right - size;
  const overlaps = menu && menu.right + 8 > left && menu.left - 8 < viewportWidth - inset.right;
  const top = overlaps ? Math.max(inset.top, menu.bottom + 8) : inset.top;
  return { top, right: inset.right, bottom: top + size };
}
