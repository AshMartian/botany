import { expect, it } from 'vitest';
import type { SiteLine } from '@/models/building/SitePlan';
import {
  advanceProduction,
  newProduction,
  restoreProduction,
  unitFor,
  type ProductionSite,
  type ProductionUnit,
} from '@/models/machines/Production';
import { advanceTransfers, autoBeltWait, beltItem } from '@/models/machines/TransferFlow';
import { automationCapability, FixedAutomation } from '@/models/machines/MachineAutomation';
import { AutomationRegistry } from '@/models/machines/AutomationSDK';
import { CraftingRegistry, recipeOutputs } from '@/models/building/CraftingRecipe';
import { planConveyors } from '@/models/machines/ConveyorRouting';

function factory(shared: boolean, reverse = false, length = 8) {
  let state = newProduction();
  const sites: ProductionSite[] = [
    { id: 'source', blueprintId: 'storage_depot_01', position: { x: 0, y: 0, z: 0 } },
    { id: 'overflow', blueprintId: 'storage_depot_01', position: { x: 8, y: 0, z: 0 } },
    { id: 'work', blueprintId: 'replicator_01', position: { x: 8, y: 0, z: 8 } },
  ];
  const edge = (from: string, to: string): SiteLine => ({
    id: from + '-' + to,
    kind: 'belt',
    from,
    to,
    auto: true,
    item: 'iron',
    progress: 0,
    reserve: 0,
    fast: false,
    paused: false,
    sections: Math.ceil(length / 8),
    fromPort: 'buffer',
    toPort: 'buffer',
    bends: [],
    surveyLength: length,
  });
  if (shared) state.conveyorJunctions = [{ id: 'j', globalPosition: { x: 4, y: 0.29, z: 0 } }];
  state.lines = shared
    ? [edge('source', 'j'), edge('j', 'overflow'), edge('j', 'work')]
    : [edge('source', 'overflow'), edge('source', 'work')];
  if (reverse) state.lines.reverse();
  const unit = (id: string) => unitFor(state, id);
  Object.assign(unit('work'), { recipeId: 'craft_wire', batches: 1 });
  unit('source').stock = { iron: 2 };
  return {
    get state() {
      return state;
    },
    sites,
    unit,
    tick(seconds: number) {
      for (let i = 0; i < seconds; i++)
        advanceTransfers(state, new Map(sites.map((s) => [s.id, s])), () => 1, 1);
    },
    reload() {
      state = restoreProduction(JSON.parse(JSON.stringify(state)));
    },
  };
}

it.each([false, true])('feeds finite work before storage overflow (shared=%s)', (shared) => {
  const n = factory(shared);
  n.tick(50);
  expect(n.unit('work').stock.iron).toBe(2);
  expect(n.unit('overflow').stock.iron ?? 0).toBe(0);
});

it('buffers only current and next scheduled batches, including a recipe change', () => {
  const n = factory(false),
    site = n.sites[2],
    unit = n.unit('work');
  const capability = automationCapability(site.blueprintId);
  unit.batches = 100;
  expect(capability.requested(site, unit, 'iron')).toBe(4);
  unit.batches = 1;
  unit.upcoming = [{ recipeId: 'craft_silicon_wafer', batches: 20 }];
  expect(capability.requested(site, unit, 'iron')).toBe(2);
  expect(capability.requested(site, unit, 'silicon')).toBeGreaterThan(0);
  unit.upcoming[0].paused = true;
  expect(capability.requested(site, unit, 'silicon')).toBe(0);
});

it.each([false, true])('does not request a nonexistent second batch (shared=%s)', (shared) => {
  const n = factory(shared);
  n.unit('source').stock.iron = 10;
  n.tick(80);
  n.reload();
  n.tick(20);
  expect(n.unit('work').stock.iron).toBe(2);
  expect(n.unit('overflow').stock.iron).toBe(8);
  expect(n.state.conveyorParcels ?? []).toHaveLength(0);
});

it.each([4, 8, 24])('conserves finite stock over %sm spans and reload', (length) => {
  const n = factory(true, true, length);
  n.unit('source').stock.iron = 12;
  n.tick(2);
  n.reload();
  n.tick(250);
  const total =
    ['source', 'work', 'overflow'].reduce((sum, id) => sum + (n.unit(id).stock.iron ?? 0), 0) +
    (n.state.conveyorParcels?.length ?? 0);
  expect(total).toBe(12);
  expect(n.unit('work').stock.iron).toBe(2);
  expect(n.unit('overflow').stock.iron).toBe(10);
});

it('reports missing source stock on an empty shared route', () => {
  const n = factory(true);
  n.unit('source').stock = {};
  const p = planConveyors(n.state, new Map(n.sites.map((s) => [s.id, s])), () => 1, 1);
  expect(p.meters.get('source-j')?.status).toBe('Waiting for stock');
});

it.each(
  [false, true].flatMap((shared) =>
    [false, true].flatMap((reverse) =>
      [4, 24].flatMap((length) =>
        [1, 2, 3, 8].map((quantity) => ({ shared, reverse, length, quantity }))
      )
    )
  )
)(
  'conserves and feeds scarce work across $shared/$reverse/$length m/$quantity items',
  ({ shared, reverse, length, quantity }) => {
    const n = factory(shared, reverse, length);
    n.unit('source').stock.iron = quantity;
    for (let i = 0; i < 220; i++) {
      n.tick(1);
      const total =
        ['source', 'work', 'overflow'].reduce((sum, id) => sum + (n.unit(id).stock.iron ?? 0), 0) +
        (n.state.conveyorParcels?.length ?? 0);
      expect(total).toBe(quantity);
      if (i === 2 || i === 25) n.reload();
    }
    expect(n.unit('work').stock.iron).toBe(Math.min(2, quantity));
    expect(n.unit('overflow').stock.iron ?? 0).toBe(Math.max(0, quantity - 2));
  }
);

it.each([false, true])('honors an explicit higher storage priority (shared=%s)', (shared) => {
  const n = factory(shared);
  for (const line of n.state.lines ?? [])
    if (line.to === 'overflow') line.split = { priority: 2, weight: 50 };
  n.tick(50);
  expect(n.unit('overflow').stock.iron).toBe(2);
  expect(n.unit('work').stock.iron ?? 0).toBe(0);
});

it.each([false, true])(
  'protects Keep and recovers from a full destination (shared=%s)',
  (shared) => {
    const n = factory(shared);
    n.unit('overflow').stock = { regolith: 240 };
    n.unit('source').stock.iron = 4;
    for (const line of n.state.lines ?? []) if (line.from === 'source') line.reserve = 2;
    n.tick(50);
    n.reload();
    expect(n.unit('source').stock.iron).toBe(2);
    expect(n.unit('work').stock.iron).toBe(2);
    n.unit('overflow').stock.regolith--;
    n.unit('source').stock.iron++;
    n.tick(50);
    expect(n.unit('overflow').stock.iron).toBe(1);
    expect(n.unit('source').stock.iron).toBe(2);
  }
);

it('waits for late queued work and preserves loaded cargo when a queue changes', () => {
  const n = factory(true);
  n.state.lines = n.state.lines?.filter((line) => line.to !== 'overflow');
  n.unit('work').batches = 0;
  n.tick(10);
  expect(n.unit('source').stock.iron).toBe(2);
  n.unit('work').batches = 1;
  n.tick(1);
  expect(n.state.conveyorParcels).toHaveLength(1);
  n.unit('work').batches = 0;
  n.tick(20);
  n.reload();
  expect(n.state.conveyorParcels).toHaveLength(1);
  expect(n.unit('source').stock.iron).toBe(1);
  n.unit('work').batches = 1;
  n.tick(30);
  expect(n.unit('work').stock.iron).toBe(2);
  expect(n.state.conveyorParcels).toHaveLength(0);
});

it('uses receiver-owned demand policy for an unrecognized structure class', () => {
  class Work extends FixedAutomation {
    constructor() {
      super([], { iron: 2 });
    }
  }
  const blueprint = 'demand-experiment-custom-work';
  AutomationRegistry.register(blueprint, new Work());
  try {
    const n = factory(true);
    n.sites[2].blueprintId = blueprint;
    n.tick(50);
    expect(n.unit('work').stock.iron).toBe(2);
    expect(n.unit('overflow').stock.iron ?? 0).toBe(0);
  } finally {
    AutomationRegistry.unregister(blueprint);
  }
});

it.each([false, true])(
  'operates a silicon refinery and wafer factory in a headless engine simulation (shared=%s)',
  (shared) => {
    const n = factory(shared);
    n.sites[0].blueprintId = 'refinery_01';
    n.state.lines = n.state.lines?.filter((line) => line.to !== 'overflow');
    n.unit('source').stock = { silica_ore: 12, regolith: 15, water: 1 };
    n.unit('source').refinery = { goal: 'silicon', auto: true, allowRegolith: true };
    Object.assign(n.unit('work'), { recipeId: 'craft_silicon_wafer', batches: 3 });
    let firstRecipe: string | undefined;
    for (let i = 0; i < 240; i++) {
      advanceProduction(n.state, n.sites, () => 1, {});
      firstRecipe ??= Object.keys(n.state.completed).find(
        (id) => id.startsWith('refine_') && n.state.completed[id] > 0
      );
      if (i === 12 || i === 75) n.reload();
      expect(n.unit('work').stock.regolith ?? 0).toBe(0);
      expect(n.unit('work').stock.silica_ore ?? 0).toBe(0);
      expect(n.unit('work').stock.water ?? 0).toBe(0);
    }
    expect(firstRecipe).toBe('refine_silica_ore');
    expect(n.state.completed.craft_silicon_wafer).toBe(3);
    const recipe = CraftingRegistry.getById('craft_silicon_wafer')!;
    expect(n.unit('work').stock.silicon_wafer).toBe(recipeOutputs(recipe).silicon_wafer * 3);
    expect(n.unit('work').stock.silicon ?? 0).toBe(0);
    expect(
      (n.unit('source').stock.silicon ?? 0) + (n.unit('source').produced?.silicon ?? 0)
    ).toBeGreaterThan(0);
  }
);

it.each([false, true])(
  'gives a newly queued factory fair service without repaying historical idle turns (shared=%s)',
  (shared) => {
    const n = factory(shared);
    n.sites[1].blueprintId = 'replicator_01';
    const counts = { work: 0, overflow: 0 };
    const receive = () => {
      for (const id of ['work', 'overflow'] as const) {
        counts[id] += n.unit(id).stock.iron ?? 0;
        n.unit(id).stock.iron = 0;
      }
    };
    n.unit('source').stock.iron = 0;
    for (let i = 0; i < 12; i++) {
      n.unit('source').stock.iron++;
      n.tick(12);
      receive();
    }
    const before = { ...counts };
    Object.assign(n.unit('overflow'), { recipeId: 'craft_wire', batches: 1 });
    for (let i = 0; i < 12; i++) {
      n.unit('source').stock.iron++;
      n.tick(12);
      receive();
      n.reload();
    }
    expect(counts.work - before.work).toBe(6);
    expect(counts.overflow - before.overflow).toBe(6);
  }
);

it('keeps a storage-only directed loop finite and conserves goods across reload', () => {
  const n = factory(false);
  n.state.lines = n.state.lines?.filter((line) => line.to === 'overflow');
  const outward = n.state.lines![0];
  n.state.lines!.push({ ...outward, id: 'return', from: 'overflow', to: 'source' });
  let transfers = 0;
  for (let i = 0; i < 80; i++) {
    const before = n.state.lines!.map((line) => line.progress);
    n.tick(1);
    transfers += n.state.lines!.filter((line, index) => before[index] > line.progress).length;
    expect((n.unit('source').stock.iron ?? 0) + (n.unit('overflow').stock.iron ?? 0)).toBe(2);
    if (i === 20) n.reload();
  }
  // Two intentional opposing overflow routes circulate stock; they do not
  // represent consumer demand or create an infinite physical storage buffer.
  expect(transfers).toBeGreaterThan(2);
});

it.each([false, true])(
  'does not call a wafer factory supplied when source stock is only Iron (shared=%s)',
  (shared) => {
    const n = factory(shared);
    n.state.lines = n.state.lines?.filter((line) => line.to !== 'overflow');
    n.unit('work').recipeId = 'craft_silicon_wafer';
    const read = () =>
      planConveyors(n.state, new Map(n.sites.map((site) => [site.id, site])), () => 1, 1);
    if (shared) expect(read().meters.get('source-j')?.status).toBe('No demand for this stock');
    n.tick(20);
    expect(n.unit('source').stock.iron).toBe(2);
    n.unit('source').stock.silicon = 2;
    n.tick(40);
    expect(n.unit('work').stock.silicon).toBe(2);
    expect(n.unit('source').stock.iron).toBe(2);
  }
);

it('keeps paused orders distinct from an empty queue and resumes without a second order', () => {
  const n = factory(true);
  n.state.lines = n.state.lines?.filter((line) => line.to !== 'overflow');
  n.unit('work').queueSlot = -1;
  const read = () =>
    planConveyors(n.state, new Map(n.sites.map((site) => [site.id, site])), () => 1, 1);
  expect(read().meters.get('source-j')?.status).toBe('Orders paused');
  n.tick(20);
  n.reload();
  expect(n.unit('source').stock.iron).toBe(2);
  delete n.unit('work').queueSlot;
  n.tick(40);
  expect(n.unit('work').stock.iron).toBe(2);
});

it.each(['power', 'pause'] as const)(
  'explains a downstream %s stop on the upstream shared span',
  (cause) => {
    const n = factory(true);
    n.state.lines = n.state.lines?.filter((line) => line.to !== 'overflow');
    const final = n.state.lines!.find((line) => line.to === 'work')!;
    if (cause === 'pause') final.paused = true;
    const p = planConveyors(
      n.state,
      new Map(n.sites.map((site) => [site.id, site])),
      (site) => (cause === 'power' && site.id === 'work' ? 0 : 1),
      1
    );
    const expected = cause === 'power' ? 'Port offline' : 'Paused';
    expect(p.meters.get('source-j')?.status).toBe(expected);
    expect(p.meters.get(final.id)?.status).toBe(expected);
    final.paused = false;
    n.tick(40);
    expect(n.unit('work').stock.iron).toBe(2);
  }
);

it('does not call uninstalled goal work supplied before its active batch exists', () => {
  const n = factory(false),
    receiver = n.sites[2],
    unit = n.unit('work');
  unit.batches = 0;
  unit.goal = {
    recipeId: 'craft_wire',
    batches: 1,
    remaining: 1,
    routes: [{ from: 'source', to: 'work', item: 'iron', amount: 2 }],
  };
  expect(automationCapability(receiver.blueprintId).demandWait(receiver, unit)).toBe(
    'No demand for this stock'
  );
});

it.each([false, true])(
  'names a producer input reservation instead of claiming visible stock is missing (shared=%s)',
  (shared) => {
    class LocalWork extends FixedAutomation {
      constructor() {
        super(['iron']);
      }
      exportable(_site: ProductionSite, unit: ProductionUnit | undefined, item: string) {
        return Math.max(0, (unit?.stock[item] ?? 0) - 3);
      }
    }
    const id = 'source-with-local-reserve';
    AutomationRegistry.register(id, new LocalWork());
    try {
      const n = factory(shared);
      n.sites[0].blueprintId = id;
      const line = n.state.lines!.find((line) => line.from === 'source')!;
      line.reserve = 2;
      const label = shared
        ? planConveyors(
            n.state,
            new Map(n.sites.map((site) => [site.id, site])),
            () => 1,
            1
          ).meters.get('source-j')?.status
        : autoBeltWait(n.state, line, n.sites[2], n.sites[0]).label;
      expect(label).toBe('Stock reserved for work');
      n.tick(20);
      expect(n.unit('source').stock.iron).toBe(2);
    } finally {
      AutomationRegistry.unregister(id);
    }
  }
);

it.each(
  [false, true].flatMap((shared) =>
    ['refinery_01', 'replicator_01'].map((blueprint) => ({ shared, blueprint }))
  )
)(
  'distinguishes unprocessed $blueprint feed from finished output (shared=$shared)',
  ({ shared, blueprint }) => {
    const n = factory(shared);
    n.sites[0].blueprintId = blueprint;
    n.unit('source').stock = blueprint === 'refinery_01' ? { silica_ore: 4 } : { iron: 4 };
    n.unit('work').recipeId = blueprint === 'refinery_01' ? 'craft_silicon_wafer' : 'craft_wire';
    const line = n.state.lines!.find((line) => line.to === 'work')!;
    const label = shared
      ? planConveyors(
          n.state,
          new Map(n.sites.map((site) => [site.id, site])),
          () => 1,
          1
        ).meters.get('source-j')?.status
      : autoBeltWait(n.state, line, n.sites[2], n.sites[0]).label;
    expect(label).toBe('Waiting for output');
  }
);

it.each([false, true])(
  'uses runtime cargo preference and retention hooks (shared=%s)',
  (shared) => {
    class Consumer extends FixedAutomation {
      constructor() {
        super([], { silicon: 1, regolith: 1, iron: 1 });
      }
      preferredCargo() {
        return ['silicon', 'regolith'];
      }
      retainsInput(item: string) {
        return item === 'silicon';
      }
    }
    const blueprint = 'demand-experiment-preferred-consumer';
    AutomationRegistry.register(blueprint, new Consumer());
    try {
      const n = factory(shared);
      n.sites[2].blueprintId = blueprint;
      n.unit('source').stock = { silicon: 2, regolith: 1, iron: 1 };
      const sites = new Map(n.sites.map((site) => [site.id, site]));
      if (shared) {
        // An independent base input keeps its normal arbitration with preferred feed.
        expect(['iron', 'silicon']).toContain(
          planConveyors(n.state, sites, () => 1, 1).loads[0]?.item
        );
        n.unit('source').stock.iron = 0;
        expect(planConveyors(n.state, sites, () => 1, 1).loads[0]?.item).toBe('silicon');
        n.unit('source').stock.iron = 1;
      } else
        expect(
          beltItem(
            n.state,
            n.state.lines!.find((line) => line.to === 'work')!,
            n.sites[2],
            n.sites[0],
            undefined,
            sites
          )
        ).toBe('silicon');
      n.tick(100);
      expect(n.unit('work').stock.silicon).toBe(1);
      expect(n.unit('overflow').stock.silicon ?? 0).toBe(0);
      expect(n.unit('source').stock.silicon).toBe(1);
      const outlet = n.state.lines!.find((line) => line.to === 'overflow')!;
      if (shared)
        expect(planConveyors(n.state, sites, () => 1, 1).meters.get(outlet.id)?.status).toBe(
          'Stock reserved for work'
        );
      else
        expect(autoBeltWait(n.state, outlet, n.sites[1], n.sites[0]).label).toBe(
          'Stock reserved for work'
        );
      expect(n.unit('work').stock.iron).toBe(1);
    } finally {
      AutomationRegistry.unregister(blueprint);
    }
  }
);

it('lets a custom receiver explicitly opt into a filtered terminal on an Auto trunk', () => {
  class Consumer extends FixedAutomation {
    constructor() {
      super([], { iron: 1 });
    }
    explicitInput(item: string) {
      return item === 'silica_ore';
    }
  }
  const blueprint = 'demand-experiment-explicit-consumer';
  AutomationRegistry.register(blueprint, new Consumer());
  try {
    const n = factory(true);
    n.sites[2].blueprintId = blueprint;
    n.state.lines = n.state.lines!.filter((line) => line.to !== 'overflow');
    Object.assign(n.state.lines!.find((line) => line.to === 'work')!, {
      auto: false,
      item: 'silica_ore',
    });
    n.unit('source').stock = { silica_ore: 1 };
    n.tick(100);
    expect(n.unit('work').stock.silica_ore).toBe(1);
    expect(n.unit('source').stock.silica_ore).toBe(0);
  } finally {
    AutomationRegistry.unregister(blueprint);
  }
});

it.each([false, true])(
  'honors a custom source cargo preference on direct and shared routes (shared=%s)',
  (shared) => {
    class Source extends FixedAutomation {
      constructor() {
        super(['iron', 'silicon']);
      }
      preferredCargo(source: boolean) {
        return source ? ['silicon'] : [];
      }
    }
    const blueprint = 'demand-experiment-preferred-source';
    const receiver = 'demand-experiment-source-preference-receiver';
    AutomationRegistry.register(blueprint, new Source());
    AutomationRegistry.register(receiver, new FixedAutomation([], { iron: 1, silicon: 1 }));
    try {
      const n = factory(shared);
      n.sites[0].blueprintId = blueprint;
      n.sites[2].blueprintId = receiver;
      n.state.lines = n.state.lines!.filter((line) => line.to !== 'overflow');
      n.unit('source').stock = { iron: 1, silicon: 1 };
      const sites = new Map(n.sites.map((site) => [site.id, site]));
      if (shared) expect(planConveyors(n.state, sites, () => 1, 1).loads[0]?.item).toBe('silicon');
      else
        expect(beltItem(n.state, n.state.lines![0], n.sites[2], n.sites[0], undefined, sites)).toBe(
          'silicon'
        );
      n.tick(100);
      expect(n.unit('work').stock).toMatchObject({ iron: 1, silicon: 1 });
    } finally {
      AutomationRegistry.unregister(blueprint);
      AutomationRegistry.unregister(receiver);
    }
  }
);

it('keeps source cargo preference inside its route so active work beats preferred overflow', () => {
  class Source extends FixedAutomation {
    constructor() {
      super(['iron', 'silicon']);
    }
    preferredCargo(source: boolean) {
      return source ? ['silicon'] : [];
    }
  }
  const blueprint = 'demand-experiment-route-scoped-preference';
  AutomationRegistry.register(blueprint, new Source());
  try {
    const n = factory(true);
    n.sites[0].blueprintId = blueprint;
    n.unit('source').stock = { silicon: 2, iron: 2 };
    const first = planConveyors(
      n.state,
      new Map(n.sites.map((site) => [site.id, site])),
      () => 1,
      1
    ).loads[0];
    expect(first).toMatchObject({ item: 'iron', to: 'work' });
    n.tick(100);
    expect(n.unit('work').stock.iron).toBe(2);
    expect(n.unit('overflow').stock.silicon).toBe(2);
  } finally {
    AutomationRegistry.unregister(blueprint);
  }
});
