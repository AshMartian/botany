import { ExcavationRefused } from '@/models/terrain/ExcavationErrors';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Mesh, NullEngine, PickingInfo, Scene, Vector3 } from '@babylonjs/core';

const test = vi.hoisted(() => ({
  inv: {} as any,
  production: {} as any,
  tool: {} as any,
  service: {} as any,
  time: 0,
  native: {} as any,
  contact: vi.fn(),
  hand: vi.fn(),
  report: vi.fn(),
  player: { currentPlayerId: 'local_player' },
  frame: 'raster',
}));
vi.mock('@/services/RegolithCollector', () => ({ default: test.native }));
vi.mock('@/stores/inventoryStore', () => ({
  useInventoryStore: () => test.inv,
  planInventoryAddition: (items: any[], item: any) => ({
    added: item.quantity,
    items: [...items, item],
  }),
}));
vi.mock('@/stores/productionStore', () => ({ useProductionStore: () => test.production }));
vi.mock('@/stores/playerStore', () => ({ usePlayerStore: () => test.player }));
vi.mock('@/stores/excavationToolStore', () => ({ useExcavationToolStore: () => test.tool }));
vi.mock('@/services/ExcavationService', () => ({ excavationService: () => test.service }));
vi.mock('@/services/ToolPreview', () => ({ showAuger: vi.fn(), kickSoil: vi.fn() }));
vi.mock('@/models/common/character/ToolMotion', () => ({
  strike: test.contact,
  collectResource: test.hand,
  toolReach: () => '',
  collectionReach: () => '',
}));
vi.mock('@/models/terrain/WorldManager', () => ({
  default: { getTerrainOrigin: () => ({ x: 0, z: 0 }), toGlobal: (p: any) => ({ ...p }) },
}));
vi.mock('@/models/terrain/OreCoordinates', () => ({
  activeOreFrame: () => test.frame,
  engineToOre: (p: any) => new Vector3(p.x, p.y, p.z),
  orePointToEngine: (p: any) => new Vector3(p.x, p.y, p.z),
}));
vi.mock('@/models/machines/Production', () => ({
  productionItem: (id: string, quantity = 1) => ({ id, name: id, quantity }),
}));
vi.mock('@/models/biology/Biosphere', () => ({
  splitGround: (_b: any, _p: any, n: number) => ({ regolith: n }),
}));
vi.mock('@/models/biology/RootNetwork', () => ({ cutRoots: vi.fn() }));
vi.mock('@/models/ExperienceRewards', () => ({ excavationExperience: () => 0 }));
vi.mock('@/services/Experience', () => ({ gainExperience: vi.fn() }));
import { VolumeShovelHandler } from '@/services/interactionHandlers/VolumeShovelHandler';

let engine: NullEngine, scene: Scene, mesh: Mesh, hit: PickingInfo, handler: VolumeShovelHandler;
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
async function quote() {
  handler.getActions(hit);
  test.time += 150;
  handler.getActions(hit);
  await flush();
}
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  mesh = new Mesh('cave', scene);
  mesh.metadata = { volumetricTerrain: true };
  hit = new PickingInfo();
  hit.pickedMesh = mesh;
  hit.pickedPoint = new Vector3(8, -3, 8);
  test.frame = 'raster';
  test.time = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => test.time);
  test.inv = {
    loadout: { hand: { id: 'shovel', stackId: 'shovel' } },
    shovelMode: 'Raise',
    activeHotbarSlot: 0,
    maxInventorySize: 20,
    items: [
      {
        id: 'shovel',
        name: 'Shovel',
        stackId: 'shovel',
        quantity: 1,
        position: { type: 'hotbar', index: 0 },
      },
      {
        id: 'regolith',
        name: 'Regolith',
        stackId: 'soil',
        quantity: 2,
        position: { type: 'inventory', index: 0 },
      },
    ],
    hasSpaceForItem: () => true,
  };
  test.tool = { status: '', oreOnly: false };
  Object.assign(test.native, {
    strokeGrade: undefined,
    canInteract: vi.fn(() => true),
    getActions: vi.fn(() => [{ text: 'Native Dig', icon: 'terrain' }]),
    onInteract: vi.fn(async () => {
      if (test.inv.shovelMode === 'Flatten') test.native.holdGrade(hit.pickedPoint!.y);
    }),
    holdGrade: vi.fn((y: number) => {
      test.native.strokeGrade ??= y;
    }),
    endStroke: vi.fn(() => {
      test.native.strokeGrade = undefined;
    }),
  });
  test.production = {
    ready: true,
    message: '',
    data: {
      excavation: {
        version: 1,
        patches: {},
        removedVolume: 5,
        manualRemainder: 0,
        autoOrdinal: {},
      },
    },
  };
  test.production.transact = vi.fn(async (operation: (draft: any) => string) => {
    const draft = JSON.parse(
      JSON.stringify({ items: test.inv.items, production: test.production.data })
    );
    try {
      test.production.message = operation(draft);
      test.inv.items = draft.items;
      test.production.data = draft.production;
      return true;
    } catch (error) {
      test.production.message = (error as Error).message;
      return false;
    }
  });
  test.service = {
    prepareBackfill: vi.fn(async () => ({ addedVolume: 0.25, regolith: 1, remainder: 3.75 })),
    backfill: vi.fn((p: any) => ({
      state: { ...p.excavation, filledVolume: 0.25, manualRemainder: 3.75 },
      addedVolume: 0.25,
      regolith: 1,
    })),
    prepareCut: vi.fn(async () => undefined),
    cut: vi.fn((p: any) => ({
      state: { ...p.excavation, removedVolume: 5.1, manualRemainder: 0.1 },
      removedVolume: 0.1,
      regolith: 0,
      oreItems: {},
      ore: {},
      rootVolumes: undefined,
    })),
  };
  test.contact.mockReset().mockResolvedValue(true);
  test.hand.mockReset().mockResolvedValue(true);
  test.report.mockReset();
  handler = new VolumeShovelHandler();
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
  vi.restoreAllMocks();
});

it('does no work while moving the preview and coalesces the worker quote after aim settles', async () => {
  for (let i = 0; i < 1000; i++) {
    test.time++;
    hit.pickedPoint!.x = i / 10;
    handler.getActions(hit);
  }
  expect(test.service.prepareBackfill).not.toHaveBeenCalled();
  await quote();
  for (let i = 0; i < 1000; i++) handler.getActions(hit);
  expect(test.service.prepareBackfill).toHaveBeenCalledTimes(1);
  expect(test.production.transact).not.toHaveBeenCalled();
  expect(handler.getActions(hit)[0]).toMatchObject({
    disabled: false,
    resourceItemId: 'regolith',
    resourceDelta: -1,
  });
});
it('waits for rendered contact, rejects duplicate input, and spends exactly the quoted material once', async () => {
  await quote();
  let contact!: (value: boolean) => void;
  test.contact.mockImplementation(() => new Promise<boolean>((resolve) => (contact = resolve)));
  const pending = handler.onInteract(hit, 'F', test.report);
  await handler.onInteract(hit, 'F', test.report);
  expect(test.service.backfill).not.toHaveBeenCalled();
  expect(test.production.transact).not.toHaveBeenCalled();
  contact(true);
  await pending;
  expect(test.service.backfill).toHaveBeenCalledTimes(1);
  expect(test.inv.items.find((i: any) => i.id === 'regolith').quantity).toBe(1);
  expect(test.production.data.excavation).toMatchObject({
    filledVolume: 0.25,
    manualRemainder: 3.75,
    removedVolume: 5,
  });
  expect(test.report).toHaveBeenCalledExactlyOnceWith([{ itemId: 'regolith', delta: -1 }]);
});
it.each(['cancel', 'mode', 'chart', 'tool'] as const)(
  'retains terrain and material after %s during a stroke',
  async (change) => {
    await quote();
    let contact!: (value: boolean) => void;
    test.contact.mockImplementation(() => new Promise<boolean>((resolve) => (contact = resolve)));
    const before = JSON.stringify({ items: test.inv.items, data: test.production.data }),
      pending = handler.onInteract(hit);
    if (change === 'mode') test.inv.shovelMode = 'Dig';
    if (change === 'chart') test.frame = 'south';
    if (change === 'tool') test.inv.loadout.hand = { id: 'auger', stackId: 'other' };
    contact(change !== 'cancel');
    await pending;
    expect(test.production.transact).not.toHaveBeenCalled();
    expect(JSON.stringify({ items: test.inv.items, data: test.production.data })).toBe(before);
  }
);
it('rechecks the owned draft and refuses increased cost or missing soil without changing either ledger', async () => {
  await quote();
  const before = JSON.stringify(test.production.data);
  test.service.backfill.mockImplementation((p: any) => ({
    state: { ...p.excavation, filledVolume: 1 },
    addedVolume: 1,
    regolith: 2,
  }));
  await handler.onInteract(hit);
  expect(JSON.stringify(test.production.data)).toBe(before);
  expect(test.inv.items.find((i: any) => i.id === 'regolith').quantity).toBe(2);
  expect(test.production.message).toMatch(/new soil cost/);
  expect(test.report).not.toHaveBeenCalled();
});
it('routes cavity digging through the worker and gates an empty-hand stroke on palm contact', async () => {
  test.inv.loadout.hand = undefined;
  test.inv.activeHotbarSlot = -1;
  const pending = handler.onInteract(hit);
  await pending;
  expect(test.hand).toHaveBeenCalledExactlyOnceWith(hit, true);
  expect(test.contact).not.toHaveBeenCalled();
  expect(test.service.prepareCut).toHaveBeenCalledTimes(1);
  expect(test.production.data.excavation.removedVolume).toBeCloseTo(5.1);
  expect(test.inv.items.find((i: any) => i.id === 'regolith').quantity).toBe(2);
});

it('keeps both ledgers and feedback unchanged when the durable fill save fails, then retries once', async () => {
  await quote();
  const transact = test.production.transact,
    before = JSON.stringify({ items: test.inv.items, data: test.production.data });
  test.production.transact = vi.fn(async (operation: (draft: any) => string) => {
    const draft = JSON.parse(before);
    operation({ items: draft.items, production: draft.data });
    test.production.message = 'Save failed · terrain retained.';
    return false;
  });
  await handler.onInteract(hit, 'F', test.report);
  expect(JSON.stringify({ items: test.inv.items, data: test.production.data })).toBe(before);
  expect(test.report).not.toHaveBeenCalled();
  test.production.transact = transact;
  test.time += 1500;
  handler.getActions(hit);
  await handler.onInteract(hit, 'F', test.report);
  expect(test.inv.items.find((i: any) => i.id === 'regolith').quantity).toBe(1);
  expect(test.report).toHaveBeenCalledExactlyOnceWith([{ itemId: 'regolith', delta: -1 }]);
});

it('keeps one provider and one grade through a native-to-cavity stroke without a competing native preview', async () => {
  test.inv.shovelMode = 'Flatten';
  mesh.metadata = { isTerrainChunk: true };
  hit.pickedPoint!.x = 20;
  expect(handler.canInteract(hit)).toBe(true);
  expect(handler.getActions(hit)).toEqual([{ text: 'Native Dig', icon: 'terrain' }]);
  await handler.onInteract(hit, 'F');
  expect(test.native.onInteract).toHaveBeenCalledTimes(1);
  expect(test.native.strokeGrade).toBe(-3);
  mesh.metadata = { volumetricTerrain: true };
  hit.pickedPoint!.set(8, -3.2, 8);
  await quote();
  expect(test.service.prepareBackfill.mock.calls.at(-1)![1].ceilingY).toBe(-3);
  await handler.onInteract(hit, 'F');
  expect(test.service.backfill).toHaveBeenCalledTimes(1);
  expect(test.native.getActions).toHaveBeenCalledTimes(1);
  handler.endStroke();
  expect(test.native.strokeGrade).toBeUndefined();
});

it('preserves native publication waiting without treating capacity refusals as pending', () => {
  mesh.metadata = { isTerrainChunk: true };
  hit.pickedPoint!.x = 20;
  for (const text of ['Ground changing', 'Ground loading']) {
    test.native.getActions.mockReturnValue([
      {
        text,
        disabled: true,
        icon: 'terrain',
        cooldown: { readyAt: 0, durationMs: 0, pending: true },
      },
    ]);
    expect(handler.getActions(hit)[0]).toMatchObject({
      text,
      disabled: true,
      cooldown: { pending: true },
    });
  }
  test.native.getActions.mockReturnValue([
    { text: 'Inventory full', disabled: true, icon: 'terrain' },
  ]);
  expect(handler.getActions(hit)[0]).toEqual({
    text: 'Inventory full',
    disabled: true,
    icon: 'terrain',
  });
  test.native.getActions.mockReturnValue([{ text: 'Dig', disabled: false, icon: 'terrain' }]);
  expect(handler.getActions(hit)[0]).toEqual({ text: 'Dig', disabled: false, icon: 'terrain' });
});

it('automatically retries a transient preparation error at the same aim after a bounded delay', async () => {
  test.service.prepareBackfill.mockRejectedValueOnce(
    new Error('Ground is preparing · wait for terrain.')
  );
  await quote();
  expect(handler.getActions(hit)[0].disabled).toBe(true);
  for (let n = 0; n < 1000; n++) handler.getActions(hit);
  expect(test.service.prepareBackfill).toHaveBeenCalledTimes(1);
  test.time += 1100;
  handler.getActions(hit);
  await flush();
  expect(test.service.prepareBackfill).toHaveBeenCalledTimes(2);
  expect(handler.getActions(hit)[0].disabled).toBe(false);
});

it('shares a slow native command lifetime across the675ms cooldown and a cavity handoff', async () => {
  mesh.metadata = { isTerrainChunk: true };
  hit.pickedPoint!.x = 20;
  let finish!: () => void;
  test.native.onInteract.mockImplementation(
    () => new Promise<void>((resolve) => (finish = resolve))
  );
  const native = handler.onInteract(hit, 'F');
  test.native.canInteract.mockReturnValue(false);
  test.time += 1000;
  expect(handler.canInteract(hit)).toBe(true);
  expect(handler.getActions(hit)[0].disabled).toBe(true);
  mesh.metadata = { volumetricTerrain: true };
  hit.pickedPoint!.set(8, -3, 8);
  expect(handler.getActions(hit)[0].disabled).toBe(true);
  await handler.onInteract(hit, 'F');
  expect(test.service.prepareBackfill).not.toHaveBeenCalled();
  expect(test.production.transact).not.toHaveBeenCalled();
  finish();
  await native;
  await quote();
  expect(handler.getActions(hit)[0].disabled).toBe(false);
});

it('cancels a queued pickaxe terrain cut when the immediate Ore-only setting changes', async () => {
  test.inv.loadout.hand = { id: 'pickaxe', stackId: 'pick' };
  test.inv.items[0] = { ...test.inv.items[0], id: 'pickaxe', stackId: 'pick' };
  let contact!: (value: boolean) => void;
  test.contact.mockImplementation(() => new Promise<boolean>((resolve) => (contact = resolve)));
  const before = JSON.stringify(test.production.data),
    pending = handler.onInteract(hit);
  test.tool.oreOnly = true;
  contact(true);
  await pending;
  expect(test.production.transact).not.toHaveBeenCalled();
  expect(JSON.stringify(test.production.data)).toBe(before);
});

it('latches structural refusal at unchanged aim, then quotes a new terrain generation', async () => {
  test.service.prepareBackfill.mockRejectedValueOnce(
    new ExcavationRefused('Backfill unavailable here · choose another face.')
  );
  await quote();
  expect(handler.getActions(hit)[0].disabled).toBe(true);
  for (let i = 0; i < 4; i++) {
    test.time += 2000;
    handler.getActions(hit);
    await flush();
  }
  expect(test.service.prepareBackfill).toHaveBeenCalledTimes(1);
  mesh.metadata.terrainNormalRevision = 1;
  await quote();
  expect(test.service.prepareBackfill).toHaveBeenCalledTimes(2);
  expect(handler.getActions(hit)[0].disabled).toBe(false);
});

it('does not add another recovery interval after a slow accepted cavity stroke', async () => {
  vi.spyOn(Date, 'now').mockImplementation(() => test.time);
  await quote();
  let contact!: (ok: boolean) => void;
  test.contact.mockImplementation(() => new Promise<boolean>((resolve) => (contact = resolve)));
  const pending = handler.onInteract(hit);
  test.time += 900;
  expect(handler.getActions(hit)[0].disabled).toBe(true);
  contact(true);
  await pending;
  test.inv.shovelMode = 'Dig';
  expect(handler.getActions(hit)[0].disabled).toBe(false);
});
