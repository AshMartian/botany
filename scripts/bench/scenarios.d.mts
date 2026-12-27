import type { Page } from '@playwright/test';
export type ScenarioId = 'empty' | 'starter' | 'developed';
export type QualityMode = 'auto' | 'low' | 'balanced' | 'high';
export const FIXTURE_VERSION: string;
export const SCENARIO_IDS: readonly ScenarioId[];
export interface ExpectedCounts {
  structures: number;
  inventoryStacks: number;
  inventoryUnits: number;
  residents: number;
}
export interface FixtureStructure {
  id: string;
  blueprintId: string;
  offset: { x: number; z: number };
}
export interface FixtureInventory {
  id: string;
  name: string;
  quantity: number;
  maxStackSize: number;
  stackable: boolean;
  consumable: boolean;
  stackId: string;
  iconPath: string;
  position: { type: 'inventory'; index: number };
}
export interface FixturePlan {
  fixtureVersion: string;
  scenarioId: ScenarioId;
  seed: number;
  playerId: string;
  spawn: { x: number; z: number };
  structures: FixtureStructure[];
  inventory: FixtureInventory[];
  expectedCounts: ExpectedCounts;
  evidence: Record<string, string>;
  colony: {
    settlers: number;
    residents: unknown[];
    clock: number;
    food: number;
    arrival: number;
    flights: Record<string, unknown>;
    nextResident: number;
  };
}
export interface MaterializedFixture extends FixturePlan {
  fixtureFingerprint: string;
  buildings: {
    id: string;
    blueprintId: string;
    position: { x: number; y: number; z: number };
    globalPosition: { x: number; y: number; z: number };
    rotation: { x: number; y: number; z: number; w: number };
    placedByPlayerId: string;
  }[];
}
export interface BenchmarkState {
  game: {
    isPlayerSpawned: boolean;
    isWorldLoading: boolean;
    loadedChunkCount: number;
    placedBuildingCount: number;
    playerPosition: { x: number; y: number; z: number };
    isFlying: boolean;
    ikState: { hasGroundContact?: boolean } | null;
    [key: string]: unknown;
  };
  inventory: Record<string, number>;
  inventoryStacks: number;
  structureIds: string[];
  structureTypes: string[];
  colony: { settlers?: number; residents?: unknown[]; clock?: number; [key: string]: unknown };
  scene: Record<string, number> | null;
}
export interface SetupOptions {
  scenarioId?: ScenarioId;
  seed?: number;
  url: string;
  quality?: QualityMode;
  isolatedContext: true;
  timeoutMs?: number;
}
export interface SetupResult {
  fixtureVersion: string;
  fixtureFingerprint: string;
  scenarioId: ScenarioId;
  seed: number;
  expectedCounts: ExpectedCounts;
  evidence: Record<string, string>;
  timing: {
    navigationMs: number;
    coldSpawnMs: number;
    fixtureReloadMs: number | null;
    totalSetupMs: number;
  };
  state: BenchmarkState;
}
export interface CheckpointResult {
  id: string;
  passed: true;
  durationMs: number;
  details: Record<string, unknown>;
  before: BenchmarkState;
  after: BenchmarkState;
}
export function createFixturePlan(options?: {
  scenarioId?: ScenarioId;
  seed?: number;
}): FixturePlan;
export function materializeFixture(
  plan: FixturePlan,
  groundHeights?: readonly number[]
): MaterializedFixture;
export function setupScenario(page: Page, options: SetupOptions): Promise<SetupResult>;
export function getBenchmarkState(page: Page): Promise<BenchmarkState>;
export function runCheckpoint(
  page: Page,
  options: {
    id: 'movement' | 'crafting' | 'atlas' | 'reload';
    input?: 'keyboard' | 'touch';
    holdMs?: number;
    timeoutMs?: number;
  }
): Promise<CheckpointResult>;
export function runMiningCheckpoint(page: Page): Promise<{
  id: 'mining-handler';
  passed: true;
  evidence: string;
  result: unknown;
  before: BenchmarkState;
  after: BenchmarkState;
}>;
