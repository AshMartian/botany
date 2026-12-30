import type { BayKind } from '@/models/machines/FactoryBays';
import type { FactoryStarter } from '@/models/machines/FactoryStarters';
import type { MachinePose } from '@/models/building/FactoryLayout';
import { defineStore } from 'pinia';
import { usePlayerStore } from './playerStore';

export type BuildingInspectorTab = 'operate' | 'inventory' | 'connections' | 'manage';
export type BuildingOperationMode = 'orders' | 'craft' | 'queue';
export interface InventoryInspectorDraft {
  item: string;
  quantity: number;
  source: 'deposit' | 'withdraw';
}
export interface CraftInspectorDraft {
  recipe: string;
  batches: number;
}
export interface FactoryInspectorDraft {
  index: number;
  kind: BayKind;
  recipe: string;
  batches: number;
  editing: boolean;
  starter: FactoryStarter;
  pose?: MachinePose;
  baselineKind?: BayKind;
  baselineRecipe: string;
}
export interface BuildingInspectorSession {
  feature?: string;
  factory?: FactoryInspectorDraft;
  tab: BuildingInspectorTab;
  expanded: boolean;
  collapsed: boolean;
  operation: BuildingOperationMode;
  suggestedOrder?: string;
  inventory: InventoryInspectorDraft;
  craft: CraftInspectorDraft;
  stockMode?: boolean;
  stockDraft?: { destination: string; count: number; editing: boolean };
  order: {
    recipe: string;
    batches: number;
    baselineRecipe: string;
    baselineBatches: number;
    initialized: boolean;
  };
  scroll: Record<BuildingInspectorTab, number>;
}
function freshSession(): BuildingInspectorSession {
  return {
    tab: 'operate',
    expanded: false,
    collapsed: false,
    operation: 'orders',
    inventory: { item: 'regolith', quantity: 1, source: 'deposit' },
    craft: { recipe: 'craft_wire', batches: 1 },
    order: { recipe: '', batches: 1, baselineRecipe: '', baselineBatches: 0, initialized: false },
    scroll: { operate: 0, inventory: 0, connections: 0, manage: 0 },
  };
}
/** Ephemeral UI state only. Tabs and drafts never save orders or move stock. */
export const useBuildingInspectorStore = defineStore('building-inspector', {
  state: () => ({
    activeId: null as string | null,
    connectionSource: null as { siteId: string; playerId: string | null } | null,
    sessions: {} as Record<string, BuildingInspectorSession>,
  }),
  actions: {
    rememberConnectionSource(siteId: string) {
      this.connectionSource = { siteId, playerId: usePlayerStore().selfPlayerId ?? null };
    },
    takeConnectionSource(siteId: string): boolean {
      const source = this.connectionSource;
      this.connectionSource = null;
      return (
        !!source &&
        source.siteId === siteId &&
        source.playerId === (usePlayerStore().selfPlayerId ?? null)
      );
    },
    session(siteId: string): BuildingInspectorSession {
      const key = JSON.stringify([usePlayerStore().selfPlayerId ?? 'local_player', siteId]);
      return (this.sessions[key] ??= freshSession());
    },
    chooseOperation(siteId: string, operation: BuildingOperationMode | 'stock') {
      const state = this.session(siteId);
      state.operation = operation === 'stock' ? 'orders' : operation;
      if (operation === 'stock' || operation === 'orders') state.stockMode = operation === 'stock';
    },
    activate(siteId: string, tab?: BuildingInspectorTab) {
      this.activeId = siteId;
      const state = this.session(siteId);
      if (tab) state.tab = tab;
      state.collapsed = false;
    },
    close() {
      this.activeId = null;
    },
  },
});
