import { describe, expect, it } from 'vitest';
import { newProduction, restoreProduction } from '@/models/machines/Production';
import { newExcavation } from '@/models/terrain/ExcavationState';

describe('production excavation save compatibility', () => {
  const stocked = () => {
    const state = newProduction();
    state.units.machine = { stock: { regolith: 12, iron: 3 }, batches: 0, progress: 4 };
    state.groundSpent.deposit = 17;
    return state;
  };

  it('restores legacy stocked machines when excavation is absent', () => {
    const input = stocked();
    const restored = restoreProduction(JSON.parse(JSON.stringify(input)));
    expect(restored.units.machine.stock).toEqual({ regolith: 12, iron: 3 });
    expect(restored.groundSpent.deposit).toBe(17);
    expect(restored.excavation).toBeUndefined();
  });

  it('restores a valid excavation ledger alongside existing production stock', () => {
    const input = { ...stocked(), excavation: newExcavation() };
    input.excavation.autoOrdinal.machine = 5;
    const restored = restoreProduction(JSON.parse(JSON.stringify(input)));
    expect(restored.excavation).toEqual(input.excavation);
    expect(restored.units.machine.stock).toEqual(input.units.machine.stock);
  });

  it('rejects malformed excavation without resetting terrain or machine stock', () => {
    const input = { ...stocked(), excavation: { ...newExcavation(), removedVolume: -1 } };
    const before = JSON.stringify(input);
    expect(() => restoreProduction(input)).toThrow(/excavation save.*retained/i);
    expect(JSON.stringify(input)).toBe(before);
    expect(input.units.machine.stock).toEqual({ regolith: 12, iron: 3 });
    expect(input.groundSpent.deposit).toBe(17);
  });
});
