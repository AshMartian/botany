import '@/stores/terrainStore';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { render, fireEvent } from '@testing-library/vue';
import { nextTick } from 'vue';
import GuidanceHud from '@/views/gui/GuidanceHud.vue';
import { useAppStore } from '@/stores/appStore';
import { useGuidanceStore } from '@/stores/guidanceStore';
import { useNavigationStore } from '@/stores/navigationStore';
import { useBuildingStore } from '@/stores/buildingStore';

beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  vi.stubGlobal('scene', undefined);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  useAppStore().isWorldLoading = false;
  useAppStore().isPlayerSpawned = true;
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('keeps a single recoverable journal control when all guidance layers are hidden', async () => {
  const view = render(GuidanceHud),
    guidance = useGuidanceStore();
  expect(view.getAllByTestId('guidance-hud')).toHaveLength(1);
  expect(view.getByTestId('tracked-quest').textContent).toContain('Gather your first feedstock');
  for (const id of ['toggle-quest-hud', 'toggle-waypoints', 'toggle-entrances']) {
    await fireEvent.click(view.getByTestId(id));
    expect(view.getByTestId(id).getAttribute('aria-pressed')).toBe('false');
  }
  expect(view.queryByTestId('tracked-quest')).toBeNull();
  expect(view.getByTestId('open-quest-journal')).toBeTruthy();
  await fireEvent.click(view.getByTestId('open-quest-journal'));
  expect(guidance.journalOpen).toBe(true);
  expect(view.getByTestId('guidance-hud').style.display).toBe('none');
  guidance.closeJournal();
  await nextTick();
  expect(view.getByTestId('guidance-hud').style.display).not.toBe('none');
  await fireEvent.click(view.getByTestId('toggle-quest-hud'));
  expect(view.getByTestId('tracked-quest')).toBeTruthy();
});

it('hides a waypoint presentation without deleting its destination and clears only on explicit action', async () => {
  const navigation = useNavigationStore();
  navigation.setWaypoint({ x: 3100, z: 4700 }, 'Remote habitat', 'arrival');
  const view = render(GuidanceHud);
  const saved = localStorage.getItem('terraform-navigation-v1');
  expect(view.getByTestId('guidance-waypoint').textContent).toContain('Remote habitat');
  await fireEvent.click(view.getByTestId('toggle-waypoints'));
  expect(view.queryByTestId('guidance-waypoint')).toBeNull();
  expect(localStorage.getItem('terraform-navigation-v1')).toBe(saved);
  await fireEvent.click(view.getByTestId('toggle-waypoints'));
  await fireEvent.click(view.getByRole('button', { name: /Remote habitat/ }));
  expect(useAppStore().mapOpen).toBe(true);
  expect(navigation.waypoint).toEqual({ x: 3100, z: 4700 });
  useAppStore().mapOpen = false;
  await nextTick();
  await fireEvent.click(view.getByRole('button', { name: 'Clear waypoint' }));
  expect(navigation.waypoint).toBeNull();
});

it('opens the selected quest without allowing a placement to open a competing modal', async () => {
  const view = render(GuidanceHud),
    guidance = useGuidanceStore(),
    buildings = useBuildingStore();
  await fireEvent.click(view.getByTestId('tracked-quest'));
  expect(guidance.selectedObjective?.id).toBe('gather');
  guidance.closeJournal();
  await nextTick();
  vi.spyOn(buildings, 'isPlacementPending', 'get').mockReturnValue(true);
  await fireEvent.click(view.getByTestId('open-quest-journal'));
  expect(guidance.journalOpen).toBe(false);
});

it('honors the journal keyboard shortcut while preserving typing and modal visibility', async () => {
  const view = render({
    components: { GuidanceHud },
    template: '<GuidanceHud /><input aria-label="Typing fixture" />',
  });
  const guidance = useGuidanceStore();
  await fireEvent.keyDown(view.getByRole('textbox'), { code: 'KeyJ' });
  expect(guidance.journalOpen).toBe(false);
  await fireEvent.keyDown(window, { code: 'KeyJ', repeat: true });
  expect(guidance.journalOpen).toBe(false);
  await fireEvent.keyDown(window, { code: 'KeyJ' });
  expect(guidance.journalOpen).toBe(true);
  await fireEvent.keyDown(window, { code: 'KeyJ' });
  expect(guidance.journalOpen).toBe(false);
  useAppStore().mapOpen = true;
  await nextTick();
  await fireEvent.keyDown(window, { code: 'KeyJ' });
  expect(guidance.journalOpen).toBe(false);
});

it('accepts an iPad keyboard key when the physical code is unavailable', async () => {
  render(GuidanceHud);
  const guidance = useGuidanceStore();
  await fireEvent.keyDown(window, { key: 'j', code: 'Unidentified' });
  expect(guidance.journalOpen).toBe(true);
  guidance.closeJournal();
  await nextTick();
  await fireEvent.keyDown(window, { key: 'j', code: '', metaKey: true });
  expect(guidance.journalOpen).toBe(false);
});

it('starts as a compact mobile strip and keeps preferences when its controls collapse', async () => {
  useAppStore().isMobile = true;
  const navigation = useNavigationStore();
  navigation.setWaypoint({ x: 3100, z: 4700 }, 'Home');
  const view = render(GuidanceHud);
  expect(view.queryByTestId('toggle-quest-hud')).toBeNull();
  expect(view.getAllByTestId('tracked-quest')).toHaveLength(1);
  expect(view.getByTestId('guidance-waypoint').textContent).toContain('Home');
  await fireEvent.click(view.getByRole('button', { name: 'Show guidance controls' }));
  expect(view.getAllByTestId('tracked-quest')).toHaveLength(1);
  await fireEvent.click(view.getByTestId('toggle-quest-hud'));
  await fireEvent.click(view.getByRole('button', { name: 'Hide guidance controls' }));
  expect(view.queryByTestId('tracked-quest')).toBeNull();
  expect(view.queryByTestId('toggle-quest-hud')).toBeNull();
  expect(view.getByTestId('open-quest-journal')).toBeTruthy();
  expect(useGuidanceStore().questsVisible).toBe(false);
  expect(navigation.waypoint).toEqual({ x: 3100, z: 4700 });
});
