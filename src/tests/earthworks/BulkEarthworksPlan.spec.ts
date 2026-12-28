import { expect, it } from 'vitest';
import { bulkOutlineIssue } from '@/models/terrain/BulkEarthworksOutline';
import { planBulkEarthworks, settleEarthwork } from '@/models/terrain/BulkEarthworksPlan';
import type { EarthworkRequest } from '@/models/terrain/BulkEarthworksTypes';
const request = (): EarthworkRequest => ({
  points: [
    { x: -10, z: -4 },
    { x: 10, z: -4 },
    { x: 10, z: 4 },
    { x: -10, z: 4 },
  ],
  mode: 'lower',
  delta: 1,
  player: { x: 0, z: 0 },
  useStorage: false,
});
it('accepts a natural twenty-metre outline without the concrete18m cap', () =>
  expect(bulkOutlineIssue(request().points)).toBe(''));
it('rejects crossing, repeated, nonfinite and undersized outlines', () => {
  expect(
    bulkOutlineIssue([
      { x: 0, z: 0 },
      { x: 3, z: 3 },
      { x: 3, z: 0 },
      { x: 0, z: 3 },
    ])
  ).toContain('cross');
  expect(
    bulkOutlineIssue([
      { x: 0, z: 0 },
      { x: 0, z: 0 },
      { x: 3, z: 3 },
    ])
  ).not.toBe('');
  expect(
    bulkOutlineIssue([
      { x: 0, z: 0 },
      { x: Infinity, z: 2 },
      { x: 3, z: 3 },
    ])
  ).not.toBe('');
});
it('accounts area-weighted cut and fill with actual Float32 target deltas', () => {
  const result = planBulkEarthworks(
    request(),
    [{ key: 'one', point: { x: 0, z: 0 }, height: 10, area: 4 }],
    0
  );
  expect(result.cutVolume).toBe(4);
  expect(result.regolithYield).toBe(1);
  expect(result.fillVolume).toBe(0);
  const fill = planBulkEarthworks(
    { ...request(), mode: 'raise' },
    [{ key: 'one', point: { x: 0, z: 0 }, height: 10, area: 4 }],
    0
  );
  expect(fill.fillVolume).toBe(4);
  expect(fill.regolithNeeded).toBe(1);
});
it('rejects duplicated seam samples instead of paying them twice', () => {
  const s = { key: 'seam', point: { x: 0, z: 0 }, height: 10, area: 1 };
  expect(() => planBulkEarthworks(request(), [s, s], 0)).toThrow('Duplicate');
});
it('enforces reach on affected blend samples rather than only polygon corners', () => {
  const req = {
    ...request(),
    points: [
      { x: 11, z: -2 },
      { x: 13, z: -2 },
      { x: 13, z: 2 },
      { x: 11, z: 2 },
    ],
  };
  expect(() =>
    planBulkEarthworks(req, [{ key: 'blend', point: { x: 14.1, z: 0 }, height: 10, area: 1 }], 0)
  ).toThrow('14 m');
});
it('keeps fractional material through repeated small cut/fill cycles without farming', () => {
  let carry = 0,
    units = 0;
  for (let i = 0; i < 1000; i++) {
    const cut = settleEarthwork(0, 0.125, carry);
    carry = cut.remainderAfter;
    units += cut.regolithYield - cut.regolithNeeded;
    const fill = settleEarthwork(0.125, 0, carry);
    carry = fill.remainderAfter;
    units += fill.regolithYield - fill.regolithNeeded;
  }
  expect(carry).toBe(0);
  expect(units).toBe(0);
  const fill = settleEarthwork(1, 0, 0);
  expect(fill).toMatchObject({ regolithNeeded: 1, remainderAfter: 3 });
  expect(settleEarthwork(0, 1, fill.remainderAfter)).toMatchObject({
    regolithYield: 1,
    remainderAfter: 0,
  });
});
it('rejects invalid work modes, grade deltas, budgets, and fractional accounts', () => {
  expect(() => planBulkEarthworks({ ...request(), delta: 0 }, [], 0)).toThrow();
  expect(() => settleEarthwork(0, 1, 4)).toThrow();
  expect(() => settleEarthwork(-1, 1, 0)).toThrow();
});
