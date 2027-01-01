import { type RoomOwner } from '@/services/shared/SharedActions';
import {
  assignedCargo,
  conveyorAvailability,
  liveConveyorContext,
  networkSpan,
  pruneJunctions,
  quoteConveyor,
  sameConveyor,
  surveySignature,
  type ConveyorDraft,
  type ConveyorParcel,
} from '@/models/machines/ConveyorNetwork';
import { returnStrandedCargo } from '@/models/machines/ConveyorRouting';
import { explicitConveyor } from '@/models/building/ConveyorGeometry';
import { newAutoBeltIssue } from '@/models/machines/BeltRoutePolicy';
import { allLines, planningSites } from '@/models/machines/Worksite';
import WorldManager from '@/models/terrain/WorldManager';
import { sameFork, validSplit, type Split } from '@/models/machines/BranchFlow';
import { gasPipe } from '@/models/machines/PipeMedia';
import {
  junctionQuote,
  overlappingPipes,
  pipeJunctionQuote,
} from '@/models/building/UtilityJunction';
import { v4 as generateUUID } from 'uuid';
import { defineStore } from 'pinia';
import { useBuildingStore } from './buildingStore';
import { useProductionStore, payConstruction } from './productionStore';
import { productionItemIds } from '@/models/machines/Production';
import {
  rebalance,
  quoteLine,
  validLine,
  type LineDraft,
  type SiteLine,
} from '@/models/building/SitePlan';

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
    quoteConveyor(draft: ConveyorDraft) {
      const state = useProductionStore().data;
      return quoteConveyor(
        state,
        useBuildingStore().placedBuildings,
        draft,
        liveConveyorContext(state, WorldManager.getSpatialOrigin())
      );
    },
    async commitConveyor(input: ConveyorDraft) {
      const production = useProductionStore();
      if (this.pending || !production.ready) return false;
      const draft: ConveyorDraft = JSON.parse(JSON.stringify(input));
      const preview = this.quoteConveyor(draft);
      if (preview.issue) {
        this.message = preview.issue;
        return false;
      }
      this.pending = true;
      try {
        const ok = await production.transact((transaction) => {
          const state = transaction.production;
          const quote = quoteConveyor(
            state,
            useBuildingStore().placedBuildings,
            draft,
            liveConveyorContext(state, WorldManager.getSpatialOrigin()),
            () => generateUUID()
          );
          if (quote.issue) throw Error(quote.issue);
          if (surveySignature(preview) !== surveySignature(quote))
            throw Error('Survey changed. Check the route again.');
          const next = {
            lines: quote.lines,
            conveyorJunctions: quote.junctions,
            conveyorParcels: quote.parcels,
          };
          if (Object.keys(quote.cost).length) payConstruction(transaction, quote.cost);
          Object.assign(state, next);
          if (quote.changed.length > 1) delete state.conveyorShares;
          return draft.expected ? 'Line updated.' : 'Line connected.';
        });
        this.message = production.message;
        return ok;
      } finally {
        this.pending = false;
      }
    },
    async commitLine(input: LineDraft, editId = '') {
      const expected = editId ? this.lines.find((l) => l.id === editId) : undefined;
      if (
        input.kind === 'belt' &&
        (explicitConveyor(input) ||
          (expected && explicitConveyor(expected)) ||
          networkSpan(useProductionStore().data, input))
      ) {
        if (editId && !expected) {
          this.message = 'Reopen this line before editing.';
          return false;
        }
        return this.commitConveyor({
          ...input,
          from: { site: input.from, port: input.fromPort },
          to: { site: input.to, port: input.toPort },
          expected,
        });
      }
      // Freeze the quote before the inventory lock. Never put Vue proxies in IndexedDB.
      const draft: LineDraft = {
        kind: input.kind,
        from: input.from,
        to: input.to,
        bends: input.bends.map(({ x, z, y }) => ({ x, z, ...(y !== undefined ? { y } : {}) })),
        item: input.item,
        auto: input.auto,
        reserve: input.reserve,
        fast: input.fast,
      };
      const production = useProductionStore();
      if (this.pending || !production.ready) return false;
      this.pending = true;
      try {
        const ok = await production.transact((state) => {
          const sites = useBuildingStore().placedBuildings;
          const lines = (state.production.lines ??= []);
          const quote = quoteLine(
            draft,
            planningSites(state.production, sites, WorldManager.getSpatialOrigin()),
            allLines(state.production),
            editId,
            liveConveyorContext(state.production, WorldManager.getSpatialOrigin())
          );
          if (!sites.some((b) => b.id === draft.from) || !sites.some((b) => b.id === draft.to))
            throw Error('Plan the run until both ports are built.');
          if (quote.issue) throw new Error(quote.issue);
          if (draft.kind === 'belt') {
            const issue = conveyorAvailability(state.production, draft, sites);
            if (issue) throw Error(issue);
            if (
              expected &&
              !sameConveyor(
                lines.find((l) => l.id === editId),
                expected
              )
            )
              throw Error('Belt changed.');
          }
          const autoIssue = !editId && newAutoBeltIssue(draft, sites);
          if (autoIssue) throw new Error(autoIssue);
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
            progress: lines[index]?.progress ?? 0,
          };
          const old = lines[index];
          if (
            old &&
            gasPipe(old) &&
            gasPipe(line) &&
            old.from === line.from &&
            old.to === line.to &&
            old.item === line.item
          ) {
            line.gasDirection = old.gasDirection;
            line.gasAutoTarget = old.gasAutoTarget;
            line.gasAutoSeen = old.gasAutoSeen;
            line.gasTransit = old.gasTransit;
          } else if (old && (gasPipe(old) || gasPipe(line))) line.progress = 0;
          if (old && sameFork(line, old) && old.split) line.split = old.split;
          if (!validLine(line, productionItemIds())) throw new Error('Check the line settings.');
          if (Object.keys(quote.cost).length) payConstruction(state, quote.cost);
          if (index < 0) lines.push(line);
          else lines[index] = line;
          if (old && !sameFork(old, line)) rebalance(lines, old);
          rebalance(lines, line);
          return editId ? 'Line updated.' : 'Line connected.';
        });
        this.message = production.message;
        return ok;
      } finally {
        this.pending = false;
      }
    },
    async setBeltSetting(
      expected: SiteLine,
      field: 'auto' | 'item' | 'fast' | 'reserve' | 'cargo',
      value: boolean | string | number
    ) {
      const production = useProductionStore();
      if (this.pending || !production.ready) return false;
      this.pending = true;
      try {
        const ok = await production.transact(({ production: state }) => {
          const lines = state.lines ?? [];
          const line = lines.find((l) => l.id === expected.id);
          if (!line || !sameConveyor(line, expected))
            throw Error('Belt changed. Check its current settings.');
          if (
            [line.from, line.to].some(
              (id) => state.recovery?.['building:' + id]?.phase === 'reserved'
            )
          )
            throw Error('This building is being dismantled.');
          const next =
            field === 'cargo'
              ? value === '__auto__'
                ? { ...line, auto: true }
                : { ...line, auto: false, item: String(value) }
              : { ...line, [field]: value };
          const sites = planningSites(
            state,
            useBuildingStore().placedBuildings,
            WorldManager.getSpatialOrigin()
          );
          const unavailable = conveyorAvailability(state, next, sites);
          if (unavailable) throw Error(unavailable);
          const quote = quoteLine(
            next,
            sites,
            allLines(state),
            line.id,
            liveConveyorContext(state, WorldManager.getSpatialOrigin())
          );
          if (quote.issue) throw Error(quote.issue);
          if (!validLine(next, productionItemIds())) throw Error('Check the belt settings.');
          if (
            field === 'cargo' &&
            (value === '__auto__' ? !!line.auto : !line.auto && line.item === value)
          )
            return 'Belt unchanged.';
          if (field === 'auto' && !!line.auto === value) return 'Belt unchanged.';
          if (field !== 'cargo' && field !== 'auto' && line[field] === value)
            return 'Belt unchanged.';
          const previous = { ...line };
          Object.assign(line, next);
          if (!sameFork(previous, line)) {
            delete line.split;
            rebalance(lines, previous);
          }
          rebalance(lines, line);
          return 'Belt setting saved.';
        });
        this.message = production.message;
        return ok;
      } finally {
        this.pending = false;
      }
    },
    async insertJunction(expected: SiteLine, hubId: string) {
      const production = useProductionStore();
      if (this.pending || !production.ready) return false;
      this.pending = true;
      try {
        const ok = await production.transact((state) => {
          const sites = useBuildingStore().placedBuildings;
          const lines = state.production.lines ?? [];
          const line = lines.find((l) => l.id === expected.id),
            hub = sites.find((s) => s.id === hubId);
          if (
            !line ||
            !hub ||
            line.from !== expected.from ||
            line.to !== expected.to ||
            line.kind !== expected.kind ||
            line.sections !== expected.sections ||
            JSON.stringify(line.bends) !== JSON.stringify(expected.bends)
          )
            throw Error('Line changed. Select it again.');
          if (
            [line.from, line.to, hubId].some(
              (id) => state.production.recovery?.['building:' + id]?.phase === 'reserved'
            )
          )
            throw Error('A port is being dismantled.');
          const quote = junctionQuote(line, hub, sites, lines);
          if (!quote || quote.issue) throw Error(quote?.issue || 'Move the fitting onto the line.');
          const { first, second, cost } = quote;
          second.id = generateUUID();
          for (const half of [first, second]) {
            delete half.status;
            if (!validLine(half, productionItemIds())) throw Error('Invalid branch location.');
          }
          if (Object.keys(cost).length) payConstruction(state, cost);
          lines.splice(lines.indexOf(line), 1, first, second);
          rebalance(lines, second);
          return 'Junction connected.';
        });
        this.message = production.message;
        return ok;
      } finally {
        this.pending = false;
      }
    },
    async insertPipeJunction(expected: SiteLine[], hubId: string, room?: RoomOwner) {
      const production = useProductionStore();
      if (this.pending || !production.ready) return false;
      this.pending = true;
      try {
        const ok = await production.transact(
          (state) => {
            const sites = useBuildingStore().placedBuildings;
            const lines = state.production.lines ?? [];
            const hub = sites.find((site) => site.id === hubId);
            if (!hub || hub.blueprintId !== 'pipe_joint_01') throw Error('Junction unavailable.');
            const actual = overlappingPipes(hub.position, sites, lines).filter(
              (line) => line.from !== hubId && line.to !== hubId
            );
            if (
              actual.length !== expected.length ||
              actual.some((line) => {
                const old = expected.find((item) => item.id === line.id);
                return (
                  !old ||
                  line.from !== old.from ||
                  line.to !== old.to ||
                  line.item !== old.item ||
                  line.sections !== old.sections ||
                  line.reserve !== old.reserve ||
                  line.paused !== old.paused ||
                  line.fast !== old.fast ||
                  line.gasDirection !== old.gasDirection ||
                  JSON.stringify(line.split) !== JSON.stringify(old.split) ||
                  JSON.stringify(line.bends) !== JSON.stringify(old.bends)
                );
              })
            )
              throw Error('Pipes changed. Check the junction and retry.');
            if (
              [hubId, ...actual.flatMap((line) => [line.from, line.to])].some(
                (id) => state.production.recovery?.['building:' + id]?.phase === 'reserved'
              )
            )
              throw Error('A port is being dismantled.');
            const quote = pipeJunctionQuote(hub, sites, lines, actual);
            if (quote.issue) throw Error(quote.issue);
            for (const split of quote.splits) {
              split.second.id = generateUUID();
              if (
                ![split.first, split.second].every((line) => validLine(line, productionItemIds()))
              )
                throw Error('Invalid branch location.');
            }
            if (Object.keys(quote.cost).length) payConstruction(state, quote.cost);
            for (const split of quote.splits) {
              const index = lines.findIndex((line) => line.id === split.original.id);
              lines.splice(index, 1, split.first, split.second);
              rebalance(lines, split.second);
            }
            return 'Junction connected.';
          },
          undefined,
          room
        );
        this.message = production.message;
        return ok;
      } finally {
        this.pending = false;
      }
    },
    async setSplit(expected: SiteLine[], settings?: Split[]) {
      const production = useProductionStore();
      if (this.pending || !production.ready || !expected.length) return false;
      this.pending = true;
      try {
        const ok = await production.transact(({ production }) => {
          const lines = (production.lines ?? []).filter((l) => sameFork(l, expected[0]));
          if (
            lines.length !== expected.length ||
            lines.some(
              (l, i) =>
                l.id !== expected[i].id ||
                l.to !== expected[i].to ||
                l.split?.weight !== expected[i].split?.weight ||
                l.split?.priority !== expected[i].split?.priority ||
                [l.from, l.to].some(
                  (id) => production.recovery?.['building:' + id]?.phase === 'reserved'
                )
            )
          )
            throw Error('Branches changed. Check the new outlets.');
          if (
            settings &&
            (settings.length !== lines.length ||
              settings.some((s) => !validSplit(s)) ||
              settings.reduce((n, s) => n + s.weight, 0) !== 100)
          )
            throw Error('Shares must add up to 100%.');
          lines.forEach((l, i) => {
            if (settings) l.split = { weight: settings[i].weight, priority: settings[i].priority };
            else delete l.split;
          });
          return settings ? 'Split updated.' : 'Automatic flow restored.';
        });
        this.message = production.message;
        return ok;
      } finally {
        this.pending = false;
      }
    },
    async setGasDirection(expected: SiteLine, direction: 'auto' | 'forward' | 'reverse') {
      const production = useProductionStore();
      if (this.pending || !production.ready) return false;
      this.pending = true;
      try {
        const ok = await production.transact(({ production: state }) => {
          const line = state.lines?.find((item) => item.id === expected.id);
          if (
            !line ||
            !gasPipe(line) ||
            line.from !== expected.from ||
            line.to !== expected.to ||
            line.item !== expected.item ||
            line.gasDirection !== expected.gasDirection
          )
            throw Error('Connection changed. Check its current direction.');
          if (!['auto', 'forward', 'reverse'].includes(direction))
            throw Error('Choose a valid gas direction.');
          if (
            [line.from, line.to].some(
              (id) => state.recovery?.['building:' + id]?.phase === 'reserved'
            )
          )
            throw Error('A port is being dismantled.');
          if (
            direction === 'reverse' &&
            useBuildingStore().placedBuildings.some(
              (s) => s.id === line.to && s.blueprintId === 'methane_generator_01'
            )
          )
            throw Error('Generator gas ports are inputs only.');
          line.gasDirection = direction === 'auto' ? undefined : direction;
          delete line.gasAutoTarget;
          delete line.gasAutoSeen;
          delete line.gasTransit;
          delete line.status;
          line.progress = 0;
          return 'Gas direction updated.';
        });
        this.message = production.message;
        return ok;
      } finally {
        this.pending = false;
      }
    },
    async returnCargo(parcel: ConveyorParcel) {
      const production = useProductionStore();
      if (this.pending || !production.ready) return false;
      const shown = { ...parcel, path: [...parcel.path] };
      this.pending = true;
      try {
        const ok = await production.transact(({ production: state }) => {
          returnStrandedCargo(state, useBuildingStore().placedBuildings, shown);
          return 'Cargo returned.';
        });
        this.message = production.message;
        return ok;
      } finally {
        this.pending = false;
      }
    },
    async changeLine(id: string, remove = false, expected?: SiteLine, keep?: number) {
      const production = useProductionStore();
      if (this.pending || !production.ready) return false;
      this.pending = true;
      try {
        const ok = await production.transact(({ production }) => {
          const lines = production.lines ?? [];
          const index = lines.findIndex((l) => l.id === id);
          if (index < 0) throw new Error('This line no longer exists.');
          if (remove) {
            if (assignedCargo(production, id))
              throw Error('Wait for assigned cargo before removing this belt.');
            if (expected && expected.kind === 'belt' && !sameConveyor(lines[index], expected))
              throw Error('Belt changed.');
            const [removed] = lines.splice(index, 1);
            pruneJunctions(production);
            if (removed.kind === 'belt') delete production.conveyorShares;
            rebalance(lines, removed);
            return 'Line removed.';
          }
          const line = lines[index];
          if (
            expected &&
            (expected.paused !== line.paused ||
              expected.item !== line.item ||
              expected.from !== line.from ||
              expected.to !== line.to ||
              expected.reserve !== line.reserve ||
              expected.kind !== line.kind)
          )
            throw Error('Line changed. Check the current settings.');
          if (keep !== undefined) {
            if (
              !expected ||
              line.paused ||
              line.kind !== 'belt' ||
              !Number.isInteger(keep) ||
              keep < 0 ||
              keep >= line.reserve ||
              production.units[line.from]?.stock[line.item] !== keep + 1
            )
              throw Error('Pickup changed. Check the reserve.');
            line.reserve = keep;
            delete line.status;
            return 'Pickup reserve changed.';
          }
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
