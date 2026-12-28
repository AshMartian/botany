import '@/stores/terrainStore';
import { beforeEach, expect, it } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { render } from '@testing-library/vue';
import { nextTick } from 'vue';
import Crosshair from '@/views/gui/Crosshair.vue';
import GameplayActionDock from '@/views/gui/GameplayActionDock.vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { productionItem } from '@/models/machines/Production';
const reason =
  'Choose untouched terrain for earthworks; existing foundation modules remain supported.';
function renderHud() {
  return render({
    components: { Crosshair, GameplayActionDock },
    template: '<Crosshair /><GameplayActionDock />',
  });
}
beforeEach(() => {
  setActivePinia(createPinia());
  const b = useBuildingStore();
  b.isPlacing = true;
  b.selectedBlueprintId = 'storage_depot_01';
  b.placementError = reason;
  b.canPlace = false;
  usePlayerStore().interactions = [
    { key: 'F', text: '(Cannot Place)', priority: 10 },
    { key: 'R', text: 'Rotate', priority: 10 },
    { key: 'X', text: 'Cancel', priority: 10 },
  ];
});
it('keeps the authoritative reason and controls separate without changing placement or inventory', () => {
  const b = useBuildingStore(),
    view = renderHud();
  expect(view.getByRole('alert').textContent).toContain(reason);
  expect(view.getByRole('alert').textContent).toContain('outside Terr-C’s active excavation area');
  expect(view.getByRole('status', { name: 'Placement controls' }).textContent).toContain(
    '(Cannot Place)'
  );
  expect(b.canPlace).toBe(false);
  expect(b.placementError).toBe(reason);
  expect(useInventoryStore().items).toEqual([]);
});
it('uses the placement layout while holding a tool and restores the tool prompt only after recovery', async () => {
  const b = useBuildingStore(),
    pack = useInventoryStore();
  pack.items = [
    { ...productionItem('pickaxe', 1), stackId: 'tool', position: { type: 'hotbar', index: 0 } },
  ];
  const view = renderHud();
  expect(
    view.getByRole('status', { name: 'Placement controls' }).classList.contains('working')
  ).toBe(false);
  b.selectedBlueprintId = 'replicator_01';
  await nextTick();
  expect(view.queryByText(/outside Terr-C/)).toBeNull();
  b.placementError = null;
  await nextTick();
  expect(view.queryByRole('alert')).toBeNull();
  expect(view.container.querySelector('.crosshair-tooltip.working')).toBeTruthy();
  expect(b.canPlace).toBe(false);
  expect(pack.items[0].quantity).toBe(1);
});
