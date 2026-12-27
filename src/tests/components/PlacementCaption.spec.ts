import '@/stores/terrainStore';
import { beforeEach, it, expect, vi } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { render } from '@testing-library/vue';
import { nextTick } from 'vue';
import CrosshairTooltip from '@/views/gui/CrosshairTooltip.vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMaterialStore } from '@/stores/materialStore';
import { usePlayerStore } from '@/stores/playerStore';
let available = 3;
beforeEach(() => {
  setActivePinia(createPinia());
  available = 3;
  const b = useBuildingStore();
  b.isPlacing = true;
  b.canPlace = false;
  b.selectedBlueprintId = 'hauler_01';
  b.earthworksPreview = { ...b.earthworksPreview, regolithNeeded: 1 };
  vi.spyOn(useMaterialStore(), 'count').mockImplementation(() => available);
  usePlayerStore().interactions = [
    { key: 'F', text: '(Need 1 Regolith to Fill)', priority: 10 },
    { key: 'R', text: 'Rotate', priority: 10 },
    { key: 'X', text: 'Cancel', priority: 10 },
  ];
});
it('prioritizes the real safety reason and suppresses fill hints that are already funded', async () => {
  const b = useBuildingStore(),
    p = usePlayerStore();
  b.placementError = 'Choose untouched terrain for earthworks';
  const view = render(CrosshairTooltip, { props: { placement: true } });
  expect(view.getByText('(Cannot Place)')).toBeTruthy();
  expect(view.queryByText(/Need 1/)).toBeNull();
  expect(view.getByText('Rotate')).toBeTruthy();
  b.placementError = null;
  await nextTick();
  expect(view.getByText('(Cannot Place)')).toBeTruthy();
  expect(b.canPlace).toBe(false);
  expect(p.interactions[0].text).toBe('(Need 1 Regolith to Fill)');
});
it('keeps a quantitative hint only for an actual Regolith shortfall and gives route causes precedence', async () => {
  const b = useBuildingStore(),
    p = usePlayerStore();
  b.earthworksPreview = { ...b.earthworksPreview, regolithNeeded: 4 };
  p.interactions[0].text = '(Need 4 Regolith to Fill)';
  const view = render(CrosshairTooltip);
  expect(view.getByText('(Need 4 Regolith to Fill)')).toBeTruthy();
  available = 0;
  p.interactions[0].text = 'Clear the route';
  await nextTick();
  expect(view.getByText('(Cannot Place)')).toBeTruthy();
  expect(p.interactions[0].text).toBe('Clear the route');
});
it('includes the building base cost but does not charge kit-covered materials twice', async () => {
  const b = useBuildingStore();
  b.selectedBlueprintId = 'replicator_01';
  const view = render(CrosshairTooltip);
  expect(view.getByText('(Need 1 Regolith to Fill)')).toBeTruthy();
  b.placingFromInventoryStackId = 'funded-kit';
  await nextTick();
  expect(view.getByText('(Cannot Place)')).toBeTruthy();
  expect(b.canPlace).toBe(false);
});
