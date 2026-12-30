import { defineStore } from 'pinia';
import { tapNavigation } from '@/services/TapNavigation';
import { useAppStore } from './appStore';
import { Vector3 } from '@babylonjs/core';
import { useInventoryStore } from './inventoryStore';
import { useProductionStore } from './productionStore';
import { useColonyStore } from './colonyStore';
import { useBuildingStore } from './buildingStore';
import { usePlayerStore } from './playerStore';
import { useTerraUiStore } from './terraUiStore';
import { useNavigationStore } from './navigationStore';
import { isGameplayInputBlocked } from '@/models/playerSelf/ControllerJoystick';
import { activeOreFrame, engineToOre, oreGeographicAddress } from '@/models/terrain/OreCoordinates';
import WorldManager from '@/models/terrain/WorldManager';
import {
  recordFieldSurvey,
  surveyTerrainReady,
  nearbyWaterRadius,
} from '@/services/SurveyOperations';
import {
  newSurveyEquipment,
  ensureSurveyDevice,
  scannerFootprint,
  spendScannerCharge,
  launchSurveyScout,
  recallSurveyScout,
  scoutConcurrency,
  SCANNER_MODES,
  scoutLaunchCost,
  type ScannerMode,
  type SurveyFootprint,
  type SurveyPoint,
} from '@/models/terrain/SurveyEquipment';
function surveyPoint(p: Vector3): SurveyPoint {
  return { x: p.x, y: p.y, z: p.z };
}
export function surveyFoot() {
  return (
    globalThis.scene?.getMeshByName('playerFoot_' + usePlayerStore().selfPlayerId)?.position ?? null
  );
}
function selected(id: string, stack: string, items: ReturnType<typeof useInventoryStore>['items']) {
  const inv = useInventoryStore();
  return (
    inv.loadout.hand?.stackId === stack &&
    items.some(
      (i) =>
        i.stackId === stack &&
        i.id === id &&
        i.quantity === 1 &&
        i.position.type === 'hotbar' &&
        i.position.index === inv.activeHotbarSlot
    )
  );
}
export const useSurveyToolStore = defineStore('survey-tool', {
  state: () => ({
    mode: 'Nearby' as ScannerMode,
    progress: 0,
    busy: false,
    status: '',
    lastScanDiscovered: false,
    preview: null as SurveyFootprint | null,
    target: null as SurveyPoint | null,
  }),
  getters: {
    charge(): number {
      const item = useInventoryStore().loadout.hand;
      return item?.id === 'scanner'
        ? (useProductionStore().data.surveyEquipment?.devices[item.stackId]?.charge ?? 8)
        : 0;
    },
    scouts() {
      const state = useProductionStore().data.surveyEquipment;
      return useInventoryStore()
        .items.filter((i) => i.id === 'survey_scout' && i.quantity === 1)
        .map((i) => ({
          stackId: i.stackId,
          charge: state?.devices[i.stackId]?.charge ?? 100,
          status: state?.devices[i.stackId]?.status ?? 'Ready',
          mission: state?.devices[i.stackId]?.mission,
        }));
    },
    slots: () => scoutConcurrency(useColonyStore().data),
    waterRadius: () => nearbyWaterRadius(useColonyStore()),
  },
  actions: {
    cycle() {
      if (!this.busy) this.mode = this.mode === 'Nearby' ? 'Directional' : 'Nearby';
    },
    craftScanner() {
      useInventoryStore().isInventoryOpen = false;
      const buildings = useBuildingStore();
      buildings.activeTab = 'craft';
      buildings.searchQuery = 'Portable Scanner';
      buildings.enterBuildMode();
    },
    async equipScanner() {
      const inv = useInventoryStore(),
        item = inv.getItemById('scanner');
      if (item && inv.currentPlayerId) {
        if (await inv.equipItem(inv.currentPlayerId, item.stackId)) {
          useInventoryStore().isInventoryOpen = false;
          useTerraUiStore().captureVisibleState();
          const { useMachineStore } = await import('./machineStore');
          useMachineStore().closeMachine();
          this.status = 'Scanner equipped. R changes mode. Press F to survey.';
        }
      } else {
        this.status = 'Craft a Portable Scanner at a Replicator. Surface pickups need no scanner.';
        useTerraUiStore().openDiscoveries();
      }
    },
    async scan() {
      if (this.busy) return false;
      this.lastScanDiscovered = false;
      if (useAppStore().isMobile && globalThis.scene) tapNavigation(globalThis.scene).cancel();
      const inv = useInventoryStore(),
        production = useProductionStore(),
        item = inv.loadout.hand;
      const foot = surveyFoot();
      if (!foot || !item || item.id !== 'scanner' || !production.ready) {
        this.status = 'Equip a Portable Scanner on loaded terrain.';
        return false;
      }
      const mode = this.mode,
        fp = this.preview
          ? (JSON.parse(JSON.stringify(this.preview)) as SurveyFootprint)
          : scannerFootprint(
              mode,
              surveyPoint(engineToOre(foot)),
              { x: 0, z: 1 },
              activeOreFrame()
            );
      const state = production.data.surveyEquipment ?? newSurveyEquipment();
      try {
        spendScannerCharge(state, inv.items, item.stackId, mode);
        if (!surveyTerrainReady(fp)) throw Error('Survey area is still loading. No charge spent.');
      } catch (e) {
        this.status = (e as Error).message;
        return false;
      }
      this.busy = true;
      this.progress = 0;
      this.status =
        mode === 'Nearby' ? 'Sweeping nearby terrain…' : 'Acquiring directional signal…';
      const start = performance.now();
      try {
        while (performance.now() - start < SCANNER_MODES[mode].durationMs) {
          await new Promise((resolve) => setTimeout(resolve, 50));
          const current = surveyFoot();
          if (
            !current ||
            !selected('scanner', item.stackId, inv.items) ||
            isGameplayInputBlocked() ||
            fp.frame !== activeOreFrame() ||
            Vector3.Distance(
              engineToOre(current),
              Vector3.FromArray([fp.origin.x, fp.origin.y, fp.origin.z])
            ) > 1.5
          )
            throw Error(
              'Scan cancelled. Keep the scanner equipped and stay near the scan origin. No charge spent.'
            );
          this.progress = Math.min(1, (performance.now() - start) / SCANNER_MODES[mode].durationMs);
        }
        let discovered = false;
        const ok = await production.transact((draft) => {
          const current = surveyFoot();
          if (
            !current ||
            !selected('scanner', item.stackId, draft.items) ||
            fp.frame !== activeOreFrame() ||
            isGameplayInputBlocked() ||
            Vector3.Distance(
              engineToOre(current),
              new Vector3(fp.origin.x, fp.origin.y, fp.origin.z)
            ) > 1.5
          )
            throw Error('Scanner selection changed. No charge spent.');
          draft.production.surveyEquipment = spendScannerCharge(
            draft.production.surveyEquipment ?? newSurveyEquipment(),
            draft.items,
            item.stackId,
            mode
          );
          // Compare within this serialized transaction: a scout may have
          // discovered other sites while the scanner was warming up.
          const ore = new Set(Object.keys(draft.production.ore?.deposits ?? {}));
          const water = new Set(Object.keys(draft.production.surveyEquipment?.waterSignals ?? {}));
          const message = recordFieldSurvey(
            draft.production,
            fp,
            item.stackId,
            'scanner',
            useColonyStore()
          );
          discovered =
            Object.keys(draft.production.ore?.deposits ?? {}).some((id) => !ore.has(id)) ||
            Object.keys(draft.production.surveyEquipment?.waterSignals ?? {}).some(
              (id) => !water.has(id)
            );
          return message;
        });
        this.lastScanDiscovered = ok && discovered;
        this.status = production.message;
        this.progress = ok ? 1 : 0;
        return ok;
      } catch (e) {
        this.status = (e as Error).message;
        return false;
      } finally {
        this.busy = false;
      }
    },
    async launch() {
      if (this.busy) return false;
      if (useAppStore().isMobile && globalThis.scene) tapNavigation(globalThis.scene).cancel();
      const inv = useInventoryStore(),
        production = useProductionStore(),
        controller = inv.loadout.hand,
        foot = surveyFoot();
      const target = this.target ? { ...this.target } : null;
      if (!foot || controller?.id !== 'survey_controller' || !target) {
        this.status = 'Equip the Survey Controller and aim at surface terrain within 72 m.';
        return false;
      }
      this.busy = true;
      try {
        const ok = await production.transact((draft) => {
          if (!selected('survey_controller', controller.stackId, draft.items))
            throw Error('Equip the Survey Controller before launching.');
          const current = surveyFoot();
          if (!current) throw Error('Player position unavailable.');
          const p = engineToOre(current),
            origin = { x: p.x, y: p.y, z: p.z },
            cost = scoutLaunchCost(origin, target);
          const fp: SurveyFootprint = {
            kind: 'circle',
            origin: target,
            radius: 36,
            frame: activeOreFrame(),
          };
          if (!surveyTerrainReady(fp))
            throw Error('Scout survey area is still loading. No scout launched.');
          let state = draft.production.surveyEquipment ?? newSurveyEquipment();
          const ready = draft.items.find(
            (i) =>
              i.id === 'survey_scout' &&
              i.quantity === 1 &&
              (!state.devices[i.stackId] || state.devices[i.stackId].status === 'Ready') &&
              (state.devices[i.stackId]?.charge ?? 100) >= cost
          );
          if (!ready)
            throw Error(
              'No ready scout has enough battery for the survey and return. Recall or recharge a scout.'
            );
          state = launchSurveyScout(
            state,
            draft.items,
            ready.stackId,
            controller.stackId,
            origin,
            target,
            activeOreFrame(),
            useColonyStore().data
          );
          draft.production.surveyEquipment = state;
          return 'Scout launched · ' + cost + '% battery reserved, including its return trip.';
        });
        this.status = production.message;
        return ok;
      } finally {
        this.busy = false;
      }
    },
    async recall(stack: string) {
      const production = useProductionStore();
      const ok = await production.transact((draft) => {
        if (!draft.items.some((i) => i.stackId === stack && i.id === 'survey_scout'))
          throw Error('Scout ownership unavailable.');
        draft.production.surveyEquipment = recallSurveyScout(
          draft.production.surveyEquipment ?? newSurveyEquipment(),
          stack
        );
        return 'Scout returning to its launch point. Missions pause outside their original loaded region.';
      });
      this.status = production.message;
      return ok;
    },
    async recharge(stack?: string) {
      const production = useProductionStore(),
        inv = useInventoryStore();
      stack ??= inv.loadout.hand?.stackId;
      const id = stack;
      if (!id) return false;
      const ok = await production.transact((draft) => {
        const foot = surveyFoot();
        if (!foot) throw Error('Player position unavailable.');
        const sites = useBuildingStore().placedBuildings.filter((s) =>
          ['replicator_01', 'rover_pad_01'].includes(s.blueprintId)
        );
        const site = sites.find((s) => {
          const p = s.globalPosition ? WorldManager.toGlobal(foot) : foot;
          const q = s.globalPosition ?? s.position;
          return Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) <= 9;
        });
        if (!site)
          throw Error('Stand within 9 m of a powered Replicator or Service Depot to recharge.');
        const state = ensureSurveyDevice(
            draft.production.surveyEquipment ?? newSurveyEquipment(),
            draft.items,
            id
          ),
          device = state.devices[id];
        if (device.kind === 'controller' || device.mission || device.status === 'Recovery')
          throw Error('Return the scout before charging.');
        if (device.charge >= (device.kind === 'scanner' ? 8 : 100))
          throw Error('Battery is already full.');
        device.status = 'Charging';
        device.chargeStationId = site.id;
        draft.production.surveyEquipment = state;
        return 'Charging requested. Stay near the station. Charging shares its existing power with production.';
      });
      this.status = production.message;
      return ok;
    },
    markWater(id: string) {
      const signal = useProductionStore().data.surveyEquipment?.waterSignals[id];
      if (!signal || signal.frame !== activeOreFrame()) {
        this.status = 'Return to the survey region to mark this water signal.';
        return;
      }
      const p = oreGeographicAddress({ x: signal.x, y: 0, z: signal.z });
      useNavigationStore().setWaypoint({ x: p.x, z: p.z });
    },
  },
});
