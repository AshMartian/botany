import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import Crosshair from '@/views/gui/Crosshair.vue';
import GameplayActionDock from '@/views/gui/GameplayActionDock.vue';
import { useAppStore } from '@/stores/appStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useGuidanceStore } from '@/stores/guidanceStore';
import { crosshairService } from '@/services/CrosshairService';

function renderHud() {
  return render({
    components: { Crosshair, GameplayActionDock },
    template: '<Crosshair /><GameplayActionDock />',
  });
}
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  useAppStore().isWorldLoading = false;
  usePlayerStore().interactions = [{ key: 'F', text: 'Open habitat', priority: 1 }];
});
afterEach(() => vi.restoreAllMocks());
it('keeps one desktop action with both its keyboard shortcut and mouse activation', async () => {
  useAppStore().isMobile = false;
  const view = renderHud(),
    act = vi.spyOn(crosshairService, 'interact').mockReturnValue(true);
  const dock = view.getByRole('group', { name: 'Tools and target actions' });
  expect(dock.contains(view.getByRole('group', { name: 'Target actions' }))).toBe(true);
  expect(view.getAllByText('Open habitat')).toHaveLength(1);
  expect(
    view.getByRole('button', { name: 'Open habitat' }).querySelector('kbd[data-key=F]')
  ).not.toBeNull();
  expect(view.getAllByRole('button', { name: 'Open habitat' })).toHaveLength(1);
  await fireEvent.click(view.getByText('Open habitat'));
  expect(act).toHaveBeenCalledExactlyOnceWith('F');
});
it('uses the inventory resource icon in a compact caption while preserving the complete accessible name', () => {
  useAppStore().isMobile = true;
  usePlayerStore().publishInteractions([
    {
      key: 'F',
      text: 'Dig · +1 regolith',
      displayText: 'Dig',
      resourceItemId: 'regolith',
      resourceDelta: 1,
      priority: 1,
    },
  ]);
  const view = renderHud(),
    button = view.getByRole('button', { name: 'Dig · +1 regolith' });
  expect(button.querySelector('.action-label > span:first-child')?.textContent).toBe('Dig');
  expect(button.querySelector('.resource-quantity')?.textContent?.trim()).toBe('+1');
  expect(button.querySelector('.resource-quantity')?.getAttribute('data-delta')).toBe('1');
  const image = button.querySelector('img[data-item-id="regolith"]') as HTMLImageElement;
  expect(image.getAttribute('src')).toBe('/resources/graphics/textures/items/regolith.jpg');
  expect(image.getAttribute('alt')).toBe('');
  usePlayerStore().publishInteractions([
    {
      key: 'F',
      text: 'Dig · +1 regolith',
      displayText: 'Collect',
      resourceItemId: 'soil',
      priority: 1,
    },
  ]);
  expect(usePlayerStore().interactions[0]).toMatchObject({
    displayText: 'Collect',
    resourceItemId: 'soil',
  });
});
it('keeps one interactive mobile action in the shared dock and dispatches the offered key once', async () => {
  useAppStore().isMobile = true;
  const view = renderHud(),
    act = vi.spyOn(crosshairService, 'interact').mockReturnValue(true);
  const target = view.getByRole('group', { name: 'Target actions' });
  expect(target.classList.contains('side')).toBe(true);
  expect(target.classList.contains('docked')).toBe(true);
  expect(view.getByRole('group', { name: 'Tools and target actions' }).contains(target)).toBe(true);
  expect(view.getAllByRole('button', { name: 'Open habitat' })).toHaveLength(1);
  expect(view.container.querySelectorAll('.crosshair-tooltip')).toHaveLength(1);
  expect(view.container.querySelector('.crosshair-container .crosshair-tooltip')).toBeNull();
  expect(
    view.getByRole('button', { name: 'Open habitat' }).querySelector('.input-binding-hint')
  ).toBeNull();
  await fireEvent.click(view.getByRole('button', { name: 'Open habitat' }));
  expect(act).toHaveBeenCalledExactlyOnceWith('F');
  expect(usePlayerStore().interactions).toEqual([{ key: 'F', text: 'Open habitat', priority: 1 }]);
  expect(useInventoryStore().items).toEqual([]);
});
it('retains accessible placement reason and explicit safe controls on touch screens', async () => {
  useAppStore().isMobile = true;
  const building = useBuildingStore(),
    players = usePlayerStore();
  building.isPlacing = true;
  building.canPlace = false;
  building.placementError = 'Ground changed. Review the site support.';
  players.interactions = [
    { key: 'F', text: '(Cannot Place)', priority: 10, disabled: true },
    { key: 'R', text: 'Rotate', priority: 10 },
    { key: 'X', text: 'Cancel', priority: 10 },
  ];
  const before = JSON.stringify(players.interactions),
    view = renderHud();
  const act = vi.spyOn(crosshairService, 'interact').mockReturnValue(true);
  expect(view.getByRole('alert').textContent).toContain('Ground changed');
  expect(view.getAllByRole('status', { name: 'Placement controls' })).toHaveLength(1);
  const place = view.getByRole('button', { name: '(Cannot Place)' }) as HTMLButtonElement;
  expect(place.disabled).toBe(true);
  await fireEvent.click(place);
  expect(act).not.toHaveBeenCalled();
  expect(view.getByRole('button', { name: 'Rotate' })).toBeTruthy();
  await fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
  expect(act).toHaveBeenCalledExactlyOnceWith('X');
  expect(building.canPlace).toBe(false);
  expect(JSON.stringify(players.interactions)).toBe(before);
  expect(useInventoryStore().items).toEqual([]);
});
it('does not expose a stale mobile action while the quest journal owns input', async () => {
  useAppStore().isMobile = true;
  const view = renderHud(),
    guidance = useGuidanceStore();
  guidance.openJournal();
  await nextTick();
  expect(view.queryByRole('group', { name: 'Target actions' })).toBeNull();
  expect(view.queryByRole('button', { name: 'Open habitat' })).toBeNull();
  guidance.closeJournal();
  await nextTick();
  expect(view.getAllByRole('button', { name: 'Open habitat' })).toHaveLength(1);
});
