import '@testing-library/jest-dom';
import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { levelStart } from '@/models/ColonyLevels';
import { BORER_LEVEL, borerParts } from '@/models/machines/BorerCrafting';
import { unitFor } from '@/models/machines/Production';
import { emptyBays } from '@/models/machines/FactoryBays';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useGuidanceStore } from '@/stores/guidanceStore';
import { useProductionStore } from '@/stores/productionStore';
import { machineSectionTarget } from '@/views/gui/hubNavigation';
import OrePipelineGuide from '@/views/gui/OrePipelineGuide.vue';
import QuestJournal from '@/views/gui/QuestJournal.vue';
import BorerPanel from '@/views/gui/BorerPanel.vue';
import FactoryBays from '@/views/gui/FactoryBays.vue';

const site = {
  id: 'floor',
  blueprintId: 'industrial_factory_01',
  factoryLayout: 1 as const,
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'borer-test',
};
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  useBuildingStore().placedBuildings.push(site);
  useProductionStore().ready = true;
  useColonyStore().data.xp = levelStart(BORER_LEVEL);
});
afterEach(() => {
  cleanup();
  machineSectionTarget.value = null;
});

it('opens the first TBM-1 job from ore guidance and previews the paid kit line at an empty factory', async () => {
  const pipeline = render(OrePipelineGuide);
  await fireEvent.click(pipeline.getByTestId('open-borer-quests'));
  const guidance = useGuidanceStore();
  expect(guidance.selectedQuestId).toBe('borer-workshop');
  guidance.openJournal('borer-kit');
  const journal = render(QuestJournal);
  await fireEvent.click(journal.getByRole('button', { name: 'Open factory' }));
  expect(guidance.journalOpen).toBe(false);
  const floor = render(FactoryBays, { props: { siteId: site.id } });
  expect(floor.getByTestId('factory-starter').hasAttribute('open')).toBe(true);
  expect(floor.getByTestId('factory-starter-select').getAttribute('data-value')).toBe('borer');
  expect(floor.getByTestId('factory-starter').textContent).toContain('79.5 kW');
  expect(useProductionStore().data.units[site.id]?.bays).toBeUndefined();
});

it('quotes only remaining cuts and selects an idle press without spending or replacing active work', async () => {
  const state = useProductionStore().data;
  const machine = unitFor(state, site.id);
  machine.bays = emptyBays();
  machine.bays[0] = { kind: 'press', recipeId: 'craft_wire', batches: 2, progress: 5 };
  machine.bays[3] = { kind: 'press', batches: 0, progress: 0 };
  state.completed[borerParts.cutter_disc.recipe] = 3;
  useGuidanceStore().openJournal('borer-cutter-disc');
  const journal = render(QuestJournal);
  expect(journal.getByRole('region', { name: 'Craft recipe requirements' }).textContent).toContain(
    '× 5 batches'
  );
  await fireEvent.click(journal.getByRole('button', { name: 'Open factory' }));
  const floor = render(FactoryBays, { props: { siteId: site.id } });
  expect(floor.getByTestId('factory-recipe').getAttribute('data-value')).toBe(
    borerParts.cutter_disc.recipe
  );
  expect(floor.getByTestId('factory-order-summary').textContent).toContain('20 Iron');
  expect(machine.bays[0]).toMatchObject({ recipeId: 'craft_wire', batches: 2, progress: 5 });
  expect(machine.bays[3].batches).toBe(0);
});

it('points from a locked Terr-C dock to the next workshop quest, with no early install action', async () => {
  const dock = { ...site, id: 'dock', blueprintId: 'excavator_01' };
  useBuildingStore().placedBuildings.push(dock);
  useColonyStore().data.xp = levelStart(4);
  const gui = render(BorerPanel, { props: { siteId: 'dock' } });
  await fireEvent.click(gui.getByRole('button', { name: /Tunnel borer/ }));
  expect(gui.queryByTestId('borer-install')).toBeNull();
  const link = gui.getByTestId('borer-project');
  expect(link.textContent).toContain('0 / 8');
  await fireEvent.click(link);
  expect(useGuidanceStore().selectedQuestId).toBe('borer-workshop');
});

it('quotes existing workshop stock, committed deliveries and in-flight kit inputs once', () => {
  const machine = unitFor(useProductionStore().data, site.id);
  machine.bays = emptyBays();
  machine.bays[1] = {
    kind: 'assembler',
    recipeId: borerParts.borer_kit.recipe,
    batches: 1,
    progress: 0,
    received: { cutter_disc: 6 },
  };
  machine.stock = { iron: 6, maintenance_kit: 2, crawler_drive: 2, guidance_array: 1 };
  machine.belts = [{ from: 0, to: 1, item: 'cutter_disc', cargo: { quantity: 1, progress: 1 } }];
  useGuidanceStore().openJournal('borer-kit');
  const journal = render(QuestJournal);
  const bill = journal.getByRole('region', { name: 'Craft recipe requirements' });
  expect(bill.textContent).toContain('7 / 8 available');
  expect(bill.textContent).toContain('6 / 6 available');
  expect(bill.textContent).toContain('selected factory stock');
  expect(machine.belts[0].cargo?.quantity).toBe(1);
});

it('remembers a completed drive quest while in the cab, and announces it when the player exits', async () => {
  const { default: GameNotifications } = await import('@/views/gui/GameNotifications.vue');
  const { useQuestStore } = await import('@/stores/questStore');
  const { newBorer } = await import('@/models/machines/Borer');
  useBuildingStore().placedBuildings.push({ ...site, id: 'dock', blueprintId: 'excavator_01' });
  const view = render(GameNotifications, { props: { defer: true } });
  const s = useProductionStore().data;
  unitFor(s, 'dock').borer = { ...newBorer(site.position, 0), driven: 3, strokes: 3 };
  await view.rerender({ defer: true });
  await waitFor(() => expect(useQuestStore().completed).toContain('borer-drive'));
  expect(view.queryByText('Cut a tunnel entrance')).toBeNull();
  await view.rerender({ defer: false });
  expect(view.getByText('Cut a tunnel entrance')).toBeTruthy();
});

it('clears the previous vein when a kit comes back to the dock', async () => {
  const { newBorer } = await import('@/models/machines/Borer');
  const { nextTick } = await import('vue');
  useBuildingStore().placedBuildings.push({ ...site, id: 'dock', blueprintId: 'excavator_01' });
  const s = useProductionStore().data;
  unitFor(s, 'dock').borer = newBorer(site.position, 0, 'old');
  const panel = render(BorerPanel, { props: { siteId: 'dock' } });
  const picker = () => panel.getByTestId('borer-target') as HTMLSelectElement;
  expect(picker().value).toBe('old');
  delete s.units.dock.borer;
  await nextTick();
  expect(picker().value).toBe('');
});

it('persists installed tunnel targets immediately, skips same choice and restores a failed choice', async () => {
  const { vi } = await import('vitest');
  const { newBorer } = await import('@/models/machines/Borer');
  const { candidatesNear, discoverOre, newOreState } = await import('@/models/terrain/UndergroundOre');
  const { useBorerStore } = await import('@/stores/borerStore');
  const dock = { ...site, id: 'dock', blueprintId: 'excavator_01' };
  useBuildingStore().placedBuildings.push(dock);
  const p = useProductionStore(), cab = useBorerStore();
  const ore = candidatesNear({x:12,y:0,z:12},48,()=>0).filter(d => Math.hypot(d.center.x,d.center.z)<90).slice(0,2);
  p.data.ore = discoverOre(newOreState(),ore);
  unitFor(p.data,'dock').borer = newBorer(dock.position,0);
  const save = vi.spyOn(cab,'setTarget').mockImplementation(async(id,target)=>{p.data.units[id].borer!.targetId=target||undefined;return true;});
  const panel=render(BorerPanel,{props:{siteId:'dock',embedded:true}});
  const picker=panel.getByTestId('borer-target') as HTMLSelectElement;
  await fireEvent.update(picker,ore[0].id);
  expect(p.data.units.dock.borer?.targetId).toBe(ore[0].id);
  expect(save).toHaveBeenCalledTimes(1);
  await fireEvent.change(picker);
  expect(save).toHaveBeenCalledTimes(1);
  save.mockImplementationOnce(async()=>{cab.message='Target save failed · retry';return false;});
  await fireEvent.update(picker,ore[1].id);
  expect(picker.value).toBe(ore[0].id);
  expect(p.data.units.dock.borer?.targetId).toBe(ore[0].id);
  expect(panel.queryByTestId('borer-save-target')).toBeNull();
  expect(panel.getByTestId('borer-truck')).toBeVisible();
  expect(panel.getByTestId('borer-store')).toBeVisible();
  save.mockRestore();
});
