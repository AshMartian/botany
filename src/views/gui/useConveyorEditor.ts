import { pipeAnchors } from '@/models/building/PipeHeight';
import { computed, ref, type Ref } from 'vue';
import {
  conveyorAnchors,
  conveyorPath,
  resolveConveyorPort,
} from '@/models/building/ConveyorGeometry';
import { snapConveyor, type ConveyorSnap } from '@/models/building/ConveyorSnap';
import type { LineDraft, SiteLine } from '@/models/building/SitePlan';
import { bufferPort } from '@/models/machines/AutomationSDK';
import {
  conveyorSites,
  liveConveyorContext,
  networkSpan,
  type ConveyorDraft,
  type ConveyorEndpoint,
} from '@/models/machines/ConveyorNetwork';
import { nominalRate } from './ConveyorRates';
import { spanDemand } from '@/models/machines/ConveyorRouting';
import type { ProductionSite } from '@/models/machines/Production';
import { worldPosition, type Point2, type WorldPoint } from '@/models/machines/Spatial';
import { useProductionStore } from '@/stores/productionStore';
import { useSitePlanStore } from '@/stores/sitePlanStore';

type PointEnd = Extract<ConveyorEndpoint, { point: WorldPoint }> & { parallel?: boolean };
type Side = 'from' | 'to';
export function snapshot(l: SiteLine): SiteLine {
  return { ...l, bends: l.bends.map((p) => ({ ...p })), split: l.split && { ...l.split } };
}

// Unpaid endpoints have local display IDs only. The store receives global deck
// positions and immutable tap snapshots and allocates the durable IDs on success.
export function useConveyorEditor(
  draft: Ref<LineDraft>,
  editId: Ref<string>,
  find: (id: string) => ProductionSite | undefined,
  origin: Point2
) {
  const plan = useSitePlanStore(),
    production = useProductionStore();
  const context = computed(() => liveConveyorContext(production.data, origin));
  const expected = ref<SiteLine>();
  const points = ref<Partial<Record<Side, PointEnd>>>({});
  const selected = ref<number>();
  const planned = ref('');
  const repeating = ref(false);
  const snap = ref<ConveyorSnap>();
  const site = (side: Side) => {
    const id = draft.value[side],
      point = points.value[side];
    if (!point) return find(id);
    return conveyorSites(
      {
        ...production.data,
        conveyorJunctions: [{ id, globalPosition: point.point }],
      },
      origin
    )[0];
  };
  const source = computed(() => site('from')),
    destination = computed(() => site('to'));
  function socket(first: boolean) {
    const node = first ? source.value : destination.value;
    return (
      node &&
      resolveConveyorPort(node, first, first ? draft.value.fromPort : draft.value.toPort, origin)
    );
  }
  const line = computed(() => ({
    ...draft.value,
    fromPort: socket(true)?.id ?? draft.value.fromPort,
    toPort: socket(false)?.id ?? draft.value.toPort,
  }));
  const input = computed<ConveyorDraft>(() => {
    const { from, to, fromPort, toPort, bends, auto, item, fast, reserve } = line.value;
    return {
      from: points.value.from ?? { site: from, port: fromPort },
      to: points.value.to ?? { site: to, port: toPort },
      bends,
      auto,
      item,
      fast,
      reserve,
      expected: expected.value,
    };
  });
  const quote = computed(() =>
    draft.value.kind === 'belt' && source.value && destination.value
      ? plan.quoteConveyor(input.value)
      : undefined
  );
  const directOnly = computed(
    () => !!points.value.from || !!points.value.to || networkSpan(production.data, draft.value)
  );
  const recheck = computed(() => {
    const q = quote.value;
    if (!q) return draft.value.kind === 'belt' && !!draft.value.from && !!draft.value.to;
    return !!q.issue && (!q.path.length || !Number.isFinite(q.length) || q.length <= 0);
  });
  // directOnly also covers provisional deck taps and new ground fittings.
  const rate = (fast: boolean) => nominalRate(fast, directOnly.value, quote.value?.line);
  const rateOptions = computed(() =>
    [false, true].map((fast) => ({
      value: fast,
      label: rate(fast) + (fast ? ' · 2 kW' : ' · 1 kW'),
      icon: 'belt' as const,
    }))
  );
  const demand = computed(() => {
    const q = quote.value,
      span = q?.line;
    if (!q || !span) return;
    const state = {
      ...production.data,
      lines: q.lines,
      conveyorJunctions: q.junctions,
      conveyorParcels: q.parcels,
    };
    const values = new Map<string, number>();
    return (item: string) => {
      if (!values.has(item)) values.set(item, spanDemand(state, q.sites, span, item));
      return values.get(item) ?? 0;
    };
  });
  const anchors = computed(() => {
    const a = source.value,
      b = destination.value;
    if (!a) return [];
    if (draft.value.kind === 'pipe') return pipeAnchors(draft.value, a.position, b?.position ?? a.position, context.value.ground);
    if (draft.value.kind !== 'belt') return [];
    if (b) return conveyorAnchors(line.value, a, b, context.value);
    const start = socket(true)?.position;
    if (!start) return [];
    return [
      start,
      ...draft.value.bends.map((bend) => {
        const x = start.x + bend.x,
          z = start.z + bend.z;
        const y =
          bend.y === undefined
            ? (context.value.ground(x, z) ?? start.y - bufferPort.offset.y) + bufferPort.offset.y
            : start.y + bend.y;
        return { x, y, z };
      }),
    ];
  });
  const decks = computed(() =>
    plan.lines.flatMap((l) => {
      if (l.kind !== 'belt' || l.id === editId.value) return [];
      const a = find(l.from),
        b = find(l.to);
      if (!a || !b) return [];
      return [{ line: l, path: conveyorPath(l, a, b, context.value) }];
    })
  );
  function deckPoint(
    p: Point2,
    endpoint: boolean,
    bypass: boolean,
    pick?: { line?: string; point?: WorldPoint },
    height?: number
  ) {
    const direct =
      !bypass && endpoint && pick?.line && decks.value.some((d) => d.line.id === pick.line)
        ? pick.point
        : undefined;
    const floor = context.value.ground(p.x, p.z);
    const point =
      direct ??
      (floor !== undefined ? { ...p, y: height ?? floor + bufferPort.offset.y } : undefined);
    if (!point) return;
    const prior = snap.value;
    const next = bypass
      ? undefined
      : snapConveyor(point, decks.value, endpoint, prior, direct ? pick?.line : undefined);
    snap.value = next
      ? {
          ...next,
          line: prior?.line.id === next.line.id ? prior.line : snapshot(next.line),
        }
      : undefined;
    const target = next?.point ?? point;
    if (next?.kind !== 'parallel' || height !== undefined) return target;
    const ground = context.value.ground(target.x, target.z);
    return ground === undefined ? undefined : { ...target, y: ground + bufferPort.offset.y };
  }
  function setPoint(first: boolean, position: WorldPoint) {
    const side = first ? 'from' : 'to';
    points.value[side] = {
      point: worldPosition({ position }, origin),
      tap: snap.value?.kind === 'join' ? snap.value.line : undefined,
      parallel: snap.value?.kind === 'parallel',
    };
    draft.value[side] = '@draft/' + side;
    draft.value[first ? 'fromPort' : 'toPort'] = bufferPort.id;
    if (first) draft.value.bends = [];
    selected.value = undefined;
  }
  function clearPoint(first: boolean) {
    delete points.value[first ? 'from' : 'to'];
    draft.value[first ? 'fromPort' : 'toPort'] = undefined;
    if (first) selected.value = undefined;
  }
  function label(side: Side) {
    const end = points.value[side];
    if (end)
      return end.tap
        ? 'Join belt · junction'
        : end.parallel
          ? 'Parallel · new junction'
          : 'New junction';
  }
  const bendHeight = computed(() => {
    const i = selected.value;
    const points = anchors.value;
    return i !== undefined && points[i + 1] ? +(points[i + 1].y - points[0].y).toFixed(6) : undefined;
  });
  function height(value?: number) {
    if (selected.value === undefined) return;
    const bend = draft.value.bends[selected.value];
    if (!bend) return;
    if (value === undefined) delete bend.y;
    else if (Number.isFinite(value)) bend.y = +Math.max(draft.value.kind === 'pipe' ? -8 : -48, Math.min(draft.value.kind === 'pipe' ? 8 : 48, value)).toFixed(6);
  }
  function remove() {
    if (selected.value !== undefined) draft.value.bends.splice(selected.value, 1);
    selected.value = undefined;
  }
  function reset(l?: SiteLine) {
    expected.value = l && snapshot(l);
    points.value = {};
    selected.value = snap.value = undefined;
    repeating.value = false;
    planned.value = '';
  }
  function repeat(queued = '') {
    const d = line.value;
    // The atomic store appends the new span after its cuts. Resolve the
    // durable fitting from that span, never from the preview ID.
    const installed = !queued && plan.lines.at(-1);
    const hub =
      installed && points.value.to
        ? installed.to
        : installed && points.value.from
          ? installed.from
          : production.data.conveyorJunctions?.some((j) => j.id === d.to)
            ? d.to
            : '';
    reset();
    draft.value = {
      kind: 'belt',
      from: hub || d.from,
      fromPort: hub ? bufferPort.id : d.fromPort,
      to: '',
      bends: [],
      fast: d.fast,
      reserve: d.reserve,
      auto: d.auto,
      item: d.item,
    };
    repeating.value = true;
    planned.value = queued;
  }
  return {
    expected,
    points,
    source,
    destination,
    anchors,
    line,
    input,
    quote,
    directOnly,
    rate,
    rateOptions,
    recheck,
    demand,
    selected,
    planned,
    repeating,
    snap,
    deckPoint,
    setPoint,
    clearPoint,
    label,
    height,
    bendHeight,
    remove,
    reset,
    repeat,
    context,
  };
}
