// Pointer-up can reflow or replace the source UI before its compatibility click.
// This short-lived capture guard consumes only that handled touch; it dispatches nothing.
type Handled = { x: number; y: number; order: number; timer: ReturnType<typeof setTimeout> };
const handled = new Map<number, Handled>();
let listening = false,
  order = 0,
  mouseOrder = 0;
function pointerDown(event: PointerEvent) {
  if (event.pointerType === 'touch') {
    const previous = handled.get(event.pointerId);
    if (previous) {
      clearTimeout(previous.timer);
      handled.delete(event.pointerId);
      detachIfEmpty();
    }
  }
  if (event.pointerType === 'mouse' || event.pointerType === 'pen') mouseOrder = ++order;
}
function click(event: MouseEvent) {
  if (!event.detail) return;
  const pointer = event as PointerEvent;
  const capabilities = (
    event as MouseEvent & { sourceCapabilities?: { firesTouchEvents: boolean } }
  ).sourceCapabilities;
  if (
    (pointer.pointerType === 'mouse' || pointer.pointerType === 'pen') &&
    !capabilities?.firesTouchEvents
  )
    return;
  let match =
    pointer.pointerType === 'touch' && handled.has(pointer.pointerId)
      ? pointer.pointerId
      : undefined;
  if (!pointer.pointerType && capabilities?.firesTouchEvents !== false) {
    match = [...handled]
      .reverse()
      .find(
        ([, item]) =>
          item.order > mouseOrder &&
          Math.hypot(event.clientX - item.x, event.clientY - item.y) <= 24
      )?.[0];
  }
  if (match !== undefined) {
    const item = handled.get(match);
    if (!item) return;
    clearTimeout(item.timer);
    handled.delete(match);
    detachIfEmpty();
    event.preventDefault();
    event.stopImmediatePropagation();
  }
}
function detachIfEmpty() {
  if (handled.size || !listening) return;
  document.removeEventListener('click', click, true);
  document.removeEventListener('pointerdown', pointerDown, true);
  listening = false;
}
export function rememberHandledTouch(pointerId: number, x: number, y: number): void {
  const previous = handled.get(pointerId);
  if (previous) clearTimeout(previous.timer);
  const item: Handled = {
    x,
    y,
    order: ++order,
    timer: setTimeout(() => {
      handled.delete(pointerId);
      detachIfEmpty();
    }, 800),
  };
  handled.set(pointerId, item);
  if (!listening) {
    document.addEventListener('click', click, true);
    document.addEventListener('pointerdown', pointerDown, true);
    listening = true;
  }
}
