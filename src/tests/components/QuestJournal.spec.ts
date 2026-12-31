import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render, within } from '@testing-library/vue';
import { defineComponent, nextTick, reactive, ref, watch } from 'vue';
import type { QuestObjective } from '@/stores/questStore';
import type { Point2, WorldPoint } from '@/models/machines/Spatial';
import QuestJournal from '@/views/gui/QuestJournal.vue';
import { planCrafting } from '@/models/machines/Progression';
import { useGuidanceStore } from '@/stores/guidanceStore';
import { hubCardTarget } from '@/views/gui/hubNavigation';

const mocks = vi.hoisted(() => ({
  quests: null as unknown as {
    objectives: QuestObjective[];
    oreTargets: Record<string, { x: number; y: number; z: number }>;
    next: QuestObjective | undefined;
    warnings: string[];
    remember: ReturnType<typeof vi.fn>;
    openTarget: ReturnType<typeof vi.fn>;
  },
  buildings: null as unknown as {
    placedBuildings: Array<{
      id: string;
      blueprintId: string;
      position: WorldPoint;
      globalPosition?: WorldPoint;
    }>;
    craftBatches: number;
    activeTab: string;
    activeCategory: string;
    showAffordableOnly: boolean;
    searchQuery: string;
    cancelPlacement: ReturnType<typeof vi.fn>;
    enterBuildMode: ReturnType<typeof vi.fn>;
    openConstruction: ReturnType<typeof vi.fn>;
  },
  stock: { Iron: 0, Regolith: 3 } as Record<string, number>,
  origin: { x: 0, z: 0 } as Point2,
  setWaypoint: vi.fn(),
  closeMachine: vi.fn(),
  note: vi.fn(),
}));
vi.mock('@/stores/questStore', () => ({ useQuestStore: () => mocks.quests }));
vi.mock('@/stores/buildingStore', () => ({ useBuildingStore: () => mocks.buildings }));
vi.mock('@/stores/machineStore', () => ({
  useMachineStore: () => ({ closeMachine: mocks.closeMachine }),
}));
vi.mock('@/stores/colonyStore', () => ({
  useColonyStore: () => ({ data: { xp:0,questAwards:{} }, edit:async()=>true, waterContext: () => ({ engineOrigin: mocks.origin }) }),
}));
vi.mock('@/stores/navigationStore', () => ({
  useNavigationStore: () => ({ setWaypoint: mocks.setWaypoint }),
}));
vi.mock('@/stores/materialStore', () => ({
  useMaterialStore: () => ({
    count: (name: string) => mocks.stock[name] ?? 0,
    accessSnapshot: () => ({
      available: { iron: mocks.stock.Iron, regolith: mocks.stock.Regolith },
    }),
  }),
}));
vi.mock('@/stores/inventoryStore', () => ({
  useInventoryStore: () => ({
    getItemClass: (item: { name: string }) => ({
      getDescription: () => `Registry description for ${item.name}.`,
    }),
  }),
}));
vi.mock('@/stores/playtestStore', () => ({
  usePlaytestStore: () => ({
    record: null,
    storageMessage: '',
    note: mocks.note,
    persist: vi.fn(),
    start: vi.fn(),
    download: vi.fn(),
  }),
}));
vi.mock('@/stores/supplyStore', () => ({
  useSupplyStore: () => ({
    sources: [],
    replacements: [],
    reserves: { waterSeconds: Infinity, foodSeconds: Infinity },
    pin: vi.fn(),
  }),
}));
vi.mock('@/models/machines/MaterialAccess', () => ({
  STORAGE_ACCESS_RADIUS: 300,
  materialId: (name: string) => name.toLowerCase().replaceAll(' ', '_'),
}));
vi.mock('@/models/machines/SupplyRunway', () => ({
  duration: (seconds: number) => (Number.isFinite(seconds) ? `${seconds} s` : 'unlimited'),
}));
vi.mock('@/models/machines/Production', () => ({
  productionItemIds: () => ['iron', 'regolith'],
  productionItem: (id: string) => ({
    id,
    name: id === 'iron' ? 'Iron' : 'Regolith',
    iconPath: '/resources/item.svg',
    quantity: 1,
    stackable: true,
    maxStackSize: 100,
  }),
}));
vi.mock('@/models/building/BuildRegistry', () => ({
  BuildRegistry: {
    getById: (id: string) =>
      id === 'solar_array_01' || id === 'industrial_factory_01'
        ? {
            id,
            name: id === 'industrial_factory_01' ? 'Industrial Factory' : 'Solar Array',
            description: 'Generate colony power.',
            resourceCost: { Iron: 2 },
          }
        : undefined,
  },
}));
vi.mock('@/models/building/CraftingRecipe', () => {
  const recipe = {
    id: 'refine_iron',
    name: 'Refine Iron',
    description: 'Refine regolith into iron.',
    inputs: { Regolith: 3 },
    outputItemId: 'iron',
    outputQuantity: 1,
  };
  return {
    isRefineryRecipe: (id: string) => id === recipe.id,
    CraftingRegistry: {
      getById: (id: string) => (id === recipe.id ? recipe : id === 'assemble_field_auger' ? { ...recipe, id, name: 'Assemble Field Auger', inputs: { Iron: 3, Wire: 1, Regolith: 2 } } : undefined),
      getAllRecipes: () => [recipe],
    },
  };
});
vi.mock('@/models/machines/Progression', () => ({
  planCrafting: vi.fn(() => ({ collect: {}, gather: { Iron: 3, Wire: 1, Regolith: 2 }, steps: [{ recipeId: 'assemble_field_auger', batches: 1 }] })),
  planConstruction: () => ({
    collect: {},
    gather: { Regolith: 3 },
    steps: [{ recipeId: 'refine_iron', batches: 2 }],
  }),
}));

beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  mocks.stock = { Iron: 0, Regolith: 3 };
  mocks.origin = { x: 0, z: 0 };
  mocks.quests = reactive({
    oreTargets: {},
    objectives: [
      {
        id: 'gather',
        title: 'Gather feedstock',
        detail: 'Collect three regolith.',
        complete: true,
      },
      {
        id: 'power',
        title: 'Fund the power grid',
        detail: 'Build a Solar Array.',
        blueprintId: 'solar_array_01',
        complete: false,
      },
      {
        id: 'ore-survey',
        title: 'Survey underground ore',
        detail: 'Use Terr-A to survey a finite vein.',
        inspectId: 'terr_a',
        chapter: 'deep-resources' as const,
        optional: true,
        complete: false,
      },
      {
        id: 'replace:ice',
        title: 'Renew water supply',
        detail: 'Reach a fresh ice lens.',
        optional: true,
        complete: false,
        waypoint: { x: 42, y: 1, z: 17 },
      },
      { id: 'water', title: 'Bank a water reserve', detail: 'Store two litres.', complete: true },
    ],
    next: undefined,
    warnings: [],
    remember: vi.fn(),
    openTarget: vi.fn(),
  });
  mocks.quests.next = mocks.quests.objectives[1];
  mocks.buildings = reactive({
    placedBuildings: [],
    craftBatches: 1,
    activeTab: 'build',
    activeCategory: 'colony',
    showAffordableOnly: true,
    searchQuery: '',
    cancelPlacement: vi.fn(),
    enterBuildMode: vi.fn(),
    openConstruction: vi.fn(),
  });
  mocks.setWaypoint.mockClear();
  mocks.closeMachine.mockClear();
  mocks.note.mockClear();
  hubCardTarget.value = null;
});

function open(id = 'power') {
  useGuidanceStore().openJournal(id);
  return render(QuestJournal);
}
afterEach(() => vi.restoreAllMocks());

it('makes compact objective and Browse modes reversible without changing tracking or stock', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  try {
    const before = JSON.stringify(mocks.stock), view = open('power'), guide = view.getByTestId('quest-guide');
    expect(guide.getAttribute('data-mobile-view')).toBe('detail');
    await fireEvent.click(view.getByRole('button', { name: '← Browse all quests' }));
    expect(guide.getAttribute('data-mobile-view')).toBe('browse');
    expect(document.activeElement).toBe(view.getByRole('searchbox', { name: 'Search quests' }));
    await fireEvent.click(view.getByRole('button', { name: 'Back to objective' }));
    expect(guide.getAttribute('data-mobile-view')).toBe('detail');
    expect(view.getByTestId('quest-detail').textContent).toContain('Fund the power grid');
    expect(useGuidanceStore().trackedQuestId).toBeNull();
    expect(JSON.stringify(mocks.stock)).toBe(before);
  } finally { vi.unstubAllGlobals(); }
});
it('opens the separate quest-list route directly in Browse with visibility preferences reachable', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  try {
    const guidance = useGuidanceStore(), before = JSON.stringify(mocks.stock);
    guidance.openJournal('power', 'list');
    const view = render(QuestJournal);
    expect(view.getByTestId('quest-guide').getAttribute('data-mobile-view')).toBe('browse');
    expect(view.getByRole('searchbox', { name: 'Search quests' })).toBeTruthy();
    expect(view.getByText('On-screen guidance').closest('.quest-detail')).toBeNull();
    await fireEvent.click(view.getByText('On-screen guidance'));
    await fireEvent.click(view.getByLabelText('Quest tracker'));
    expect(guidance.questsVisible).toBe(false);
    await fireEvent.click(view.getByTestId('quest-row-power'));
    expect(view.getByTestId('quest-guide').getAttribute('data-mobile-view')).toBe('detail');
    expect(view.getByTestId('quest-detail').textContent).toContain('Fund the power grid');
    expect(JSON.stringify(mocks.stock)).toBe(before);
    expect(guidance.trackedQuestId).toBeNull();
  } finally { vi.unstubAllGlobals(); }
});

it('keeps compact crafting plans folded and height expansion changes presentation only', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  try {
    mocks.quests.warnings = ['Drinking water unavailable.'];
    const before = JSON.stringify(mocks.stock), view = open('power');
    expect(view.getByRole('region', { name: 'Current colony warnings' }).closest('details')).toBeNull();
    const plan = document.querySelector('.crafting-plan') as HTMLDetailsElement;
    expect(plan.open).toBe(false);
    await fireEvent.click(view.getByRole('button', { name: 'Expand quest journal' }));
    expect(view.getByTestId('quest-journal').classList.contains('expanded')).toBe(true);
    expect(view.getByRole('button', { name: 'Reduce quest journal height' }).getAttribute('aria-expanded')).toBe('true');
    await fireEvent.click(view.getByRole('button', { name: 'Reduce quest journal height' }));
    expect(view.getByTestId('quest-journal').classList.contains('expanded')).toBe(false);
    expect(view.queryByTestId('quest-submit')).toBeNull();
    expect(JSON.stringify(mocks.stock)).toBe(before);
  } finally { vi.unstubAllGlobals(); }
});

function focusFixture(id = 'power') {
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (
    this: HTMLElement
  ) {
    if (this.style.display === 'none') return [] as unknown as DOMRectList;
    for (let node = this.parentElement; node; node = node.parentElement) {
      if (node.style.display === 'none') return [] as unknown as DOMRectList;
    }
    return [new DOMRect(0, 0, 100, 44)] as unknown as DOMRectList;
  });
  const fixture = defineComponent({
    components: { QuestJournal },
    setup() {
      const guidance = useGuidanceStore(),
        opener = ref<HTMLButtonElement>(),
        otherAction = ref<HTMLButtonElement>(),
        otherOpen = ref(false);
      // Browsers discard focus when v-show hides the HUD. jsdom needs native blur to model that lifecycle.
      watch(
        () => guidance.journalOpen,
        (show) => {
          if (show && document.activeElement === opener.value) opener.value?.blur();
        },
        { flush: 'post' }
      );
      watch(
        otherOpen,
        async (show) => {
          if (show) {
            await nextTick();
            otherAction.value?.focus();
          }
        },
        { flush: 'post' }
      );
      const handoff = () => {
        otherOpen.value = true;
      };
      mocks.buildings.enterBuildMode.mockImplementation(handoff);
      mocks.quests.openTarget.mockImplementation(handoff);
      return { guidance, opener, otherAction, otherOpen, selectedId: id };
    },
    template:
      '<button ref="opener" v-show="!guidance.journalOpen" @click="guidance.openJournal(selectedId)">HUD quest journal opener</button><QuestJournal /><section v-if="otherOpen" role="dialog" aria-modal="true" aria-label="Destination console"><button ref="otherAction">Destination action</button></section>',
  });
  return render(fixture);
}

it.each(['button', 'Escape'])(
  'restores the real HUD opener after its v-show hide lifecycle when closing by %s',
  async (method) => {
    const view = focusFixture(),
      opener = view.getByRole('button', { name: 'HUD quest journal opener' });
    opener.focus();
    expect(document.activeElement).toBe(opener);
    await fireEvent.click(opener);
    await nextTick();
    expect(opener.style.display).toBe('none');
    const close = view.getByRole('button', { name: 'Close quest journal' });
    close.focus();
    if (method === 'button') await fireEvent.click(close);
    else await fireEvent.keyDown(close, { key: 'Escape' });
    await nextTick();
    expect(opener.style.display).not.toBe('none');
    expect(document.activeElement).toBe(opener);
  }
);

it.each(['recipe', 'console'])(
  'does not take focus back from the %s destination after closing the journal',
  async (destination) => {
    const view = focusFixture(destination === 'console' ? 'ore-survey' : 'power');
    const opener = view.getByRole('button', { name: 'HUD quest journal opener' });
    opener.focus();
    await fireEvent.click(opener);
    await nextTick();
    const restored = vi.spyOn(opener, 'focus');
    if (destination === 'recipe')
      await fireEvent.click(view.getByTestId('show-recipe-refine_iron'));
    else await fireEvent.click(view.getByRole('button', { name: 'Open ore survey' }));
    await nextTick();
    await nextTick();
    expect(document.activeElement).toBe(view.getByRole('button', { name: 'Destination action' }));
    expect(restored).not.toHaveBeenCalled();
  }
);

it('lists all live main, optional, deep-resource and replacement quests with searchable milestone views', async () => {
  const view = open();
  const list = within(view.getByRole('navigation', { name: 'Quest list' }));
  expect(list.getAllByTestId(/^quest-row-/)).toHaveLength(5);
  await fireEvent.click(view.getByRole('button', { name: 'Optional quests' }));
  expect(list.getAllByTestId(/^quest-row-/)).toHaveLength(2);
  expect(list.getByRole('button', { name: 'Survey underground ore' })).toBeTruthy();
  await fireEvent.click(view.getByRole('button', { name: 'Milestones' }));
  expect(list.getAllByTestId(/^quest-row-/)).toHaveLength(2);
  expect(list.queryByRole('button', { name: 'Fund the power grid' })).toBeNull();
  await fireEvent.click(view.getByRole('button', { name: 'All quests' }));
  await fireEvent.update(view.getByRole('searchbox', { name: 'Search quests' }), 'finite vein');
  expect(list.getAllByTestId(/^quest-row-/)).toHaveLength(1);
  expect(list.getByRole('button', { name: 'Survey underground ore' })).toBeTruthy();
});

it('tracks a selected quest and submits only an already complete milestone without changing stock', async () => {
  const view = open(),
    guidance = useGuidanceStore();
  const before = JSON.stringify(mocks.stock);
  expect(view.queryByTestId('quest-submit')).toBeNull();
  expect(guidance.submittedIds).toEqual([]);
  await fireEvent.click(view.getByRole('button', { name: 'Track quest' }));
  expect(guidance.trackedQuestId).toBe('power');
  await fireEvent.click(view.getByRole('button', { name: 'Stop tracking' }));
  expect(guidance.trackedQuestId).toBeNull();
  await fireEvent.click(view.getByTestId('quest-row-gather'));
  await fireEvent.click(view.getByTestId('quest-submit'));
  await vi.waitFor(()=>expect(guidance.submittedIds).toEqual(['gather']));
  expect(mocks.quests.remember).toHaveBeenCalledOnce();
  expect(view.queryByTestId('quest-submit')).toBeNull();
  expect(view.getByTestId('quest-detail').textContent).toContain('Turned in');
  expect(JSON.stringify(mocks.stock)).toBe(before);
});

it('shows clickable item/recipe information and closes only that information on its first Escape', async () => {
  const view = open();
  const ingredient = view.getByRole('button', { name: 'Information about Iron' });
  await fireEvent.click(ingredient);
  const info = view.getByTestId('quest-item-info');
  expect(info.textContent).toContain('Registry description for Iron');
  expect(info.textContent).toContain('3 Regolith');
  expect(info.textContent).toContain('1 Iron');
  await fireEvent.keyDown(within(info).getByRole('button', { name: 'Close item information' }), {
    key: 'Escape',
  });
  expect(view.queryByTestId('quest-item-info')).toBeNull();
  expect(view.getByRole('dialog', { name: 'Quest journal' })).toBeTruthy();
  expect(document.activeElement).toBe(ingredient);
});

it('routes a refining hint to the correct machine after closing the journal and never crafts or pays', async () => {
  const view = open(),
    guidance = useGuidanceStore();
  const close = vi.spyOn(guidance, 'closeJournal');
  const before = JSON.stringify(mocks.stock);
  await fireEvent.click(view.getByTestId('show-recipe-refine_iron'));
  expect(guidance.journalOpen).toBe(false);
  expect(hubCardTarget.value).toBeNull();
  expect(mocks.quests.openTarget).toHaveBeenCalledWith(expect.objectContaining({
    blueprintId: 'refinery_01', orderRecipe: 'refine_iron',
  }));
  expect(close.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.quests.openTarget.mock.invocationCallOrder[0]
  );
  expect(JSON.stringify(mocks.stock)).toBe(before);
});

it('includes the actual processing recipe even when the quest has no construction blueprint', async () => {
  mocks.quests.objectives.push({
    id: 'processing',
    title: 'Run your first automatic batch',
    detail: 'Choose Iron at the Refinery and load the required inputs.',
    complete: false,
  });
  const view = open('processing');
  expect(
    view.getByRole('region', { name: 'Quest resource and recipe references' }).textContent
  ).toContain('3 Regolith');
  expect(view.getByTestId('show-recipe-refine_iron')).toBeTruthy();
  expect(view.queryByRole('region', { name: 'Blueprint resource requirements' })).toBeNull();
  expect(view.queryByTestId('quest-submit')).toBeNull();
});

it('marks the existing objective destination with its label and re-enables waypoint display', async () => {
  const view = open('replace:ice'),
    guidance = useGuidanceStore();
  guidance.waypointsVisible = false;
  await fireEvent.click(view.getByTestId('quest-destination'));
  expect(mocks.setWaypoint).toHaveBeenCalledWith(
    { x: 42, y: 1, z: 17 },
    'Renew water supply',
    'replace:ice'
  );
  expect(guidance.waypointsVisible).toBe(true);
  expect(guidance.journalOpen).toBe(false);
});

it.each(['north', 'south'] as const)(
  'retains an explicitly saved %s canonical destination without assuming native cap gameplay',
  async (chart) => {
    mocks.origin = { x: 100, z: 200 };
    mocks.buildings.placedBuildings = [
      {
        id: 'cap-machine',
        blueprintId: 'replicator_01',
        position: { x: 0, y: 3, z: chart === 'north' ? -16 : 16 },
        globalPosition: { x: 9216, y: 3, z: chart === 'north' ? 8 : 9208 },
      },
    ];
    mocks.quests.objectives.push({
      id: 'processing',
      title: 'Run an automatic batch',
      detail: 'Use the existing processor.',
      inspectId: 'cap-machine',
      complete: false,
    });
    const view = open('processing');
    await fireEvent.click(view.getByTestId('quest-destination'));
    expect(mocks.setWaypoint).toHaveBeenCalledWith(
      expect.objectContaining({
        x: expect.closeTo(9216, 6),
        y: 3,
        z: chart === 'north' ? 8 : 9208,
      }),
      'Run an automatic batch',
      'processing'
    );
  }
);

it('preserves a known saved global destination and does not invent an unbuilt or stale inspected site', async () => {
  const view = open('power');
  expect(view.queryByTestId('quest-destination')).toBeNull();
  mocks.origin = { x: 0, z: 8 };
  mocks.buildings.placedBuildings = [
    {
      id: 'solar-site',
      blueprintId: 'solar_array_01',
      position: { x: 1, y: 0, z: 2 },
      globalPosition: { x: 17000, y: 4, z: 900 },
    },
  ];
  await nextTick();
  await fireEvent.click(view.getByTestId('quest-destination'));
  expect(mocks.setWaypoint).toHaveBeenCalledWith(
    { x: 17000, y: 4, z: 900 },
    'Fund the power grid',
    'power'
  );
  useGuidanceStore().openJournal('power');
  mocks.quests.objectives[1].inspectId = 'missing-inspected-machine';
  await nextTick();
  expect(view.queryByTestId('quest-destination')).toBeNull();
});

it('distinguishes an earned water milestone from a current shortage and displays session-only storage failures', async () => {
  mocks.quests.next = {
    ...mocks.quests.objectives[4],
    title: 'Restore drinking water',
    complete: false,
  };
  mocks.quests.warnings = ['Drinking water unavailable.'];
  const view = open('water');
  useGuidanceStore().storageMessage = 'Guidance changes are available for this session.';
  await nextTick();
  expect(view.getByText('Current priority: Restore drinking water')).toBeTruthy();
  expect(
    view.getByText(
      'This milestone was earned earlier. Your colony needs this service restored now.'
    )
  ).toBeTruthy();
  expect(view.getByTestId('guidance-storage-message').textContent).toContain('this session');
  expect(view.getByRole('region', { name: 'Current colony warnings' }).textContent).toContain(
    'Drinking water unavailable'
  );
});

it('uses the same visibility preferences and closes the journal on Escape', async () => {
  const view = open(),
    guidance = useGuidanceStore();
  await fireEvent.click(view.getByLabelText('Quest tracker'));
  await fireEvent.click(view.getByLabelText('Waypoints'));
  await fireEvent.click(view.getByLabelText('Entrances'));
  expect([guidance.questsVisible, guidance.waypointsVisible, guidance.entrancesVisible]).toEqual([
    false,
    false,
    false,
  ]);
  await fireEvent.keyDown(view.getByRole('dialog', { name: 'Quest journal' }), { key: 'Escape' });
  expect(guidance.journalOpen).toBe(false);
  expect(view.queryByRole('dialog')).toBeNull();
});


it('preserves field-bootstrap recipe objectives in the journal without charging or granting their inputs', async () => {
  mocks.quests.objectives.push({ id: 'field-tools', title: 'Prepare for ore prospecting', detail: 'Assemble the mechanical attachment.', recipeId: 'assemble_field_auger', fundingMode: 'field-bootstrap', complete: false });
  const before = JSON.stringify(mocks.stock), view = open('field-tools');
  expect(view.getByRole('region', { name: 'Craft recipe requirements' }).textContent).toContain('Assemble Field Auger');
  expect(planCrafting).toHaveBeenCalledWith('assemble_field_auger', expect.any(Object), {}, 'field-bootstrap');
  await fireEvent.click(view.getByRole('button', { name: 'Show craft recipe' }));
  expect(useGuidanceStore().journalOpen).toBe(false);
  expect(mocks.buildings.activeTab).toBe('craft');
  expect(hubCardTarget.value).toEqual({ kind: 'craft', id: 'assemble_field_auger' });
  expect(JSON.stringify(mocks.stock)).toBe(before);
});

it('previews a selected blueprint through current construction UI instead of bypassing it with the legacy catalog', async () => {
  const view = open('power'), before = JSON.stringify(mocks.stock);
  await fireEvent.click(view.getByRole('button', { name: 'Open build menu' }));
  expect(mocks.buildings.openConstruction).toHaveBeenCalledWith('solar_array_01');
  expect(useGuidanceStore().journalOpen).toBe(false);
  expect(JSON.stringify(mocks.stock)).toBe(before);
});


it('converts an unsaved local machine with current-main raster origin offsets', async () => {
  mocks.origin = { x: 100, z: 200 };
  mocks.buildings.placedBuildings = [{ id: 'raster-machine', blueprintId: 'replicator_01', position: { x: 4, y: 3, z: 6 } }];
  mocks.quests.objectives.push({ id: 'processing', title: 'Run an automatic batch', detail: 'Use the existing processor.', inspectId: 'raster-machine', complete: false });
  const view = open('processing');
  await fireEvent.click(view.getByTestId('quest-destination'));
  expect(mocks.setWaypoint).toHaveBeenCalledWith({ x: 104, y: 3, z: 206 }, 'Run an automatic batch', 'processing');
});

it('opens the existing tunnel workshop Connections without suggesting another factory or its construction bill', async () => {
  const objective: QuestObjective = { id: 'borer-workshop', title: 'Power a tunnel-borer workshop', detail: 'Wire the Industrial Factory to begin making a tunnel borer.', complete: false, blueprintId: 'industrial_factory_01', inspectId: 'factory', section: 'automation-ports' };
  mocks.quests.objectives.push(objective);
  mocks.buildings.placedBuildings.push({ id: 'factory', blueprintId: 'industrial_factory_01', position: { x: 4, y: 0, z: 0 } });
  const view = open(objective.id);
  expect(view.queryByRole('button', { name: 'Open build menu' })).toBeNull();
  expect(view.queryByRole('region', { name: 'Blueprint resource requirements' })).toBeNull();
  expect(view.queryByTestId('quest-ingredient')).toBeNull();
  await fireEvent.click(view.getByRole('button', { name: 'Open factory Connections' }));
  expect(mocks.quests.openTarget).toHaveBeenCalledWith(expect.objectContaining({ inspectId: 'factory', section: 'automation-ports' }));
});
