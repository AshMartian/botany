import type { IDBPDatabase } from 'idb';
import { v4 as uuid } from 'uuid';
import type { BuildingState, PlacedBuildingData } from './buildingStore';
import { useProductionStore } from './productionStore';
import { useColonyStore } from './colonyStore';
import { useMaterialStore } from './materialStore';
import { useInventoryStore } from './inventoryStore';
import type { ProductionState } from '@/models/machines/Production';
import { moveIssue } from '@/models/machines/Relocation';
import { dependsOn, moveOrder } from '@/models/machines/Worksite';
import { localPosition } from '@/models/machines/Spatial';
import WorldManager from '@/models/terrain/WorldManager';
import {
  buildUndoIssue,
  copy,
  credit,
  planIssue,
  repay,
  type ConstructionEdit,
  type ConstructionResult,
} from '@/models/machines/ConstructionHistory';

const unavailable = 'Site changed. Reopen Manage to check it.';

export function rememberConstruction(
  store: BuildingState,
  entry: ConstructionEdit,
  earthworks?: { regolithNeeded: number; regolithYield: number }
) {
  store.redoStack = [];
  if (!entry.plan && (earthworks?.regolithNeeded || earthworks?.regolithYield))
    entry.blocked = 'Terrain materials changed. Choose Move instead.';
  store.undoStack.push(copy(entry));
  if (store.undoStack.length > 32) store.undoStack.shift();
}

function fingerprint(site?: PlacedBuildingData) {
  if (!site) return '';
  const { x, y, z } = site.globalPosition ?? site.position;
  return JSON.stringify([
    site.id,
    site.blueprintId,
    site.placedByPlayerId,
    x,
    y,
    z,
    site.rotation,
    site.foundationId,
    site.fabReceipt,
    site.foundationFootprint,
    site.floorPlan,
    site.paidMaterials,
  ]);
}

function verifyStructure(
  state: ProductionState,
  store: BuildingState,
  entry: ConstructionEdit,
  expected?: PlacedBuildingData,
  target?: PlacedBuildingData
) {
  const { id } = entry.after;
  const current = store.placedBuildings.find((b) => b.id === id);
  if (
    fingerprint(expected) !== fingerprint(current) ||
    state.worksites?.[id] ||
    state.recovery?.['building:' + id]
  )
    throw Error(unavailable);
  if (!current) return;
  const reason = moveIssue(
    state,
    store.placedBuildings,
    { id, planned: false },
    WorldManager.getGlobalPlayerPosition(),
    target?.position
  );
  if (reason) throw Error(reason);
  const colony = useColonyStore().data;
  if (
    colony.mines[id] ||
    colony.flights[id]?.waiting ||
    (colony.aidState === 'reserved' && colony.aidPadId === id)
  )
    throw Error('Finish the active utility operation first.');
  if (!target) {
    if (
      colony.stored[id] ||
      colony.layouts[id] ||
      colony.inlets[id] ||
      Object.values(colony.inlets).includes(id) ||
      current.irrigatedLitres
    )
      throw Error('Building already in use. Choose Move instead.');
    if (current.pendingPipeSplice?.length)
      throw Error('Finish connecting the junction before undoing construction.');
    const issue = buildUndoIssue(state, id);
    if (issue) throw Error(issue);
  }
}

async function replayPlan(
  store: BuildingState,
  entry: ConstructionEdit,
  redo: boolean,
  playerId: string
) {
  const p = useProductionStore(),
    materials = useMaterialStore(),
    plan = entry.plan!;
  const id = entry.after.id;
  const success = await materials.constructionLock(playerId, () =>
    p.transact((draft) => {
      const state = draft.production;
      const site = state.worksites?.[id];
      if (store.placedBuildings.some((s) => s.id === id) || site?.sealing)
        throw Error('Construction is finishing. Select the completed building.');
      const request = state.buildFreight?.find((r) => r.siteId === id);
      const issue = planIssue(state, request);
      if (issue) throw Error(issue);
      if (dependsOn(state, id)) throw Error('Remove planned connections first.');
      if (
        request &&
        plan.request &&
        JSON.stringify([request.area, request.jobs, request.stores]) !==
          JSON.stringify([plan.request.area, plan.request.jobs, plan.request.stores])
      )
        throw Error('Supply changed. Review the construction queue first.');
      if (redo && !entry.before) {
        if (
          site ||
          request ||
          plan.request?.stores.some((source) => !store.placedBuildings.some((b) => b.id === source))
        )
          throw Error(unavailable);
        (state.worksites ??= {})[id] = copy(plan.site);
        moveOrder(state, id);
        if (plan.request) (state.buildFreight ??= []).push(copy(plan.request));
      } else {
        const expected = redo ? plan.previous : plan.site;
        if (
          !site ||
          !expected ||
          fingerprint(site.building) !== fingerprint(expected.building) ||
          JSON.stringify([site.required, site.delivered, site.fill]) !==
            JSON.stringify([expected.required, expected.delivered, expected.fill])
        )
          throw Error('Delivery or site changed. Review construction first.');
        const target = redo ? plan.site : plan.previous;
        const reason = moveIssue(
          state,
          store.placedBuildings,
          { id, planned: true },
          WorldManager.getGlobalPlayerPosition(),
          target?.building.globalPosition
            ? localPosition(target.building.globalPosition, WorldManager.getGlobalPlayerPosition())
            : target?.building.position
        );
        if (reason) throw Error(reason);
        if (!target) {
          if (Object.values(site.delivered).some(Boolean))
            throw Error('Use Refund & remove for a supplied site.');
          delete state.worksites![id];
          state.buildFreight = state.buildFreight?.filter((r) => r.siteId !== id);
        } else {
          const sources = new Set(materials.sources().map((s) => s.id));
          if (redo) repay(draft, entry.debits, sources);
          else
            credit(
              draft,
              { id, buildingId: id, playerId, ...entry.debits },
              sources,
              useInventoryStore().maxInventorySize
            );
          state.worksites![id] = { ...copy(target), rank: site.rank };
          if (request) request.cost = { ...target.required };
        }
      }
      return 'Construction plan updated.';
    })
  );
  if (!success) throw Error(p.message);
  delete p.siteGround[id];
  delete p.siteMessages[id];
}

// History is local to one live world. The durable journal only tracks operations
// crossing the separate inventory and building databases.
export async function replayConstruction(
  store: BuildingState,
  redo: boolean,
  playerId: string,
  db: IDBPDatabase,
  table: string,
  exists: (key: string) => Promise<boolean>
): Promise<ConstructionResult> {
  const stack = redo ? store.redoStack : store.undoStack;
  const entry = stack[stack.length - 1];
  if (!entry || entry.after.placedByPlayerId !== playerId)
    throw Error('No construction edit available.');
  if (entry.blocked) throw Error(entry.blocked);
  const id = entry.after.id;
  const expected = redo ? entry.before : entry.after;
  const original = redo ? entry.after : entry.before;
  const target = original && copy(original);
  if (target?.globalPosition)
    target.position = localPosition(target.globalPosition, WorldManager.getGlobalPlayerPosition());
  const { historyPlacementIssue } = await import('@/services/BuildingPlacementService');
  function validateTarget() {
    if (!target) return;
    const issue = historyPlacementIssue(target);
    if (issue) throw Error(issue);
  }
  validateTarget();
  if (entry.plan) {
    await replayPlan(store, entry, redo, playerId);
  } else {
    const material = useMaterialStore();
    const source = store.placedBuildings.find((b) => b.id === id);
    const key = entry.before
      ? (redo ? 'move:' : 'undo-move:') + uuid() + ':' + id
      : redo
        ? id
        : 'undo-build:' + uuid() + ':' + id;
    const pose = target && {
      position: target.position,
      rotation: target.rotation,
      globalPosition: target.globalPosition,
      anchorVersion: target.anchorVersion,
      foundationId: target.foundationId,
      moveReceipt: key,
    };
    const success = await material.withConstructionPayment(
      {
        id: key,
        playerId,
        cost: {},
        replay: {
          undo: !redo,
          debits: entry.debits,
          validate: (draft) => {
            verifyStructure(draft.production, store, entry, expected, target);
            validateTarget();
          },
        },
      },
      async () => {
        const tx = db.transaction(table, 'readwrite');
        void tx.done.catch(() => undefined);
        const saved: PlacedBuildingData | undefined = await tx.store.get(id);
        if (
          fingerprint(saved) !== fingerprint(expected) ||
          saved?.moveReceipt !== source?.moveReceipt
        )
          throw Error(unavailable);
        if (!target) await tx.store.delete(id);
        else if (saved) await tx.store.put({ ...saved, ...pose });
        else await tx.store.add(target);
        await tx.done;
      },
      exists
    );
    if (!success) throw Error(material.message || 'Construction is busy. Try again.');
    if (!target) {
      const index = store.placedBuildings.findIndex((b) => b.id === id);
      if (index >= 0) store.placedBuildings.splice(index, 1);
    } else if (source) Object.assign(source, pose);
    else store.placedBuildings.push(target);
  }
  stack.pop();
  (redo ? store.undoStack : store.redoStack).push(entry);
  return { id, planned: !!entry.plan, removed: !target };
}
