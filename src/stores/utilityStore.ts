import { tankCapacity } from '@/models/building/StructureUpgrades';
import { defineStore } from 'pinia';
import { v4 as generateUUID } from 'uuid';
import { useColonyStore } from './colonyStore';
import { useProductionStore } from './productionStore';
import { useBuildingStore } from './buildingStore';
import { useInventoryStore, planInventoryAddition } from './inventoryStore';
import { consumeItems } from '@/models/machines/MaterialAccess';
import { productionItem } from '@/models/machines/Production';
import { waterAmount } from '@/models/machines/UtilityTransfers';
import { surveyIntakeCells, TANK } from '@/models/machines/Irrigation';
export const useUtilityStore = defineStore('utilities', {
  state: () => ({ busy: false, message: '' }),
  actions: {
    tank(id: string) {
      const s = useBuildingStore().placedBuildings.find(
        (s) => s.id === id && s.blueprintId === TANK
      );
      if (!s) throw new Error('Water tank unavailable.');
      return s;
    },
    async ready() {
      const p = useProductionStore();
      if (!p.ready && !(await p.load()))
        throw new Error(p.message || 'Saved transfers unavailable.');
    },
    applyCredits(): boolean {
      const c = useColonyStore(),
        p = useProductionStore();
      let applied = false;
      for (const credit of Object.values(p.data.waterCredits ?? {})) {
        if (credit.status !== 'pending' || c.data.waterReceipts[credit.id]) continue;
        if (
          !useBuildingStore().placedBuildings.some(
            (s) => s.id === credit.tankId && s.blueprintId === TANK
          )
        ) {
          this.message = 'Refill destination missing. Refund its pending bottles.';
          continue;
        }
        const stored = c.data.stored[credit.tankId] ?? 0;
        if (stored + credit.litres > tankCapacity(this.tank(credit.tankId)) + 1e-8) {
          this.message = 'Tank full. Drain water or refund the pending refill.';
          continue;
        }
        if (
          !c.savePatch({
            stored: { ...c.data.stored, [credit.tankId]: stored + credit.litres },
            waterReceipts: { ...c.data.waterReceipts, [credit.id]: true },
          })
        ) {
          this.message = c.message;
          return false;
        }
        applied = true;
      }
      return applied;
    },
    async deliverOutbox(id: string): Promise<boolean> {
      const c = useColonyStore(),
        out = c.data.waterOutbox[id];
      if (!out) return true;
      const p = useProductionStore();
      const success = await p.transact((draft) => {
        const claims = (draft.production.supplyClaims ??= {});
        if (claims['water-out:' + id]) return 'Bottled-water receipt recovered.';
        const plan = planInventoryAddition(
          draft.items,
          productionItem('water', out.litres),
          useInventoryStore().maxInventorySize
        );
        if (plan.added !== out.litres)
          throw new Error('Clear inventory space. Reserved water is held safely for retry.');
        draft.items = plan.items;
        claims['water-out:' + id] = true;
        return `Received ${out.litres} L bottled water.`;
      });
      this.message = p.message;
      if (!success) return false;
      const next = { ...c.data.waterOutbox };
      delete next[id];
      if (!c.savePatch({ waterOutbox: next, xp: c.data.xp + (out.xp ?? 0) })) {
        this.message = c.message;
        return false;
      }
      return true;
    },
    async reconcile(): Promise<void> {
      const c = useColonyStore(),
        p = useProductionStore();
      if (this.busy || c.busy || p.busy || !p.ready) return;
      this.busy = true;
      c.busy = true;
      try {
        this.applyCredits();
        for (const id of Object.keys(c.data.waterOutbox)) await this.deliverOutbox(id);
        const applied = Object.values(p.data.waterCredits ?? {}).filter(
          (x) => x.status === 'pending' && c.data.waterReceipts[x.id]
        );
        if (applied.length)
          await p.transact(({ production }) => {
            for (const credit of applied)
              if (production.waterCredits?.[credit.id])
                production.waterCredits[credit.id].status = 'applied';
            return '';
          }, true);
      } finally {
        c.busy = false;
        this.busy = false;
      }
    },
    async transfer(id: string, direction: 'fill' | 'bottle', litres: number, stackId?: string): Promise<boolean> {
      const c = useColonyStore();
      if (this.busy || c.busy) return false;
      this.busy = true;
      c.busy = true;
      try {
        waterAmount(litres);
        this.tank(id);
        await this.ready();
        const p = useProductionStore(),
          token = generateUUID();
        if (direction === 'fill') {
          const held = Object.values(p.data.waterCredits ?? {})
            .filter((x) => x.tankId === id && x.status === 'pending' && !c.data.waterReceipts[x.id])
            .reduce((n, x) => n + x.litres, 0);
          if ((c.data.stored[id] ?? 0) + held + litres > tankCapacity(this.tank(id)) + 1e-8)
            throw new Error('Not enough tank capacity. Pending refills reserve space.');
          const success = await p.transact((draft) => {
            if (stackId) {
              const stack = draft.items.find(i => i.stackId === stackId && i.id === 'water');
              if (!stack || stack.quantity < litres) throw Error('Choose enough bottles from one stack.');
              stack.quantity -= litres;
              draft.items = draft.items.filter(i => i.quantity > 0);
            } else draft.items = consumeItems(draft.items, { Water: litres });
            (draft.production.waterCredits ??= {})[token] = {
              id: token,
              tankId: id,
              litres,
              status: 'pending',
            };
            return 'Bottles reserved for tank refill.';
          });
          this.message = p.message;
          if (!success) return false;
          this.applyCredits();
          return !!c.data.waterReceipts[token];
        }
        if ((c.data.stored[id] ?? 0) + 1e-8 < litres)
          throw new Error('Not enough stored tank water.');
        if (
          !c.savePatch({
            stored: { ...c.data.stored, [id]: Math.max(0, c.data.stored[id] - litres) },
            waterOutbox: { ...c.data.waterOutbox, [token]: { tankId: id, litres } },
          })
        ) {
          this.message = c.message;
          return false;
        }
        return await this.deliverOutbox(token);
      } catch (error) {
        this.message = error instanceof Error ? error.message : String(error);
        return false;
      } finally {
        c.busy = false;
        this.busy = false;
      }
    },
    async extract(id: string): Promise<boolean> {
      const c = useColonyStore();
      if (this.busy || c.busy) return false;
      this.busy = true;
      c.busy = true;
      try {
        await this.ready();
        if (!c.initializeWaterFrame()) throw new Error(c.message);
        const site = useBuildingStore().placedBuildings.find(
          (s) => s.id === id && s.blueprintId === 'water_extractor_01'
        );
        if (!site) throw new Error('Extractor unavailable.');
        const cells = surveyIntakeCells(site, c.data.spent, c.waterContext());
        if (cells.reduce((sum, cell) => sum + cell.left, 0) < 1 - 1e-9)
          throw new Error('Insufficient ice for a 1 L canister.');
        const spent = { ...c.data.spent };
        let remaining = 1;
        for (const cell of cells) {
          const amount = Math.min(remaining, cell.left);
          if (amount <= 1e-9) continue;
          spent[cell.key] = (spent[cell.key] ?? 0) + amount;
          remaining -= amount;
          if (remaining <= 1e-9) break;
        }
        const token = generateUUID();
        if (
          !c.savePatch({
            spent,
            waterOutbox: { ...c.data.waterOutbox, [token]: { tankId: id, litres: 1, xp: 1 } },
          })
        )
          throw new Error(c.message);
        return await this.deliverOutbox(token);
      } catch (error) {
        this.message = error instanceof Error ? error.message : String(error);
        return false;
      } finally {
        c.busy = false;
        this.busy = false;
      }
    },
    async refund(id: string): Promise<boolean> {
      const c = useColonyStore();
      if (this.busy || c.busy) return false;
      this.busy = true;
      c.busy = true;
      try {
        await this.ready();
        const p = useProductionStore();
        const success = await p.transact((draft) => {
          const credit = draft.production.waterCredits?.[id];
          if (!credit || credit.status !== 'pending' || c.data.waterReceipts[id])
            throw new Error('This refill is already applied or refunded.');
          const plan = planInventoryAddition(
            draft.items,
            productionItem('water', credit.litres),
            useInventoryStore().maxInventorySize
          );
          if (plan.added !== credit.litres)
            throw new Error('Clear inventory space before refunding.');
          draft.items = plan.items;
          credit.status = 'refunded';
          return 'Pending refill returned as bottles.';
        });
        this.message = p.message;
        return success;
      } catch (error) {
        this.message = String(error);
        return false;
      } finally {
        c.busy = false;
        this.busy = false;
      }
    },
  },
});
