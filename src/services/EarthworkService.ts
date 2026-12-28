import { v4 as uuid } from 'uuid';
import { shallowReactive } from 'vue';
import {
  useInventoryStore,
  type ProductionCommitResult,
  type ProductionDraft,
} from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useTerrainStore } from '@/stores/terrainStore';
import WorldManager from '@/models/terrain/WorldManager';
import TerrainModificationManager from '@/models/terrain/TerrainModificationManager';
import { withConstructionMutex } from '@/models/machines/ConstructionMutex';
import { localStorageSites } from '@/models/machines/MaterialAccess';
import {
  applyEarthworkMaterials,
  planEarthworkMaterials,
} from '@/models/machines/EarthworkMaterials';
import { restoreEarthworkLedger, type EarthworkReceipt } from '@/models/machines/EarthworkLedger';
import { bulkRequestIssue } from '@/models/terrain/BulkEarthworksPlan';
import type {
  EarthworkMetrics,
  EarthworkRequest,
  EarthworkPreview,
  EarthworkQuote,
  EarthworkResult,
  EarthworkRecovery,
} from '@/models/terrain/BulkEarthworksTypes';
import {
  applyEarthworkMeshes,
  quoteEarthworkTerrain,
  receiptProtectionIssue,
  validateEarthworkTerrain,
  type EarthworkTerrainQuote,
} from './EarthworkTerrain';
import {
  clearEarthworkTerrainMarker,
  hasEarthworkTerrain,
  persistEarthworkTerrain,
  EarthworkTerrainConflict,
} from './EarthworkPersistence';
const blank = (): EarthworkMetrics => ({
  cutVolume: 0,
  fillVolume: 0,
  netVolume: 0,
  regolithNeeded: 0,
  regolithYield: 0,
  remainderBefore: 0,
  remainderAfter: 0,
  storageHeadroom: 0,
  packHeadroom: 0,
  changedVertices: 0,
});
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
type Commit = (operation: (draft: ProductionDraft) => string) => Promise<ProductionCommitResult>;
interface Reviewed {
  quote: EarthworkQuote;
  terrain: EarthworkTerrainQuote;
  playerId: string;
}
/** Natural-ground tool; legacy building-pad planning and payment remain unchanged. */
export class EarthworkService {
  private reviewed: Reviewed | null = null;
  private epoch = 0;
  private busy = false;
  private lastMessage = '';
  private pendingId: string | null = null;
  /** Drop ephemeral scene references without cancelling an already durable receipt. */
  discardPreview(): void {
    this.reviewed = null;
    this.epoch++;
  }
  private terrainManager() {
    const scene = globalThis.scene;
    if (!scene || scene.isDisposed) throw Error('Terrain scene is not ready.');
    const manager = TerrainModificationManager.getInstance();
    manager.setScene(scene);
    return manager;
  }
  private actor() {
    const players = usePlayerStore(),
      inventory = useInventoryStore(),
      id = players.selfPlayerId;
    if (!id || !inventory.isInitialized || inventory.currentPlayerId !== id)
      throw Error('Player inventory is not ready.');
    const foot = globalThis.scene?.getMeshByName('playerFoot_' + id);
    if (!foot || foot.isDisposed()) throw Error('Player body is not ready.');
    foot.computeWorldMatrix(true);
    const p = WorldManager.toGlobal(foot.getAbsolutePosition());
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z))
      throw Error('Player body position is unavailable.');
    return { id, point: { x: p.x, z: p.z } };
  }
  private sources(request: EarthworkRequest) {
    if (!request.useStorage) return [];
    let center = request.player;
    try {
      center = this.actor().point;
    } catch {
      /*Recovery before body creation uses the reviewed center.*/
    }
    return localStorageSites(
      useBuildingStore().placedBuildings,
      { ...center, y: 0 },
      WorldManager.getGlobalPlayerPosition(),
      useColonyStore().data.disabled
    );
  }
  private async save(commit: Commit, operation: (draft: ProductionDraft) => string) {
    const result = await commit(operation);
    if (!result.success) throw Error(result.message);
    if (result.production) useProductionStore().data = result.production;
    return result;
  }
  async preview(input: EarthworkRequest): Promise<EarthworkPreview> {
    const epoch = ++this.epoch;
    this.reviewed = null;
    let measured = blank();
    try {
      if (this.busy || useProductionStore().pending || !useProductionStore().ready)
        throw Error('Another material operation is pending.');
      const actor = this.actor(),
        request: EarthworkRequest = {
          ...input,
          points: input.points.map((p) => ({ x: p.x, z: p.z })),
          player: actor.point,
        };
      const issue = bulkRequestIssue(request);
      if (issue) throw Error(issue);
      if (request.points.some((p) => p.x < 0 || p.x > 18432 || p.z < 0 || p.z > 9216))
        throw Error('Keep the earthwork outline on the loaded planet.');
      const ledger = await useInventoryStore().readEarthworks();
      this.pendingId = ledger.pending?.id ?? null;
      if (ledger.pending)
        throw Error('Recover the pending earthwork before reviewing another area.');
      const terrain = await quoteEarthworkTerrain(request, ledger.carry[actor.id] ?? 0),
        p = terrain.plan;
      const headroom = planEarthworkMaterials(
        { items: useInventoryStore().items, production: useProductionStore().data },
        0,
        0,
        this.sources(request),
        useInventoryStore().maxInventorySize
      );
      measured = {
        cutVolume: p.cutVolume,
        fillVolume: p.fillVolume,
        netVolume: p.netVolume,
        regolithNeeded: p.regolithNeeded,
        regolithYield: p.regolithYield,
        remainderBefore: p.remainderBefore,
        remainderAfter: p.remainderAfter,
        storageHeadroom: headroom.storageHeadroom,
        packHeadroom: headroom.packHeadroom,
        changedVertices: p.edits.length,
      };
      const materials = planEarthworkMaterials(
        { items: useInventoryStore().items, production: useProductionStore().data },
        p.regolithNeeded,
        p.regolithYield,
        this.sources(request),
        useInventoryStore().maxInventorySize
      );
      if (epoch !== this.epoch) throw Error('Earthwork preview was superseded.');
      const quote: EarthworkQuote = {
        id: uuid(),
        request: JSON.parse(JSON.stringify(request)),
        cutVolume: p.cutVolume,
        fillVolume: p.fillVolume,
        netVolume: p.netVolume,
        regolithNeeded: p.regolithNeeded,
        regolithYield: p.regolithYield,
        remainderBefore: p.remainderBefore,
        remainderAfter: p.remainderAfter,
        storageHeadroom: materials.storageHeadroom,
        packHeadroom: materials.packHeadroom,
        changedVertices: p.edits.length,
      };
      this.reviewed = { quote: JSON.parse(JSON.stringify(quote)), terrain, playerId: actor.id };
      this.lastMessage = 'Earthwork reviewed.';
      return { ...quote, ok: true, message: this.lastMessage, quote };
    } catch (error) {
      this.lastMessage = message(error);
      return { ...measured, ok: false, message: this.lastMessage, quote: null };
    }
  }
  private result(
    receipt: EarthworkReceipt | null,
    ok: boolean,
    text: string,
    pending = false
  ): EarthworkResult {
    this.lastMessage = text;
    return {
      ...blank(),
      ...(receipt
        ? {
            cutVolume: receipt.cutVolume,
            fillVolume: receipt.fillVolume,
            netVolume: receipt.fillVolume - receipt.cutVolume,
            regolithNeeded: receipt.needed,
            regolithYield: receipt.yielded,
            remainderBefore: receipt.carryBefore,
            remainderAfter: receipt.carryAfter,
            changedVertices: receipt.chunks.reduce((n, c) => n + c.vertices.length, 0),
          }
        : {}),
      ok,
      message: text,
      quoteId: receipt?.id ?? '',
      pending,
    };
  }
  private async finish(
    receipt: EarthworkReceipt,
    commit: Commit,
    lockedIds: readonly string[] = []
  ): Promise<EarthworkResult> {
    let current = receipt;
    try {
      if (current.phase === 'applied') {
        const changed = await persistEarthworkTerrain(current);
        for (const [id, chunk] of Object.entries(changed)) {
          useTerrainStore().chunks[id] = chunk;
          useTerrainStore().lastUpdated = chunk.updatedAt;
        }
        applyEarthworkMeshes(current, changed, lockedIds);
      }
      if (current.phase === 'prepared') {
        try {
          if (!(await hasEarthworkTerrain(current.id)) && receiptProtectionIssue(current))
            throw new EarthworkTerrainConflict('A protected surface changed before recovery.');
          const changed = await persistEarthworkTerrain(current);
          for (const [id, chunk] of Object.entries(changed)) {
            useTerrainStore().chunks[id] = chunk;
            useTerrainStore().lastUpdated = chunk.updatedAt;
          }
          if (Object.keys(changed).length) applyEarthworkMeshes(current, changed, lockedIds);
          await this.save(commit, (draft) => {
            const r = draft.earthworks?.pending;
            if (r?.id !== current.id) throw Error('Earthwork receipt changed.');
            r.phase = 'applied';
            return 'Terrain saved; settling regolith.';
          });
          current = { ...current, phase: 'applied' };
        } catch (error) {
          if (!(error instanceof EarthworkTerrainConflict)) throw error;
          await this.save(commit, (draft) => {
            const r = draft.earthworks?.pending;
            if (r?.id !== current.id) throw Error('Earthwork receipt changed.');
            r.phase = 'refund';
            return 'Earthwork terrain changed; returning reserved material.';
          });
          current = { ...current, phase: 'refund' };
        }
      }
      await this.save(commit, (draft) => {
        const ledger = draft.earthworks,
          r = ledger?.pending;
        if (!ledger || r?.id !== current.id) throw Error('Earthwork receipt changed.');
        if ((ledger.carry[current.playerId] ?? 0) !== current.carryBefore)
          throw Error('Earthwork fractional account changed.');
        const returned = current.phase === 'refund' ? current.needed : current.yielded;
        const plan = planEarthworkMaterials(
          draft,
          0,
          returned,
          this.sources(current.request),
          useInventoryStore().maxInventorySize
        );
        applyEarthworkMaterials(draft, plan);
        if (current.phase !== 'refund') ledger.carry[current.playerId] = current.carryAfter;
        ledger.pending = null;
        return current.phase === 'refund'
          ? 'Terrain unchanged; reserved regolith returned.'
          : 'Earthwork saved and regolith settled.';
      });
      this.pendingId = null;
      try {
        await clearEarthworkTerrainMarker(current.id);
      } catch {
        /*Metadata only; settled journal prevents duplicate grants.*/
      }
      return this.result(
        current,
        current.phase !== 'refund',
        current.phase === 'refund'
          ? 'Terrain changed after review. Reserved material returned.'
          : 'Earthwork complete.'
      );
    } catch (error) {
      this.pendingId = current.id;
      return this.result(
        current,
        false,
        message(error) + ' Recovery is pending; no material was dropped.',
        true
      );
    }
  }
  async commit(quote: EarthworkQuote): Promise<EarthworkResult> {
    const reviewed = this.reviewed;
    if (this.busy || useProductionStore().pending || !reviewed || quote?.id !== reviewed.quote.id)
      return this.result(null, false, 'Review the current area before applying earthwork.');
    this.reviewed = null;
    this.busy = true;
    useProductionStore().pending++;
    let receipt: EarthworkReceipt | null = null;
    try {
      const actor = this.actor();
      if (actor.id !== reviewed.playerId) throw Error('Player changed after review.');
      return await withConstructionMutex(actor.id, () =>
        this.terrainManager().withBulkLocks(reviewed.terrain.ids, () =>
          useInventoryStore().withExclusiveEarthworkAccess(actor.id, async (commit) => {
            validateEarthworkTerrain(reviewed.terrain, this.actor().point);
            const q = reviewed.quote;
            receipt = {
              id: q.id,
              playerId: actor.id,
              phase: 'prepared',
              request: JSON.parse(JSON.stringify(q.request)),
              chunks: JSON.parse(JSON.stringify(reviewed.terrain.chunks)),
              needed: q.regolithNeeded,
              yielded: q.regolithYield,
              carryBefore: q.remainderBefore,
              carryAfter: q.remainderAfter,
              cutVolume: q.cutVolume,
              fillVolume: q.fillVolume,
            };
            await this.save(commit, (draft) => {
              const ledger = draft.earthworks;
              if (!ledger || ledger.pending) throw Error('An earthwork recovery is pending.');
              if ((ledger.carry[actor.id] ?? 0) !== q.remainderBefore)
                throw Error('Regolith carry changed. Review again.');
              validateEarthworkTerrain(reviewed.terrain, this.actor().point);
              planEarthworkMaterials(
                draft,
                q.regolithNeeded,
                q.regolithYield,
                this.sources(q.request),
                useInventoryStore().maxInventorySize
              );
              applyEarthworkMaterials(
                draft,
                planEarthworkMaterials(
                  draft,
                  q.regolithNeeded,
                  0,
                  this.sources(q.request),
                  useInventoryStore().maxInventorySize
                )
              );
              ledger.pending = restoreEarthworkLedger({
                version: 1,
                carry: ledger.carry,
                pending: receipt,
              }).pending;
              return 'Earthwork material reserved.';
            });
            this.pendingId = q.id;
            try {
              validateEarthworkTerrain(reviewed.terrain, this.actor().point);
            } catch {
              await this.save(commit, (draft) => {
                if (draft.earthworks?.pending?.id !== q.id)
                  throw Error('Earthwork receipt changed.');
                draft.earthworks.pending.phase = 'refund';
                return 'Returning material after a changed terrain quote.';
              });
              receipt = { ...receipt!, phase: 'refund' };
            }
            return this.finish(receipt!, commit, reviewed.terrain.ids);
          })
        )
      );
    } catch (error) {
      try {
        this.pendingId = (await useInventoryStore().readEarthworks()).pending?.id ?? null;
      } catch {
        if (receipt) this.pendingId = 'unresolved';
      }
      return this.result(receipt, false, message(error), !!this.pendingId);
    } finally {
      this.busy = false;
      useProductionStore().pending--;
    }
  }
  async recover(playerId?: string): Promise<EarthworkRecovery> {
    if (this.busy || useProductionStore().pending || !useProductionStore().ready)
      return { ok: false, message: 'A material operation is pending.', recovered: 0 };
    this.busy = true;
    useProductionStore().pending++;
    try {
      const id = playerId ?? useInventoryStore().currentPlayerId;
      if (!id) throw Error('Player inventory is not ready.');
      return await withConstructionMutex(id, () =>
        useInventoryStore().withExclusiveEarthworkAccess(id, async (commit) => {
          const ledger = await useInventoryStore().readEarthworks(),
            receipt = ledger.pending;
          this.pendingId = receipt?.id ?? null;
          if (!receipt) return { ok: true, message: 'No pending earthwork.', recovered: 0 };
          if (receipt.playerId !== id)
            throw Error(
              'Pending earthwork belongs to another player. Load that player to recover.'
            );
          const loadedIds = receipt.chunks
            .map((c) => c.id)
            .filter((id) => window.terrainManager?.loadedChunks.has(id));
          const result = await this.terrainManager().withBulkLocks(
            loadedIds,
            () => this.finish(receipt, commit, loadedIds),
            receipt.chunks.map((c) => c.id)
          );
          this.lastMessage = result.message;
          return {
            ok: !result.pending,
            message: result.message,
            recovered: result.pending ? 0 : 1,
          };
        })
      );
    } catch (error) {
      this.lastMessage = message(error);
      this.pendingId ??= 'unresolved';
      return { ok: false, message: this.lastMessage, recovered: 0 };
    } finally {
      this.busy = false;
      useProductionStore().pending--;
    }
  }
  recoveryStatus() {
    return { pending: !!this.pendingId, busy: this.busy, message: this.lastMessage };
  }
  diagnostics() {
    return {
      busy: this.busy,
      pendingId: this.pendingId,
      reviewedId: this.reviewed?.quote.id ?? null,
      epoch: this.epoch,
      message: this.lastMessage,
    };
  }
}
let service: EarthworkService | null = null;
export function getEarthworkService(): EarthworkService {
  return (service ??= shallowReactive(new EarthworkService()));
}
