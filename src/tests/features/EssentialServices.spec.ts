import { expect, it } from 'vitest';
import { newShortage, advanceShortage, restoreShortage } from '@/models/machines/EssentialServices';
it('warns through grace then evacuates one resident every thirty active ticks', () => {
  const s = newShortage();
  for (let i = 0; i < 59; i++) expect(advanceShortage(s, true)).toBe(false);
  expect(s.remaining).toBe(1);
  expect(advanceShortage(s, true)).toBe(true);
  for (let i = 0; i < 29; i++) expect(advanceShortage(s, true)).toBe(false);
  expect(advanceShortage(s, true)).toBe(true);
  expect(s.evacuated).toBe(2);
});
it('reload preserves the remaining grace and recovery resets a later outage', () => {
  let s = newShortage();
  for (let i = 0; i < 45; i++) advanceShortage(s, true);
  s = restoreShortage(JSON.parse(JSON.stringify(s)));
  expect(s.remaining).toBe(15);
  expect(advanceShortage(s, false)).toBe(false);
  expect(s.remaining).toBe(60);
  for (let i = 0; i < 59; i++) expect(advanceShortage(s, true)).toBe(false);
});
