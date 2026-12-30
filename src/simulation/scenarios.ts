// src/simulation/scenarios.ts
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import {
  EXTRACTOR,
  FARM,
  LANDER,
  MATURE_LITRES,
  PIPE,
  SEEDER,
  TANK,
  surveyIntakeCells,
} from '@/models/machines/Irrigation';
import { ColonySimulator, SimScenario } from './ColonySimulator';

async function expectOk<T extends { ok: boolean; reason?: string }>(
  sim: ColonySimulator,
  action: Promise<T>,
  label: string
): Promise<T> {
  const result = await action;
  if (!result.ok) {
    sim.recordFinding('scenario-action-failed', 'error', `${label} failed: ${result.reason}`);
  }
  return result;
}

/**
 * Full gameplay-enforced progression from raw Mars resources through:
 * Replicator (Aux RTG bootstrap) -> multi-step crafting -> Wind + Solar grid ->
 * Water extraction + storage + irrigation -> Hydroponics -> Habitat + Commons ->
 * Earth Landing Pad -> First Settler arrival & skill unlock.
 */
const bootstrapToFirstSettler: SimScenario = {
  id: 'bootstrap_to_first_settler',
  title: 'Bootstrap to First Settler',
  description:
    'Enforces all crafting, building cost, overlap, power, irrigation, and readiness rules from zero buildings to first settler arrival.',
  tags: ['progression', 'balance', 'core-loop'],
  run: async (sim) => {
    // Realistic wave-by-wave gathering respects live inventory stack limits (e.g. Iron maxStackSize=5)
    await expectOk(sim, sim.gather('regolith', 12), 'gather regolith (wave 1)');

    // 1. Place Replicator and verify it runs on internal 5 kW Aux RTG (no chicken-and-egg deadlock)
    const rep = await expectOk(
      sim,
      sim.build('replicator_01', { x: 0, z: 0 }),
      'build replicator_01'
    );
    if (rep.id && sim.machines.getMachinePowerMode(rep.id) !== 'auxiliary') {
      sim.recordFinding(
        'bootstrap-aux-power-broken',
        'error',
        `Expected lone Replicator in "auxiliary" mode, got "${sim.machines.getMachinePowerMode(rep.id)}".`
      );
    }

    // 2. Multi-step crafting using live CraftingRegistry recipes in player-sized batches
    await expectOk(sim, sim.gather('iron', 4), 'gather iron for wire (batch 1)');
    await expectOk(sim, sim.craft('craft_wire', 2), 'craft wire (batch 1)');
    await expectOk(sim, sim.gather('iron', 4), 'gather iron for wire (batch 2)');
    await expectOk(sim, sim.craft('craft_wire', 2), 'craft wire (batch 2)');
    await expectOk(sim, sim.gather('iron', 4), 'gather iron for wire (batch 3)');
    await expectOk(sim, sim.craft('craft_wire', 2), 'craft wire (batch 3)');

    await expectOk(sim, sim.gather('silicon', 10), 'gather silicon for wafers');
    await expectOk(sim, sim.craft('craft_silicon_wafer', 4), 'craft silicon_wafer');
    await expectOk(sim, sim.craft('craft_solar_cell', 2), 'craft solar_cell');

    await expectOk(sim, sim.gather('iron', 4), 'gather iron for rotor blades');
    await expectOk(sim, sim.gather('regolith', 6), 'gather regolith for rotor blades');
    await expectOk(sim, sim.craft('craft_rotor_blade', 2), 'craft rotor_blade');
    await expectOk(sim, sim.gather('aluminium', 4), 'gather aluminium for alternator');
    await expectOk(sim, sim.craft('craft_alternator', 1), 'craft alternator');
    await expectOk(sim, sim.gather('iron', 2), 'gather iron for pickaxe');
    await expectOk(sim, sim.craft('craft_pickaxe', 1), 'craft pickaxe');

    // 3. Build power, water, bio, food, housing, recreation, and landing pad
    const ice = sim.findIceCellNear(12, 0, 18);
    if (!ice) {
      sim.recordFinding('no-ice-found', 'error', 'Could not locate viable ice cell near origin.');
      return;
    }

    await expectOk(sim, sim.gather('iron', 1), 'gather iron for solar_array_01');
    await expectOk(sim, sim.build('solar_array_01', { x: -8, z: 0 }), 'build solar_array_01');

    // Note: 2 cycles of craft_rotor_blade yield 4 blades (enough for the 3-blade Wind Turbine)
    await expectOk(sim, sim.gather('iron', 4), 'gather iron for extra wire');
    await expectOk(sim, sim.craft('craft_wire', 2), 'craft wire (batch 4)');
    await expectOk(sim, sim.build('wind_turbine_01', { x: -15, z: 0 }), 'build wind_turbine_01');

    if (rep.id && !sim.machines.isMachineGridBoosted(rep.id)) {
      sim.recordFinding(
        'grid-boost-missing',
        'error',
        'Replicator did not transition to grid-boosted mode after deploying external generators.'
      );
    }

    // Pay for the second turbine through the same live recipes as the first.
    // The first build leaves one blade plus enough wire for a second mechanical alternator.
    await expectOk(sim, sim.gather('iron', 4), 'gather iron for second turbine');
    await expectOk(sim, sim.gather('regolith', 2), 'gather regolith for second turbine');
    await expectOk(sim, sim.craft('craft_rotor_blade', 1), 'craft second turbine blades');
    await expectOk(sim, sim.gather('aluminium', 4), 'gather aluminium for second alternator');
    await expectOk(sim, sim.craft('craft_alternator', 1), 'craft second turbine alternator');
    await expectOk(
      sim,
      sim.build('wind_turbine_01', { x: -22, z: 0 }),
      'build second wind_turbine_01'
    );

    await expectOk(sim, sim.gather('iron', 3), 'gather iron for extractor');
    await expectOk(sim, sim.gather('regolith', 2), 'gather regolith for extractor');
    await expectOk(sim, sim.build(EXTRACTOR, { x: ice.x, z: ice.z }), 'build water_extractor_01');

    await expectOk(sim, sim.gather('iron', 3), 'gather iron for tank');
    await expectOk(sim, sim.build(TANK, { x: ice.x + 5, z: ice.z }), 'build water_tank_01');

    await expectOk(sim, sim.gather('regolith', 2), 'gather regolith for seeder');
    await expectOk(sim, sim.gather('water', 2), 'gather water for seeder & farm');
    await expectOk(sim, sim.build(SEEDER, { x: ice.x + 10, z: ice.z }), 'build moss_seeder_01');

    await expectOk(sim, sim.gather('iron', 2), 'gather iron for hydroponics');
    await expectOk(sim, sim.gather('silicon', 2), 'gather silicon for hydroponics');
    await expectOk(sim, sim.build(FARM, { x: ice.x + 5, z: ice.z + 6 }), 'build hydroponics_01');

    await expectOk(sim, sim.gather('iron', 4), 'gather iron for habitat (1)');
    await expectOk(sim, sim.gather('iron', 2), 'gather iron for habitat (2)');
    await expectOk(sim, sim.gather('silicon', 3), 'gather silicon for habitat');
    await expectOk(sim, sim.gather('regolith', 5), 'gather regolith for habitat');
    await expectOk(sim, sim.build('habitat_dome_01', { x: -10, z: 12 }), 'build habitat_dome_01');

    await expectOk(sim, sim.gather('iron', 3), 'gather iron for commons');
    await expectOk(sim, sim.gather('silicon', 4), 'gather silicon for commons & farm');
    await expectOk(sim, sim.build('commons_01', { x: -20, z: 12 }), 'build commons_01');

    await expectOk(sim, sim.gather('iron', 4), 'gather iron for lander (1)');
    await expectOk(sim, sim.gather('iron', 2), 'gather iron for lander (2)');
    await expectOk(sim, sim.gather('regolith', 4), 'gather regolith for lander');
    const pad = await expectOk(sim, sim.build(LANDER, { x: 14, z: -14 }), 'build landing_pad_01');

    if (pad.id) sim.setRoute(pad.id, 'iron');

    // 4. Advance simulation 300 seconds (5 minutes)
    sim.step(300);

    // 5. Spend earned XP from moss maturation on first skill unlock
    if (sim.colony.data.xp >= 5) {
      sim.upgrade('prospecting');
    }

    const snap = sim.snapshot();
    if (snap.matureMossBeds < 1) {
      sim.recordFinding(
        'milestone-moss-delayed',
        'warning',
        'Moss seeder did not mature within 300 s of powered irrigation.'
      );
    }
    if (snap.settlers < 1) {
      sim.recordFinding(
        'milestone-settler-delayed',
        'warning',
        `No settler arrived within 300 s (food=${snap.food}, water=${snap.totalStoredWater}, cap=${snap.settlerCapacity}).`
      );
    }
  },
};

const dryLensExhaustion: SimScenario = {
  id: 'dry_lens_exhaustion',
  title: 'Shared Ice Lens Exhaustion',
  description:
    'Two extractors share finite neighboring ice lenses; verifies stored water never exceeds extracted water or tank capacity.',
  tags: ['invariant', 'water', 'finite-resources'],
  run: async (sim) => {
    const ice = sim.findIceCellNear(0, 0, 12);
    if (!ice) {
      sim.recordFinding('no-ice-found', 'error', 'No ice cell found for dry_lens_exhaustion.');
      return;
    }
    const well = {
      id: 'scenario-well', blueprintId: EXTRACTOR, position: { x: ice.x, y: 0, z: ice.z },
    };
    const intake = surveyIntakeCells(well, sim.colony.data.spent);
    const available = intake.reduce((sum, cell) => sum + cell.left, 0);
    const initiallySpent = intake.reduce(
      (sum, cell) => sum + (sim.colony.data.spent[cell.key] ?? 0), 0
    );

    await sim.build('solar_array_01', { x: ice.x - 10, z: ice.z, skipCost: true });
    await sim.build('solar_array_01', { x: ice.x - 16, z: ice.z, skipCost: true });
    await sim.build(EXTRACTOR, { x: ice.x - 2, z: ice.z, skipCost: true });
    await sim.build(EXTRACTOR, { x: ice.x + 2, z: ice.z, skipCost: true });
    const tank = await sim.build(TANK, { x: ice.x, z: ice.z + 6, skipCost: true });

    // Run long enough to fill the tank or exhaust all reachable lenses.
    sim.step(600);

    const remaining = surveyIntakeCells(well, sim.colony.data.spent).reduce(
      (sum, cell) => sum + cell.left, 0
    );
    const extracted = intake.reduce(
      (sum, cell) => sum + (sim.colony.data.spent[cell.key] ?? 0), 0
    ) - initiallySpent;
    const stored = tank.id ? (sim.colony.data.stored[tank.id] ?? 0) : 0;
    if (remaining > 0.01 && stored < 95.99) {
      sim.recordFinding(
        'water-extraction-stalled',
        'warning',
        `Ice still had ${remaining.toFixed(2)} L left while tank held only ${stored.toFixed(2)} L.`
      );
    }
    if (stored > Math.min(96, available, extracted) + 1e-4) {
      sim.recordFinding(
        'water-duplicated',
        'error',
        `Stored water (${stored.toFixed(3)} L) exceeded deposit/tank limit.`
      );
    }
  },
};

const junctionRerouteAndStorage: SimScenario = {
  id: 'junction_reroute_and_storage',
  title: 'Pipe Junction Isolation & Tank Fallback',
  description:
    'Fills a downstream tank through a pipe junction, disables the junction, and verifies the tank drains cleanly to finish irrigating.',
  tags: ['invariant', 'water', 'pipes'],
  run: async (sim) => {
    const ice = sim.findIceCellNear(0, 0, 12);
    if (!ice) {
      sim.recordFinding('no-ice-found', 'error', 'No ice cell found.');
      return;
    }
    await sim.build('wind_turbine_01', { x: ice.x - 10, z: ice.z, skipCost: true });
    await sim.build(EXTRACTOR, { x: ice.x, z: ice.z, skipCost: true });
    const joint = await sim.build(PIPE, { x: ice.x + 15, z: ice.z, skipCost: true });
    const tank = await sim.build(TANK, { x: ice.x + 30, z: ice.z, skipCost: true });
    const bed = await sim.build(SEEDER, { x: ice.x + 42, z: ice.z, skipCost: true });

    sim.step(30);
    if (joint.id) sim.setDisabled(joint.id, true);
    sim.step(90);

    const bedRecord = sim.buildings.placedBuildings.find((b) => b.id === bed.id);
    if ((bedRecord?.irrigatedLitres ?? 0) < MATURE_LITRES - 1e-4) {
      sim.recordFinding(
        'tank-fallback-short',
        'warning',
        `Downstream bed reached ${bedRecord?.irrigatedLitres?.toFixed(2) ?? 0} L after junction isolation.`
      );
    }
    const tankRemaining = tank.id ? (sim.colony.data.stored[tank.id] ?? 0) : 0;
    if (tankRemaining < -1e-6) {
      sim.recordFinding('tank-negative', 'error', `Tank drained negative: ${tankRemaining}`);
    }
  },
};

const brownoutSettlerPowerGap: SimScenario = {
  id: 'brownout_and_settler_power_gap',
  title: 'Brownout & Settler Life-Support Audit',
  description:
    'Establishes a staffed colony, cuts all power generators for 120 s, and audits whether settlers respond to total power loss.',
  tags: ['balance', 'gap-audit', 'settlers'],
  run: async (sim) => {
    const gen1 = await sim.build('wind_turbine_01', { x: -12, z: 0, skipCost: true });
    const gen2 = await sim.build('wind_turbine_01', { x: -19, z: 0, skipCost: true });
    await sim.build(LANDER, { x: 0, z: 0, skipCost: true });
    await sim.build('habitat_dome_01', { x: 10, z: 0, skipCost: true });
    await sim.build('commons_01', { x: 20, z: 0, skipCost: true });
    await sim.build(FARM, { x: 0, z: 10, skipCost: true });
    const tank = await sim.build(TANK, { x: 6, z: 10, skipCost: true });

    if (tank.id) sim.colony.data.stored[tank.id] = 20;
    sim.colony.data.food = 10;

    // Grow to 2 settlers under nominal 100% power (36 kW gen vs 23 kW demand)
    sim.step(70);
    const settlersBefore = sim.colony.data.settlers;

    // Cut all external power for 120 s
    if (gen1.id) sim.setDisabled(gen1.id, true);
    if (gen2.id) sim.setDisabled(gen2.id, true);
    sim.step(120);

    const settlersAfter = sim.colony.data.settlers;
    if (settlersBefore === 0)
      sim.recordFinding(
        'shortage-fixture-empty',
        'error',
        'Shortage scenario failed to establish residents.'
      );
    if (settlersBefore > 0 && settlersAfter >= settlersBefore) {
      sim.recordFinding(
        'essential-shortage-evacuation',
        'error',
        `Colony had ${settlersAfter} residents remain after 120 s at 0% power; expected bounded evacuation after the 60 s grace.`
      );
    }
  },
};

const freeCargoExploitCheck: SimScenario = {
  id: 'free_cargo_exploit_check',
  title: 'Earth Cargo Free-Resource Audit',
  description:
    'Measures the one four-unit starter shipment over five minutes with no mining or exports; repeat aid must not create income.',
  tags: ['exploit', 'economy', 'balance'],
  run: async (sim) => {
    await sim.build('wind_turbine_01', { x: -10, z: 0, skipCost: true });
    const pad = await sim.build(LANDER, { x: 0, z: 0, skipCost: true });
    if (!pad.id) return;

    sim.setRoute(pad.id, 'iron');
    let unloaded = 0;
    for (let i = 0; i < 5; i++) {
      sim.step(60);
      await sim.unload(pad.id);
      unloaded = sim.buildings.getResourceCount('Iron');
    }

    if (unloaded !== 4)
      sim.recordFinding(
        'starter-aid-entitlement',
        'error',
        `Expected exactly 4 starter Iron, received ${unloaded}.`
      );
    if (unloaded >= 16) {
      sim.recordFinding(
        'exploit-free-cargo-loop',
        'warning',
        `Landing pad generated ${unloaded} Iron in 300 s at zero resource/export cost (free recurring cargo loophole).`,
        { ironGained: unloaded, seconds: 300 }
      );
    }
  },
};

const fullInventoryBackpressure: SimScenario = {
  id: 'full_inventory_backpressure',
  title: 'Full-Inventory Backpressure Safety',
  description:
    'Verifies unloading cargo or excavating subsurface cells with zero inventory space preserves waiting cargo and drill battery charge.',
  tags: ['invariant', 'inventory', 'excavation'],
  run: async (sim) => {
    await sim.build('wind_turbine_01', { x: -12, z: 0, skipCost: true });
    const pad = await sim.build(LANDER, { x: 0, z: 0, skipCost: true });
    const shaft = await sim.build('terrain_pad_01', { x: 12, z: 0, skipCost: true });
    if (!pad.id || !shaft.id) return;

    sim.setRoute(pad.id, 'wire');
    sim.step(60); // Cargo waiting = 4, drill battery charged
    const chargeBefore = sim.colony.data.charge;

    sim.inventory.maxInventorySize = 0;
    await sim.unload(pad.id);
    await sim.dig(shaft.id, 0, 0);

    if (sim.colony.data.flights[pad.id]?.waiting !== 4) {
      sim.recordFinding(
        'backpressure-cargo-lost',
        'error',
        'Waiting cargo was lost or altered while inventory was full.'
      );
    }
    if (sim.colony.data.charge !== chargeBefore) {
      sim.recordFinding(
        'backpressure-charge-lost',
        'error',
        `Drill charge changed (${chargeBefore} -> ${sim.colony.data.charge}) on rejected dig.`
      );
    }
  },
};

const registrySmokeCoverage: SimScenario = {
  id: 'registry_smoke_coverage',
  title: 'Live Registry Auto-Coverage',
  description:
    'Dynamically places every blueprint in BuildRegistry and checks every recipe in CraftingRegistry so newly added game mechanics are automatically exercised.',
  tags: ['auto-discovery', 'regression'],
  run: async (sim) => {
    const blueprints = BuildRegistry.getAllBlueprints();
    const spacing = Math.ceil(
      2 * Math.max(6, ...blueprints.map((bp) => bp.footprintRadius ?? 2)) + 2
    );
    let idx = 0;
    for (const bp of blueprints) {
      const col = idx % 5;
      const row = Math.floor(idx / 5);
      await expectOk(
        sim,
        sim.build(bp.id, { x: col * spacing, z: row * spacing, skipCost: true }),
        `auto-build ${bp.id}`
      );
      idx += 1;
    }

    sim.step(60);

    const recipes = CraftingRegistry.getAllRecipes();
    for (const recipe of recipes) {
      // Ensure every registered recipe is structurally inspectable by live canCraftRecipe()
      const check = sim.buildings.canCraftRecipe(recipe.id);
      if (typeof check.ok !== 'boolean') {
        sim.recordFinding(
          'recipe-check-malformed',
          'error',
          `Recipe "${recipe.id}" returned invalid canCraftRecipe result.`
        );
      }
    }
  },
};

export const BASELINE_SCENARIOS: readonly SimScenario[] = [
  bootstrapToFirstSettler,
  dryLensExhaustion,
  junctionRerouteAndStorage,
  brownoutSettlerPowerGap,
  freeCargoExploitCheck,
  fullInventoryBackpressure,
  registrySmokeCoverage,
];
