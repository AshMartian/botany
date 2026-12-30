/** Reveal changed controls without scrolling the inspector's heading off screen. */
export function revealInspectorSection(element?: HTMLElement) {
  const scroller = element?.closest<HTMLElement>('.inspector-content');
  if (!element || !scroller) return;
  const bounds = element.getBoundingClientRect();
  const region = scroller.getBoundingClientRect();
  if (bounds.top < region.top) scroller.scrollTop += bounds.top - region.top;
  else if (bounds.bottom > region.bottom)
    scroller.scrollTop += Math.min(bounds.top - region.top, bounds.bottom - region.bottom);
}
