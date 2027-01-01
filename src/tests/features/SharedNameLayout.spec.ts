import { expect, test } from 'vitest';
import { sharedNameLayout } from '@/services/shared/SharedNameLayout';

const viewport = { width: 390, height: 844 };
const label = { width: 126, height: 24 };

test('near and far touch names stay eight pixels above their actual peer head', () => {
  for (const y of [480, 525]) {
    const placed = sharedNameLayout({ x: 195, y }, label, viewport, []);
    expect(placed).not.toBeNull();
    expect(y - (placed!.top + label.height)).toBe(8);
    expect(placed!.left + label.width / 2).toBe(195);
    expect(placed!.displaced).toBe(false);
  }
});

test('portrait reticle avoidance moves horizontally and keeps a short head leader', () => {
  const anchor = { x: 195, y: 440 };
  const reticle = { left: 171, right: 219, top: 398, bottom: 446 };
  const placed = sharedNameLayout(anchor, label, viewport, [reticle])!;
  expect(placed.top + label.height).toBe(anchor.y - 8);
  expect(placed.left + label.width <= reticle.left || placed.left >= reticle.right).toBe(true);
  expect(placed.displaced).toBe(true);
  expect(Math.hypot(anchor.x - placed.joinX, anchor.y - placed.joinY)).toBeLessThan(96);
});

test('self suit avoidance cannot reproduce the old quarter-screen vertical jump', () => {
  const anchor = { x: 195, y: 525 };
  const suit = { left: 135, right: 245, top: 420, bottom: 844 };
  const placed = sharedNameLayout(anchor, label, viewport, [suit])!;
  expect(placed.top + label.height).toBe(517);
  expect(placed.left + label.width <= suit.left || placed.left >= suit.right).toBe(true);
  expect(placed.displaced).toBe(true);
  // A fully crowded viewport hides the name rather than covering the suit
  // or lifting it to the top of the local avatar.
  expect(sharedNameLayout(anchor, label, viewport, [{ ...suit, left: 0, right: 390 }])).toBeNull();
});

test('long portrait names hide when neither side can clear the protected reticle', () => {
  const anchor = { x: 195, y: 440 };
  const wrapped = { width: 179, height: 42 };
  const reticle = { left: 171, right: 219, top: 398, bottom: 446 };
  expect(sharedNameLayout(anchor, wrapped, viewport, [reticle])).toBeNull();
  // Once the peer head clears the reticle vertically, the same name returns
  // at the normal attached position without needing extra camera movement.
  const clear = sharedNameLayout({ ...anchor, y: 500 }, wrapped, viewport, [reticle])!;
  expect(clear.top + wrapped.height).toBe(492);
  expect(clear.left + wrapped.width / 2).toBe(anchor.x);
});

test('wrapped names and screen edges preserve the head gap or hide when no space exists', () => {
  const wrapped = { width: 179, height: 42 };
  const placed = sharedNameLayout({ x: 12, y: 480 }, wrapped, viewport, [])!;
  expect(placed.left).toBe(6);
  expect(480 - (placed.top + wrapped.height)).toBe(8);
  expect(sharedNameLayout({ x: 195, y: 30 }, wrapped, viewport, [])).toBeNull();
});
