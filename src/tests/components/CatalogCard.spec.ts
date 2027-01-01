import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { createPinia, setActivePinia } from 'pinia';
import CatalogCard from '@/views/gui/CatalogCard.vue';
import StructureMarket from '@/views/gui/StructureMarket.vue';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { showBlueprint } from '@/services/BlueprintTurntable';

vi.mock('@/services/BlueprintTurntable', () => ({ showBlueprint: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function pointer(target: Element, type: string, x: number, y: number, kind = 'mouse', id = 1) {
  const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
  Object.defineProperties(event, { pointerId: { value: id }, pointerType: { value: kind } });
  return fireEvent(target, event);
}
function fixture() {
  const model = vi.fn();
  const ui = render(CatalogCard, { props: { previewId: 'lamp', model } });
  const card = ui.getByRole('button');
  card.setPointerCapture = vi.fn();
  return { ui, card, model };
}
it('shares the turntable and disposes a preview only when the design changes or unmounts', async () => {
  const dispose = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.mocked(showBlueprint).mockReturnValue(dispose);
  const { ui, model, card } = fixture();
  expect(showBlueprint).toHaveBeenCalledWith(card.querySelector('canvas'), model);
  await ui.rerender({ model: vi.fn() });
  expect(dispose).not.toHaveBeenCalled();
  await ui.rerender({ previewId: 'chair' });
  expect(dispose).toHaveBeenCalledTimes(1);
  ui.unmount();
  expect(dispose).toHaveBeenCalledTimes(2);
});
it('preserves click and keyboard activation, and emits one world drop without a follow-up click', async () => {
  const { ui, card } = fixture();
  await pointer(card, 'pointerdown', 13, 10);
  await pointer(card, 'pointermove', 15, 13);
  await pointer(card, 'pointerup', 15, 13);
  await fireEvent.click(card, { detail: 1 });
  expect(ui.emitted().carry).toBeUndefined();
  await pointer(card, 'pointerdown', 13, 10);
  await pointer(card, 'pointermove', 140, 70, 'mouse', 2);
  await pointer(card, 'pointermove', 43, 60);
  await pointer(card, 'pointerup', 50, 75);
  await fireEvent.click(card, { detail: 1 });
  await fireEvent.click(card, { detail: 0 });
  expect(ui.emitted().click).toHaveLength(2);
  expect(ui.emitted().carry).toEqual([
    [{ phase: 'move', x: 43, y: 60 }],
    [{ phase: 'drop', x: 50, y: 75 }],
  ]);
});
it('keeps native touch scrolling and lets the grip drag vertically', async () => {
  const { ui, card } = fixture();
  const grip = card.querySelector('.handle');
  if (!grip) throw Error('Missing grip');
  expect(grip.childElementCount).toBe(0);
  await pointer(card, 'pointerdown', 12, 50, 'touch');
  await pointer(card, 'pointermove', 12, 100, 'touch');
  await pointer(card, 'pointercancel', 12, 100, 'touch');
  expect(ui.emitted().carry).toBeUndefined();
  await pointer(grip, 'pointerdown', 12, 100, 'touch');
  await pointer(card, 'pointermove', 12, 50, 'touch');
  await pointer(card, 'pointercancel', 12, 30, 'touch');
  await pointer(card, 'lostpointercapture', 12, 30, 'touch');
  expect(ui.emitted().carry).toEqual([
    [{ phase: 'move', x: 12, y: 50 }],
    [{ phase: 'cancel', x: 12, y: 30 }],
  ]);
});
it('cancels an active drag on Escape without dropping later', async () => {
  const { ui, card } = fixture();
  await pointer(card, 'pointerdown', 12, 50);
  await pointer(card, 'pointermove', 70, 52);
  await fireEvent.keyDown(window, { key: 'Escape' });
  await pointer(card, 'pointerup', 70, 52);
  expect(ui.emitted().carry).toEqual([
    [{ phase: 'move', x: 70, y: 52 }],
    [{ phase: 'cancel', x: 12, y: 50 }],
  ]);
});
it('leaves shortage details accessible and lets the player plan without queueing or purchasing', async () => {
  setActivePinia(createPinia());
  const queue = vi.spyOn(useProductionStore(), 'queueSupply');
  const before = JSON.stringify({
    sites: useBuildingStore().placedBuildings,
    pack: useInventoryStore().items,
  });
  const ui = render(StructureMarket, {
    props: { current: 'replicator_01', open: true, locked: false },
  });
  const card = ui.getByTestId('blueprint-industrial_factory_01');
  card.setPointerCapture = vi.fn();
  await fireEvent.click(card);
  expect(card.classList.contains('unfunded')).toBe(true);
  expect(ui.getByTestId('blueprint-cost').dataset.blueprintId).toBe('industrial_factory_01');
  expect(ui.emitted().choose).toBeUndefined();
  expect(ui.queryByRole('button', { name: /^(Plan|Preview) in 3D$/ })).toBeNull();
  const build = ui.getByRole('button', { name: 'Build Industrial Factory in 3D' });
  expect(build).toBe(ui.getByTestId('build-blueprint-industrial_factory_01'));
  expect(card.contains(build)).toBe(false);
  expect(build.parentElement).toBe(card.parentElement);
  await pointer(card, 'pointerdown', 120, 160);
  await pointer(card, 'pointermove', 40, 60);
  expect(ui.getByTestId('structure-market').classList.contains('dragging')).toBe(true);
  await pointer(card, 'pointerup', 20, 50);
  expect(ui.emitted().carry).toEqual([
    ['industrial_factory_01', { phase: 'move', x: 40, y: 60 }],
    ['industrial_factory_01', { phase: 'drop', x: 20, y: 50 }],
  ]);
  await fireEvent.focus(card);
  await fireEvent.click(build);
  expect(ui.emitted().choose).toEqual([['industrial_factory_01']]);
  expect(queue).not.toHaveBeenCalled();
  expect(
    JSON.stringify({ sites: useBuildingStore().placedBuildings, pack: useInventoryStore().items })
  ).toBe(before);
});
