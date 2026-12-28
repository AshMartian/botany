import { beforeEach, it, expect, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { tapGameplayMouse } from '@/models/playerSelf/Controller';
import { crosshairService } from '@/services/CrosshairService';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { Tool } from '@/models/inventory/Tool';
beforeEach(() => setActivePinia(createPinia()));
it.each(['pickaxe', 'shovel', 'auger', 'scanner', 'survey_controller'] as const)(
  '%s cannot activate on a generic world click',
  (id) => {
    const inv = useInventoryStore();
    inv.items = [
      { ...new Tool(id).serialize(), stackId: 'held', position: { type: 'hotbar', index: 0 } },
    ];
    usePlayerStore().publishInteractions([{ key: 'F', text: 'Dig', icon: 'terrain', priority: 1 }]);
    const act = vi.spyOn(crosshairService, 'interact').mockReturnValue(true);
    tapGameplayMouse(0);
    expect(act).not.toHaveBeenCalled();
    act.mockRestore();
  }
);
it('a machine action remains available with a shovel equipped', () => {
  const inv = useInventoryStore();
  inv.items = [
    { ...new Tool('shovel').serialize(), stackId: 'held', position: { type: 'hotbar', index: 0 } },
  ];
  usePlayerStore().publishInteractions([
    { key: 'F', text: 'Open Replicator', icon: 'console', priority: 1 },
  ]);
  const act = vi.spyOn(crosshairService, 'interact').mockReturnValue(true);
  tapGameplayMouse(0);
  expect(act).toHaveBeenCalledWith('F');
  act.mockRestore();
});
