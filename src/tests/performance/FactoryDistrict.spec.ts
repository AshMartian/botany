import { expect, it } from 'vitest';
import { quoteLine } from '@/models/building/SitePlan';
import { dispatchFactoryEnergy } from '@/models/machines/FactoryEnergy';
import {
  advanceProduction,
  newProduction,
  restoreProduction,
  type ProductionSite,
} from '@/models/machines/Production';
// @ts-expect-error The browser stress fixture is a standalone Node script.
import { factoryDistrict } from '../../../scripts/qa/factory-district.mjs';

it('builds the measured routes and isolates the press during an outage', () => {
  const sites: ProductionSite[] = [];
  const state = restoreProduction({ ...newProduction(), ...factoryDistrict(sites, 'qa') });
  for (const site of sites) site.position.y = 0;
  const lines = state.lines ?? [];
  expect(lines).toHaveLength(23);
  for (const [i, line] of lines.entries()) {
    const quote = quoteLine(line, sites, lines.slice(0, i));
    expect(quote.issue, line.id).toBe('');
    expect(quote.sections).toBe(line.sections);
  }
  function run(seconds: number, disabled: Record<string, boolean> = {}) {
    for (let i = 0; i < seconds; ++i) {
      const power = dispatchFactoryEnergy(state, sites, disabled);
      advanceProduction(
        state,
        sites,
        (s) => (disabled[s.id] ? 0 : 1),
        {},
        undefined,
        undefined,
        1,
        power.gridEfficiency,
        power
      );
    }
  }
  const { mill, press, assembler } = state.units;
  run(60);
  expect(state.units['assembler-store1'].stock.maintenance_kit).toBeGreaterThan(0);
  expect([mill, press, assembler].map((u) => u.meter?.drawKw)).toEqual([42, 48, 61]);
  const outage = { 'press-relay': true };
  run(24, outage);
  expect(press.meter?.powered).toEqual([]);
  expect(press.meter?.runningBelts).toEqual([]);
  const used = press.meter?.usedKwh;
  const wire = state.completed.craft_wire;
  run(15, outage);
  expect(press.meter?.usedKwh).toBe(used);
  expect(state.completed.craft_wire).toBe(wire);
  expect(mill.meter?.powered).toHaveLength(6);
  expect(assembler.meter?.powered).toHaveLength(6);
  run(30);
  expect(state.completed.craft_wire).toBeGreaterThan(wire);
});
