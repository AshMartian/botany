import { v4 as generateUUID } from 'uuid';
import { defineStore } from 'pinia';
import { useBuildingStore } from './buildingStore';
import { useProductionStore } from './productionStore';
import { useInventoryStore } from './inventoryStore';
import { useMaterialStore } from './materialStore';
import { consumeItems, stageMaterials } from '@/models/machines/MaterialAccess';
import { productionItemIds } from '@/models/machines/Production';
import { quoteLine, validLine, type LineDraft, type SiteLine } from '@/models/building/SitePlan';

export const useSitePlanStore = defineStore('sitePlan', {
  state: () => ({
    focusId: '',
    incoming: null as { draft: LineDraft; editId: string } | null,
    message: '',
    pending: false,
    belt: null as { item: string; inbound: boolean } | null,
  }),
  getters: { lines: (): SiteLine[] => useProductionStore().data.lines ?? [] },
  actions: {
    open(
      id = '',
      belt: { item: string; inbound: boolean } | null = null,
      incoming: { draft: LineDraft; editId: string } | null = null
    ) {
      this.incoming = incoming;
      this.belt = belt;
      this.focusId = id;
      this.message = '';
      const buildings = useBuildingStore();
      buildings.activeTab = 'plan';
      buildings.enterBuildMode();
    },
    async commitLine(input: LineDraft, editId = '') {
      // Freeze the quote before the inventory lock. Never put Vue proxies in IndexedDB.
      const draft: LineDraft = {
        kind: input.kind,
        from: input.from,
        to: input.to,
        bends: input.bends.map(({ x, z }) => ({ x, z })),
        item: input.item,
        reserve: input.reserve,
        fast: input.fast,
      };
      const production = useProductionStore(),
        materials = useMaterialStore();
      if (this.pending || !production.ready) return false;
      this.pending = true;
      try {
        const ok = await production.transact((state) => {
          const sites = useBuildingStore().placedBuildings;
          const lines = (state.production.lines ??= []);
          const quote = quoteLine(draft, sites, lines, editId);
          if (quote.issue) throw new Error(quote.issue);
          if (
            [draft.from, draft.to].some(
              (id) => state.production.recovery?.['building:' + id]?.phase === 'reserved'
            )
          )
            throw new Error('This building is being dismantled.');
          const index = lines.findIndex((l) => l.id === editId);
          const line: SiteLine = {
            ...draft,
            id: editId || generateUUID(),
            sections: quote.sections,
            paused: lines[index]?.paused ?? false,
            progress: 0,
          };
          if (!validLine(line, productionItemIds())) throw new Error('Check the line settings.');
          if (Object.keys(quote.cost).length) {
            stageMaterials(
              state,
              quote.cost,
              materials.sources(),
              useInventoryStore().maxInventorySize
            );
            state.items = consumeItems(state.items, quote.cost);
          }
          if (index < 0) lines.push(line);
          else lines[index] = line;
          return editId ? 'Line updated.' : 'Line connected.';
        });
        this.message = production.message;
        return ok;
      } finally {
        this.pending = false;
      }
    },
    async changeLine(id: string, remove = false) {
      const production = useProductionStore();
      if (this.pending || !production.ready) return false;
      this.pending = true;
      try {
        const ok = await production.transact(({ production }) => {
          const lines = production.lines ?? [];
          const index = lines.findIndex((l) => l.id === id);
          if (index < 0) throw new Error('This line no longer exists.');
          if (remove) {
            lines.splice(index, 1);
            return 'Line removed.';
          }
          const line = lines[index];
          line.paused = !line.paused;
          delete line.status;
          return line.paused ? 'Line paused.' : 'Line resumed.';
        });
        this.message = production.message;
        return ok;
      } finally {
        this.pending = false;
      }
    },
  },
});
