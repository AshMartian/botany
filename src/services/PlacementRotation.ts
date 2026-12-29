import { gameplayCode } from '@/models/playerSelf/GameplayKeyboard';

export const degree = Math.PI / 180;
export const turnStep = 15 * degree;
export const wholeDegrees = (yaw: number) => ((Math.round(yaw / degree) % 360) + 360) % 360;

/** The short arc avoids a full turn across north, including negative initial yaw. */
export function turnToDegrees(currentYaw: number, degrees: number) {
  const difference = Math.round(degrees) * degree - currentYaw;
  return Math.atan2(Math.sin(difference), Math.cos(difference));
}

export function placementTurnKey(event: KeyboardEvent) {
  const code = gameplayCode(event);
  if (code !== 'KeyZ' && code !== 'KeyR') return;
  return (code === 'KeyZ' ? -1 : 1) * (event.shiftKey ? degree : turnStep);
}

type Ground = { x: number; z: number };

/** Measure on the deck, not the foreshortened ellipse on screen. Keeping
 * the initial grab offset lets a finger start anywhere on the target. */
export function grabHeading(pivot: Ground, start: Ground, yaw: number, radius: number) {
  const bearing = (p: Ground) => Math.atan2(p.x - pivot.x, p.z - pivot.z);
  const nearAxis = (p: Ground) => Math.hypot(p.x - pivot.x, p.z - pivot.z) < radius * 0.14;
  if (nearAxis(start)) return;
  const offset = yaw - bearing(start);
  return (p: Ground) => (nearAxis(p) ? undefined : wholeDegrees(bearing(p) + offset));
}
