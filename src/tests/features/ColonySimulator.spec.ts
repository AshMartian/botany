import 'fake-indexeddb/auto';
import { beforeEach, describe, test, expect } from 'vitest';
import { openDB } from 'idb';
import {
  BASELINE_SCENARIOS,
  ColonySimulator,
  auditLiveRegistries,
  runAllScenarios,
} from '@/simulation';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import { MachineRegistry } from '@/models/machines/MachineSDK';

beforeEach(async () => {
  const sim = new ColonySimulator();
  await sim.inventory.initializeInventory(sim.playerId);
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  await db.put('player-inventories', [], sim.playerId);
  db.close();
});

describe('ColonySimulator & Automated Scenario Audit', () => {
  test('audits live registries with zero hard errors and reflects exact live counts', () => {
    const audit = auditLiveRegistries();
    expect(audit.blueprintCount).toBe(BuildRegistry.getAllBlueprints().length);
    expect(audit.recipeCount).toBe(CraftingRegistry.getAllRecipes().length);
    expect(audit.machineCount).toBe(MachineRegistry.getAll().length);
    expect(audit.findings.filter((f) => f.severity === 'error')).toEqual([]);
    expect(audit.findings.filter((f) => f.code === 'registry-unobtainable-input')).toEqual([]);
  });

  test('runs all baseline scenarios with zero hard invariant violations', async () => {
    const result = await runAllScenarios(BASELINE_SCENARIOS);
    expect(result.reports).toHaveLength(BASELINE_SCENARIOS.length);

    for (const report of result.reports) {
      const errors = report.findings.filter((f) => f.severity === 'error');
      expect(errors, `Scenario "${report.id}" failed: ${JSON.stringify(errors)}`).toEqual([]);
    }

    expect(result.passed).toBe(true);
    const bootstrap = result.reports.find((r) => r.id === 'bootstrap_to_first_settler');
    expect(bootstrap?.milestones.firstGridPowerTick).not.toBeNull();
    expect(bootstrap?.milestones.firstWaterFlowTick).not.toBeNull();
    expect(bootstrap?.milestones.firstMatureMossTick).not.toBeNull();
    expect(bootstrap?.milestones.firstSettlerTick).not.toBeNull();
    expect(bootstrap?.final.settlers).toBeGreaterThanOrEqual(1);
    expect(bootstrap?.final.upgrades).toContain('prospecting');
  });

  test('rejects recurring free cargo while retaining unrelated colony warnings', async () => {
    const result = await runAllScenarios(BASELINE_SCENARIOS);
    const allCodes = new Set(result.reports.flatMap((r) => r.findings.map((f) => f.code)));
    expect(allCodes.has('exploit-free-cargo-loop')).toBe(false);
    expect(
      result.reports.find((r) => r.id === 'free_cargo_exploit_check')?.final.inventory.iron
    ).toBe(4);
    expect(allCodes.has('gap-settlers-ignore-blackout')).toBe(false);
  });

  test('enforces live building cost and footprint overlap rules', async () => {
    const sim = new ColonySimulator();
    // Without resources, Replicator build must fail
    const unaffordable = await sim.build('replicator_01', { x: 0, z: 0 });
    expect(unaffordable.ok).toBe(false);

    await sim.gather('regolith', 10);
    const placed = await sim.build('replicator_01', { x: 0, z: 0 });
    expect(placed.ok).toBe(true);

    // Overlapping placement must fail
    const overlap = await sim.build('replicator_01', { x: 0.5, z: 0.5 });
    expect(overlap.ok).toBe(false);
    expect(overlap.reason).toMatch(/Overlaps/i);
  });
});
