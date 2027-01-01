import { describe, it, expect } from 'vitest';
import { sharedActivity, withSharedActivity } from '@/services/shared/SharedActivity';
import {
  newProduction,
  advanceProduction,
  restoreProduction,
  type ProductionSite,
} from '@/models/machines/Production';
import { ColonyDraft } from '@/services/ColonySession';
import { initial } from '@/models/ColonyState';
import type { ProductionDraft } from '@/stores/inventoryStore';
const site = (id: string, x: number): ProductionSite => ({
  id,
  blueprintId: 'replicator_01',
  position: { x, y: 0, z: 0 },
  globalPosition: { x, y: 0, z: 0 },
});
const origin = { x: 0, z: 0 };
describe('shared world activity', () => {
  it('wakes player-local sites and chained routes once, independent of camera and floating origin', () => {
    const sites = [
      site('local', 0),
      site('boundary', 191),
      site('outside', 300),
      site('trade', 1400),
      site('belt', 2700),
      site('sleeping', 5000),
    ];
    const state = newProduction();
    state.trades = {
      t: {
        sourceId: 'local',
        destinationId: 'trade',
        enabled: true,
        repeat: true,
        phase: 'waiting',
        elapsed: 0,
        completed: 0,
        offerId: 'iron',
        status: '',
      },
    };
    state.lines = [
      {
        id: 'line',
        from: 'trade',
        to: 'belt',
        kind: 'belt',
        bends: [],
        item: 'iron',
        reserve: 0,
        fast: false,
        sections: 1,
        progress: 0,
        paused: false,
      },
    ];
    const active = sharedActivity(sites, state, [origin], { x: 999, z: 999 });
    expect([...active.ids]).toEqual(expect.arrayContaining(['local', 'boundary', 'trade', 'belt']));
    expect(active.ids.has('outside')).toBe(false);
    expect(active.ids.has('sleeping')).toBe(false);
    expect(sharedActivity(sites, state, [], origin).ids.size).toBe(0);
    expect(
      sharedActivity(sites, state, [origin, { x: 5000, z: 0 }], origin).ids.has('sleeping')
    ).toBe(true);
  });
  it('does not let unrelated proximity chains wake the whole map', () => {
    const sites = Array.from({ length: 100 }, (_, i) => site('chain-' + i, i * 75));
    const state = newProduction();
    const awake = sharedActivity(sites, state, [origin], origin);
    expect([...awake.ids]).toEqual(['chain-0', 'chain-1', 'chain-2']);
    state.trades = {
      route: {
        sourceId: 'chain-0',
        destinationId: 'chain-50',
        enabled: true,
        repeat: true,
        phase: 'waiting',
        elapsed: 0,
        completed: 0,
        offerId: 'iron',
        status: '',
      },
    };
    const connected = sharedActivity(sites, state, [origin], origin);
    expect(connected.ids.has('chain-49')).toBe(true);
    expect(connected.ids.has('chain-50')).toBe(true);
    expect(connected.ids.has('chain-51')).toBe(true);
    expect(connected.ids.has('chain-48')).toBe(false);
    expect(connected.ids.has('chain-52')).toBe(false);
    expect(connected.ids.has('chain-99')).toBe(false);
  });
  it('preserves every sleeping unit, crop, habitat and shipment while merging active changes and deletions', () => {
    const sites = [site('local', 0), site('sleep', 1500)];
    const production = newProduction();
    production.units = {
      local: { stock: { iron: 2 }, progress: 0, batches: 0 },
      sleep: { stock: { iron: 9 }, progress: 3, batches: 1 },
    };
    production.biology = {
      research: 0,
      waste: 0,
      beds: { sleep: { sentinel: true } as any },
      patches: {},
    };
    production.trades = {
      asleep: {
        sourceId: 'sleep',
        destinationId: 'sleep',
        enabled: true,
        repeat: true,
        phase: 'flying',
        elapsed: 17,
        completed: 0,
        offerId: 'iron',
        status: '',
      },
    };
    const sleeper = JSON.stringify({
      unit: production.units.sleep,
      bed: production.biology.beds.sleep,
      trade: production.trades.asleep,
    });
    const draft = {
      production,
      colony: new ColonyDraft(initial()),
      items: [],
      polarSpent: {},
    } as ProductionDraft;
    withSharedActivity(draft, sites, [origin], origin, (active) => {
      expect(active.map((s) => s.id)).toEqual(['local']);
      expect(draft.production.units.sleep).toBeUndefined();
      draft.production.units.local.stock.iron--;
      draft.production.units.local.batches++;
      draft.production.units.sleep = { stock: { iron: 0 }, progress: 0, batches: 0 };
      // Match biology's normal cleanup of absent entities.
      draft.production.biology!.beds = {};
      delete draft.production.trades;
    });
    expect(draft.production.units.local.stock.iron).toBe(1);
    expect(
      JSON.stringify({
        unit: draft.production.units.sleep,
        bed: draft.production.biology!.beds.sleep,
        trade: draft.production.trades!.asleep,
      })
    ).toBe(sleeper);
  });
  it('runs funded production only in active islands, freezes on absence, then resumes without catch-up after reload', () => {
    const sites = [site('local', 0), site('distant', 1600), site('sleep', 5000)];
    let production = newProduction();
    for (const s of sites)
      production.units[s.id] = {
        stock: { regolith: 15, water: 1 },
        recipeId: 'refine_iron',
        batches: 1,
        progress: 0,
      };
    production.trades = {
      route: {
        offerId: 'iron',
        sourceId: 'local',
        destinationId: 'distant',
        enabled: true,
        repeat: false,
        phase: 'waiting',
        elapsed: 0,
        completed: 0,
        status: '',
      },
    };
    let draft = {
      production,
      colony: new ColonyDraft(initial()),
      items: [],
      polarSpent: {},
    } as ProductionDraft;
    const tick = (players: { x: number; z: number }[]) =>
      withSharedActivity(draft, sites, players, origin, (active) =>
        advanceProduction(draft.production, active, () => 1, draft.polarSpent)
      );
    for (let i = 0; i < 20; i++) tick([origin]);
    expect(draft.production.units.local.stock.iron).toBe(1);
    expect(draft.production.units.distant.stock.iron).toBe(1);
    expect(draft.production.units.sleep.stock).toEqual({ regolith: 15, water: 1 });
    expect(draft.production.units.sleep.progress).toBe(0);
    const before = JSON.stringify(draft.production.units);
    for (let i = 0; i < 60; i++) tick([]);
    expect(JSON.stringify(draft.production.units)).toBe(before);
    draft.production = restoreProduction(JSON.parse(JSON.stringify(draft.production)));
    for (let i = 0; i < 19; i++) tick([{ x: 5000, z: 0 }]);
    expect(draft.production.units.sleep.stock.iron ?? 0).toBe(0);
    tick([{ x: 5000, z: 0 }]);
    expect(draft.production.units.sleep.stock.iron).toBe(1);
  });
});
