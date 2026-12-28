import { defineStore } from 'pinia';
import { useMachineStore } from './machineStore';
import { useProductionStore } from './productionStore';
import { useBuildingStore } from './buildingStore';
import { useColonyStore } from './colonyStore';
import { useInventoryStore, planInventoryAddition, type ProductionDraft } from './inventoryStore';
import { consumeItems } from '@/models/machines/MaterialAccess';
import { productionItem, unitFor, type ProductionState } from '@/models/machines/Production';
import { setManualFreight } from '@/models/machines/FreightOrders';
import { boreRangeError, recallBoreTruck, releaseBoreTruck } from '@/models/machines/BoreFreight';
import { BORER_LEVEL, BORER_KIT, borerParts } from '@/models/machines/BorerCrafting';
import {
  BORE_TRAINING,
  BORE_RANGE,
  BORE_RADIUS,
  advanceBorer,
  aimForStroke,
  veinAim,
  newBorer,
  forward,
  type BorerState,
} from '@/models/machines/Borer';
import { excavationSitePoint } from '@/services/ExcavationRoots';
import { boreSurface, physicalBore } from '@/services/BorerCut';
import { excavationService, type ExcavationService } from '@/services/ExcavationService';
import type { OreDeposit } from '@/models/terrain/UndergroundOre';
import { brushHitsColumn } from '@/models/terrain/ExcavationSupport';

function rigOf(s: ProductionState, id: string) {
  const rig = s.units[id]?.borer;
  if (!rig) throw Error('Install a Tunnel Borer Kit first.');
  return rig;
}
function checkTarget(s: ProductionState, rig: BorerState, targetId?: string) {
  const d = targetId ? s.ore?.deposits[targetId] : undefined;
  if (!d || (d.frame ?? 'raster') !== 'raster')
    throw Error('Choose a vein from your Portable Scanner survey.');
  if (d.spent >= d.capacity) throw Error('Vein exhausted · select another target.');
  if (veinAim(rig.trail[0], d).distance > BORE_RANGE) throw Error('Vein beyond the 96 m cable.');
  return d;
}
function recoverItems(draft: ProductionDraft, stock: Record<string, number>) {
  for (const [item, q] of Object.entries(stock)) {
    if (!q) continue;
    const result = planInventoryAddition(
      draft.items,
      productionItem(item, q),
      useInventoryStore().maxInventorySize
    );
    if (result.added !== q) throw Error('Make space in your pack first.');
    draft.items = result.items;
  }
}
export const useBorerStore = defineStore('borer', {
  state: () => ({
    activeId: '',
    yaw: 0,
    angle: 0,
    throttle: 0 as -1 | 0 | 1,
    pulse: 0 as -1 | 0 | 1,
    message: '',
    saving: false,
  }),
  getters: {
    rig: (s): BorerState | undefined => useProductionStore().data.units[s.activeId]?.borer,
    target(): OreDeposit | undefined {
      return this.rig?.targetId
        ? useProductionStore().data.ore?.deposits[this.rig.targetId]
        : undefined;
    },
    heading(): number {
      return this.rig?.auto ? this.rig.heading : this.yaw;
    },
    pitch(): number {
      return this.rig?.auto ? this.rig.pitch : this.angle;
    },
  },
  actions: {
    async edit(operation: (draft: ProductionDraft) => string) {
      if (this.saving) return false;
      const prod = useProductionStore();
      this.saving = true;
      this.message = '';
      try {
        const ok = await prod.transact(operation);
        this.message = prod.message;
        return ok;
      } finally {
        this.saving = false;
      }
    },
    install(id: string, heading: number, targetId?: string) {
      return this.edit((draft) => {
        const site = useProductionStore().site(id);
        if (site.blueprintId !== 'excavator_01' || !Number.isFinite(heading))
          throw Error('Select a Terr-C launch dock and heading.');
        if (useColonyStore().level < BORER_LEVEL)
          throw Error('Requires colony level ' + BORER_LEVEL + '.');
        const unit = unitFor(draft.production, id);
        if (unit.borer) throw Error('Already installed.');
        const machines = useMachineStore();
        if (!machines.isMachineEnabled(id) || machines.powerGridStats.efficiency <= 0)
          throw Error('Power the Terr-C dock first.');
        const center = excavationSitePoint(site),
          dir = forward(heading, 0);
        const start = { x: center.x + dir.x * 6, y: center.y, z: center.z + dir.z * 6 };
        start.y = boreSurface(start);
        const ex = excavationService(window.scene);
        if (!ex) throw Error('Load the site first.');
        const approach = { id: 'portal', center: start, radius: BORE_RADIUS };
        if (ex.supports(undefined, start).some((c) => brushHitsColumn(approach, c)))
          throw Error('Entrance blocked · rotate the heading.');
        for (const patch of Object.values(draft.production.excavation?.patches ?? {})) {
          if (
            (patch.frame ?? 'raster') === 'raster' &&
            patch.cuts.some((c) =>
              brushHitsColumn(c, {
                ...start,
                radius: 1.3,
                top: start.y + 1,
                bottom: start.y - 0.25,
              })
            )
          )
            throw Error('Open cut at entrance · rotate the heading.');
        }
        const rig = newBorer(start, heading, targetId || undefined);
        if (targetId) checkTarget(draft.production, rig, targetId);
        draft.items = consumeItems(draft.items, { [borerParts[BORER_KIT].name]: 1 });
        unit.borer = rig;
        unit.status = rig.status;
        return 'TBM-1 ready · surface work paused.';
      });
    },
    setTarget(id: string, target: string) {
      return this.edit(({ production: s }) => {
        const b = rigOf(s, id);
        if (target) checkTarget(s, b, target);
        b.targetId = target || undefined;
        b.auto = false;
        b.status = target ? 'Vein selected · ready to drive' : 'Manual steering';
        return b.status;
      });
    },
    escort(id: string, truckId: string, depotId: string) {
      return this.edit(({ production: s }) => {
        const b = rigOf(s, id),
          prod = useProductionStore();
        if (b.truckId) {
          const truck = s.units[b.truckId];
          if (truck?.sourceId === id) {
            if (!truckId && (truck.motion?.bore || truck.cargo?.borerId))
              return recallBoreTruck(truck);
            setManualFreight(truck);
            delete truck.boreRecall;
          }
          delete b.truckId;
        }
        if (!truckId) return 'Truck released.';
        if (
          prod.site(truckId).blueprintId !== 'hauler_01' ||
          prod.site(depotId).blueprintId !== 'storage_depot_01'
        )
          throw Error('Select Terr-D and a Storage Zone.');
        const range = boreRangeError(
          excavationSitePoint(prod.site(truckId)),
          b.trail[0],
          excavationSitePoint(prod.site(id)),
          excavationSitePoint(prod.site(depotId))
        );
        if (range) throw Error(range);
        const truck = unitFor(s, truckId);
        if (truck.service || truck.buildHaul || truck.autopilot || truck.sourceId)
          throw Error('Park this truck before assigning it to the tunnel.');
        const itemId = b.targetId ? s.ore?.deposits[b.targetId]?.itemId : undefined;
        setManualFreight(truck, {
          sourceId: id,
          destinationId: depotId,
          itemId: itemId ?? 'iron_ore',
        });
        releaseBoreTruck(s, truckId);
        b.truckId = truckId;
        return 'Terr-D will follow the cutter and return ore to storage.';
      });
    },
    reclaim(id: string, pack: boolean) {
      return this.edit((draft) => {
        const b = rigOf(draft.production, id);
        if (b.trail.length > 1 || b.auto) throw Error('Reverse to the entrance first.');
        if (pack && (b.truckId || b.pending.length))
          throw Error('Empty the hold and release Terr-D first.');
        recoverItems(draft, b.stock);
        b.stock = {};
        if (!pack) return 'Ore collected at entrance.';
        recoverItems(draft, { [BORER_KIT]: 1 });
        const dock = draft.production.units[id];
        delete dock.borer;
        dock.status = 'Surface work resumed';
        return 'Kit recovered · Terr-C resumed its saved order.';
      });
    },
    enter(id: string) {
      const rig = useProductionStore().data.units[id]?.borer;
      if (!rig) return;
      try {
        boreSurface(rig.trail[rig.trail.length - 1]);
      } catch {
        this.message = 'Travel closer to the drill to take control.';
        return;
      }
      useMachineStore().closeMachine();
      const builds = useBuildingStore();
      if (builds.isBuildModeActive) builds.exitBuildMode();
      this.yaw = rig.heading;
      this.angle = rig.pitch;
      this.message = '';
      this.throttle = this.pulse = 0;
      this.activeId = id;
    },
    exit() {
      this.activeId = '';
      this.throttle = this.pulse = 0;
      this.message = '';
    },
    steer(dh: number, dp: number) {
      if (!Number.isFinite(dh) || !Number.isFinite(dp)) return;
      if (this.rig?.auto) {
        this.message = 'Press Space for manual control';
        return;
      }
      if (!this.rig) return;
      const aim = aimForStroke(this.rig, { heading: this.yaw + dh, pitch: this.angle + dp });
      this.yaw = aim.heading;
      this.angle = aim.pitch;
      this.message = '';
    },
    drive(direction: -1 | 0 | 1) {
      if (direction && this.rig?.auto) {
        this.message = 'Press Space for manual control';
        return;
      }
      if (direction) {
        this.pulse = direction;
        this.message = '';
      }
      this.throttle = direction;
    },
    stop() {
      this.throttle = this.pulse = 0;
      if (this.rig?.auto) return this.toggleAuto();
      this.message = '';
    },
    toggleAuto(siteId?: string) {
      const id = siteId ?? this.activeId;
      this.throttle = this.pulse = 0;
      return this.edit(({ production: s }) => {
        const b = rigOf(s, id);
        if (!b.auto) {
          if (b.driven < BORE_TRAINING)
            throw Error(
              `Drive three manual cuts to unlock guidance · ${b.driven} / ${BORE_TRAINING}`
            );
          checkTarget(s, b, b.targetId);
        }
        b.auto = !b.auto;
        if (id === this.activeId) {
          this.yaw = b.heading;
          this.angle = b.pitch;
        }
        b.status = b.auto ? 'Guidance engaged' : 'Parked · manual control';
        return '';
      });
    },
    tick(ex: ExcavationService, id: string, state: ProductionState, b: BorerState, power: number) {
      const active = id === this.activeId;
      const cmd = active
        ? { heading: this.yaw, pitch: this.angle, throttle: this.throttle || this.pulse }
        : undefined;
      const guided = b.auto;
      const moved = advanceBorer(state, id, b, power, cmd, physicalBore(ex, state));
      if (active) {
        if (guided || cmd?.throttle === -1) {
          this.yaw = b.heading;
          this.angle = b.pitch;
        }
        if (b.status !== 'Charging cutter') this.pulse = 0;
      }
      return moved;
    },
  },
});
