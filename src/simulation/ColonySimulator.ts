import { tankCapacity } from '@/models/building/StructureUpgrades';
// src/simulation/ColonySimulator.ts
import { createPinia, setActivePinia, Pinia } from 'pinia';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import {
  CraftingRegistry,
  recipeOutputs,
  CraftableItemId,
  createCraftedItem,
} from '@/models/building/CraftingRecipe';
import {
  MachineRegistry,
  getMachineDemandKw,
  getMachineGenerationKw,
  getMachineInternalPowerKw,
} from '@/models/machines/MachineSDK';
import {
  MAX_PANTRY,
  EXTRACTOR,
  MATURE_LITRES,
  SEEDER,
  TANK,
  survey,
} from '@/models/machines/Irrigation';
import { useBuildingStore, PlacedBuildingData } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { newProduction, restoreProduction } from '@/models/machines/Production';
import { usePlayerStore } from '@/stores/playerStore';
import { useColonyStore, Cargo, Skill, readiness } from '@/stores/colonyStore';
import { useMachineStore } from '@/stores/machineStore';
import { getBlueprintIcon, FALLBACK_ITEM_ICON } from '@/models/inventory/ItemIconRegistry';

const DEFAULT_FOOTPRINT_RADIUS = 2.0;
const BUILDING_CLEARANCE_MARGIN = 0.25;
const COLONY_STORAGE_KEY = 'terraform-colony-v1';

export type FindingSeverity = 'error' | 'warning' | 'info';

export interface SimFinding {
  code: string;
  severity: FindingSeverity;
  tick: number;
  message: string;
  details?: Record<string, unknown>;
}

export interface SimSnapshot {
  tick: number;
  buildingCount: number;
  generationKw: number;
  demandKw: number;
  netPowerKw: number;
  efficiency: number;
  totalStoredWater: number;
  totalSpentIce: number;
  food: number;
  charge: number;
  xp: number;
  settlers: number;
  settlerCapacity: number;
  matureMossBeds: number;
  upgrades: Skill[];
  inventory: Record<string, number>;
}

export interface SimMilestones {
  firstGridPowerTick: number | null;
  firstWaterFlowTick: number | null;
  firstMatureMossTick: number | null;
  firstFoodTick: number | null;
  firstCargoReadyTick: number | null;
  firstSettlerTick: number | null;
  firstBrownoutTick: number | null;
  firstUpgradeTick: number | null;
}

export interface SimActionResult {
  ok: boolean;
  reason?: string;
}

export interface SimBuildOptions {
  id?: string;
  x: number;
  y?: number;
  z: number;
  /** Skip resource deduction only for explicit sandbox/exploit test setups. */
  skipCost?: boolean;
  /** Skip footprint overlap validation only if intentionally testing collisions. */
  skipOverlapCheck?: boolean;
}

export interface SimScenarioReport {
  id: string;
  title: string;
  description: string;
  ticksRun: number;
  durationMs: number;
  passed: boolean;
  milestones: SimMilestones;
  final: SimSnapshot;
  findings: SimFinding[];
}

export interface RegistryAuditReport {
  blueprintCount: number;
  recipeCount: number;
  machineCount: number;
  findings: SimFinding[];
}

export interface SimScenario {
  id: string;
  title: string;
  description: string;
  tags?: string[];
  run: (sim: ColonySimulator) => Promise<void> | void;
}

function ensureStorageShim(): void {
  if (typeof globalThis.localStorage !== 'undefined') return;
  const map = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, String(v));
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
      clear: () => {
        map.clear();
      },
    },
  });
}

function summarizeInventory(
  items: ReadonlyArray<{ id: string; name: string; quantity: number }>
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) {
    counts[item.id] = (counts[item.id] ?? 0) + item.quantity;
  }
  return counts;
}

/**
 * Inspects the live BuildRegistry, CraftingRegistry, and MachineRegistry for
 * broken cross-references, missing icons, or unpowered deadlocks.
 * Automatically picks up any new items/recipes/structures added to the game.
 */
export function auditLiveRegistries(): RegistryAuditReport {
  const findings: SimFinding[] = [];
  const blueprints = BuildRegistry.getAllBlueprints();
  const recipes = CraftingRegistry.getAllRecipes();
  const machines = MachineRegistry.getAll();

  const blueprintIds = new Set(blueprints.map((b) => b.id));
  const craftableOutputs = new Set(recipes.flatMap((r) => Object.keys(recipeOutputs(r))));
  const baseGatherableNames = new Set([
    'regolith',
    'iron',
    'silicon',
    'water',
    'water ice',
    'frozen co2',
    'iron ore',
    'silica ore',
  ]);

  for (const bp of blueprints) {
    if (!MachineRegistry.has(bp.id)) {
      findings.push({
        code: 'registry-missing-machine-def',
        severity: 'warning',
        tick: 0,
        message: `Blueprint "${bp.id}" (${bp.name}) has no explicit MachineRegistry entry (will use fallback console).`,
      });
    }
    const icon = getBlueprintIcon(bp.id);
    if (icon === FALLBACK_ITEM_ICON) {
      findings.push({
        code: 'registry-missing-blueprint-icon',
        severity: 'warning',
        tick: 0,
        message: `Blueprint "${bp.id}" (${bp.name}) resolves to fallback icon unknown.jpg.`,
      });
    }
  }

  for (const recipe of recipes) {
    if (recipe.requiresBuildingId && !blueprintIds.has(recipe.requiresBuildingId)) {
      findings.push({
        code: 'registry-dangling-recipe-building',
        severity: 'error',
        tick: 0,
        message: `Recipe "${recipe.id}" requires unknown building "${recipe.requiresBuildingId}".`,
      });
    }
    for (const inputName of Object.keys(recipe.inputs ?? {})) {
      const normalized = inputName.trim().toLowerCase();
      const isBase = baseGatherableNames.has(normalized);
      const isHarvest = normalized === 'biomass' && blueprintIds.has('hydroponics_01');
      const isCrafted = Array.from(craftableOutputs).some((out) => {
        try {
          const item = createCraftedItem(out as CraftableItemId, 1);
          return (
            item.name.trim().toLowerCase() === normalized ||
            item.id.trim().toLowerCase() === normalized
          );
        } catch {
          return false;
        }
      });
      if (!isBase && !isCrafted && !isHarvest) {
        findings.push({
          code: 'registry-unobtainable-input',
          severity: 'warning',
          tick: 0,
          message: `Recipe "${recipe.id}" requires "${inputName}" which has no gathering, harvest or crafting source.`,
        });
      }
    }
  }

  for (const def of machines) {
    if (def.blueprintId === 'terr_a') continue;
    const gen = getMachineGenerationKw(def);
    const demand = getMachineDemandKw(def);
    const internal = getMachineInternalPowerKw(def);
    if (gen < 0 || demand < 0 || internal < 0) {
      findings.push({
        code: 'registry-negative-power',
        severity: 'error',
        tick: 0,
        message: `Machine "${def.blueprintId}" has negative power rating.`,
      });
    }
    if (!blueprintIds.has(def.blueprintId)) {
      findings.push({
        code: 'registry-orphan-machine-def',
        severity: 'info',
        tick: 0,
        message: `MachineRegistry entry "${def.blueprintId}" has no matching BuildRegistry blueprint.`,
      });
    }
  }

  return {
    blueprintCount: blueprints.length,
    recipeCount: recipes.length,
    machineCount: machines.length,
    findings,
  };
}

/**
 * Deterministic headless simulator built directly on top of the live Pinia stores
 * and pure game simulation modules (`routeWater`, `computePowerGridStats`, `readiness`,
 * `BuildRegistry`, `CraftingRegistry`, `MachineRegistry`).
 */
export class ColonySimulator {
  public readonly pinia: Pinia;
  public readonly playerId: string;
  public tickCount = 0;
  public findings: SimFinding[] = [];
  public milestones: SimMilestones = {
    firstGridPowerTick: null,
    firstWaterFlowTick: null,
    firstMatureMossTick: null,
    firstFoodTick: null,
    firstCargoReadyTick: null,
    firstSettlerTick: null,
    firstBrownoutTick: null,
    firstUpgradeTick: null,
  };
  private nextBuildingSerial = 1;
  private recordedCodes = new Set<string>();

  constructor(playerId = 'sim_player') {
    ensureStorageShim();
    localStorage.removeItem(COLONY_STORAGE_KEY);
    this.pinia = createPinia();
    setActivePinia(this.pinia);
    this.playerId = playerId;

    const playerStore = usePlayerStore();
    playerStore.setPlayerId(playerId);

    // A scenario owns an isolated in-memory transaction adapter. Exercise the
    // same synchronous draft callback as the browser without touching its saves.
    // Durable IndexedDB behavior is covered by the persistence integration tests.
    let production = newProduction();
    this.inventory.productionTransaction = async (_playerId, operation) => {
      const draft = {
        production: JSON.parse(JSON.stringify(production)),
        items: JSON.parse(JSON.stringify(this.inventory.items)),
        polarSpent: { ...this.inventory.polarSpent },
      };
      try {
        const message = operation(draft);
        restoreProduction(draft.production);
        this.inventory.items = draft.items;
        this.inventory.polarSpent = draft.polarSpent;
        production = draft.production;
        return { success: true, message, production };
      } catch (error) {
        return { success: false, message: error instanceof Error ? error.message : String(error) };
      }
    };

    const buildingStore = useBuildingStore();
    buildingStore.placedBuildings = [];
    // Ensure live registry additions are always reflected
    buildingStore.availableBlueprints = BuildRegistry.getAllBlueprints();
    buildingStore.availableRecipes = CraftingRegistry.getAllRecipes();
  }

  public get buildings() {
    return useBuildingStore();
  }

  public get inventory() {
    return useInventoryStore();
  }

  public get colony() {
    return useColonyStore();
  }

  public get machines() {
    return useMachineStore();
  }

  public recordFinding(
    code: string,
    severity: FindingSeverity,
    message: string,
    details?: Record<string, unknown>,
    dedupe = true
  ): void {
    const key = `${code}:${severity}`;
    if (dedupe && this.recordedCodes.has(key)) return;
    this.recordedCodes.add(key);
    this.findings.push({ code, severity, tick: this.tickCount, message, details });
  }

  public async gather(itemId: CraftableItemId, quantity = 1): Promise<SimActionResult> {
    if (quantity <= 0) return { ok: false, reason: 'Quantity must be positive.' };
    let remaining = quantity;
    while (remaining > 0) {
      const probe = createCraftedItem(itemId, 1);
      const batchQty = Math.min(remaining, Math.max(1, probe.maxStackSize || 1));
      const stack = createCraftedItem(itemId, batchQty);
      if (!this.inventory.hasSpaceForItem(stack)) {
        return { ok: false, reason: 'Inventory is full.' };
      }
      const accepted = await this.inventory.addItem(this.playerId, stack);
      if (accepted !== stack.quantity)
        throw new Error('Simulation inventory grant was not persisted in full.');
      remaining -= batchQty;
    }
    return { ok: true };
  }

  public async craft(recipeId: string, cycles = 1): Promise<SimActionResult> {
    for (let i = 0; i < cycles; i++) {
      const result = await this.buildings.craftRecipe(recipeId);
      if (!result.success) {
        return { ok: false, reason: result.message };
      }
    }
    return { ok: true };
  }

  /**
   * Places a blueprint using the exact live BuildRegistry costs and footprint
   * clearance rules from BuildingPlacementService.
   */
  public async build(
    blueprintId: string,
    opts: SimBuildOptions
  ): Promise<SimActionResult & { id?: string }> {
    const bp = BuildRegistry.getById(blueprintId);
    if (!bp) {
      return { ok: false, reason: `Unknown blueprint "${blueprintId}".` };
    }

    if (!opts.skipOverlapCheck) {
      const candidateRadius = bp.footprintRadius ?? DEFAULT_FOOTPRINT_RADIUS;
      for (const placed of this.buildings.placedBuildings) {
        const placedRadius =
          BuildRegistry.getById(placed.blueprintId)?.footprintRadius ?? DEFAULT_FOOTPRINT_RADIUS;
        const minDist = candidateRadius + placedRadius + BUILDING_CLEARANCE_MARGIN;
        const dx = opts.x - placed.position.x;
        const dz = opts.z - placed.position.z;
        if (dx * dx + dz * dz < minDist * minDist) {
          return {
            ok: false,
            reason: `Overlaps existing "${placed.blueprintId}" (${placed.id}).`,
          };
        }
      }
    }

    if (!opts.skipCost && bp.resourceCost && Object.keys(bp.resourceCost).length > 0) {
      if (!this.buildings.canAffordCost(bp.resourceCost)) {
        return {
          ok: false,
          reason: `Insufficient resources for "${bp.name}".`,
        };
      }
      await this.consumeCost(bp.resourceCost);
    }

    const id = opts.id ?? `sim_${blueprintId}_${this.nextBuildingSerial++}`;
    const record: PlacedBuildingData = {
      id,
      blueprintId,
      position: { x: opts.x, y: opts.y ?? 0, z: opts.z },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: this.playerId,
    };
    this.buildings.placedBuildings.push(record);
    this.colony.identify(id);
    this.checkInvariants();
    return { ok: true, id };
  }

  private async consumeCost(cost: Record<string, number>): Promise<void> {
    for (const [resourceName, required] of Object.entries(cost)) {
      let remaining = required;
      const target = resourceName.trim().toLowerCase();
      const matching = this.inventory.items.filter(
        (item) =>
          item.name.trim().toLowerCase() === target || item.id.trim().toLowerCase() === target
      );
      for (const stack of matching) {
        if (remaining <= 0) break;
        const take = Math.min(remaining, stack.quantity);
        if (take >= stack.quantity) {
          await this.inventory.removeItem(this.playerId, stack.stackId);
        } else {
          await this.inventory.updateItemQuantity(
            this.playerId,
            stack.stackId,
            stack.quantity - take
          );
        }
        remaining -= take;
      }
    }
  }

  public setDisabled(buildingId: string, disabled: boolean): void {
    if (disabled) {
      this.machines.disabledBuildingIds[buildingId] = true;
    } else {
      delete this.machines.disabledBuildingIds[buildingId];
    }
  }

  public setRoute(padId: string, cargoItem: Cargo): void {
    this.colony.setRoute(padId, cargoItem);
  }

  public async unload(padId: string): Promise<void> {
    await this.colony.unload(padId);
  }

  public async dig(padId: string, dx: number, dz: number): Promise<void> {
    await this.colony.dig(padId, dx, dz);
  }

  public upgrade(skill: Skill): boolean {
    const before = this.colony.data.upgrades.length;
    this.colony.upgrade(skill);
    const unlocked = this.colony.data.upgrades.length > before;
    if (unlocked && this.milestones.firstUpgradeTick === null) {
      this.milestones.firstUpgradeTick = this.tickCount;
    }
    return unlocked;
  }

  public findIceCellNear(
    originX = 0,
    originZ = 0,
    minCapacity = 12,
    maxRadiusCells = 4
  ): { x: number; z: number; key: string; capacity: number } | null {
    for (let r = 0; r <= maxRadiusCells; r++) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          const cell = survey(
            { x: originX + dx * 12, z: originZ + dz * 12 },
            this.colony.data.spent
          );
          if (cell.left >= minCapacity) {
            return { x: cell.x, z: cell.z, key: cell.key, capacity: cell.capacity };
          }
        }
      }
    }
    return null;
  }

  /**
   * Advances the simulation by `ticks` 1-second colony ticks using the exact
   * same pipeline as IrrigationService.ts, auditing invariants every tick.
   */
  public step(ticks = 1): void {
    for (let i = 0; i < ticks; i++) {
      setActivePinia(this.pinia);
      const routes = this.machines.irrigation;
      const grid = this.machines.powerGridStats;

      this.colony.tick(this.buildings.placedBuildings, routes, grid.efficiency, grid.netPowerKw);
      this.tickCount += 1;

      this.updateMilestones(routes, grid);
      this.checkInvariants();
    }
  }

  private updateMilestones(
    routes: typeof this.machines.irrigation,
    grid: typeof this.machines.powerGridStats
  ): void {
    if (this.milestones.firstGridPowerTick === null && grid.totalGenerationKw > 0) {
      this.milestones.firstGridPowerTick = this.tickCount;
    }
    if (
      this.milestones.firstBrownoutTick === null &&
      grid.totalDemandKw > 0 &&
      grid.efficiency < 1
    ) {
      this.milestones.firstBrownoutTick = this.tickCount;
    }
    for (const c of routes.values()) {
      if (this.milestones.firstWaterFlowTick === null && c.litresPerMinute > 0) {
        this.milestones.firstWaterFlowTick = this.tickCount;
      }
    }
    const matureBeds = this.buildings.placedBuildings.filter(
      (b) => b.blueprintId === SEEDER && (b.irrigatedLitres ?? 0) >= MATURE_LITRES
    ).length;
    if (this.milestones.firstMatureMossTick === null && matureBeds > 0) {
      this.milestones.firstMatureMossTick = this.tickCount;
    }
    if (this.milestones.firstFoodTick === null && this.colony.data.food > 0) {
      this.milestones.firstFoodTick = this.tickCount;
    }
    if (
      this.milestones.firstCargoReadyTick === null &&
      Object.values(this.colony.data.flights).some((f) => f.waiting > 0)
    ) {
      this.milestones.firstCargoReadyTick = this.tickCount;
    }
    if (this.milestones.firstSettlerTick === null && this.colony.data.settlers > 0) {
      this.milestones.firstSettlerTick = this.tickCount;
    }
  }

  public checkInvariants(): void {
    const d = this.colony.data;
    const grid = this.machines.powerGridStats;

    // 1. Finite numeric state
    const scalars: Array<[string, number]> = [
      ['food', d.food],
      ['charge', d.charge],
      ['xp', d.xp],
      ['settlers', d.settlers],
      ['arrival', d.arrival],
      ['generationKw', grid.totalGenerationKw],
      ['demandKw', grid.totalDemandKw],
      ['efficiency', grid.efficiency],
    ];
    for (const [name, value] of scalars) {
      if (!Number.isFinite(value)) {
        this.recordFinding(
          'invariant-non-finite',
          'error',
          `Non-finite value detected for "${name}": ${String(value)}.`
        );
      }
    }

    // 2. Non-negative bounds & storage caps
    if (d.food < -1e-6 || d.food > MAX_PANTRY + 1e-6) {
      this.recordFinding(
        'invariant-food-bounds',
        'error',
        `Food out of bounds [0, ${MAX_PANTRY}]: ${d.food}`
      );
    }
    if (d.charge < -1e-6 || d.charge > 120 + 1e-6) {
      this.recordFinding(
        'invariant-charge-bounds',
        'error',
        `Drill charge out of bounds [0, 120]: ${d.charge}`
      );
    }
    if (d.xp < 0) {
      this.recordFinding('invariant-negative-xp', 'error', `Negative XP detected: ${d.xp}`);
    }
    if (d.settlers < 0) {
      this.recordFinding(
        'invariant-negative-settlers',
        'error',
        `Negative settler count detected: ${d.settlers}`
      );
    }

    // 3. Tank capacity bounds
    for (const b of this.buildings.placedBuildings) {
      if (b.blueprintId === TANK) {
        const stored = d.stored[b.id] ?? 0;
        if (stored < -1e-6 || stored > tankCapacity(b) + 1e-6) {
          this.recordFinding(
            'invariant-tank-bounds',
            'error',
            `Tank "${b.id}" water out of bounds [0, ${tankCapacity(b)}]: ${stored}`
          );
        }
      }
      if (b.blueprintId === EXTRACTOR) {
        const cell = survey(b.position, d.spent);
        const spent = d.spent[cell.key] ?? 0;
        if (spent > cell.capacity + 1e-4) {
          this.recordFinding(
            'invariant-ice-overdraw',
            'error',
            `Ice cell ${cell.key} overdrawn: spent ${spent.toFixed(3)} > capacity ${cell.capacity}.`
          );
        }
      }
    }

    // 4. Inventory sanity
    for (const item of this.inventory.items) {
      if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
        this.recordFinding(
          'invariant-invalid-inventory-stack',
          'error',
          `Invalid inventory stack "${item.id}" with quantity ${item.quantity}.`
        );
      }
    }
  }

  public snapshot(): SimSnapshot {
    const d = this.colony.data;
    const grid = this.machines.powerGridStats;
    const support = readiness(
      this.buildings.placedBuildings,
      d.disabled,
      d.stored,
      d.food,
      grid.efficiency
    );
    const totalStoredWater = Object.values(d.stored).reduce((sum, n) => sum + n, 0);
    const totalSpentIce = Object.values(d.spent).reduce((sum, n) => sum + n, 0);
    const matureMossBeds = this.buildings.placedBuildings.filter(
      (b) => b.blueprintId === SEEDER && (b.irrigatedLitres ?? 0) >= MATURE_LITRES
    ).length;

    return {
      tick: this.tickCount,
      buildingCount: this.buildings.placedBuildings.length,
      generationKw: grid.totalGenerationKw,
      demandKw: grid.totalDemandKw,
      netPowerKw: grid.netPowerKw,
      efficiency: +grid.efficiency.toFixed(3),
      totalStoredWater: +totalStoredWater.toFixed(3),
      totalSpentIce: +totalSpentIce.toFixed(3),
      food: +d.food.toFixed(3),
      charge: +d.charge.toFixed(1),
      xp: d.xp,
      settlers: d.settlers,
      settlerCapacity: support.capacity,
      matureMossBeds,
      upgrades: [...d.upgrades],
      inventory: summarizeInventory(this.inventory.items),
    };
  }
}

export async function runScenario(scenario: SimScenario): Promise<SimScenarioReport> {
  const start = performance.now();
  const sim = new ColonySimulator();
  await scenario.run(sim);
  sim.checkInvariants();
  const durationMs = +(performance.now() - start).toFixed(2);
  const hasErrors = sim.findings.some((f) => f.severity === 'error');
  return {
    id: scenario.id,
    title: scenario.title,
    description: scenario.description,
    ticksRun: sim.tickCount,
    durationMs,
    passed: !hasErrors,
    milestones: { ...sim.milestones },
    final: sim.snapshot(),
    findings: sim.findings,
  };
}

export async function runAllScenarios(scenarios: readonly SimScenario[]): Promise<{
  registryAudit: RegistryAuditReport;
  reports: SimScenarioReport[];
  passed: boolean;
}> {
  const registryAudit = auditLiveRegistries();
  const reports: SimScenarioReport[] = [];
  for (const scenario of scenarios) {
    reports.push(await runScenario(scenario));
  }
  const hasRegistryErrors = registryAudit.findings.some((f) => f.severity === 'error');
  const passed = !hasRegistryErrors && reports.every((r) => r.passed);
  return { registryAudit, reports, passed };
}
