import { ColonyDraft } from '@/services/ColonySession';
import { initial } from '@/models/ColonyState';
import { Tool } from '@/models/inventory/Tool';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { PickingInfo, Vector3, type AbstractMesh } from '@babylonjs/core';
import { newExcavation } from '@/models/terrain/ExcavationState';
import { newOreState } from '@/models/terrain/UndergroundOre';
import { useExcavationToolStore } from '@/stores/excavationToolStore';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useColonyStore } from '@/stores/colonyStore';

const fake = vi.hoisted(() => ({ cut: vi.fn(), prepareCut: vi.fn() }));
vi.mock('@/services/ExcavationService', () => ({ excavationService: () => fake }));
import { VolumetricExcavationHandler } from '@/services/interactionHandlers/VolumetricExcavationHandler';

function hit(volume = true): PickingInfo {
  const picked = new PickingInfo();
  picked.pickedPoint = Vector3.Zero();
  picked.pickedMesh = {
    metadata: volume ? { volumetricTerrain: true } : { isTerrainChunk: true },
  } as AbstractMesh;
  return picked;
}

beforeEach(() => {
  vi.restoreAllMocks();
  fake.cut.mockReset();
  fake.prepareCut.mockReset().mockResolvedValue(undefined);
  localStorage.clear();
  setActivePinia(createPinia());
  useProductionStore().ready = true;
  useExcavationToolStore().ready = true;
  useInventoryStore().items = [
    {
      ...new Tool('auger').serialize(),
      position: { type: 'hotbar', index: 0 },
      stackId: 'test-auger',
    },
  ];
  vi.spyOn(Date, 'now').mockReturnValue(10000000);
});

describe('manual excavation interaction safeguards', () => {
  it('requires the enabled tool for both native terrain and already excavated walls', async () => {
    const handler = new VolumetricExcavationHandler();
    expect(handler.canInteract(hit())).toBe(true);
    expect(handler.canInteract(hit(false))).toBe(true);
    useInventoryStore().setActiveHotbarSlot(1);
    expect(handler.canInteract(hit())).toBe(false);
    expect(handler.canInteract(hit(false))).toBe(false);
    await handler.onInteract(hit());
    expect(fake.cut).not.toHaveBeenCalled();
  });

  it.each(['switch', 'transfer'])(
    'rechecks the auger inside the transaction after a queued %s',
    async (action) => {
      const production = useProductionStore(),
        inv = useInventoryStore();
      vi.spyOn(production, 'transact').mockImplementation(async (operation) => {
        if (action === 'switch') inv.setActiveHotbarSlot(2);
        expect(() =>
          operation({
            production: production.data,
            items: action === 'transfer' ? [] : [...inv.items],
            colony: new ColonyDraft(initial()),
            polarSpent: {},
          })
        ).toThrow(/Field Auger/);
        return false;
      });
      await new VolumetricExcavationHandler().onInteract(hit());
      expect(fake.cut).not.toHaveBeenCalled();
    }
  );

  it('persists cooldown proportional to exact output volume and enforces it after reload', async () => {
    const production = useProductionStore();
    const inventory = useInventoryStore();
    const xpBefore = useColonyStore().data.xp;
    const transact = vi.spyOn(production, 'transact').mockImplementation(async (operation) => {
      const draft = {
        production: JSON.parse(JSON.stringify(production.data)),
        items: [...inventory.items],
        colony: new ColonyDraft(initial()),
        polarSpent: {},
      };
      production.message = operation(draft);
      production.data = draft.production;
      inventory.items = draft.items;
      return true;
    });
    fake.cut.mockReturnValue({
      state: { ...newExcavation(), removedVolume: 12 },
      removedVolume: 12,
      regolithVolume: 12,
      removedRegions: {},
      regolith: 3,
      ore: newOreState(),
      oreItems: {},
    });
    const handler = new VolumetricExcavationHandler(),
      report = vi.fn();
    await handler.onInteract(hit(), 'F', report);
    expect(report).toHaveBeenCalledExactlyOnceWith([{ itemId: 'regolith', delta: 3 }]);
    expect(production.data.excavation?.manualReadyAt).toBe(10003000);
    expect(
      inventory.items.filter((i) => i.id !== 'auger').reduce((n, item) => n + item.quantity, 0)
    ).toBe(3);
    production.data = JSON.parse(JSON.stringify(production.data));
    vi.mocked(Date.now).mockReturnValue(10000500);
    expect(handler.getActions()[0].cooldown).toMatchObject({ readyAt: 10003000, durationMs: 3000 });
    const reloaded = new VolumetricExcavationHandler();
    expect(reloaded.getInteractionText()[0]).toBe('Bore');
    expect(reloaded.getActions(hit())[0]).toMatchObject({
      text: 'Bore',
      disabled: true,
      icon: 'auger',
      cooldown: { readyAt: 10003000, durationMs: 2500 },
    });
    vi.mocked(Date.now).mockReturnValue(10001000);
    expect(reloaded.getActions()[0].cooldown).toMatchObject({
      readyAt: 10003000,
      durationMs: 2500,
    });
    expect(reloaded.canInteract(hit())).toBe(true);
    await reloaded.onInteract(hit());
    expect(transact).toHaveBeenCalledTimes(1);
    expect(fake.cut).toHaveBeenCalledTimes(1);
    expect(useColonyStore().data.xp).toBe(xpBefore + 3);
  });

  it('rechecks durable cooldown inside a queued transaction before previewing or granting stock', async () => {
    const production = useProductionStore();
    vi.spyOn(production, 'transact').mockImplementation(async (operation) => {
      const draft = {
        production: {
          ...production.data,
          excavation: { ...newExcavation(), manualReadyAt: 10001000 },
        },
        items: [...useInventoryStore().items],
        colony: new ColonyDraft(initial()),
        polarSpent: {},
      };
      expect(() => operation(draft)).toThrow(/cooling/);
      return false;
    });
    await new VolumetricExcavationHandler().onInteract(hit());
    expect(fake.cut).not.toHaveBeenCalled();
    expect(useInventoryStore().items.map((i) => i.id)).toEqual(['auger']);
  });

  it('keeps one disabled Bore offer during an asynchronous commit, blocks re-entry and clears pending on failure', async () => {
    const production = useProductionStore();
    let finish: (success: boolean) => void = () => undefined;
    const transact = vi.spyOn(production, 'transact').mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        })
    );
    const handler = new VolumetricExcavationHandler(),
      report = vi.fn();
    const pending = handler.onInteract(hit(), 'F', report);
    expect(handler.canInteract(hit())).toBe(true);
    expect(handler.getActions(hit())).toEqual([
      expect.objectContaining({
        text: 'Bore',
        displayText: 'Bore',
        icon: 'auger',
        disabled: true,
        cooldown: { readyAt: 0, durationMs: 0, pending: true },
      }),
    ]);
    await handler.onInteract(hit(), 'F', report);
    expect(transact).toHaveBeenCalledTimes(1);
    finish(false);
    await pending;
    expect(handler.getActions(hit())[0]).toMatchObject({ text: 'Bore', disabled: false });
    expect(handler.getActions(hit())[0].cooldown).toBeUndefined();
    expect(report).not.toHaveBeenCalled();
  });

  it('awards no progression XP when a previewed grant fails to commit', async () => {
    const production = useProductionStore();
    const xpBefore = useColonyStore().data.xp;
    fake.cut.mockReturnValue({
      state: { ...newExcavation(), removedVolume: 12 },
      removedVolume: 12,
      regolithVolume: 12,
      removedRegions: {},
      regolith: 3,
      ore: newOreState(),
      oreItems: {},
    });
    vi.spyOn(production, 'transact').mockImplementation(async (operation) => {
      operation({
        production: JSON.parse(JSON.stringify(production.data)),
        items: [...useInventoryStore().items],
        colony: new ColonyDraft(initial()),
        polarSpent: {},
      });
      return false;
    });
    const report = vi.fn();
    await new VolumetricExcavationHandler().onInteract(hit(), 'F', report);
    expect(report).not.toHaveBeenCalled();
    expect(useColonyStore().data.xp).toBe(xpBefore);
    expect(production.data.excavation).toBeUndefined();
  });
});

it('reports worker failure without entering the inventory transaction or modifying terrain', async () => {
  fake.prepareCut.mockRejectedValueOnce(
    new Error('Terrain worker failed · existing terrain retained.')
  );
  const production = useProductionStore(),
    before = JSON.stringify(production.data);
  const save = vi.spyOn(production, 'transact');
  await new VolumetricExcavationHandler().onInteract(hit());
  expect(save).not.toHaveBeenCalled();
  expect(fake.cut).not.toHaveBeenCalled();
  expect(JSON.stringify(production.data)).toBe(before);
  expect(useExcavationToolStore().status).toMatch(/retained/);
});
