import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, expect, it, vi } from 'vitest';
import { usePlayerStore } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { WorldDropInteractionHandler } from '@/services/WorldDropService';
import { collectionRig } from '../../../scripts/animation/collection-audit';

afterEach(() => vi.restoreAllMocks());

it.each(['success', 'jump', 'full-pack'] as const)(
  'inventory follows rendered hand contact: %s',
  async (mode) => {
    setActivePinia(createPinia());
    usePlayerStore().setPlayerId('hand-contact-' + mode);
    const inventory = useInventoryStore();
    await inventory.initializeInventory('hand-contact-' + mode);
    let clock = 1;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const rig = await collectionRig();
    const handler = new WorldDropInteractionHandler();
    const report = vi.fn();
    const grant = vi.spyOn(inventory, 'addItem');
    if (mode === 'full-pack') vi.spyOn(inventory, 'maxInventorySize', 'get').mockReturnValue(0);
    rig.target.metadata = {
      isWorldDrop: true,
      itemType: 'regolith',
      quantity: 3,
      dropId: rig.target.name,
    };
    try {
      const result = handler.onInteract(rig.hit, 'F', report);
      const duplicate = handler.onInteract(rig.hit, 'F', report);
      await duplicate;
      for (let ms = 0; ms < 370; ms += 10) {
        clock = 1 + ms;
        rig.reset();
        rig.motion(undefined, mode === 'jump' && ms === 120);
        rig.scene.onAfterRenderObservable.notifyObservers(rig.scene);
      }
      expect(grant).not.toHaveBeenCalled();
      if (mode !== 'jump') {
        clock = 381;
        rig.reset();
        rig.motion();
        await Promise.resolve();
        expect(grant).not.toHaveBeenCalled();
        rig.scene.onAfterRenderObservable.notifyObservers(rig.scene);
      }
      await result;
      expect(inventory.getItemById('regolith')?.quantity ?? 0).toBe(mode === 'success' ? 3 : 0);
      expect(rig.target.isDisposed()).toBe(mode === 'success');
      if (mode === 'success')
        expect(report).toHaveBeenCalledExactlyOnceWith([{ itemId: 'regolith', delta: 3 }]);
      else {
        expect(report).not.toHaveBeenCalled();
        expect(rig.target.metadata.quantity).toBe(3);
      }
    } finally {
      rig.dispose();
    }
  }
);
