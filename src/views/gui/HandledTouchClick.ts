// Pointer-up can reflow or replace the source UI before its compatibility click.
// This short-lived guard consumes only an explicitly handled pointer; it dispatches nothing.
type Handled = {
  x: number;
  y: number;
  pointerType: string;
  order: number;
  timer: ReturnType<typeof setTimeout>;
};
const handled = new Map<number, Handled>();
let listening = false,
  order = 0,
  mouseOrder = 0;
function pointerDown(event: PointerEvent) {
  if (event.pointerType) {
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
  let match =
    pointer.pointerType && handled.get(pointer.pointerId)?.pointerType === pointer.pointerType
      ? pointer.pointerId
      : undefined;
  // WebKit may identify a touch compatibility click as mouse. Only fall back
  // to the recent touch when no real mouse/pen press has followed it.
  const mouseCompatibility =
    pointer.pointerType === 'mouse' && capabilities?.firesTouchEvents !== false;
  if (match === undefined && (!pointer.pointerType || mouseCompatibility)) {
    match = [...handled]
      .reverse()
      .find(
        ([, item]) =>
          item.order > mouseOrder &&
          (!mouseCompatibility || item.pointerType === 'touch') &&
          (capabilities?.firesTouchEvents !== false || item.pointerType !== 'touch') &&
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
  rememberHandledPointer(pointerId, x, y, 'touch');
}
export function rememberHandledPointer(
  pointerId: number,
  x: number,
  y: number,
  pointerType: string
): void {
  const previous = handled.get(pointerId);
  if (previous) clearTimeout(previous.timer);
  const item: Handled = {
    x,
    y,
    pointerType,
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
