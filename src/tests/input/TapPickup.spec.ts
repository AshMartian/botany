import '@/stores/terrainStore';
import 'fake-indexeddb/auto';
import { expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { Color3, MeshBuilder, NullEngine, PickingInfo, Scene, Vector3 } from '@babylonjs/core';
import { usePlayerStore } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { Tool } from '@/models/inventory/Tool';
import { crosshairService } from '@/services/CrosshairService';
import WorldDropService from '@/services/WorldDropService';

it('collects the exact overflow ore pile on arrival, without using a shovel or a remote target', async () => {
  setActivePinia(createPinia());
  const engine = new NullEngine(),
    scene = new Scene(engine);
  globalThis.scene = scene;
  const player = usePlayerStore();
  player.setPlayerId('tap-drop');
  player.addPlayer('tap-drop', Color3.White());
  const foot = MeshBuilder.CreateBox('playerFoot_tap-drop', {}, scene);
  const inventory = useInventoryStore();
  await inventory.initializeInventory('tap-drop');
  await inventory.addItem('tap-drop', new Tool('shovel'));
  await inventory.equipItem('tap-drop', inventory.getItemById('shovel')!.stackId);
  await crosshairService.init();
  try {
    const root = WorldDropService.spawnOreDrop(scene, new Vector3(3, 0, 0), 'iron_ore', 3)!;
    const hit = new PickingInfo();
    hit.hit = true;
    hit.pickedMesh = root.getChildMeshes()[0];
    hit.pickedPoint = root.position.clone();
    foot.position.x = -5;
    expect(crosshairService.pickupTapped(hit)).toBe(false);
    expect(root.metadata.quantity).toBe(3);
    foot.position.x = 0;
    expect(crosshairService.pickupTapped(hit)).toBe(true);
    await vi.waitFor(() => expect(inventory.getItemById('iron_ore')?.quantity).toBe(3));
    await vi.waitFor(() => expect(root.isDisposed()).toBe(true));
    expect(inventory.loadout.hand?.id).toBe('shovel');
    expect(crosshairService.pickupTapped(hit)).toBe(false);
    hit.pickedMesh = MeshBuilder.CreateGround('ground', {}, scene);
    hit.pickedMesh.metadata = { isTerrainChunk: true };
    expect(crosshairService.pickupTapped(hit)).toBe(false);
  } finally {
    crosshairService.dispose();
    scene.dispose();
    engine.dispose();
  }
});
