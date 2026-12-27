import { expect, it } from 'vitest';
import { newTrade, advanceTrade, validTrade } from '@/models/machines/Trade';
const port = (id: string) => ({ id, stock: {} as Record<string, number>, capacity: 240 });
it('reserves exports once before launch and repeats only with another funded manifest', () => {
  const s = port('source'),
    d = port('destination'),
    o = newTrade('silicon', s.id, d.id, true);
  s.stock.iron = 6;
  advanceTrade(o, s, d, 1);
  expect(s.stock.iron).toBe(3);
  expect(d.stock.silicon).toBeUndefined();
  for (let i = 0; i < 60; i++) advanceTrade(o, s, d, 1);
  expect(d.stock.silicon).toBe(2);
  expect(o.completed).toBe(1);
  for (let i = 0; i < 200; i++) advanceTrade(o, s, d, 1);
  expect(d.stock.silicon).toBe(4);
  expect(s.stock.iron).toBe(0);
  expect(o.phase).toBe('waiting');
});
it('preserves escrow and time during power loss, reload and full destinations', () => {
  const s = port('s'),
    d = port('d');
  s.stock.silicon = 4;
  let o = newTrade('iron', 's', 'd', false);
  advanceTrade(o, s, d, 1);
  for (let i = 0; i < 25; i++) advanceTrade(o, s, d, 1);
  o = JSON.parse(JSON.stringify(o));
  expect(validTrade(o)).toBe(true);
  for (let i = 0; i < 100; i++) advanceTrade(o, s, d, 0);
  expect(o.elapsed).toBe(25);
  d.capacity = 0;
  for (let i = 0; i < 40; i++) advanceTrade(o, undefined, d, 1);
  expect(o.escrow).toEqual({ kind: 'import', stock: { iron: 2 } });
  expect(d.stock.iron).toBeUndefined();
  d.capacity = 240;
  advanceTrade(o, undefined, d, 1);
  expect(d.stock.iron).toBe(2);
  expect(o.phase).toBe('complete');
});

it.each([60, 51, 40, 34])(
  'a %i second flight keeps a fixed manifest and scales with power',
  (duration) => {
    const s = port('source'),
      d = port('dest'),
      o = newTrade('silicon', s.id, d.id, false);
    s.stock.iron = 3;
    advanceTrade(o, s, d, 1, duration);
    for (let i = 0; i < 2 * duration - 1; i++) advanceTrade(o, s, d, 0.5, duration);
    expect(o.phase).toBe('flying');
    expect(o.escrow?.stock).toEqual({ iron: 3 });
    expect(validTrade(o)).toBe(true);
    advanceTrade(o, s, d, 0.5, duration);
    expect(d.stock).toEqual({ silicon: 2 });
    expect(o.completed).toBe(1);
    expect(o.enabled).toBe(false);
  }
);
