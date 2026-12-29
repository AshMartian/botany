import '@/stores/terrainStore';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { NullEngine, Scene, Mesh, Vector3 } from '@babylonjs/core';
import { render, fireEvent } from '@testing-library/vue';
import { nextTick } from 'vue';
import { knownOreRows, oreTargetHint } from '@/models/machines/OreSurveyPresentation';
import { storagePresentation } from '@/models/machines/StoragePresentation';
import { newOreState, type OreDeposit } from '@/models/terrain/UndergroundOre';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useSurveyToolStore } from '@/stores/surveyToolStore';
import { Tool } from '@/models/inventory/Tool';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useMachineStore } from '@/stores/machineStore';
import { useNavigationStore } from '@/stores/navigationStore';
import { useGuidanceStore } from '@/stores/guidanceStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useQuestStore } from '@/stores/questStore';
import OreSurveyPanel from '@/views/gui/OreSurveyPanel.vue';
import ExcavatorWorkPanel from '@/views/gui/ExcavatorWorkPanel.vue';
import OrePipelineGuide from '@/views/gui/OrePipelineGuide.vue';
import { machineSectionTarget, finishMachineSection } from '@/views/gui/hubNavigation';
vi.mock('@/models/terrain/OreCoordinates', async (original) => {
  const actual = await original<typeof import('@/models/terrain/OreCoordinates')>();
  return {
    ...actual,
    engineToOre: (point: { x: number; y: number; z: number }) =>
      new Vector3(point.x, point.y, point.z),
    oreToEngine: (deposit: OreDeposit) =>
      deposit.frame === 'north'
        ? null
        : new Vector3(deposit.center.x, deposit.center.y, deposit.center.z),
    oreGeographicPoint: (deposit: OreDeposit) => deposit.geographicCenter ?? deposit.center,
  };
});
let engine: NullEngine, scene: Scene;
const deposit = (patch: Partial<OreDeposit> = {}): OreDeposit => ({
  id: 'ore-v1:raster:0:0',
  itemId: 'iron_ore',
  center: { x: 12, y: -8, z: 12 },
  radius: 3.7,
  capacity: 48,
  spent: 0,
  surfaceY: 0,
  frame: 'raster',
  geographicCenter: { x: 320, y: -8, z: 640 },
  ...patch,
});
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  engine = new NullEngine();
  scene = new Scene(engine);
  globalThis.scene = scene;
  usePlayerStore().setPlayerId('ore-ui');
  new Mesh('playerFoot_ore-ui', scene);
  if (machineSectionTarget.value) finishMachineSection(machineSectionTarget.value);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
  vi.restoreAllMocks();
  if (machineSectionTarget.value) finishMachineSection(machineSectionTarget.value);
});
it('reads only known records and applies projected reach, vertical and travel states without changing geology', () => {
  const ore = newOreState();
  ore.deposits = {
    near: deposit({ id: 'near', center: { x: 1000, y: -8, z: 1000 } }),
    close: deposit({ id: 'close', center: { x: 3, y: -8, z: 0 } }),
    far: deposit({ id: 'far', center: { x: 25, y: -8, z: 0 } }),
    deep: deposit({ id: 'deep', center: { x: 10, y: -25, z: 0 } }),
    exhausted: deposit({ id: 'exhausted', spent: 48 }),
    away: deposit({ id: 'away', frame: 'north' }),
  };
  const before = JSON.stringify(ore);
  const rows = knownOreRows(ore, { x: 0, y: 0, z: 0 }, (d) =>
    d.id === 'away' ? null : d.id === 'near' ? { x: 6, y: -24, z: 0 } : d.center
  );
  expect(rows.find((r) => r.deposit.id === 'near')).toMatchObject({
    distance: 6,
    vertical: 24,
    assignable: true,
  });
  expect(Object.fromEntries(rows.map((r) => [r.deposit.id, r.state]))).toMatchObject({
    close: 'too-close',
    far: 'too-far',
    deep: 'too-deep',
    exhausted: 'exhausted',
    away: 'away',
  });
  expect(rows.at(-1)?.deposit.id).toBe('away');
  expect(
    knownOreRows(undefined, { x: 0, y: 0, z: 0 }, () => {
      throw Error('No hidden candidates may be queried');
    })
  ).toEqual([]);
  expect(JSON.stringify(ore)).toBe(before);
});
it('retains remote and older-map history without promising that travel can reactivate a saved vein', () => {
  const ore = newOreState();
  ore.deposits = {
    remote: deposit({ id: 'remote', frame: 'north' }),
    older: deposit({ id: 'older', frame: undefined }),
  };
  const before = JSON.stringify(ore);
  const rows = knownOreRows(ore, { x: 0, y: 0, z: 0 }, () => null);
  for (const row of rows) {
    expect(row.assignable).toBe(false);
    expect(oreTargetHint(row)).toContain('another region or on an older terrain map');
    expect(oreTargetHint(row)).toContain('survey or choose a local vein');
    expect(oreTargetHint(row)).not.toContain('Travel back');
  }
  expect(JSON.stringify(ore)).toBe(before);
});
it('represents both raw ore types as minerals in the shared available-storage projection', () => {
  const p = useProductionStore();
  p.data.units.zone = { stock: { iron_ore: 12, silica_ore: 8, wire: 3 }, progress: 0, batches: 0 };
  const view = storagePresentation({ id: 'zone', blueprintId: 'storage_depot_01' }, p.data);
  expect(view.used).toBe(23);
  expect(view.groups.map((g) => g.quantity)).toEqual([20, 0, 3]);
});
it('promotes survey and recovery to core lessons, keeps two ore automation projects optional, accepts actual recovery and haul receipts, and requires both real refinery batches', () => {
  const p = useProductionStore(),
    q = useQuestStore();
  p.data.ore = newOreState();
  p.data.ore.deposits[deposit().id] = deposit();
  const lesson = (id: string) => q.objectives.find((row) => row.id === id)?.complete;
  expect(q.objectives.filter((row) => !row.optional)).toHaveLength(37);
  expect(q.objectives.filter((row) => row.chapter === 'deep-resources')).toHaveLength(4);
  expect(
    q.objectives
      .filter((row) => row.chapter === 'deep-resources' && row.optional)
      .map((row) => row.id)
  ).toEqual(['ore-logistics', 'ore-refining']);
  expect(lesson('ore-survey')).toBe(true);
  expect(lesson('ore-extraction')).toBe(false);
  p.data.ore.loose[deposit().id] = 4;
  p.data.units.c = { stock: { iron_ore: 4 }, progress: 0, batches: 0 };
  expect(lesson('ore-extraction')).toBe(false);
  expect(lesson('ore-logistics')).toBe(false);
  p.data.ore.deposits[deposit().id].spent = 1;
  expect(lesson('ore-extraction')).toBe(true);
  p.data.hauled = 100;
  p.data.ore.delivered.iron_ore = 3;
  expect(lesson('ore-logistics')).toBe(false);
  p.data.ore.delivered.silica_ore = 1;
  expect(lesson('ore-logistics')).toBe(true);
  p.data.completed.refine_iron = 10;
  p.data.completed.refine_silicon = 10;
  expect(lesson('ore-refining')).toBe(false);
  p.data.completed.refine_iron_ore = 1;
  expect(lesson('ore-refining')).toBe(false);
  p.data.completed.refine_silica_ore = 1;
  expect(lesson('ore-refining')).toBe(true);
  q.remember();
  p.data.ore = newOreState();
  p.data.completed = {};
  expect(
    q.objectives.filter((row) => row.chapter === 'deep-resources').every((row) => row.complete)
  ).toBe(true);
  expect(q.next?.id).toBe('starter-shovel');
});
it('directs new surveys to crafted equipped equipment while retaining saved records during background commits', async () => {
  const p = useProductionStore(),
    inventory = useInventoryStore(),
    tool = useSurveyToolStore();
  p.ready = true;
  p.pending = 1;
  p.data.ore = newOreState();
  p.data.ore.deposits[deposit().id] = deposit();
  const survey = vi.spyOn(p, 'surveyOre');
  const before = JSON.stringify(p.data),
    beforeItems = JSON.stringify(inventory.items),
    beforeXp = useColonyStore().data.xp;
  const view = render(OreSurveyPanel);
  expect(view.queryByTestId('ore-survey-button')).toBeNull();
  expect(view.getByRole('list', { name: 'Known underground ore veins' })).toBeTruthy();
  await fireEvent.click(view.getByRole('button', { name: 'Craft Portable Scanner' }));
  expect(useBuildingStore().activeTab).toBe('craft');
  expect(useBuildingStore().searchQuery).toBe('Portable Scanner');
  expect(survey).not.toHaveBeenCalled();
  expect(JSON.stringify(p.data)).toBe(before);
  expect(JSON.stringify(inventory.items)).toBe(beforeItems);
  expect(useColonyStore().data.xp).toBe(beforeXp);
  // This owned-tool unit fixture exercises Equip wiring; it is not a crafted grant.
  inventory.items = [
    {
      ...new Tool('scanner').serialize(),
      stackId: 'owned-scanner',
      position: { type: 'inventory', index: 0 },
    },
  ];
  const equip = vi.spyOn(tool, 'equipScanner').mockResolvedValue();
  await nextTick();
  expect(view.queryByRole('button', { name: 'Craft Portable Scanner' })).toBeNull();
  await fireEvent.click(view.getByRole('button', { name: 'Equip Portable Scanner' }));
  expect(equip).toHaveBeenCalledOnce();
  expect(survey).not.toHaveBeenCalled();
  expect(JSON.stringify(p.data)).toBe(before);
  expect(useColonyStore().data.xp).toBe(beforeXp);
  expect(view.getAllByRole('button', { name: 'Mark surface waypoint' })).toHaveLength(1);
});
it('marks a projected surface address and keeps loading, exhausted and other-region records explicit', async () => {
  const p = useProductionStore();
  p.ready = false;
  const view = render(OreSurveyPanel);
  expect(view.getByRole('button', { name: 'Retry saved survey' })).toBeTruthy();
  expect(view.queryByTestId('ore-survey-button')).toBeNull();
  expect(view.queryByRole('list', { name: 'Known underground ore veins' })).toBeNull();
  expect(view.getByText('Loading saved ore records…')).toBeTruthy();
  p.data.ore = newOreState();
  p.data.ore.deposits = {
    depleted: deposit({ id: 'depleted', spent: 48 }),
    away: deposit({ id: 'away', frame: 'north' }),
  };
  p.ready = true;
  await nextTick();
  expect(view.container.textContent).toContain('Vein exhausted');
  expect(view.container.textContent).toContain('Another region');
  await fireEvent.click(view.getAllByRole('button', { name: 'Mark surface waypoint' })[0]);
  expect(useNavigationStore().waypoint).toEqual({ x: 320, z: 640 });
  delete p.data.ore.deposits.depleted;
  await nextTick();
  expect(view.getByTestId('ore-survey-away').textContent).toContain('older terrain map');
  expect(view.getByTestId('ore-survey-away').textContent).toContain('History is retained');
  expect(view.container.textContent).not.toContain('Follow a surface waypoint back');
});
it('assigns ore with own-flight controls, reports a full/depleted buffer, then restores local patterns without changing stock', async () => {
  const p = useProductionStore(),
    b = useBuildingStore(),
    m = useMachineStore();
  p.ready = true;
  p.pending = 1;
  p.data.ore = newOreState();
  p.data.ore.deposits[deposit().id] = deposit();
  b.placedBuildings = [
    {
      id: 'c',
      blueprintId: 'excavator_01',
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'ore-ui',
    },
  ];
  p.data.units.c = { stock: { iron_ore: 32 }, batches: 0, progress: 0 };
  m.openMachine('c', 'excavator_01');
  const assign = vi.spyOn(p, 'assignOre').mockImplementation(async (id, target) => {
    if (target) p.data.units[id].oreDepositId = deposit().id;
    else delete p.data.units[id].oreDepositId;
    p.message = 'Collection target saved.';
    return true;
  });
  const view = render(ExcavatorWorkPanel);
  await fireEvent.click(view.getByRole('combobox', { name: 'Collection target' }));
  await fireEvent.click(view.getByRole('option', { name: /Iron Ore/ }));
  expect((view.getByTestId('save-excavator-resource-target') as HTMLButtonElement).disabled).toBe(
    false
  );
  await fireEvent.submit(
    view.getByTestId('save-excavator-resource-target').closest('form') as HTMLFormElement
  );
  expect(assign).toHaveBeenCalledWith('c', 'iron_ore');
  expect(view.queryByLabelText('Excavation pattern')).toBeNull();
  expect(view.getByTestId('excavator-ore-full').textContent).toContain('32 / 32');
  p.data.ore.deposits[deposit().id].spent = 48;
  await nextTick();
  expect(view.getByTestId('excavator-target-hint').textContent).toContain('exhausted');
  await fireEvent.click(view.getByRole('combobox', { name: 'Collection target' }));
  await fireEvent.click(view.getByRole('option', { name: /Local regolith/ }));
  await fireEvent.submit(
    view.getByTestId('save-excavator-resource-target').closest('form') as HTMLFormElement
  );
  expect(assign).toHaveBeenLastCalledWith('c', null);
  expect(view.getByLabelText('Excavation pattern')).toBeTruthy();
  expect(p.data.units.c.stock).toEqual({ iron_ore: 32 });
});
it('summarizes real ore milestones and opens the canonical journal without a duplicate checklist or recipe payment', async () => {
  const m = useMachineStore(),
    b = useBuildingStore(),
    p = useProductionStore(),
    g = useGuidanceStore();
  p.ready = true;
  p.data.ore = newOreState();
  m.openMachine('terr_a', 'terr_a');
  const before = JSON.stringify(p.data),
    view = render(OrePipelineGuide);
  const beforeItems = JSON.stringify(useInventoryStore().items),
    beforeXp = useColonyStore().data.xp;
  g.journalView = 'list';
  expect(view.getByTestId('ore-pipeline-progress').textContent).toBe('0 / 4');
  expect(view.container.querySelector('[data-testid^="ore-lesson-"]')).toBeNull();
  await fireEvent.click(view.getByRole('button', { name: 'Open ore quests' }));
  expect(m.isOpen).toBe(false);
  expect(g.journalOpen).toBe(true);
  expect(g.selectedQuestId).toBe('ore-survey');
  expect(g.journalView).toBe('detail');
  expect(g.submittedIds).toEqual([]);
  expect(JSON.stringify(p.data)).toBe(before);
  expect(useQuestStore().objectives.find((row) => row.id === 'ore-extraction')?.complete).toBe(
    false
  );
  p.data.ore.deposits[deposit().id] = deposit();
  await nextTick();
  expect(view.getByTestId('ore-pipeline-progress').textContent).toBe('1 / 4');
  expect(useQuestStore().objectives.find((row) => row.id === 'ore-extraction')?.complete).toBe(
    false
  );
  const afterSurvey = JSON.stringify(p.data);
  await fireEvent.click(view.getByRole('button', { name: 'Ore refining recipes' }));
  expect(g.selectedQuestId).toBe('ore-refining');
  expect(g.journalView).toBe('detail');
  expect(b.isBuildModeActive).toBe(false);
  expect(JSON.stringify(p.data)).toBe(afterSurvey);
  expect(g.submittedIds).toEqual([]);
  expect(JSON.stringify(useInventoryStore().items)).toBe(beforeItems);
  expect(useColonyStore().data.xp).toBe(beforeXp);
});
it('opens the same journal from Terr-A colony controls after closing its machine console', async () => {
  const ColonyPanel = (await import('@/views/gui/ColonyPanel.vue')).default;
  const m = useMachineStore(),
    p = useProductionStore(),
    g = useGuidanceStore();
  m.openMachine('terr_a', 'terr_a');
  const before = JSON.stringify(p.data);
  const view = render(ColonyPanel, {
    global: {
      stubs: { HabitatPlan: true, ResidentRoster: true, RobotWorkshop: true, CrewRigs: true },
    },
  });
  expect(view.queryByTestId('quest-guide')).toBeNull();
  await fireEvent.click(view.getByRole('button', { name: 'Open quest journal' }));
  expect(m.isOpen).toBe(false);
  expect(g.journalOpen).toBe(true);
  expect(g.submittedIds).toEqual([]);
  expect(JSON.stringify(p.data)).toBe(before);
});
it('keeps assigned ore production separate from an exhausted local-regolith ledger and exposes access work', async () => {
  const ProductionPanel = (await import('@/views/gui/ProductionPanel.vue')).default;
  const p = useProductionStore(),
    b = useBuildingStore(),
    m = useMachineStore();
  b.placedBuildings = [
    {
      id: 'c',
      blueprintId: 'excavator_01',
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'ore-ui',
    },
  ];
  m.openMachine('c', 'excavator_01');
  p.ready = true;
  p.data.ore = newOreState();
  p.data.ore.deposits[deposit().id] = deposit();
  p.data.ore.loose[deposit().id] = 6;
  p.data.units.c = {
    stock: { iron_ore: 2 },
    progress: 1,
    batches: 0,
    oreDepositId: deposit().id,
    oreCursor: 3,
  };
  p.data.groundSpent['regolith-v1:0:0'] = 360;
  p.data.groundCapacity = { 'regolith-v1:0:0': 360 };
  const view = render(ProductionPanel);
  expect(view.getByTestId('ore-production-reserve').textContent).toContain('48 / 48 raw units');
  expect(view.getByTestId('ore-access-progress').textContent).toContain('3 /');
  expect(view.container.textContent).toContain('6.00 m³ exposed');
  expect(view.getByRole('combobox', { name: 'Resource' }).getAttribute('data-value')).toBe(
    'iron_ore'
  );
  expect(view.container.textContent).not.toContain('regolith remaining');
});
it('queues rover route and cargo recovery through background commits while preserving the live cargo guard', async () => {
  const ProductionPanel = (await import('@/views/gui/ProductionPanel.vue')).default;
  const p = useProductionStore(),
    b = useBuildingStore(),
    m = useMachineStore();
  p.ready = true;
  p.pending = 1;
  b.placedBuildings = ['hauler_01', 'excavator_01', 'storage_depot_01'].map(
    (blueprintId, index) => ({
      id: ['d', 'c', 's'][index],
      blueprintId,
      position: { x: index * 12, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'ore-ui',
    })
  );
  p.data.units.d = {
    stock: {},
    batches: 0,
    progress: 0,
    sourceId: 'c',
    destinationId: 's',
    itemId: 'iron_ore',
  };
  m.openMachine('d', 'hauler_01');
  let finish: (() => void) | undefined;
  const completion = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const configure = vi.spyOn(p, 'configureRoute').mockImplementation(async () => {
    await completion;
    return true;
  });
  const recover = vi.spyOn(p, 'transfer').mockResolvedValue(true);
  const view = render(ProductionPanel),
    save = view.getByRole('button', { name: 'Save transport route' }) as HTMLButtonElement;
  expect(save.disabled).toBe(false);
  await fireEvent.submit(save.closest('form') as HTMLFormElement);
  expect(configure).toHaveBeenCalledWith('d', 'c', 's', 'iron_ore');
  expect(save.disabled).toBe(true);
  p.data.units.d.cargo = { itemId: 'iron_ore', quantity: 4, remaining: 0 };
  if (!finish) throw Error('Missing route completion');
  finish();
  await completion;
  await nextTick();
  await nextTick();
  expect(save.disabled).toBe(true);
  const recovery = view.getByRole('button', {
    name: 'Recover onboard cargo to inventory',
  }) as HTMLButtonElement;
  expect(recovery.disabled).toBe(false);
  await fireEvent.click(recovery);
  expect(recover).toHaveBeenCalledWith('d', 'iron_ore', 4, 'withdraw');
});

it('points gathering steps only at discovered, unspent veins of the requested ore in this region', () => {
  const p = useProductionStore(),
    q = useQuestStore();
  p.data.ore = newOreState();
  p.data.ore.deposits = {
    depleted: deposit({ id: 'depleted', spent: 48 }),
    away: deposit({ id: 'away', frame: 'north' }),
    silica: deposit({ id: 'silica', itemId: 'silica_ore' }),
  };
  expect(q.oreTargets).toEqual({ silica_ore: { x: 320, y: -8, z: 640 } });
  const excavation = () => q.objectives.find(goal => goal.id === 'excavation');
  expect(excavation()?.waypoint).toEqual(q.oreTargets.silica_ore);
  p.data.ore.deposits.silica.spent = 48;
  expect(q.oreTargets).toEqual({});
  expect(excavation()?.waypoint).toBeUndefined();
  expect(excavation()?.detail).toContain('Regolith quarry');
  p.data.ore.deposits.silica.spent = 0;
  useBuildingStore().placedBuildings.push({
    id: 'digger',
    blueprintId: 'excavator_01',
    position: { x: 1, y: 0, z: 2 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'ore-ui',
  });
  expect(excavation()?.inspectId).toBe('digger');
  expect(excavation()?.waypoint).toBeUndefined();
});
