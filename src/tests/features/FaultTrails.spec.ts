import '@/stores/terrainStore';
import { expect, it } from 'vitest';
import { automationFlow, type FlowContext } from '@/models/machines/AutomationFlow';
import { faultTrails } from '@/models/machines/FaultTrails';
import { newProduction, unitFor } from '@/models/machines/Production';
import type { SiteLine } from '@/models/building/SitePlan';
import { routeWater, EXTRACTOR, FARM, PIPE, surveyIntakeCells } from '@/models/machines/Irrigation';

function site(id: string, blueprintId = 'storage_depot_01', x = 0) {
  return { id, blueprintId, position: { x, y: 0, z: 0 } };
}
function line(from: string, to: string, kind: SiteLine['kind'] = 'belt'): SiteLine {
  return {
    from,
    to,
    id: from + '-' + to,
    kind,
    paused: false,
    reserve: 0,
    progress: 0,
    bends: [],
    sections: 2,
    fast: false,
    item: 'regolith',
  };
}
function start(sites = [site('A'), site('B'), site('C', 'replicator_01')]) {
  const ctx: FlowContext = {
    sites,
    data: newProduction(),
    disabled: {},
    stored: {},
    efficiency: 1,
    level: 1,
    circuits: new Map(),
  };
  const read = () => faultTrails(ctx, automationFlow(ctx));
  return { ctx, read, unit: (id: string) => unitFor(ctx.data, id) };
}
function chain() {
  const state = start(),
    { ctx, unit } = state;
  const lines = [line('A', 'B'), line('B', 'C')];
  ctx.data.lines = lines;
  Object.assign(unit('C'), { recipeId: 'refine_iron', batches: 1 });
  return { ...state, lines };
}
it('follows empty buffers upstream to the disabled supplier and clears as supply arrives', () => {
  const { read, ctx, unit, lines } = chain();
  ctx.disabled.A = true;
  unit('A').stock.regolith = 4;
  const { causes, sources, legs } = read();
  expect(causes.get('C')).toEqual({ id: 'A', reason: 'Standby' });
  expect([...sources.keys()]).toEqual(['A']);
  expect([...legs.values()].map((l) => [l.from, l.to])).toEqual([
    ['C', 'B'],
    ['B', 'A'],
  ]);
  delete ctx.disabled.A;
  lines[0].status = 'Moving';
  expect(read().legs.size).toBe(0);
  expect(read().sources.size).toBe(0);
  unit('C').stock.regolith = 3;
  expect(read().causes.size).toBe(0);
});
it('marks a reserve or a paused run on the line, not the pickup', () => {
  const { lines, read } = chain();
  lines[0].reserve = 2;
  expect(read().legs.get('A-B')?.stopOnLine).toBe(true);
  expect(read().sources.size).toBe(0);
  lines[1].paused = true;
  expect([...read().legs.keys()]).toEqual(['B-C']);
  expect(read().causes.get('C')?.reason).toBe('Line paused');
});
it('traces a backed-up output forward and stops at the full receiver', () => {
  const { read, ctx, unit } = start();
  ctx.data.lines = [line('A', 'B')];
  unit('A').stock.regolith = 240;
  unit('B').stock.regolith = 240;
  expect(read().legs.get('A-B')).toMatchObject({ from: 'A', to: 'B' });
  expect([...read().sources.keys()]).toEqual(['B']);
  unit('B').stock.regolith = 239;
  expect(read().legs.size).toBe(0);
});
it('does not chase cycles or a different item through a relay', () => {
  const { read, lines } = chain();
  lines.push(line('B', 'A'));
  expect(read().legs.size).toBe(0);
  lines[0].item = 'iron';
  expect(read().causes.get('C')?.id).toBe('B');
});
it('finds the dry well through real water links even with a reversed trunk', () => {
  const sites = [site('A', EXTRACTOR), site('B', PIPE, 12), site('C', FARM, 24)];
  const { read, ctx } = start(sites);
  ctx.data.lines = [line('B', 'A', 'pipe'), line('B', 'C', 'pipe')];
  const spent = Object.fromEntries(
    surveyIntakeCells(sites[0]).map((lens) => [lens.key, lens.capacity])
  );
  ctx.circuits = routeWater(
    sites,
    {},
    1,
    spent,
    {},
    1,
    true,
    {},
    undefined,
    {},
    2,
    ctx.data.lines
  );
  expect(read().causes.get('C')).toEqual({ id: 'A', reason: 'Dry lens' });
  expect(read().legs.get('B-A')?.to).toBe('A');
});
it('follows a disconnected pylon back to its generator without inventing a wire for a grid outage', () => {
  const { read, ctx } = start([
    site('A', 'solar_array_01'),
    site('B', 'power_pylon_01'),
    site('C', 'excavator_01'),
  ]);
  ctx.disabled.A = true;
  ctx.efficiency = 0;
  ctx.data.lines = [line('A', 'B', 'wire')];
  expect(read().causes.get('B')?.id).toBe('A');
  expect(read().causes.has('C')).toBe(false);
  expect(read().sources.get('C')).toBe('No grid power');
});
