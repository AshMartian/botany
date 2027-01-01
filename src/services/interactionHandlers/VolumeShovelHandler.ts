import { ExcavationRefused } from '@/models/terrain/ExcavationErrors';
import { PickingInfo, Vector3 } from '@babylonjs/core';
import type { InteractionHandler } from '../CrosshairService';
import type { ReportResourceChange, ResourceChange } from '../ActionFeedback';
import { showAuger, kickSoil } from '../ToolPreview';
import { excavationService } from '../ExcavationService';
import { ExcavationPending } from '../ExcavationJobs';
import WorldManager from '@/models/terrain/WorldManager';
import { activeOreFrame, engineToOre, orePointToEngine } from '@/models/terrain/OreCoordinates';
import { excavatedSectorGuard } from '@/models/terrain/ExcavationSupport';
import {
  volumeShovelPlan,
  nearbyShovelGrade,
  type VolumeShovelPlan,
} from '@/models/terrain/VolumeShovel';
import type { BackfillRequest } from '@/models/terrain/ExcavationFill';
import type { ShovelMode } from '@/models/terrain/ShovelBrush';
import { useInventoryStore, planInventoryAddition } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useExcavationToolStore } from '@/stores/excavationToolStore';
import { hasRequiredResources, planResourceConsumption } from '@/models/inventory/ResourceCost';
import { productionItem } from '@/models/machines/Production';
import {
  strike,
  toolReach,
  collectResource,
  collectionReach,
} from '@/models/common/character/ToolMotion';
import { splitGround } from '@/models/biology/Biosphere';
import { cutRoots } from '@/models/biology/RootNetwork';
import { excavationExperience } from '@/models/ExperienceRewards';
import { gainExperience } from '../Experience';
import regolithCollector from '../RegolithCollector';

interface Candidate {
  key: string;
  plan: VolumeShovelPlan;
  request: BackfillRequest;
  quote?: { addedVolume: number; regolith: number };
  error?: string;
  preparing?: boolean;
  since: number;
  retryAt?: number;
}

/** Heightfield editing retains its immutable-sector guard. This higher-priority
 * provider uses the same worker/transaction as the auger when a stroke touches
 * a saved cavity, including the intact native shoulder of a sector boundary. */
export class VolumeShovelHandler implements InteractionHandler {
  get icon() {
    return useInventoryStore().loadout.hand ? ('terrain' as const) : ('collect' as const);
  }
  priority = 24;
  private pending = false;
  private get grade() {
    return regolithCollector.strokeGrade;
  }
  private candidate?: Candidate;
  private quotedAt = 0;
  private quotePending = false;
  private lastStroke = 0;
  private guardState?: unknown;
  private guardFrame?: string;
  private guard = (_x: number, _z: number, _margin = 0) => false;
  endStroke() {
    regolithCollector.endStroke();
  }
  private get mode(): ShovelMode {
    return useInventoryStore().loadout.hand?.id === 'shovel'
      ? useInventoryStore().shovelMode
      : 'Dig';
  }
  canInteract(hit: PickingInfo | null) {
    const held = useInventoryStore().loadout.hand?.id;
    if (
      (held !== undefined && held !== 'shovel' && held !== 'pickaxe') ||
      (held === 'pickaxe' && useExcavationToolStore().oreOnly) ||
      !usePlayerStore().currentPlayerId ||
      !hit?.pickedPoint ||
      !hit.pickedMesh ||
      hit.pickedMesh.isDisposed()
    )
      return false;
    return (
      !!hit.pickedMesh.metadata?.volumetricTerrain ||
      (!!hit.pickedMesh.metadata?.isTerrainChunk &&
        (this.pending || this.volumeTarget(hit) || regolithCollector.canInteract(hit)))
    );
  }
  private volumeTarget(hit: PickingInfo) {
    if (hit.pickedMesh?.metadata?.volumetricTerrain) return true;
    if (!hit.pickedMesh?.metadata?.isTerrainChunk || !hit.pickedPoint) return false;
    const state = useProductionStore().data.excavation,
      frame = activeOreFrame();
    if (this.guardState !== state || this.guardFrame !== frame) {
      this.guard = excavatedSectorGuard(state, frame);
      this.guardState = state;
      this.guardFrame = frame;
    }
    const p = engineToOre(hit.pickedPoint);
    return this.guard(p.x, p.z, 2.5);
  }
  private reach(hit: PickingInfo) {
    const held = useInventoryStore().loadout.hand?.id;
    return held ? toolReach(hit, held === 'pickaxe') : collectionReach(hit, true);
  }
  private target(hit: PickingInfo): Candidate {
    const p = hit.pickedPoint!,
      mesh = hit.pickedMesh!,
      state = useProductionStore().data.excavation;
    const mode = this.mode,
      point = engineToOre(p),
      normal = hit.getNormal(true, true) ?? Vector3.Up();
    const key = [
      mesh.uniqueId,
      mesh.metadata?.terrainNormalRevision ?? 0,
      mode,
      Math.round(p.x * 10),
      Math.round(p.y * 10),
      Math.round(p.z * 10),
      this.grade,
      state?.removedVolume,
      state?.filledVolume,
      activeOreFrame(),
      JSON.stringify(WorldManager.getTerrainOrigin()),
    ].join(':');
    if (this.candidate?.key === key) return this.candidate;
    const positions = mode === 'Smooth' ? mesh.getVerticesData('position') : null;
    const average = positions ? nearbyShovelGrade(positions, mesh.position, p) : p.y;
    const plan = volumeShovelPlan(point, normal, mode, this.grade ?? point.y, average);
    const request: BackfillRequest = {
      id: crypto.randomUUID(),
      center: plan.center,
      radius: plan.radius,
      verticalScale: plan.kind === 'fill' ? plan.verticalScale : 1,
      ceilingY: plan.kind === 'fill' ? plan.ceilingY : undefined,
    };
    return (this.candidate = { key, plan, request, since: performance.now() });
  }
  private quote(candidate: Candidate, hit: PickingInfo) {
    if (
      candidate.error &&
      candidate.retryAt !== undefined &&
      performance.now() >= candidate.retryAt
    ) {
      candidate.error = undefined;
      candidate.retryAt = undefined;
    }
    if (
      candidate.plan.kind !== 'fill' ||
      candidate.quote ||
      candidate.error ||
      candidate.preparing ||
      this.quotePending ||
      performance.now() - candidate.since < 120 ||
      performance.now() - this.quotedAt < 100
    )
      return;
    const service = excavationService(hit.pickedMesh!.getScene());
    if (!service) {
      candidate.error = 'Ground loading';
      candidate.retryAt = performance.now() + 750;
      return;
    }
    candidate.preparing = true;
    this.quotePending = true;
    this.quotedAt = performance.now();
    void service
      .prepareBackfill(useProductionStore().data, candidate.request)
      .then(
        (result) => {
          candidate.quote = result;
        },
        (error) => {
          if (error instanceof ExcavationPending) this.quotedAt = performance.now() + 200;
          else {
            candidate.error = error instanceof Error ? error.message : 'Ground preparation failed';
            candidate.retryAt =
              error instanceof ExcavationRefused ? undefined : performance.now() + 1000;
          }
        }
      )
      .finally(() => {
        candidate.preparing = false;
        this.quotePending = false;
      });
  }
  getActions(hit: PickingInfo | null) {
    if (hit && !this.volumeTarget(hit)) {
      const actions = regolithCollector.getActions(hit);
      return !this.pending
        ? actions
        : actions.map((a) => ({
            ...a,
            text: 'Preparing ground',
            disabled: true,
            cooldown: { readyAt: 0, durationMs: 0, pending: true },
          }));
    }
    const inv = useInventoryStore(),
      mode = this.mode;
    let issue = '',
      candidate: Candidate | undefined;
    try {
      if (!hit || !this.canInteract(hit)) issue = 'Aim at the ground';
      else {
        candidate = this.target(hit);
        issue = this.reach(hit);
        if (
          !issue &&
          candidate.plan.kind === 'cut' &&
          !inv.hasSpaceForItem(productionItem('regolith', 1))
        )
          issue = 'Inventory full';
        if (!issue && !this.pending) this.quote(candidate, hit);
        issue ||= candidate.error ?? '';
        if (!issue && candidate.plan.kind === 'fill' && candidate.quote?.addedVolume === 0)
          issue = 'No supported space';
        if (
          !issue &&
          candidate.quote &&
          !hasRequiredResources(inv.items, { Regolith: candidate.quote.regolith })
        )
          issue = `Need ${candidate.quote.regolith} regolith`;
      }
    } catch (error) {
      issue = error instanceof Error ? error.message : 'Aim at loaded ground';
    }
    const waiting =
      this.pending ||
      !useProductionStore().ready ||
      (!!candidate &&
        candidate.plan.kind === 'fill' &&
        !candidate.quote &&
        !candidate.error &&
        !issue) ||
      Date.now() - this.lastStroke < 675;
    if (candidate && hit)
      showAuger(hit, candidate.plan.radius, !!issue || waiting, {
        center: orePointToEngine(candidate.plan.center),
        verticalScale:
          candidate.plan.kind === 'fill'
            ? candidate.plan.verticalScale
            : candidate.plan.axis
              ? Math.abs(candidate.plan.axis.y) / candidate.plan.radius
              : 1,
      });
    const cost = candidate?.quote?.regolith ?? 0;
    return [
      {
        text: issue || (waiting ? 'Preparing ground' : mode),
        displayText: issue || mode,
        key: 'F',
        icon: this.icon,
        resourceIntent: mode,
        resourceItemId: cost ? 'regolith' : undefined,
        resourceDelta: cost ? -cost : undefined,
        detail:
          issue === 'No supported space'
            ? 'Aim at the pit floor or another hollow.'
            : !issue && candidate?.quote
              ? `${candidate.quote.addedVolume.toFixed(2)} m³ backfill${cost ? '' : ' · loose soil'}`
              : !issue && candidate?.plan.kind === 'cut'
                ? `${(useProductionStore().data.excavation?.manualRemainder ?? 0).toFixed(2)} / 4 m³ loose regolith`
                : undefined,
        disabled: !!issue || waiting,
        cooldown: waiting ? { readyAt: 0, durationMs: 0, pending: true } : undefined,
      },
    ];
  }
  async onInteract(hit: PickingInfo | null, _key?: string, report?: ReportResourceChange) {
    if (
      this.pending ||
      !hit ||
      !this.canInteract(hit) ||
      this.reach(hit) ||
      Date.now() - this.lastStroke < 675
    )
      return;
    if (!this.volumeTarget(hit)) {
      this.pending = true;
      try {
        await regolithCollector.onInteract(hit, _key, report);
      } finally {
        this.pending = false;
      }
      return;
    }
    const inv = useInventoryStore(),
      production = useProductionStore(),
      mesh = hit.pickedMesh!;
    const service = excavationService(mesh.getScene());
    if (!service || !production.ready) return;
    const mode = this.mode,
      held = inv.loadout.hand?.id,
      stack = inv.loadout.hand?.stackId,
      player = usePlayerStore().currentPlayerId,
      chart = activeOreFrame(),
      origin = JSON.stringify(WorldManager.getTerrainOrigin());
    let candidate: Candidate;
    try {
      candidate = this.target(hit);
    } catch (error) {
      useExcavationToolStore().status =
        error instanceof Error ? error.message : 'Aim at loaded ground.';
      return;
    }
    const { plan } = candidate;
    if (
      plan.kind === 'fill' &&
      (!candidate.quote ||
        candidate.error ||
        !hasRequiredResources(inv.items, { Regolith: candidate.quote.regolith }))
    )
      return;
    const selected = () =>
      this.canInteract(hit) &&
      !mesh.isDisposed() &&
      !mesh.getScene().isDisposed &&
      excavationService(mesh.getScene()) === service &&
      chart === activeOreFrame() &&
      origin === JSON.stringify(WorldManager.getTerrainOrigin()) &&
      player === usePlayerStore().currentPlayerId &&
      held === inv.loadout.hand?.id &&
      stack === inv.loadout.hand?.stackId &&
      mode === this.mode;
    if (mode === 'Flatten') regolithCollector.holdGrade(engineToOre(hit.pickedPoint!).y);
    this.pending = true;
    const startedAt = Date.now();
    let changes: ResourceChange[] = [],
      earned = 0;
    try {
      const prepared =
        plan.kind === 'fill'
          ? service.prepareBackfill(production.data, candidate.request)
          : service.prepareCut(production.data, plan.center, plan.radius, candidate.request.id, {
              axis: plan.axis,
              column: plan.column,
              contact: mesh.metadata?.patchKey,
            });
      // Both operations are asynchronous, and durable edits still wait for the
      // actually rendered tool/palm contact. A cancelled stroke discards its quote.
      const [contact] = await Promise.all([
        held ? strike(hit, held === 'pickaxe' ? 'Pick' : mode) : collectResource(hit, true),
        prepared,
      ]);
      if (!contact || !selected() || this.reach(hit)) return;
      const success = await production.transact((draft) => {
        if (!selected() || this.reach(hit))
          throw new Error('Terrain view or tool changed · ground retained.');
        const inHand = draft.items.find(
          (i) => i.position.type === 'hotbar' && i.position.index === inv.activeHotbarSlot
        );
        if (held ? !stack || inHand?.stackId !== stack || inHand.id !== held : !!inHand)
          throw new Error('Selected tool changed · ground retained.');
        if (plan.kind === 'fill') {
          const result = service.backfill(draft.production, candidate.request);
          if (result.addedVolume <= 1e-6) throw new Error('Already filled · no regolith spent.');
          if (result.regolith > candidate.quote!.regolith)
            throw new Error('Ground changed · check the new soil cost.');
          const next = planResourceConsumption(draft.items, { Regolith: result.regolith });
          if (!next) throw new Error(`Need ${result.regolith} regolith · ground retained.`);
          draft.items = next;
          draft.production.excavation = result.state;
          if (result.regolith) changes = [{ itemId: 'regolith', delta: -result.regolith }];
          return `${result.addedVolume.toFixed(2)} m³ filled · ${result.regolith} regolith spent · unused soil saved.`;
        }
        const result = service.cut(
          draft.production,
          plan.center,
          plan.radius,
          true,
          candidate.request.id,
          plan.axis,
          undefined,
          false,
          plan.column,
          mesh.metadata?.patchKey
        );
        if (result.removedVolume <= 1e-6) throw new Error('No removable ground here.');
        const grants = {
          ...splitGround(
            draft.production.biology,
            WorldManager.toGlobal(hit.pickedPoint!),
            result.regolith
          ),
          ...result.oreItems,
        };
        for (const [id, n] of Object.entries(grants)) {
          if (!(n > 0)) continue;
          const addition = planInventoryAddition(
            draft.items,
            productionItem(id, n),
            inv.maxInventorySize
          );
          if (addition.added !== n) throw new Error('Inventory full · ground retained.');
          draft.items = addition.items;
        }
        draft.production.excavation = result.state;
        draft.production.ore = result.ore;
        cutRoots(draft.production.biology, result.rootVolumes);
        changes = Object.entries(grants)
          .filter(([, n]) => n > 0)
          .map(([itemId, delta]) => ({ itemId, delta }));
        earned = excavationExperience(grants);
        return `${result.removedVolume.toFixed(2)} m³ removed · fractional material saved.`;
      });
      useExcavationToolStore().status = production.message;
      if (success) {
        this.lastStroke = startedAt;
        this.candidate = undefined;
        if (changes.length) report?.(changes);
        kickSoil(hit);
        if (earned > 0) await gainExperience({ source: 'terrain.excavation', amount: earned });
      } else {
        candidate.error = production.message;
        candidate.retryAt = performance.now() + 1000;
      }
    } catch (error) {
      useExcavationToolStore().status =
        error instanceof Error ? error.message : 'Ground change failed · terrain retained.';
      candidate.error = useExcavationToolStore().status;
      candidate.retryAt = error instanceof ExcavationRefused ? undefined : performance.now() + 1000;
    } finally {
      this.pending = false;
    }
  }
}
