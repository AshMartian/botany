<script setup lang="ts">
import { bufferCapacity } from '@/models/machines/FactoryFlow';
import { DIGESTER, digesterStatus } from '@/models/machines/Digester';
import { servesMeals } from '@/models/machines/PlanetIndustry';
import { METHANE_GENERATOR, methaneStatus } from '@/models/machines/MethaneGenerator';
import { waterHubStatus } from '@/models/machines/WaterPresentation';
import { machineSectionTarget, finishMachineSection } from './hubNavigation';
import { computed, nextTick, ref, watch, onMounted, onBeforeUnmount } from 'vue';
import { useMachineControlsStore } from '@/stores/machineControlsStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { acceptsShortcut, gameplayCode } from '@/models/playerSelf/GameplayKeyboard';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import type { LineKind, SiteLine } from '@/models/building/SitePlan';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { inspectorCapabilities, definitionForSite } from '@/models/machines/BuildingCapabilities';
import {
  useBuildingInspectorStore,
  type BuildingInspectorTab,
  type BuildingOperationMode,
} from '@/stores/buildingInspectorStore';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';
import { useColonyStore } from '@/stores/colonyStore';
import BuildingOperatePanel from './BuildingOperatePanel.vue';
import { FARM, SEEDER } from '@/models/machines/Irrigation';
import BuildingInventoryPanel from './BuildingInventoryPanel.vue';
import BuildingConnectionsPanel from './BuildingConnectionsPanel.vue';
import BuildingManagePanel from './BuildingManagePanel.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import IconSelect from './IconSelect.vue';
import TerrCStatus from './TerrCStatus.vue';
import TerrCOreOverlay from './TerrCOreOverlay.vue';
import TerrCDriveToggle from './TerrCDriveToggle.vue';
import { useTerrCControlStore } from '@/stores/terrCControlStore';
const props = defineProps<{
  site: PlacedBuildingData;
  initialBay?: number;
  spatial?: boolean;
  canConfigure?: boolean;
}>();
const emit = defineEmits<{
  close: [];
  configure: [];
  expand: [expanded: boolean];
  connect: [kind: LineKind, source: boolean, item?: string];
  rooms: [];
  haul: [];
  fit: [];
  deployed: [];
  console: [id?: string];
  spatial: [kind?: string];
  edit: [line: SiteLine];
}>();
const inspector = useBuildingInspectorStore(),
  machines = useMachineStore(),
  production = useProductionStore(),
  colony = useColonyStore();
const session = computed(() => inspector.session(props.site.id));
const caps = computed(() => inspectorCapabilities(props.site));
const title = computed(
  () =>
    colony.data.names[props.site.id] ||
    BuildRegistry.getById(props.site.blueprintId)?.name ||
    definitionForSite(props.site).title
);
const enabled = computed(() => !machines.manuallyDisabled[props.site.id]);
const waiting = computed(() => enabled.value && machines.scheduledOff.has(props.site.id));
const foodStatus = computed(() => {
  const { id, blueprintId } = props.site;
  if (blueprintId !== DIGESTER && blueprintId !== 'freezer_01' && !servesMeals(blueprintId)) return;
  const stock = production.data.units[id]?.stock ?? {};
  const power = machines.powerDispatch.siteEfficiency?.get(id) ?? machines.powerGridStats.efficiency;
  if (blueprintId !== 'grocery_01' && (power <= 0 || (blueprintId === 'restaurant_01' && power < 1)))
    return 'Need power';
  if (blueprintId === DIGESTER) return digesterStatus(stock);
  if (stock.spoiled_food && (!stock.food || stock.food + stock.spoiled_food >= bufferCapacity(blueprintId)))
    return 'Route waste to digester';
  if (stock.food) return 'Stocked';
  const incoming = production.data.lines?.filter(
    (line) => line.kind === 'belt' && line.to === id && (line.auto || line.item === 'food')
  );
  if (!incoming?.length) return 'Load food or connect a belt';
  return incoming.every((line) => line.paused) ? 'Food belt paused' : 'Waiting for food';
});
const machineStatus = computed(() =>
  !production.ready
    ? 'Loading saved building…'
    : waiting.value
      ? 'Outside active hours'
      : !enabled.value
      ? 'Paused'
      : props.site.blueprintId === METHANE_GENERATOR.host
        ? methaneStatus(
            production.data.units[props.site.id],
            machines.powerDispatch.generationKw.get(props.site.id) ?? 0
          )
      : props.site.blueprintId === FARM && production.data.soy?.[props.site.id]?.planted &&
          !machines.isMachinePowered(props.site.id, FARM)
        ? 'No grid power'
      : foodStatus.value || (['water_tank_01', 'pipe_joint_01'].includes(props.site.blueprintId)
          ? waterHubStatus(
              props.site.id,
              props.site.blueprintId,
              machines.irrigation.get(props.site.id),
              production.data.lines
            )
          : production.data.units[props.site.id]?.status ||
            machines.irrigation.get(props.site.id)?.status) || 'Ready'
);
const status = computed(() =>
  machineStatus.value === 'Select recipe and batches' ? 'Idle' : machineStatus.value
);
const tabs = computed(() => [
  { id: 'operate' as const, label: 'Operate', icon: 'console' },
  ...(caps.value.inventory
    ? [{ id: 'inventory' as const, label: 'Inventory', icon: 'cargo' }]
    : []),
  { id: 'connections' as const, label: 'Connections', icon: 'connect' },
  { id: 'manage' as const, label: 'Manage', icon: 'settings' },
]);
const operationOptions = computed(() => [
  { value: 'orders', label: 'Orders', icon: 'console' as const },
  ...(caps.value.replicator &&
  !production.data.units[props.site.id]?.goal?.remaining &&
  !production.data.units[props.site.id]?.goal?.storage
    ? [{ value: 'stock', label: 'Restock', icon: 'cargo' as const }]
    : []),
  ...(caps.value.replicator ? [{ value: 'craft', label: 'Craft', icon: 'build' as const }] : []),
  { value: 'queue', label: 'Queue', icon: 'supply' as const },
]);
const operation = computed(() =>
  session.value.operation === 'orders' && session.value.stockMode
    ? 'stock'
    : session.value.operation
);
function chooseOperation(value: string | number | boolean) {
  if (operationOptions.value.some((option) => option.value === value))
    inspector.chooseOperation(props.site.id, value as BuildingOperationMode | 'stock');
}
const scroller = ref<HTMLElement>();
function tabId(id: string) {
  return `building-${props.site.id}-${id}`;
}
function select(tab: BuildingInspectorTab) {
  session.value.tab = tab;
}
async function keys(event: KeyboardEvent) {
  const i = tabs.value.findIndex((t) => t.id === session.value.tab),
    last = tabs.value.length - 1;
  const n =
    event.key === 'ArrowRight'
      ? (i + 1) % (last + 1)
      : event.key === 'ArrowLeft'
        ? (i + last) % (last + 1)
        : event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? last
            : -1;
  if (n < 0) return;
  event.preventDefault();
  select(tabs.value[n].id);
  await nextTick();
  document.getElementById(tabId(session.value.tab))?.focus();
}
watch(
  [() => props.site.id, () => session.value.tab],
  async ([, tab], old) => {
    session.value.collapsed = false;
    if (old && scroller.value) inspector.session(old[0]).scroll[old[1]] = scroller.value.scrollTop;
    if (!tabs.value.some((t) => t.id === tab)) {
      session.value.tab = 'operate';
      return;
    }
    await nextTick();
    if (scroller.value) scroller.value.scrollTop = session.value.scroll[tab];
  },
  { immediate: true }
);
const root = ref<HTMLElement>();
const controls = useMachineControlsStore(),
  buildings = useBuildingStore();
const operationKeys = computed(() => {
  const { E, F, Power } = controls.bindings.key;
  return [E, caps.value.replicator && F, Power].filter(Boolean).join(' ') || undefined;
});
function shortcut(event: KeyboardEvent) {
  if (
    !!useTerrCControlStore().activeId ||
    event.repeat ||
    event.shiftKey ||
    !acceptsShortcut(event) ||
    buildings.isBuildModeActive ||
    !root.value?.isConnected ||
    root.value.closest('[inert]') ||
    (event.target instanceof Element && event.target.closest('[role=listbox],.icon-select-popup'))
  )
    return;
  const code = gameplayCode(event),
    binding = controls.bindings.key;
  let operation: 'orders' | 'craft' | 'queue' | undefined, tab: BuildingInspectorTab | undefined;
  if (code === 'KeyM') tab = 'manage';
  else if (binding.E && code === 'Key' + binding.E) {
    tab = 'operate';
    operation = 'orders';
  } else if (caps.value.replicator && binding.F && code === 'Key' + binding.F) {
    tab = 'operate';
    operation = 'craft';
  } else if (
    (caps.value.replicator || props.site.blueprintId === 'refinery_01') &&
    binding.Power &&
    code === 'Key' + binding.Power
  ) {
    tab = 'operate';
    operation = 'queue';
  }
  if (!tab) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  session.value.collapsed = false;
  select(tab);
  if (operation) inspector.chooseOperation(props.site.id, operation);
  void nextTick(() =>
    document.getElementById(tabId(session.value.tab))?.focus({ preventScroll: true })
  );
}
onMounted(() => {
  window.addEventListener('keydown', shortcut, true);
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', shortcut, true);
});
watch(
  [() => props.site.id, machineSectionTarget],
  async ([id, request]) => {
    if (!request || request.buildingId !== id) return;
    const section = request.section;
    if (section === 'borer-panel' && props.site.blueprintId === 'excavator_01') { useTerrCControlStore().open(id, 'tunnel'); finishMachineSection(request); return; }
    let tab: BuildingInspectorTab = 'operate';
    if (section.includes('service') && caps.value.hauler) tab = 'operate';
    else if (section.includes('inventory') || section === 'utility-panel')
      tab = caps.value.inventory ? 'inventory' : 'operate';
    else if (section.includes('automation-ports') || section === 'irrigation') tab = 'connections';
    else if (
      section.includes('power-grid') ||
      section.includes('service') ||
      section.includes('manage') ||
      section === 'widget-status-banner' ||
      section.includes('dismantle') ||
      section === 'recovery-panel'
    )
      tab = 'manage';
    if (section === 'widget-crafting-station') inspector.chooseOperation(id, 'craft');
    else if (section.includes('queue')) inspector.chooseOperation(id, 'queue');
    else if (
      section === 'production-panel' &&
      (caps.value.replicator || props.site.blueprintId === 'refinery_01')
    ) {
      inspector.chooseOperation(id, 'orders');
      session.value.suggestedOrder = request.orderRecipe;
    }
    session.value.tab = tab;
    session.value.collapsed = false;
    await nextTick();
    if (props.site.id !== id || machineSectionTarget.value !== request) return;
    const panel = root.value?.querySelector<HTMLElement>(
      '[role=tabpanel]:not([style*="display: none"])'
    );
    const target =
      [...(panel?.querySelectorAll<HTMLElement>('[data-testid]') ?? [])].find(
        (el) => el.dataset.testid === section
      ) ?? panel;
    if (target) {
      target.scrollIntoView?.({ block: 'start' });
      const focus = target.querySelector<HTMLElement>('h2,h3,button,input') ?? target;
      focus.tabIndex = focus.tabIndex < 0 ? -1 : focus.tabIndex;
      focus.focus({ preventScroll: true });
      finishMachineSection(request);
    }
  },
  { immediate: true }
);
</script>
<template>
  <div class="inspector-wrapper" :data-testid="site.blueprintId === SEEDER ? 'irrigation' : undefined">
    <TerrCOreOverlay v-if="site.blueprintId === 'excavator_01' && !useTerrCControlStore().activeId" :site-id="site.id" />
  <section
    ref="root"
    class="building-inspector"
    :class="{
      collapsed: session.collapsed,
      expanded: session.expanded,
      'inventory-active': session.tab === 'inventory',
    }"
    data-testid="building-inspector"
    :aria-label="title + ' inspector'"
  >
    <header class="inspector-heading">
      <div>
        <h2>{{ title }}</h2>
        <p v-if="site.blueprintId !== 'excavator_01'" role="status">{{ status }}</p>
      </div>
      <IconSelect
        v-if="session.tab === 'operate' && (caps.replicator || site.blueprintId === 'refinery_01')"
        class="operation-picker"
        label="Building task"
        :aria-keyshortcuts="operationKeys"
        :model-value="operation"
        :options="operationOptions"
        @change="chooseOperation"
      />
      <div class="heading-actions">
        <TerrCDriveToggle v-if="site.blueprintId === 'excavator_01'" :id="site.id" />
        <button
          v-if="canConfigure"
          type="button"
          aria-label="Configure in 3D"
          title="Configure in 3D"
          @click="emit('configure')"
        >
          <WorldBuildIcon name="manage" /></button
        ><button aria-label="Close building inspector" @click="emit('close')">
          <WorldBuildIcon name="cancel" />
        </button>
      </div>
    </header>
    <nav v-show="!session.collapsed" role="tablist" aria-label="Building sections" @keydown="keys">
      <button
        v-for="tab in tabs"
        :key="tab.id"
        role="tab"
        :id="tabId(tab.id)"
        :aria-controls="tabId(tab.id) + '-panel'"
        :aria-selected="session.tab === tab.id"
        :aria-keyshortcuts="
          tab.id === 'manage' ? 'M' : tab.id === 'operate' ? controls.bindings.key.E : undefined
        "
        :tabindex="session.tab === tab.id ? 0 : -1"
        @click="select(tab.id)"
      >
        <WorldBuildIcon :name="tab.icon" /><span>{{ tab.label }}</span>
      </button>
    </nav>
    <TerrCStatus v-if="site.blueprintId === 'excavator_01' && !session.collapsed" :id="site.id" @navigate="select($event)" />
    <div
      ref="scroller"
      class="inspector-content"
      v-show="!session.collapsed"
      @scroll.passive="session.scroll[session.tab] = scroller?.scrollTop || 0"
    >
      <div
        v-show="session.tab === 'operate'"
        role="tabpanel"
        :id="tabId('operate') + '-panel'"
        :aria-labelledby="tabId('operate')"
      >
        <slot name="spatial" />
        <!-- A standard dome has room slots but no floor plan to configure. -->
        <button
          v-if="spatial && site.blueprintId === 'habitat_dome_01' && !site.floorPlan"
          class="dome-rooms"
          type="button"
          @click="emit('rooms')"
        >
          <WorldBuildIcon name="rooms" />Arrange rooms
        </button>
        <BuildingOperatePanel
          :key="site.id"
          :site="site"
          :initial-bay="initialBay"
          @connect="(...args) => emit('connect', ...args)"
          @rooms="emit('rooms')"
          @haul="emit('haul')"
          @fit="emit('fit')"
          @deployed="emit('deployed')"
          @console="emit('console', $event)"
        />
      </div>
      <div
        v-if="caps.inventory"
        v-show="session.tab === 'inventory'"
        role="tabpanel"
        :id="tabId('inventory') + '-panel'"
        :aria-labelledby="tabId('inventory')"
      >
        <BuildingInventoryPanel :key="site.id" :site="site" />
      </div>
      <div
        v-show="session.tab === 'connections'"
        role="tabpanel"
        :id="tabId('connections') + '-panel'"
        :aria-labelledby="tabId('connections')"
      >
        <BuildingConnectionsPanel :site="site" @connect="(...args) => emit('connect', ...args)"
          ><slot name="connections"
        /></BuildingConnectionsPanel>
      </div>
      <div
        v-show="session.tab === 'manage'"
        role="tabpanel"
        :id="tabId('manage') + '-panel'"
        :aria-labelledby="tabId('manage')"
      >
        <slot name="siteActions" />
        <BuildingManagePanel :key="site.id" :site="site" @console="emit('console', $event)" />
      </div>
    </div>
    <footer v-show="!session.collapsed">
      <span>{{
        waiting && site.activeHours
          ? 'Starts at ' + String(site.activeHours.startHour).padStart(2, '0') + ':00 local'
          : ['water_tank_01', 'pipe_joint_01'].includes(site.blueprintId)
          ? 'Passive · no power required'
          : machines.powerDispatch.generationKw.has(site.id)
            ? 'Grid output · ' + machines.powerDispatch.generationKw.get(site.id)?.toFixed(1) + ' kW'
            : 'Power: ' + machines.getMachinePowerMode(site.id, site.blueprintId)
      }}</span
      ><button :disabled="!production.ready" @click="machines.toggleMachineEnabled(site.id)">
        <WorldBuildIcon :name="enabled ? 'pause' : 'play'" />{{
          enabled ? 'Pause building' : 'Resume building'
        }}
      </button>
    </footer>
  </section>
  </div>
</template>
<style scoped>
.building-inspector {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  width: 100%;
  height: 100%;
  max-height: inherit;
  color: #e3f0f7;
  background: #102331;
  font: 14px/1.4 system-ui;
  box-sizing: border-box;
  overflow: hidden;
  border: 1px solid #36596b;
  border-radius: 10px;
}
.inspector-heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  padding: 10px;
  flex: none;
}
.inspector-heading > div:first-child {
  min-width: 0;
  flex: 1;
}
h2 {
  font-size: 16px;
  margin: 0;
  overflow-wrap: anywhere;
}
p {
  font-size: 12px;
  color: #bcd3dc;
  margin: 4px 0 0;
  overflow-wrap: anywhere;
}
.heading-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 4px;
  flex: 0 0 auto;
}
button {
  min-width: 44px;
  min-height: 44px;
  box-sizing: border-box;
  color: inherit;
  background: #18394c;
  border: 1px solid #42677a;
  border-radius: 7px;
  padding: 7px;
  font: inherit;
  cursor: pointer;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
button:focus-visible {
  outline: 2px solid #9ff3ec;
  outline-offset: -2px;
}
svg {
  width: 20px;
  height: 20px;
  flex: none;
}
.dome-rooms {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  gap: 8px;
  margin-bottom: 8px;
}
.building-inspector .heading-actions :deep(svg) {
  width: 16px;
  height: 16px;
}
.building-inspector .heading-actions > button {
  min-width: 44px;
  width: 44px;
  min-height: 44px;
  flex: 0 0 44px;
  display: grid;
  place-items: center;
}
nav {
  display: grid;
  grid-template-columns: minmax(0, 0.95fr) minmax(0, 1fr) minmax(0, 1.22fr) minmax(0, 0.9fr);
  gap: 4px;
  padding: 4px 8px 8px;
  flex: none;
}
nav:has(> button:nth-child(3):last-child) {
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.22fr) minmax(0, 1fr);
}
.building-inspector nav[role='tablist'] button[role='tab'] {
  padding: 2px;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 44px;
  min-height: 44px;
  font-size: 12px;
  overflow-wrap: anywhere;
}
nav button[aria-selected='true'] {
  background: #24596b;
  border-color: #89e3e7;
}
.inspector-content {
  overflow: auto;
  overscroll-behavior: contain;
  scroll-padding-block: 16px;
  min-height: 0;
  flex: 1;
  padding: 10px 10px 24px;
  box-sizing: border-box;
}
.inspector-content > div {
  min-width: 0;
}
.inspector-content :deep(button),
.inspector-content :deep(summary) {
  min-width: 44px;
  min-height: 44px;
  box-sizing: border-box;
}
.inspector-content :deep(input:not([type='checkbox'])),
.inspector-content :deep(select) {
  min-height: 44px;
  max-width: 100%;
  font-size: 16px;
}
footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  background: #0b1c28;
  border-top: 1px solid #36596b;
  flex: none;
}
footer button {
  display: flex;
  align-items: center;
  gap: 6px;
}
footer span {
  font-size: 12px;
}
.collapsed {
  height: auto;
}
.building-inspector :deep(.station-body) {
  padding: 0;
}
.building-inspector :deep(.station) {
  container-type: inline-size;
}
@media (max-width: 360px) {
  .inspector-heading {
    flex-wrap: wrap;
  }
  .heading-actions {
    margin-left: auto;
  }
  .building-inspector nav[role='tablist'] button[role='tab'] {
    font-size: 11px;
    flex-direction: column;
    gap: 1px;
  }
  .building-inspector nav[role='tablist'] button[role='tab'] span {
    white-space: nowrap;
    overflow-wrap: normal;
  }
}
@media (max-height: 450px) {
  .inspector-heading {
    padding: 6px 8px;
  }
  h2 {
    font-size: 14px;
  }
  .building-inspector nav[role='tablist'] button[role='tab'] {
    flex-direction: row;
    font-size: 11px;
  }
  .building-inspector nav[role='tablist'] :deep(.build-icon) {
    display: none;
  }
  nav {
    padding-bottom: 4px;
  }
  footer {
    padding: 4px 8px;
  }
  .inventory-active .inspector-heading p {
    display: none;
  }
  .inventory-active nav {
    padding-block: 0;
  }
  .inspector-content {
    padding: 4px 8px 8px;
  }
  .inventory-active footer {
    display: none;
  }
}
</style>

<style scoped>
.inspector-wrapper { display: contents; }
.building-inspector nav[role='tablist'] :deep(svg) {
  width: 16px;
  height: 16px;
}
.operation-picker {
  flex: 0 0 104px;
  width: 104px;
  align-self: center;
}
.operation-picker :deep(.select-label) {
  display: none;
}
.operation-picker :deep(.select-trigger) {
  height: 44px;
  min-height: 44px;
  padding: 4px 6px;
  gap: 4px;
}
.operation-picker :deep(.select-trigger > .build-icon) {
  display: none;
}
.operation-picker :deep(.select-copy b) {
  font-size: 13px;
}
.operation-picker :deep(.select-chevron) {
  width: 14px;
  height: 14px;
}
@media (max-height: 450px) {
  .inspector-heading p {
    display: none;
  }
  .inspector-content {
    padding-top: 6px;
  }
}
</style>
