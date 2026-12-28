import '@/stores/terrainStore';
import { MeshBuilder, NullEngine, PickingInfo, Scene } from '@babylonjs/core';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { usePlayerStore } from '@/stores/playerStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { productionItem, unitFor } from '@/models/machines/Production';
import { WorksiteInteractionHandler } from '@/services/interactionHandlers/WorksiteInteractionHandler';
import crosshair, { collectPrompt } from '@/services/CrosshairService';

beforeEach(async () => {
  setActivePinia(createPinia());
  globalThis.scene = new Scene(new NullEngine());
  await crosshair.init();
});
afterEach(() => {
  crosshair.dispose();
  globalThis.scene.getEngine().dispose();
  vi.restoreAllMocks();
});

it('uses F, E and Q for ordered offers and checks disabled and stale targets before acting', () => {
  const run = vi.fn();
  crosshair.registerInteractionHandler({
    canInteract: () => true,
    getActions: () => [
      { text: 'Inspect', icon: 'info', targetId: 'new' },
      { text: 'Collect', icon: 'collect', disabled: true },
      { text: 'Turn on', icon: 'power' },
    ],
    onInteract: run,
  });
  usePlayerStore().publishInteractions([
    { key: 'F', text: 'Inspect', priority: 1, targetId: 'old' },
    { key: 'E', text: 'Collect', priority: 1 },
    { key: 'Q', text: 'Turn on', priority: 1 },
  ]);
  expect(crosshair.interact('F')).toBe(false);
  expect(crosshair.interact('E')).toBe(false);
  crosshair.pressKey('Q');
  expect(run).toHaveBeenCalledExactlyOnceWith(null, 'Q', expect.any(Function));
});

it('does not let a lower priority terrain label displace a site action', () => {
  const prompts: ReturnType<typeof usePlayerStore>['interactions'] = [];
  collectPrompt(prompts, 'Open build menu', 'F', 15);
  collectPrompt(prompts, 'Collect Regolith', 'F', 1);
  expect(prompts.map((p) => p.text)).toEqual(['Open build menu']);
});

it('accounts for inbound cargo, blocks duplicate delivery, and rejects removed sites', async () => {
  const production = useProductionStore();
  const id = 'site_array';
  const mesh = MeshBuilder.CreateBox('ghost_survey_test', {}, globalThis.scene);
  mesh.metadata = { buildingId: id, worksite: true };
  const hit = new PickingInfo();
  hit.pickedMesh = mesh;
  const handler = new WorksiteInteractionHandler();
  const position = { x: 0, y: 0, z: 0 };
  production.data.worksites = {
    [id]: {
      building: {
        id,
        blueprintId: 'solar_array_01',
        placedByPlayerId: 'test',
        position,
        globalPosition: position,
        rotation: { x: 0, y: 0, z: 0, w: 1 },
      },
      required: { iron: 1, wire: 2, solar_cell: 2 },
      delivered: { wire: 1 },
      fill: 0,
    },
  };
  const delivery = vi.spyOn(production, 'deliverWorksite').mockResolvedValue(true);
  const second = () => handler.getActions(hit)[1];
  expect(second().disabled).toBe(true);
  useInventoryStore().items.push({
    ...productionItem('iron', 2),
    stackId: 'i',
    position: { type: 'inventory', index: 0 },
  });
  expect(second().disabled).toBe(false);
  const truck = unitFor(production.data, 'truck');
  Object.assign(truck, { destinationId: id, cargo: { itemId: 'iron', quantity: 1 } });
  expect(second().disabled).toBe(true);
  delete production.data.units.truck.cargo;
  expect(second().disabled).toBe(false);
  await Promise.all([handler.onInteract(hit, 'E'), handler.onInteract(hit, 'E')]);
  expect(delivery).toHaveBeenCalledExactlyOnceWith(id, true);
  delete production.data.worksites[id];
  expect(handler.canInteract(hit)).toBe(false);
  await handler.onInteract(hit, 'F');
  expect(useBuildingStore().worldBuild).toBeNull();
});
