import { expect, it } from 'vitest';
import {
  degree,
  grabHeading,
  placementTurnKey,
  turnStep,
  turnToDegrees,
  wholeDegrees,
} from '@/services/PlacementRotation';

it('wraps negative yaw and follows the short arc through north', () => {
  expect(wholeDegrees(-degree)).toBe(359);
  expect(wholeDegrees(359.6 * degree)).toBe(0);
  expect(turnToDegrees(359 * degree, 1)).toBeCloseTo(2 * degree, 8);
  expect(turnToDegrees(degree, 719)).toBeCloseTo(-2 * degree, 8);
  expect(wholeDegrees(0.3 + turnToDegrees(0.3, -2.2))).toBe(358);
});

it('turns clockwise towards east with no jump from an off-center grab', () => {
  const pivot = { x: -400, z: 53 };
  const start = { x: -393, z: 60 };
  const drag = grabHeading(pivot, start, -3 * degree, 10);
  if (!drag) throw Error('Expected a usable handle');
  expect(drag(start)).toBe(357);
  expect(drag({ x: -393, z: 46 })).toBe(87);
  expect(drag({ x: -407, z: 60 })).toBe(267);
  expect(drag({ x: -399.9, z: 53.1 })).toBeUndefined();
  expect(grabHeading(pivot, pivot, 0, 10)).toBeUndefined();
});

it('gives both physical keys and key-only tablet events fine and coarse control', () => {
  const turn = (code: string, key: string, shiftKey = false) =>
    placementTurnKey(new KeyboardEvent('keydown', { code, key, shiftKey }));
  expect(turn('KeyR', 'r')).toBe(turnStep);
  expect(turn('KeyZ', 'y')).toBe(-turnStep);
  expect(turn('Unidentified', 'Z', true)).toBe(-degree);
  expect(turn('', 'R', true)).toBe(degree);
  expect(turn('KeyF', 'f')).toBeUndefined();
});
