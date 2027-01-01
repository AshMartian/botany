/** Controller pointers are routed to their original surface by GamepadInput.
 * Browsers only allow native capture for a pointer that came from hardware.
 */
export const GAMEPAD_POINTER_ID = 2147483000;
export function captureControlPointer(
  event: PointerEvent,
  target = event.currentTarget as Element | null
): void {
  if (!event.isTrusted && event.pointerId === GAMEPAD_POINTER_ID) return;
  target?.setPointerCapture?.(event.pointerId);
}
