import { withSharedMutation, type RoomOwner } from '@/services/shared/SharedActions';
import type { ColonyData } from '@/models/ColonyState';
import { waterContext } from '@/services/ColonySession';
import { pendingWater } from '@/models/machines/UtilityTransfers';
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
// Only solo needs a recoverable, cross-store reservation. In a room
// capacity, extraction/debit, grant and XP must succeed as one draft.
async function bottle(
  room: RoomOwner,
  litres: number,
  xp: number,
  debit: (data: ColonyData) => boolean
) {
  return useProductionStore().transact(
    (draft) => {
      const plan = planInventoryAddition(
        draft.items,
        productionItem('water', litres),
        useInventoryStore().maxInventorySize
      );
      if (plan.added !== litres) throw Error('Clear inventory space and retry.');
      if (!debit(draft.colony.data)) throw Error('Insufficient water.');
      draft.items = plan.items;
      draft.colony.stage({ xp: draft.colony.data.xp + xp });
      return `Received ${litres} L bottled water.`;
    },
    undefined,
    room
  );
}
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
    async ready(room?: RoomOwner) {
      const p = useProductionStore();
      if (!p.ready && !(await p.load(undefined, room)))
        throw new Error(p.message || 'Saved transfers unavailable.');
    },
    async applyCredits(room?: RoomOwner, token?: string): Promise<boolean> {
      const p = useProductionStore();
      if (!token && !pendingWater(p.data).length) return false;
      let applied = false;
      const ok = await p.transact(
        ({ production, colony }) => {
          const d = colony.data;
          for (const credit of pendingWater(production)) {
            if (credit.status !== 'pending') continue;
            if (!d.waterReceipts[credit.id]) {
              const site = useBuildingStore().placedBuildings.find(
                (s) => s.id === credit.tankId && s.blueprintId === TANK
              );
              if (!site) {
                this.message = 'Refill destination missing. Refund its pending bottles.';
                continue;
              }
              const stored = d.stored[credit.tankId] ?? 0;
              if (stored + credit.litres > tankCapacity(site) + 1e-8) {
                this.message = 'Tank full. Drain water or refund the pending refill.';
                continue;
              }
              d.stored[credit.tankId] = stored + credit.litres;
              d.waterReceipts[credit.id] = true;
              colony.stage();
            }
            credit.status = 'applied';
            if (!token || token === credit.id) applied = true;
          }
          return '';
        },
        true,
        room
      );
      if (!ok) this.message = 'Refill pending. Check storage and retry.';
      return ok && applied;
    },
    async deliverOutbox(id: string, room?: RoomOwner): Promise<boolean> {
      const p = useProductionStore();
      const success = await p.transact(
        (draft) => {
          const d = draft.colony.data;
          const out = d.waterOutbox[id];
          if (!out) return 'Bottled-water receipt recovered.';
          delete d.waterOutbox[id];
          draft.colony.stage({ xp: d.xp + (out.xp ?? 0) });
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
        },
        undefined,
        room
      );
      this.message = p.message;
      return success;
    },
    async reconcile(room?: RoomOwner): Promise<void> {
      const c = useColonyStore(),
        p = useProductionStore();
      if (this.busy || c.busy || p.busy || !p.ready) return;
      this.busy = true;
      c.busy = true;
      try {
        await this.applyCredits(room);
        for (const id of Object.keys(c.data.waterOutbox)) await this.deliverOutbox(id, room);
      } finally {
        c.busy = false;
        this.busy = false;
      }
    },
    async transfer(
      id: string,
      direction: 'fill' | 'bottle',
      litres: number,
      stackId?: string,
      parent?: RoomOwner
    ): Promise<boolean> {
      return withSharedMutation(async (room) => {
        const c = useColonyStore();
        if (this.busy || c.busy) return false;
        this.busy = true;
        c.busy = true;
        try {
          waterAmount(litres);
          this.tank(id);
          await this.ready(room);
          const p = useProductionStore(),
            token = generateUUID();
          if (direction === 'fill') {
            const success = await p.transact(
              (draft) => {
                const c = draft.colony;
                const held = pendingWater(draft.production)
                  .filter(
                    (x) => x.tankId === id && x.status === 'pending' && !c.data.waterReceipts[x.id]
                  )
                  .reduce((n, x) => n + x.litres, 0);
                if ((c.data.stored[id] ?? 0) + held + litres > tankCapacity(this.tank(id)) + 1e-8)
                  throw new Error('Not enough tank capacity. Pending refills reserve space.');
                if (stackId) {
                  const stack = draft.items.find((i) => i.stackId === stackId && i.id === 'water');
                  if (!stack || stack.quantity < litres)
                    throw Error('Choose enough bottles from one stack.');
                  stack.quantity -= litres;
                  draft.items = draft.items.filter((i) => i.quantity > 0);
                } else draft.items = consumeItems(draft.items, { Water: litres });
                (draft.production.waterCredits ??= {})[token] = {
                  id: token,
                  tankId: id,
                  litres,
                  status: 'pending',
                };
                return 'Bottles reserved for tank refill.';
              },
              undefined,
              room
            );
            this.message = p.message;
            if (!success) return false;
            return await this.applyCredits(room, token);
          }
          const debit = (d: ColonyData) => {
            if ((d.stored[id] ?? 0) + 1e-8 < litres) {
              this.message = 'Not enough stored tank water.';
              return false;
            }
            d.stored[id] = Math.max(0, d.stored[id] - litres);
            return true;
          };
          if (room) {
            const ok = await bottle(room, litres, 0, debit);
            this.message = useProductionStore().message;
            return ok;
          }
          const reserved = await c.edit((d) => {
            if (!debit(d)) return false;
            d.waterOutbox[token] = { tankId: id, litres };
          });
          if (!reserved) {
            this.message = c.message || this.message;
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
      }, parent);
    },
    async extract(id: string, parent?: RoomOwner): Promise<boolean> {
      return withSharedMutation(async (room) => {
        const c = useColonyStore();
        if (this.busy || c.busy) return false;
        this.busy = true;
        c.busy = true;
        try {
          await this.ready(room);
          if (!(await c.initializeWaterFrame(room))) throw new Error(c.message);
          const site = useBuildingStore().placedBuildings.find(
            (s) => s.id === id && s.blueprintId === 'water_extractor_01'
          );
          if (!site) throw new Error('Extractor unavailable.');
          const token = generateUUID();
          const debit = (d: ColonyData) => {
            const cells = surveyIntakeCells(site, d.spent, waterContext(d));
            if (cells.reduce((sum, cell) => sum + cell.left, 0) < 1 - 1e-9) {
              this.message = 'Insufficient ice for a 1 L canister.';
              return false;
            }
            let remaining = 1;
            for (const cell of cells) {
              const amount = Math.min(remaining, cell.left);
              if (amount <= 1e-9) continue;
              d.spent[cell.key] = (d.spent[cell.key] ?? 0) + amount;
              remaining -= amount;
              if (remaining <= 1e-9) break;
            }
            return true;
          };
          if (room) {
            const ok = await bottle(room, 1, 1, debit);
            this.message = useProductionStore().message;
            return ok;
          }
          const reserved = await c.edit((d) => {
            if (!debit(d)) return false;
            d.waterOutbox[token] = { tankId: id, litres: 1, xp: 1 };
          });
          if (!reserved) {
            this.message = c.message || this.message;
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
      }, parent);
    },
    async refund(id: string, parent?: RoomOwner): Promise<boolean> {
      return withSharedMutation(async (room) => {
        const c = useColonyStore();
        if (this.busy || c.busy) return false;
        this.busy = true;
        c.busy = true;
        try {
          await this.ready(room);
          const p = useProductionStore();
          const success = await p.transact(
            (draft) => {
              const credit = draft.production.waterCredits?.[id];
              if (!credit || credit.status !== 'pending' || draft.colony.data.waterReceipts[id])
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
            },
            undefined,
            room
          );
          this.message = p.message;
          return success;
        } catch (error) {
          this.message = String(error);
          return false;
        } finally {
          c.busy = false;
          this.busy = false;
        }
      }, parent);
    },
  },
});
