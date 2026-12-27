import { describe, expect, it, vi } from 'vitest';
import { BASELINE_SCENARIOS, ColonySimulator } from '@/simulation';
import { BuildRegistry } from '@/models/building/BuildRegistry';

vi.mock('idb', () => ({
  openDB: vi.fn().mockResolvedValue({
    get: vi.fn().mockResolvedValue([]),
    getAll: vi.fn().mockResolvedValue([]),
    put: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
    close: vi.fn(),
  }),
}));

describe('playable bootstrap progression', () => {
  it('pays the live cost for every building, including both turbines, and reaches a staffed colony', async () => {
    const sim = new ColonySimulator();
    const scenario = BASELINE_SCENARIOS.find((item) => item.id === 'bootstrap_to_first_settler');
    if (!scenario) throw new Error('Bootstrap scenario is missing.');
    const build = sim.build.bind(sim);
    const turbineCosts: Array<{ before: Record<string, number>; after: Record<string, number> }> =
      [];
    const requests: Array<{ blueprintId: string; bypassed: boolean; succeeded: boolean }> = [];
    vi.spyOn(sim, 'build').mockImplementation(async (blueprintId, options) => {
      const cost = BuildRegistry.getById(blueprintId)?.resourceCost ?? {};
      const counts = () =>
        Object.fromEntries(
          Object.keys(cost).map((resource) => [resource, sim.buildings.getResourceCount(resource)])
        );
      const before = counts();
      const result = await build(blueprintId, options);
      requests.push({ blueprintId, bypassed: !!options.skipCost, succeeded: result.ok });
      if (blueprintId === 'wind_turbine_01') turbineCosts.push({ before, after: counts() });
      return result;
    });
    await scenario.run(sim);
    expect(requests.filter((request) => request.bypassed)).toEqual([]);
    expect(requests.every((request) => request.succeeded)).toBe(true);
    expect(turbineCosts).toHaveLength(2);
    const turbineCost = BuildRegistry.getById('wind_turbine_01')?.resourceCost;
    if (!turbineCost) throw new Error('Turbine cost is missing.');
    for (const turbine of turbineCosts) {
      for (const [resource, quantity] of Object.entries(turbineCost)) {
        expect(turbine.before[resource] - turbine.after[resource], resource).toBe(quantity);
      }
    }
    const final = sim.snapshot();
    expect(final.efficiency).toBe(1);
    expect(final.matureMossBeds).toBeGreaterThan(0);
    expect(final.food).toBeGreaterThan(0);
    expect(final.settlers).toBeGreaterThan(0);
    expect(final.upgrades).toContain('prospecting');
  });
});
