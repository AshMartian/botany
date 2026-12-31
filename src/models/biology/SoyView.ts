import { ringSlots } from './HomePlanters';
import { SOY_SECONDS } from './Soy';

// Fill the eleven dedicated cups first, then share the three specialty
// sockets on the outer ring. Both the tray diagram and 3D view use this order.
export function soyCups(planted: number, plots?: Record<string, unknown>) {
  const cups = [1, 2, 4, 5, 7, 8, 9, 10, 11, 12, 13];
  ringSlots.forEach(({ id }, index) => {
    if (!plots?.[id]) cups.push(index * 3);
  });
  return cups.slice(0, planted);
}

export function soyStage(soil: boolean, progress: number) {
  return soil ? Math.min(5, 1 + Math.floor((progress * 5) / SOY_SECONDS)) : 0;
}
