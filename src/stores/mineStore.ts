import { defineStore } from 'pinia';
import { useProductionStore } from './productionStore';
import { useMaterialStore } from './materialStore';
import { useInventoryStore, planInventoryAddition } from './inventoryStore';
import { debitConstructionMaterials } from '@/models/machines/MaterialAccess';
import { productionItem, unitFor } from '@/models/machines/Production';
import { mineLiftSurvey, mineLiftRouteIssue } from '@/services/MineNavigation';
import { quarryPlanIssue } from '@/models/terrain/QuarryPlan';
import { mineAtDepth } from '@/models/terrain/MinePath';
export const useMineStore = defineStore('mine', {
  state: () => ({ pending: false, message: '', siteId: '', error: false, previewId: '' }),
  actions: {
    async edit(id: string, action: (draft: import('./inventoryStore').ProductionDraft) => string) {
      if (this.pending) return false;
      this.pending = true;
      this.message = '';
      this.siteId = id;
      this.error = false;
      try {
        const ok = await useProductionStore().transact(action);
        this.message = useProductionStore().message;
        this.error = !ok;
        return ok;
      } finally {
        this.pending = false;
      }
    },
    setRunning(id: string, enabled: boolean) {
      if (useProductionStore().data.units[id]?.mine?.enabled === enabled)
        return Promise.resolve(true);
      return this.edit(id, ({ production }) => {
        const unit = unitFor(production, id);
        if (!unit.mine || !unit.quarryPlan?.mine)
          throw Error('Choose a mine pattern in Dig boundary first.');
        if (unit.mine.enabled === enabled) return '';
        if (enabled && mineAtDepth(unit.quarryPlan, unit.mine))
          throw Error('Planned depth reached · extend the mine to continue.');
        if (enabled && unit.terrC && !unit.terrC.route)
          throw Error('Return Terr-C home to resume its planned route.');
        unit.mine.enabled = enabled;
        unit.status = enabled ? 'Mine resumed' : 'Mine paused';
        return unit.status;
      });
    },
    installLift(id: string, expectedSections?: number) {
      return this.edit(id, (draft) => {
        const unit = unitFor(draft.production, id),
          plan = unit.quarryPlan;
        if (!unit.mine || plan?.mine?.pattern !== 'spiral')
          throw Error('Start a spiral mine first.');
        if (unit.mine.lift) throw Error('This mine already has a lift.');
        const quote = mineLiftSurvey(plan),
          materials = useMaterialStore();
        if (quote.issue) throw Error(quote.issue);
        if (expectedSections !== undefined && quote.sections !== expectedSections)
          throw Error('Lift quote changed · review the parts before building.');
        unit.mine.lift = {
          sections: quote.sections,
          built: 0,
          assembly: 0,
          parcels: [],
          headRise: quote.headRise,
          feeder: quote.feeder,
        };
        const blocked = mineLiftRouteIssue(
          globalThis.scene,
          useProductionStore().site(id),
          draft.production
        );
        if (blocked) throw Error(blocked);
        debitConstructionMaterials(draft, quote.cost, materials.sources());
        return `Lift funded · ${quote.sections} sections reserved`;
      });
    },
    removeLift(id: string) {
      return this.edit(id, (draft) => {
        const unit = unitFor(draft.production, id),
          lift = unit.mine?.lift;
        if (!lift) throw Error('No lift installed.');
        if (unit.terrC || lift.parcels.length)
          throw Error('Return Terr-C home and empty the lift first.');
        for (const [item, n] of [
          ['iron', 2 * lift.sections],
          ['wire', lift.sections],
        ] as const) {
          if (!n) continue;
          const grant = planInventoryAddition(
            draft.items,
            productionItem(item, n),
            useInventoryStore().maxInventorySize
          );
          if (grant.added !== n) throw Error('Make pack space for unused lift parts.');
          draft.items = grant.items;
        }
        delete unit.mine!.lift;
        return 'Lift removed · unused section parts returned; installed parts consumed';
      });
    },
    extend(id: string, depth: number) {
      return this.edit(id, (draft) => {
        const u = unitFor(draft.production, id),
          plan = u.quarryPlan,
          mine = u.mine;
        if (!plan?.mine || !mine) throw Error('Start a mine plan first.');
        if (!Number.isSafeInteger(depth) || depth <= plan.mine.depth || depth > 120)
          throw Error('Choose a deeper stopping depth, up to 120 m.');
        const next = { ...plan, mine: { ...plan.mine, depth } },
          issue = quarryPlanIssue(next);
        if (issue) throw Error(issue);
        if (u.terrC && !u.terrC.route) throw Error('Return home to resume this mine route.');
        if (mine.lift) {
          const extra =
            Math.ceil((depth + (mine.lift.headRise ?? 0)) / 4) -
            Math.ceil((plan.mine.depth + (mine.lift.headRise ?? 0)) / 4);
          debitConstructionMaterials(
            draft,
            { Iron: extra * 2, Wire: extra },
            useMaterialStore().sources()
          );
          mine.lift.sections += extra;
        }
        plan.mine.depth = depth;
        mine.enabled = true;
        u.status = 'Mine extended · continuing the saved route';
        return u.status;
      });
    },
    async retire(id: string) {
      const saved = await this.edit(id, ({ production, colony }) => {
        const u = unitFor(production, id);
        if (!u.mine) throw Error('No mine plan to retire.');
        if (u.terrC || u.mine.lift)
          throw Error('Return home and remove the material lift before retiring the mine.');
        delete u.mine;
        if (u.quarryPlan) delete u.quarryPlan.mine;
        u.progress = 0;
        u.excavationWorkState = 'complete';
        colony.data.disabled[id] = true;
        colony.stage();
        return 'Mine retired · terrain, home and stock retained';
      });
      if (saved && this.previewId === id) this.previewId = '';
      return saved;
    },
  },
});
