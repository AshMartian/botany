<script setup lang="ts">
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { captureControlPointer } from '@/services/ControlPointer';
import { solarOperation } from '@/models/machines/SolarArray';
import { floorExtension } from '@/models/building/FactoryLayout';
import { useBuildHeightStore } from '@/stores/buildHeightStore';
import { structureSupport } from '@/models/building/StructureSupport';
import { useBuildHeightReferences } from './useBuildHeightReferences';
import { raisedPipe, pipeCurve } from '@/models/building/PipeHeight';
import BuildHeightControl from './BuildHeightControl.vue';
import ElevationHandle from './ElevationHandle.vue';
import FloodlightAim from './FloodlightAim.vue';
import { useFloodlightStore } from '@/stores/floodlightStore';
import { beamEndpoints, gripPosition } from '@/services/FloodlightGizmo';
import { FLOODLIGHT } from '@/models/building/FloodlightSpec';
import { climateAt } from '@/models/MarsClimate';
import { useMineStore } from '@/stores/mineStore';
import { mineLiftSurvey } from '@/services/MineNavigation';
import { mineFeederPath } from '@/models/terrain/MinePath';
import { quarryAtWorkface } from '@/services/QuarryView';
import { engineToOre, orePointToEngine } from '@/models/terrain/OreCoordinates';
import { localPosition, worldPosition } from '@/models/machines/Spatial';
import ConveyorHeight from './ConveyorHeight.vue';
import { snapshot, useConveyorEditor } from './useConveyorEditor';
import { conveyorPath, conveyorPorts, resolveConveyorPort } from '@/models/building/ConveyorGeometry';
import { strandedCargo } from '@/models/machines/ConveyorRouting';
import { stationName } from '@/models/machines/ConnectionReadout';
import FlowGlyph from './FlowGlyph.vue';
import { TouchActionGesture } from './TouchActionGesture';
import { rememberHandledPointer } from './HandledTouchClick';
import LineEndpoints from './LineEndpoints.vue';
import LineMaterials from './LineMaterials.vue';
import LineDispatch from './LineDispatch.vue';
import PipeFluid from './PipeFluid.vue';
import { gases, gasPipe } from '@/models/machines/PipeMedia';
import {
  junctionBlueprint,
  junctionQuote,
  tapPoint,
  overlappingPipes,
  pipeJunctionQuote,
  pendingJunction,
} from '@/models/building/UtilityJunction';
import { useMachineGlanceStore } from '@/stores/machineGlanceStore';
import IconSelect from './IconSelect.vue';
import QuantityControl from './QuantityControl.vue';
import { planetIndustry, requiredBufferItem, servesMeals } from '@/models/machines/PlanetIndustry';
import RoadTools from './RoadTools.vue';
import FloorDesigner from './FloorDesigner.vue';
import { copyPlan, planRadius, type FloorPlan } from '@/models/building/FloorPlan';
import BuildingSpawnService from '@/services/BuildingSpawnService';
import RecoveryPanel from './RecoveryPanel.vue';
import FactoryPowerSummary from './FactoryPowerSummary.vue';
import DroneLayers from './DroneLayers.vue';
import DroneWorkLayers from './DroneWorkLayers.vue';
import { useDroneLayersStore } from '@/stores/droneLayersStore';
import InfoTooltip from './InfoTooltip.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import BuildAction from './BuildAction.vue';
import PlacementHeading from './PlacementHeading.vue';
import { projectBoundary, siteBoundary } from '@/models/building/StructureBoundaries';
import PlacementTurn from './PlacementTurn.vue';
import { diningStatus } from '@/services/Dining';
import { placementTurnKey } from '@/services/PlacementRotation';
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, toRaw, watch } from 'vue';
import { ConstructionRunner } from '@/services/ConstructionRunner';
import { ConstructionView } from '@/services/ConstructionView';
import { activePlacement, placementReach, snapFoundation } from '@/services/BuildingPlacementService';
import { DroneControls } from '@/services/DroneControls';
import HabitatPlan from './HabitatPlan.vue';
import SupplyTracker from './SupplyTracker.vue';
import StructureMarket from './StructureMarket.vue';
import BlueprintTurntable from './BlueprintTurntable.vue';
import PlacementSurvey from './PlacementSurvey.vue';
import ConstructionIce from './ConstructionIce.vue';
import BuildGrid from './BuildGrid.vue';
import BuildViewControls from './BuildViewControls.vue';
import { snapBuildPoint } from '@/models/building/BuildGrid';
import { useBuildViewStore } from '@/stores/buildViewStore';
import { EXTRACTOR } from '@/models/machines/Irrigation';
import { useMaterialQuote } from './useMaterialQuote';
import { POWERPACK, powerpackModules } from '@/models/machines/Powerpack';
import { canPlaceOnFoot, useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useSitePlanStore } from '@/stores/sitePlanStore';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMaterialStore } from '@/stores/materialStore';
import ResidentPlan from './ResidentPlan.vue';
import ConstructionQueue from './ConstructionQueue.vue';
import { moveCost, MOVE_FEE, movesExcavatorHome } from '@/models/machines/Relocation';
import {
  progressOf,
  queueOf,
  workAt,
  orderId,
  allLines,
  planningSites,
  type Worksite,
} from '@/models/machines/Worksite';
import type { CatalogDrag } from './CatalogDrag';
import StructurePlan from './StructurePlan.vue';
import { supportsStructurePlan } from './structureFeatures';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import {
  normalizeFoundation,
  foundationCost,
  foundationArea,
  footprintPolygon,
  rotationYaw,
  type FoundationFootprint,
} from '@/models/building/FoundationFootprint';
import {
  distance,
  kinds,
  linePath,
  lineTools,
  port,
  quoteLine,
  type LineKind,
  type LineDraft,
  type SiteLine,
} from '@/models/building/SitePlan';
import WorldManager from '@/models/terrain/WorldManager';
import type { Point2, WorldPoint } from '@/models/machines/Spatial';
import { bufferCapacity, usedCapacity, productionItemIds } from '@/models/machines/Production';
import { getBlueprintIcon, getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import { usePolygonDraft } from './usePolygonDraft';
import { MAX_CORNERS, outlineIssue, outlinePlan } from '@/models/building/PadPolygon';
import { STORAGE_ACCESS_RADIUS } from '@/models/machines/MaterialAccess';
import { ROVER_DRIVE } from '@/models/machines/GroundNavigation';
import WorldSupply from './WorldSupply.vue';
import { beltCargoOptions } from './BeltCargo';
import { newAutoBeltIssue } from '@/models/machines/BeltRoutePolicy';
import { autoRequested, automationCapability } from '@/models/machines/MachineAutomation';
import MaterialSupplySummary from './MaterialSupplySummary.vue';
import BranchControls from './BranchControls.vue';
import { forkKey, sameFork } from '@/models/machines/BranchFlow';
import JunctionPorts from './JunctionPorts.vue';
import FactoryRouting from './FactoryRouting.vue';
import { droneGlow } from '@/services/DroneHighlight';
import { lanes } from '@/services/DistrictRoutes';
import {
  connectedLabels,
  contextualLabels,
  followsLeader,
  layoutLabels,
  nearbyLabel,
  type Marker,
} from '@/services/DroneLabels';
import ConstructionActions from './ConstructionActions.vue';
import ProcessorOrders from './ProcessorOrders.vue';
import { usePlacementHistory } from './usePlacementHistory';
import BuildingInspector from './BuildingInspector.vue';
import { useBuildingInspectorStore } from '@/stores/buildingInspectorStore';
import { frameMenuCamera } from '@/services/MenuCamera';
import { droneMenuCamera, machineSectionTarget } from './hubNavigation';
import WorldFlow from './WorldFlow.vue';

const roads = ref<InstanceType<typeof RoadTools>>();
type Mode = 'road' | 'haul' | 'inspect' | 'structure' | LineKind;
const buildings = useBuildingStore(),
  machines = useMachineStore(),
  production = useProductionStore(),
  materials = useMaterialStore(),
  plan = useSitePlanStore(),
  colony = useColonyStore();
const inspector = useBuildingInspectorStore();
const beamEditor = useFloodlightStore();
const dockExpanded = ref(false);
const flowOpen = ref(false);
const flowLayer = ref<InstanceType<typeof WorldFlow>>();
const residentPlan = ref<InstanceType<typeof ResidentPlan>>();
const spatialMode = ref<'factory' | 'resident' | 'features'>();
const floorOpen = computed(() => !!spatialMode.value),
  initialBay = ref<number>();
let clearGlow: (() => void) | undefined;
function illuminate(id?: string) {
  clearGlow?.();
  clearGlow = id ? droneGlow(window.scene, id) : undefined;
}
const residentSite = computed(
  () =>
    station.value?.blueprintId === 'habitat_dome_01' ||
    (station.value?.blueprintId === 'residential_tower_01' && !!station.value.floorPlan)
);
function openSpatial(kind: 'factory' | 'resident' | 'features') {
  if (!station.value || !view) return;
  illuminate();
  dockExpanded.value = minimized.value = false;
  inspector.session(station.value.id).expanded = false;
  spatialMode.value = kind;
  void nextTick(() => {
    resize();
    commandPanel.value?.scrollTo(0, 0);
  });
}
function leaveSpatial(index?: number) {
  spatialMode.value = undefined;
  initialBay.value = index;
  if (index !== undefined && station.value) {
    const draft = inspector.session(station.value.id).factory;
    if (draft) { draft.index = index; draft.pose = undefined; }
  }
  void nextTick(() => commandPanel.value?.scrollTo(0, 0));
}
const commandPanel = ref<HTMLElement>();
const surfaceElement = ref<HTMLElement>();
const minimized = ref(false);
const inspectorLayout = window.matchMedia?.(
  '(orientation: landscape), (pointer: fine) and (min-width: 821px)'
);
const entry = buildings.worldBuild;
if (!entry) throw new Error('Cannot start the camera outside build mode.');
const origin = WorldManager.getSpatialOrigin(),
  center = materials.center();
const home = reactive(localPosition(center, origin));
let runner: ConstructionRunner | undefined;
const sites = computed(() =>
  buildings.placedBuildings.filter((s) => distance(home, s.position) <= 80)
);
// Pins, menus and the material quote resolve the same live or unfinished site.
const routeSites = computed(() =>
  planningSites(production.data, buildings.placedBuildings, origin)
);
const visibleSites = computed(() =>
  routeSites.value.filter((s) => distance(home, s.position) <= 80)
);
const visibleById = computed(() => new Map(visibleSites.value.map((s) => [s.id, s])));
const find = (id: string) => visibleById.value.get(id);
const overviewUsed = ref(!!entry.focusId);
const selected = ref(entry.focusId),
  station = computed(() => find(selected.value));
const mixing = ref(false),
  showSupply = ref(false);
const planning = ref(false);
const receipt = ref(false);
const historyPending = ref(false);
const planningRun = ref(false);
const turning = ref(false);
const busy = computed(
  () =>
    buildings.isPlacementPending || plan.pending || planningRun.value || mixing.value || !!roads.value?.busy
);
const locked = computed(() => busy.value || turning.value || historyPending.value);
const message = ref(''),
  cameraMode = ref<'pan' | 'orbit' | 'pick'>('pick');
const market = ref<InstanceType<typeof StructureMarket>>();
const marketOpen = ref(!!entry.marketplace && !entry.quarryReturn);
const returnedFromQuarry = !!entry.quarryReturn;
delete entry.quarryReturn;
const mode = ref<Mode>(
  returnedFromQuarry ? 'inspect' : entry.blueprintId || entry.marketplace ? 'structure' : (entry.draft?.kind ?? 'inspect')
);
// Keep frequent mode changes direct; reveal occasional tools without spending or editing.
const toolsOpen = ref(false);
const toolsTrigger = ref<HTMLButtonElement>();
const toolsMenu = ref<HTMLElement>();
const siteTools = computed(() => [
  {
    name: 'Terrain',
    icon: 'terrain' as const,
    active: !marketOpen.value && mode.value === 'structure' && blueprint.value === padId,
    run: () => chooseBlueprint(padId),
  },
  {
    name: 'Roads',
    icon: 'road' as const,
    active: mode.value === 'road',
    run: () => change('road'),
  },
  ...kinds.map((kind) => ({
    name: lineTools[kind].name,
    icon: kind,
    active: mode.value === kind,
    run: () => change(kind),
  })),
  { name: 'Craft', icon: 'build' as const, active: false, run: catalog },
  { name: 'Site Plan', icon: 'plan' as const, active: false, run: overview },
]);
const activeTool = computed(() => siteTools.value.find((tool) => tool.active));
async function openTools(last = false) {
  toolsOpen.value = true;
  await nextTick();
  const buttons = toolsMenu.value?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
  buttons?.[last ? buttons.length - 1 : 0]?.focus();
}
function dismissTools(event: PointerEvent) {
  rememberHandledPointer(event.pointerId, event.clientX, event.clientY, event.pointerType);
  closeTools(false);
}
function closeTools(restore = true) {
  toolsOpen.value = false;
  if (restore) void nextTick(() => toolsTrigger.value?.focus());
}
function useTool(run: () => void) {
  closeTools(false);
  run();
  void nextTick(() => {
    if (!buildings.isBuildModeActive && buildings.worldBuild) toolsTrigger.value?.focus();
  });
}
function toolKeys(event: KeyboardEvent) {
  const buttons = [
    ...(toolsMenu.value?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []),
  ];
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
  const next =
    event.key === 'ArrowDown'
      ? (index + 1) % buttons.length
      : event.key === 'ArrowUp'
        ? (index - 1 + buttons.length) % buttons.length
        : event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? buttons.length - 1
            : -1;
  if (next >= 0) {
    event.preventDefault();
    event.stopPropagation();
    buttons[next]?.focus();
  }
  if (event.key === 'Tab') {
    event.preventDefault();
    closeTools(false);
    void nextTick(() => {
      const next = event.shiftKey
        ? toolsTrigger.value
        : toolbar.value?.querySelector<HTMLButtonElement>(':scope > button:last-of-type');
      next?.focus();
    });
  }
}
const blueprint = ref(entry.blueprintId ?? 'replicator_01'),
  padId = 'terrain_pad_01';
const pad = computed(() =>
  normalizeFoundation(buildings.worldBuild?.outline ?? buildings.foundationDraft ?? undefined)
);
const drawing = ref(false);
const buildView = useBuildViewStore();
const waterVisible = ref(true);
function gridPoint<T extends Point2>(p: T): T {
  return buildView.grid === 'snap' && !colony.data.waterFrameBroken
    ? snapBuildPoint(p, colony.waterContext()) : p;
}
function placementPoint(p: Point2): Point2 {
  // Foundation attachments and fittings outrank the optional plot grid.
  if (buildView.grid !== 'snap' || fitting.value ||
      snapFoundation(buildings.placedBuildings, design.value, new Vector3(p.x, 0, p.z))) return p;
  return gridPoint(p);
}
const polygonDraft = usePolygonDraft();
const corners = polygonDraft.points;
const snapPoints = polygonDraft.snap;
const outlineError = computed(() => outlineIssue(corners.value));
const outline = computed(() =>
  drawing.value && !outlineError.value ? outlinePlan(corners.value) : undefined
);
const moving = computed(() => buildings.worldBuild?.moving);
const isPad = computed(() => mode.value === 'structure' && blueprint.value === padId);
const cornerHandles = computed(() => corners.value.map((p) => project(p, 0.38)));
const mark = (p: Point2) => buildView.grid === 'snap' ? gridPoint(p) : polygonDraft.mark(p);
function drawPad() {
  if (locked.value) return;
  const aim = buildings.worldAim;
  const vertices =
    aim && pad.value.shape === 'polygon'
      ? footprintPolygon(pad.value, aim.x, aim.z, activePlacement()?.placementYaw)
      : [];
  chooseBlueprint(padId);
  corners.value = vertices;
  drawing.value = true;
}
function closeOutline() {
  if (locked.value || !outline.value || !buildings.worldBuild) return;
  const { center, shape } = outline.value;
  drawing.value = false;
  buildings.worldBuild.outline = shape;
  message.value = '';
  void position(center);
}
function tapCorner(i: number) {
  if (locked.value) return;
  if (i === 0 && outline.value) closeOutline();
  else corners.value.splice(i, 1);
}
async function craft(recipe: string, batches = 1) {
  if (locked.value) return;
  mixing.value = true;
  try {
    const result = await buildings.craftRecipe(recipe, batches);
    message.value = result.success ? '' : result.message;
  } finally {
    mixing.value = false;
  }
}
const sizing = ref<{ point: Point2; shape: FoundationFootprint }>();
const design = computed(() => {
  const source = buildings.availableBlueprints.find((bp) => bp.id === blueprint.value);
  if (!source) throw new Error('Missing building blueprint ' + blueprint.value);
  return buildings.configuredBlueprint(source);
});
const items = [...new Set(productionItemIds())];
const editId = ref(entry.editId ?? ''),
  removing = ref(false);
const saved = computed(() => plan.lines.find((l) => l.id === editId.value));
async function setGasDirection(value: string | number | boolean) {
  if (!saved.value || !['auto', 'forward', 'reverse'].includes(String(value))) return;
  await plan.setGasDirection({ ...saved.value }, value as 'auto' | 'forward' | 'reverse');
  message.value = plan.message;
}
const fresh = (kind: LineKind): LineDraft => ({
  kind,
  from: '',
  to: '',
  bends: [],
  item: kind === 'pipe' ? 'water' : 'regolith',
  auto: kind === 'belt' ? true : undefined,
  fast: false,
  reserve: 0,
});
const draft = ref<LineDraft>(entry.draft ? copy(entry.draft) : fresh('wire'));
if (draft.value.kind === 'belt' && draft.value.auto === undefined) draft.value.auto = false;
function copy<T extends LineDraft>(l: T) {
  return { ...l, bends: l.bends.map((p) => ({ ...p })) };
}
const conveyor = useConveyorEditor(draft, editId, find, origin);
const { selected: selectedBend, bendHeight, planned: plannedBelt, repeating, expected,
  recheck, rateOptions } = conveyor;
if (draft.value.kind === 'belt' && saved.value) conveyor.reset(saved.value);
const routeEditing = ref(false);
const shapeLocked = computed(() => mode.value === 'belt' && !!editId.value && !routeEditing.value);
function toggleRouteShape() {
  if (locked.value) return;
  routeEditing.value = !routeEditing.value;
  selectedBend.value = undefined;
  beltSettings.value = false;
  commandPanel.value?.scrollTo(0, 0);
}
const shapeEditable = computed(() => draft.value.kind !== 'belt' || routeEditing.value);
const beltSettings = ref(!!draft.value.fast || !!draft.value.reserve);
const reserveBeforeEdit = ref(draft.value.reserve);
function beginReserveEdit() {
  reserveBeforeEdit.value = draft.value.reserve;
}
const beltSettingError = ref('');
const beltSettingField = ref('');
const routeDirty = computed(
  () =>
    !!saved.value &&
    (draft.value.from !== saved.value.from ||
      draft.value.to !== saved.value.to ||
      draft.value.fromPort !== saved.value.fromPort ||
      draft.value.toPort !== saved.value.toPort ||
      JSON.stringify(draft.value.bends) !== JSON.stringify(saved.value.bends))
);
const lineDirty = computed(() => !!saved.value && (routeDirty.value ||
  draft.value.item !== saved.value.item || draft.value.reserve !== saved.value.reserve ||
  draft.value.fast !== saved.value.fast || !!draft.value.auto !== !!saved.value.auto));
const routing = computed(() => mode.value === draft.value.kind);
const pickingPorts = computed(() => routing.value || mode.value === 'haul');
const tool = computed(() => lineTools[draft.value.kind]);
const { source: a, destination: b } = conveyor;
const canPlanLine = computed(() => !editId.value && !conveyor.directOnly.value);
const layoutLines = computed(() => allLines(production.data));
const ghostEnds = computed(
  () =>
    !!(production.data.worksites?.[draft.value.from] || production.data.worksites?.[draft.value.to])
);
const quote = computed(() => {
  const q = conveyor.quote.value;
  if (!q) return quoteLine(draft.value, routeSites.value, layoutLines.value, editId.value, conveyor.context.value);
  // A plan uses the very same surveyed geometry. Only commissioning waits for both sites.
  const issue = ghostEnds.value && canPlanLine.value && q.waitingForPorts
    ? '' : q.issue;
  return { ...q, issue, points: conveyor.anchors.value };
});
const endsChosen = computed(() => !!a.value && !!b.value);
const funded = computed(() => materials.canFund(quote.value.cost));
const dispatchItem = ref('');
function previewDispatch(id: string) {
  showSupply.value = false;
  dispatchItem.value = dispatchItem.value === id ? '' : id;
}
watch(showSupply, async (open) => {
  if (!open || !routing.value) return;
  await nextTick();
  commandPanel.value?.querySelector('[aria-label="Supply steps"]')?.scrollIntoView({ block: 'start' });
});
const incompatibleAutoBelt = computed(() => newAutoBeltIssue(draft.value, routeSites.value));
const blockedAutoBelt = computed(() => saved.value ? undefined : incompatibleAutoBelt.value);
const cargoAvailability = computed(() => {
  const source = a.value, destination = b.value;
  if (!source || !destination) return undefined;
  const state = production.data;
  return automationCapability(source.blueprintId).availability(source, state.units[source.id], state, 'source')
    ?? automationCapability(destination.blueprintId).availability(destination, state.units[destination.id], state, 'destination');
});
const cargoOptions = computed(() => {
  const destination = b.value;
  const options = beltCargoOptions(
    a.value?.blueprintId,
    destination?.blueprintId,
    draft.value.auto ? undefined : draft.value.item,
    conveyor.demand.value ?? (a.value && destination
      ? (item) => autoRequested(destination, production.data.units[destination.id], item)
      : undefined),
    cargoAvailability.value
  );
  if (incompatibleAutoBelt.value) options[0] = { ...options[0], label: 'Auto · no compatible output' };
  return options;
});
const editingBlockedEndpoints = ref(false);
watch(blockedAutoBelt, () => { editingBlockedEndpoints.value = false; });
const canRouteNow = computed(
  () =>
    endsChosen.value &&
    !locked.value &&
    (!editId.value || !!saved.value) &&
    production.ready &&
    !quote.value.issue &&
    !blockedAutoBelt.value
);
const glance = useMachineGlanceStore();
const stranded = computed(() =>
  saved.value?.kind === 'belt' && !routeEditing.value && !routeDirty.value
    ? strandedCargo(production.data, buildings.placedBuildings, saved.value.id)
    : undefined
);
const returning = ref(false);
const returnFailure = ref('');
watch(editId, () => { returnFailure.value = ''; });
async function returnCargo() {
  const load = stranded.value;
  if (locked.value || returning.value || !load || load.issue) return;
  const id = editId.value;
  returning.value = true;
  try {
    returnFailure.value = '';
    const ok = await plan.returnCargo(load.parcel);
    if (editId.value === id) {
      // Keep the retry target still. Full transaction errors belong in Connection details.
      if (!ok) returnFailure.value = plan.message;
      message.value = ok ? plan.message : 'Return failed';
    }
  } finally {
    returning.value = false;
  }
}
const lineState = computed(() => glance.network.lines.get(editId.value));
const measure = computed(() =>
  drawing.value ? outline.value?.shape : (sizing.value?.shape ?? pad.value)
);
const cost = computed(() => {
  // A running operator can cross the supply radius without editing the preview.
  void home.x;
  void home.z;
  if (routing.value) return { ...quote.value.cost };
  if (moving.value)
    return moveCost(
      buildings.earthworksPreview.regolithNeeded,
      production.data.worksites?.[moving.value.id]
    );
  if (drawing.value || sizing.value) {
    const base = BuildRegistry.getById(padId);
    return measure.value && base ? foundationCost(base.resourceCost, measure.value) : {};
  }
  const required: Record<string, number> = buildings.placingFromInventoryStackId
      ? {}
      : { ...design.value.resourceCost },
    fill = buildings.earthworksPreview.regolithNeeded;
  for (const [name, n] of Object.entries(fittingQuote.value?.cost ?? {}))
    required[name] = (required[name] ?? 0) + n;
  if (fill) required.Regolith = (required.Regolith ?? 0) + fill;
  return required;
});
const packOnly = computed(() => !materials.useStorage && Object.keys(cost.value).length > 0);
const needsConcrete = computed(
  () => isPad.value && !!measure.value && materials.count('Concrete') < (cost.value.Concrete ?? 0)
);
const fitting = ref<{ line: SiteLine; merge: boolean; previous?: LineDraft }>();
const designHeader = computed(
  () => mode.value === 'structure' && !marketOpen.value && !fitting.value && !moving.value
);
const branch = ref<{ hub: string; merge: boolean }>();
// UI-only navigation: leaving an unfinished line never commits its quote or stock.
interface ConnectionScreen {
  mode: Mode;
  selected: string;
  draft: LineDraft;
  original?: SiteLine;
  editId: string;
  spatial?: 'factory' | 'resident' | 'features';
  bay?: number;
  branch?: { hub: string; merge: boolean };
  tracking?: string;
  machine?: boolean;
}
const connectionHistory = ref<ConnectionScreen[]>(
  entry.draft && entry.focusId
    ? [
        {
          mode: 'inspect',
          selected: entry.focusId,
          draft: copy(entry.draft),
          editId: '',
          machine: inspector.takeConnectionSource(entry.focusId),
        },
      ]
    : []
);

// Preserve the inspector's header Back while choosing the first endpoint.
// Once a draft has both ends its checkout supplies Cancel in the same slot as Save.
const beltEntryBack = computed(() =>
  mode.value === 'belt' && !!connectionHistory.value.length &&
  !endsChosen.value && !routeEditing.value && !repeating.value && !editId.value
);
const pipeCuts = computed(() => {
  const point = buildings.worldAim;
  return mode.value === 'structure' && blueprint.value === 'pipe_joint_01' && point && !moving.value
    ? overlappingPipes(point, buildings.placedBuildings, plan.lines)
    : [];
});
const fittingQuote = computed(() => {
  const tap = fitting.value,
    pos = buildings.worldAim;
  if (!pos) return;
  if (pipeCuts.value.length)
    return pipeJunctionQuote(
      { id: 'preview-fitting', blueprintId: 'pipe_joint_01', position: { ...pos, y: 0 } },
      buildings.placedBuildings,
      plan.lines,
      pipeCuts.value
    );
  if (!tap) return;
  const line = plan.lines.find((l) => l.id === tap.line.id);
  if (
    !line ||
    line.from !== tap.line.from ||
    line.to !== tap.line.to ||
    JSON.stringify(line.bends) !== JSON.stringify(tap.line.bends)
  )
    return;
  return junctionQuote(
    line,
    { id: 'preview-fitting', blueprintId: blueprint.value, position: { ...pos, y: 0 } },
    buildings.placedBuildings,
    plan.lines
  );
});
// Quote the branch against the proposed split before charging for the fitting.
// The branch itself is still reviewed and paid separately after installation.
const fittingBranchQuote = computed(() => {
  const tap = fitting.value, pos = buildings.worldAim;
  if (!tap?.previous || !pos || !pipeCuts.value.length) return;
  const hub = { id: 'preview-fitting', blueprintId: 'pipe_joint_01', position: { ...pos, y: 0 } };
  const split = pipeJunctionQuote(hub, buildings.placedBuildings, plan.lines, pipeCuts.value);
  if (split.issue) return;
  const removed = new Set(split.splits.map((s) => s.original.id));
  const lines = [...layoutLines.value.filter((line) => !removed.has(line.id)), ...split.splits.flatMap((s) => [s.first, s.second])];
  const branch = { ...copy(tap.previous), ...(tap.merge ? { to: hub.id } : { from: hub.id }) };
  return quoteLine(branch, [...routeSites.value, hub], lines);
});
const fittingTotal = computed(() => {
  const total = { ...cost.value };
  for (const [item, amount] of Object.entries(fittingBranchQuote.value?.cost ?? {}))
    total[item] = (total[item] ?? 0) + amount;
  return total;
});
// A preview can become affordable while its ghost stays at the same world point.
watch(
  () => buildings.isPlacing && materials.canFund(cost.value),
  () => activePlacement()?.refreshMaterials()
);
const stackTarget = computed(() => buildings.powerpackTarget);
const stackCount = computed(() =>
  stackTarget.value ? powerpackModules(production.data.units[stackTarget.value.id]) : 0
);
const stackFull = computed(() => stackCount.value >= POWERPACK.maxModules);
const plannable = computed(
  () =>
    !moving.value &&
    !fitting.value &&
    !pipeCuts.value.length &&
    !stackTarget.value &&
    !buildings.placingFromInventoryStackId &&
    blueprint.value !== 'living_dome_01'
);
let staking = false;
async function stakeSite() {
  if (!plannable.value || !buildings.canPlan || locked.value) return;
  staking = true;
  try {
    const id = await activePlacement()?.planSite();
    if (id) trackSupply(id);
  } finally {
    staking = false;
  }
}
const buildHeight = useBuildHeightStore();
useBuildHeightReferences();
const readyToBuild = computed(
  () =>
    buildings.canPlace &&
    buildings.canPlan &&
    !buildHeight.quoting &&
    !sizing.value &&
    materials.canFund(cost.value) &&
    (!fitting.value?.previous || (!!fittingBranchQuote.value && !fittingBranchQuote.value.issue && materials.canFund(fittingTotal.value))) &&
    (!(fitting.value || pipeCuts.value.length) ||
      (!!fittingQuote.value && !fittingQuote.value.issue))
);
const relay = computed(() => {
  const l = saved.value;
  if (!l || l.kind === 'belt') return;
  return [find(l.from), find(l.to)].find((s) => s?.blueprintId === junctionBlueprint(l.kind));
});
// A saved, unconnected fitting can be used after an interrupted payment or reload.
const waitingHub = computed(() => {
  const line = saved.value;
  if (!line || line.kind === 'belt') return;
  return pendingJunction(line, sites.value, plan.lines);
});
const hubKind = computed(() =>
  station.value?.blueprintId === junctionBlueprint('pipe')
    ? 'pipe'
    : station.value?.blueprintId === junctionBlueprint('wire')
      ? 'wire'
      : undefined
);
function continueBranch(kind: LineKind, hub: string, merge: boolean, previous?: LineDraft) {
  if (locked.value) return;
  const fluid = plan.lines.find((l) => l.kind === kind && (l.from === hub || l.to === hub));
  if (!openConnection(kind)) return;
  if (fluid && gasPipe(fluid)) draft.value.item = fluid.item;
  branch.value = { hub, merge };
  if (merge) draft.value.to = hub;
  else draft.value.from = hub;
  if (previous) {
    draft.value = { ...copy(previous), ...(merge ? { to: hub } : { from: hub }) };
  }
}
async function attach(line: SiteLine, hub: string, merge: boolean, previous?: LineDraft) {
  const station = find(hub);
  const cuts =
    station && line.kind === 'pipe'
      ? overlappingPipes(station.position, buildings.placedBuildings, plan.lines)
          .filter((run) => run.from !== hub && run.to !== hub)
          .map((run) => copy(run))
      : [];
  const ok = cuts.length
    ? await plan.insertPipeJunction(cuts, hub)
    : await plan.insertJunction(line, hub);
  if (!buildings.worldBuild) return;
  if (ok) continueBranch(line.kind, hub, merge, previous);
  else {
    edit(line);
    message.value = plan.message + ' Original line retained. Retry with the installed fitting.';
  }
}
function beginBranch(
  merge: boolean,
  existing = false,
  picked?: { line: SiteLine; point: Point2; previous?: LineDraft }
) {
  const line = picked?.line ?? saved.value;
  if (!line || locked.value || !buildings.worldBuild) return;
  if (existing && relay.value) return continueBranch(line.kind, relay.value.id, merge);
  if (waitingHub.value) return void attach(line, waitingHub.value.id, merge, picked?.previous);
  const type = junctionBlueprint(line.kind),
    cut = tapPoint(line, buildings.placedBuildings, picked?.point);
  if (!type || !cut) return;
  chooseBlueprint(type);
  fitting.value = { line: copy(line), merge, previous: picked?.previous };
  buildings.worldBuild.junctionLine = line.id;
  void position(cut.point);
  refresh();
}
function cancelFitting() {
  const tap = fitting.value;
  if (!tap) return;
  if (!tap.previous) return edit(tap.line);
  const previous = copy(tap.previous);
  change('pipe');
  draft.value = previous;
}
function branchPort(id: string) {
  const op = branch.value;
  if (!op || id === op.hub) return true;
  return !layoutLines.value.some(
    (l) =>
      l.kind === draft.value.kind &&
      (l.kind !== 'belt' || l.item === draft.value.item) &&
      ((l.from === id && l.to === op.hub) || (l.to === id && l.from === op.hub))
  );
}

const hover = ref<Point2>();
const invalid = computed(() =>
  drawing.value
    ? corners.value.length >= 3 && !!outlineError.value
    : routing.value && !!a.value && !!b.value && !!quote.value.issue
);
const preview = computed(() => {
  if (mode.value === 'road') return roads.value?.outline ?? [];
  if (drawing.value) {
    const points = corners.value.slice();
    if (points.length >= 3) points.push(points[0]);
    return points;
  }
  if (sizing.value) {
    const { point, shape } = sizing.value;
    const polygon = footprintPolygon(shape, point.x, point.z);
    return [...polygon, polygon[0]];
  }
  if (fitting.value) {
    const previous = fitting.value.previous, target = buildings.worldAim;
    if (previous && target) {
      const start = previous.from ? find(previous.from)?.position : target;
      const end = previous.to ? find(previous.to)?.position : target;
      if (start && end) return linePath(previous, start, end, conveyor.context.value.ground);
    }
    const l = fitting.value.line,
      start = find(l.from),
      end = find(l.to);
    if (start && end) return linePath(l, start.position, end.position, conveyor.context.value.ground);
  }
  if (!routing.value) return [];
  if (mode.value === 'belt') {
    const q = conveyor.quote.value;
    if (q) return q.path;
    const points = conveyor.anchors.value;
    return hover.value ? [...points, hover.value] : points;
  }
  const start = a.value?.position,
    end = b.value?.position;
  if (!start) return hover.value && end ? [hover.value, end] : [];
  const points = mode.value === 'pipe' && raisedPipe(draft.value) ? pipeCurve(conveyor.anchors.value) : linePath(draft.value, start, end ?? hover.value ?? undefined);
  return points;
});
let view: ConstructionView | undefined;
let controls: DroneControls | undefined;
const altitude = ref(0);
const flying = ref(false);
const revision = ref(0);
function refresh() {
  if (
    inspecting.value &&
    litSite.value &&
    !surfaceElement.value?.querySelector('.pin:focus-visible')
  )
    clearHover();
  revision.value++;
  altitude.value = Math.max(0, Math.round(view?.height ?? 0));
  flying.value = !!view?.flying;
}
function frame(p?: Point2, radius?: number, top?: boolean) {
  view?.setViewport(workingWidth());
  view?.frame(p, radius, top);
  refresh();
}
function zoom(n: number) {
  view?.zoom(n);
  refresh();
}
function draw() {
  view?.draw(
    preview.value,
    invalid.value || mode.value === 'road'
      ? '#ff5e55'
      : sizing.value || drawing.value
        ? '#68eeff'
        : tool.value.color,
    mode.value === 'belt' || (mode.value === 'pipe' && raisedPipe(draft.value))
  );
}
watch([preview, invalid, tool], draw);
const reach = computed(() => placementReach(design.value));
watch([mode, reach, marketOpen], ([next, radius, browsing]) =>
  view?.showReach(browsing ? 0 : next === 'structure' ? radius : next === 'road' ? 80 : 0)
);
function project(p: Point2, h = 0, y?: number) {
  revision.value;
  return view?.project(p, h, y) ?? { display: 'none', left: undefined, top: undefined };
}
function name(id: string) {
  const site = find(id);
  return site ? stationName(site, colony.data.names) : '';
}
// Mobile buildings retain a fixed home for pathfinding. Anchor the pin to the rendered rover.
const roverTick = ref(0);
function pinPosition(site: (typeof sites.value)[number]) {
  if (site.blueprintId === 'hauler_01') {
    roverTick.value;
    return (
      window.scene.getTransformNodeByName('placed_' + site.id + '_root')?.position ?? site.position
    );
  }
  return site.position;
}
// Keep the whole label in the camera viewport while retaining the projected anchor.
function pinStyle(p: Point2, height: number, ground: number) {
  const position = project(p, height, ground);
  if (!view || !position.left) return position;
  const x = parseFloat(position.left);
  return {
    ...position,
    transform: `translate(clamp(${6 - x}px, -50%, calc(${view.viewportWidth - x - 6}px - 100%)), -50%)`,
  };
}
// Connected runs are already selectable in the junction inspector. Leave
// the fitting itself clear for inspection and picking on small screens.
const closeHub = computed(() => {
  revision.value;
  return mode.value === 'inspect' && hubKind.value && !inspectorLayout?.matches
    ? selected.value
    : '';
});
function focusHub() {
  if (!view || !station.value || !closeHub.value) return;
  dockExpanded.value = false;
  view.frameJunction(station.value.position);
  refresh();
}
const tracking = ref('');
const orders = computed(() =>
  queueOf(production.data).filter((o) =>
    'line' in o ? find(o.line.from) && find(o.line.to) : find(o.building.id)
  )
);
const colonyOverview = computed(
  () => mode.value === 'inspect' && !station.value && !tracking.value && !orders.value.length
);
const priority = computed(() => new Map(orders.value.map((o, i) => [orderId(o), i + 1])));
const queuePanel = ref<InstanceType<typeof ConstructionQueue>>();
const tracker = ref<InstanceType<typeof SupplyTracker>>();
const litSite = ref<string>();
function plannedPortName(id: string) {
  const rank = priority.value.get(id);
  return (rank ? '#' + rank + ' ' : '') + name(id);
}
function siteLabel(w: Worksite) {
  const change = production.siteGround[w.building.id];
  return (
    (orders.value.length > 1 ? '#' + priority.value.get(w.building.id) + ' ' : '') +
    (BuildRegistry.getById(w.building.blueprintId)?.name ?? 'Site') +
    ' · ' +
    (change ? '+' + change.extra + ' Regolith' : Math.floor(progressOf(w).fraction * 100) + '%')
  );
}
// Wait for the save lock to release before navigating to the completed building.
watch([tracking, locked, () => workAt(production.data, tracking.value)], ([id, busy, site]) => {
  if (!id.startsWith('site_') || busy || site) return;
  const complete = buildings.placedBuildings.some((b) => b.id === id);
  inspect(complete ? id : '');
  message.value = complete
    ? 'Construction complete'
    : plan.lines.some((l) => l.id === id)
      ? 'Connection complete'
      : 'Site removed';
});
const tracked = computed(() => {
  if (!tracking.value) return;
  const work = workAt(production.data, tracking.value);
  const line = work && 'line' in work ? work.line : undefined;
  const source = buildings.availableBlueprints.find(
    (b) => b.id === (work && 'building' in work ? work.building.blueprintId : tracking.value)
  );
  const bp = line
    ? {
        name:
          lineTools[line.kind].name +
          ' · ' +
          plannedPortName(line.from) +
          ' → ' +
          plannedPortName(line.to),
        resourceCost: {} as Record<string, number>,
      }
    : source
      ? buildings.configuredBlueprint(source)
      : undefined;
  if (!bp) return;
  const report = work ? production.worksitePlan(work) : production.supplyPlan(bp.resourceCost);
  const labels = new Map<string, string>();
  for (const s of report.steps)
    if (!labels.has(s.id))
      labels.set(
        s.id,
        getItemDisplayName(s.item) +
          (s.status === 'Processing' ? ' ×' + s.amount : ' · ' + s.status)
      );
  for (const s of report.sources) labels.set(s.id, getItemDisplayName(s.item) + ' · ' + s.status);
  for (const c of report.collect)
    if (!labels.has(c.id))
      labels.set(c.id, 'Collect ' + c.amount + ' ' + getItemDisplayName(c.item));
  const routes = new Map(report.routes.map((r) => [r.id, r]));
  for (const r of routes.values()) {
    if (r.kind === 'rover')
      labels.set(
        r.id,
        r.blocked
          ? 'Terr-D · ' + r.status
          : r.item
            ? (r.amount ? '×' + r.amount + ' ' : 'Pickup · ') + getItemDisplayName(r.item)
            : 'Terr-D'
      );
    for (const id of [r.from, r.to])
      if (id && !labels.has(id)) labels.set(id, name(id) ?? 'Storage');
  }
  if (report.request)
    for (const id of report.stores) if (!labels.has(id)) labels.set(id, name(id) ?? 'Storage');
  const working = new Set(report.steps.filter((s) => s.status === 'Processing').map((s) => s.id));
  if (work && 'building' in work) labels.set(tracking.value, siteLabel(work));
  if (line) {
    for (const id of [line.from, line.to]) {
      const w = production.data.worksites?.[id];
      labels.set(id, w ? siteLabel(w) : (name(id) ?? 'Port'));
    }
    labels.set(tracking.value, bp.name);
  }
  return { bp, report, labels, routes, working, work };
});
function lightSite(id?: string, reveal = false) {
  if (tracking.value && id && !tracked.value?.labels.has(id) && !tracked.value?.routes.has(id))
    id = undefined;
  if (id === litSite.value) return;
  litSite.value = id;
  if (id && reveal) (tracked.value ? tracker.value : queuePanel.value)?.reveal(id);
}
function supplyName(id: string) {
  const link = production.data.lineSites?.[id]?.line;
  if (link) return lineTools[link.kind].name + ' at ' + name(link.to);
  if (production.data.worksites?.[id]) return plannedPortName(id) + ' site';
  const site = find(id);
  const type = site && BuildRegistry.getById(site.blueprintId)?.name;
  const label = name(id);
  return type && !label?.includes(type) ? type + ' · ' + label : label;
}
function focusSupply(id: string) {
  const site = find(id);
  if (site) frame(pinPosition(site), site.factoryLayout ? 30 : 19);
  else {
    const line = layoutLines.value.find((l) => l.id === id);
    if (line) {
      view?.frameHaul(
        [line.from, line.to].flatMap((key) => find(key)?.position ?? []),
        !inspectorLayout?.matches
      );
      refresh();
    }
  }
}
function manageSupplyRoute(id: string) {
  const line = plan.lines.find((l) => l.id === id);
  if (line) edit(line);
  else inspect(id);
}
function trackSupply(id: string) {
  inspect();
  tracking.value = id;
  void nextTick(() => commandPanel.value?.scrollTo(0, 0));
}
function returnSupply() {
  if (tracked.value?.work) {
    inspect();
    return;
  }
  const id = tracking.value;
  openMarket();
  blueprint.value = id;
}
function lineOptions(first: boolean) {
  const d = draft.value;
  const other = first ? d.to : d.from;
  const options = visibleSites.value
    .filter((s) => s.id !== other && (!saved.value || !production.data.worksites?.[s.id]) &&
      branchPort(s.id) && (d.kind === 'belt' ? conveyorPorts(s, first).length > 0 : port(d.kind, s.blueprintId, first, d.item)))
    .map((s) => ({
      value: s.id,
      label: production.data.worksites?.[s.id]
        ? siteLabel(production.data.worksites[s.id])
        : name(s.id) || 'Port',
      image: getBlueprintIcon(s.blueprintId),
      description: Math.round(distance(home, s.position)) + ' m away',
    }));
  const label = conveyor.label(first ? 'from' : 'to');
  return label ? [{ value: first ? d.from : d.to, label, icon: 'belt' as const }, ...options] : options;
}
const sources = computed(() => lineOptions(true));
const destinations = computed(() => lineOptions(false));
// Add supply fixes the junction at B. Scene corrections must keep picking A.
const pickingSource = computed(() =>
  mode.value === 'belt' && branch.value ? branch.value.merge : !a.value
);
const nextPorts = computed(
  () => new Set((pickingSource.value ? sources.value : destinations.value).map((option) => option.value))
);
// Keep the same buttons in tab order while navigating. Only the focused
// group needs world projection, label contents and collision layout.
const labelsOpen = computed(() =>
  !buildings.isBuildModeActive && !marketOpen.value && !flowOpen.value && !floorOpen.value &&
  (mode.value === 'inspect' || pickingPorts.value)
);
const unprojected = { left: undefined, top: undefined };
function siteAnchor(site: (typeof visibleSites.value)[number]) {
  const p = pinPosition(site);
  const height = site.blueprintId === 'hauler_01'
    ? 0.35
    : Math.min(5, 0.55 + (BuildRegistry.getById(site.blueprintId)?.footprintRadius ?? 2) * 0.65);
  return pinStyle(p, height, p.y);
}
const pins = computed(() =>
  !labelsOpen.value
    ? []
    : (mode.value === 'inspect' || mode.value === 'belt' || (routing.value && !saved.value)
        ? visibleSites.value
        : sites.value
      )
        .filter(
          (s) =>
            (mode.value === 'inspect' &&
              closeHub.value !== s.id &&
              (!tracked.value || tracked.value.labels.has(s.id))) ||
            (mode.value === 'haul' && !automationCapability(s.blueprintId).conveyorTransit && port('belt', s.blueprintId, false)) ||
            (routing.value &&
              (draft.value.from === s.id || draft.value.to === s.id || (!shapeLocked.value && (nextPorts.value.has(s.id) ||
                (repeating.value && sources.value.some((option) => option.value === s.id))))))
        )
        .map((s) => ({
          id: s.id,
          site: s,
          work: production.data.worksites?.[s.id],
          label:
            tracked.value?.labels.get(s.id) ??
            (production.data.worksites?.[s.id]
              ? siteLabel(production.data.worksites[s.id])
              : stationName(s, colony.data.names)),
          icon: mode.value === 'belt' && showLabel(s.id) ? getBlueprintIcon(s.blueprintId) : undefined,
          mobile: s.blueprintId === 'hauler_01',
          stop: haulOrder.value?.from === s.id ? 'A' : haulOrder.value?.to === s.id ? 'B' : '',
          style: showLabel(s.id) ? siteAnchor(s) : unprojected,
        }))
);
// Offer the next compatible structure when there is no endpoint to click yet.
const suggestions = {
  wire: ['solar_array_01', 'replicator_01'],
  pipe: ['water_extractor_01', 'water_tank_01'],
  belt: ['storage_depot_01', 'replicator_01'],
};
const suggestion = computed(() => {
  if (!routing.value || (a.value && b.value) || nextPorts.value.size) return;
  return BuildRegistry.getById(
    (gasPipe(draft.value)
      ? ['industrial_factory_01', 'storage_depot_01']
      : suggestions[draft.value.kind])[a.value ? 1 : 0]
  );
});
let pendingRun: {
  draft: LineDraft;
  editId: string;
  points: typeof conveyor.points.value;
  expected?: SiteLine;
} | undefined;
function placeEndpoint(id: string) {
  if (locked.value) return;
  const run = {
    draft: copy(draft.value), editId: editId.value,
    points: conveyor.points.value, expected: expected.value,
  };
  chooseBlueprint(id);
  pendingRun = run;
}
const beltMarkers = computed(() => {
  const points = conveyor.points.value;
  const markers = [];
  if (points.from) markers.push({ point: localPosition(points.from.point, origin), label: points.from.tap ? 'A · Join' : 'A' });
  if (points.to) markers.push({ point: localPosition(points.to.point, origin), label: points.to.tap ? 'B · Join' : 'B' });
  const snap = conveyor.snap.value;
  if (snap) markers.push({ point: snap.point, label: snap.kind === 'join' ? 'Join' : 'Parallel' });
  return markers;
});
const handles = computed(() => {
  if (mode.value === 'belt' || mode.value === 'pipe') return conveyor.anchors.value.slice(1, 1 + draft.value.bends.length)
    .map((p) => project(p, 0, p.y));
  const start = a.value?.position;
  if (!start) return [];
  return draft.value.bends.map((p) => project({ x: start.x + p.x, z: start.z + p.z }, 0.4));
});
const forks = computed(() => {
  const groups = new Map<string, SiteLine[]>();
  for (const l of plan.lines) {
    if (l.from !== selected.value) continue;
    const key = forkKey(l);
    const group = groups.get(key) ?? [];
    group.push(l);
    groups.set(key, group);
  }
  return [...groups.values()].filter((lines) => lines.length > 1 || lines.some((l) => l.split));
});
const rates = ref<Record<string, string>>({});
watch(
  () => forks.value.map((group) => group.map((l) => l.id).join()).join('|'),
  () => (rates.value = {})
);
function showRates(values: Record<string, string>) {
  Object.assign(rates.value, values);
}
const splitSource = computed(() => {
  const line = saved.value;
  if (!line) return;
  for (const id of [line.from, line.to]) {
    const outlets = plan.lines.filter(
      (l) => l.from === id && l.kind === line.kind && (line.kind !== 'belt' || sameFork(l, line))
    );
    if (outlets.length > 1 || outlets.some((l) => l.split)) return id;
  }
  return undefined;
});
function addBelt(line: SiteLine) {
  if (locked.value) return;
  continueBranch('belt', line.from, false);
  draft.value.item = line.item;
  draft.value.fromPort = line.fromPort;
  draft.value.auto = !!line.auto;
  draft.value.fast = line.fast;
}
function flowAngle(start: Point2, end: Point2) {
  revision.value;
  const a = view?.screenPoint(start, 0.55),
    b = view?.screenPoint(end, 0.55);
  if (a && b) return { transform: 'rotate(' + Math.atan2(b.y - a.y, b.x - a.x) + 'rad)' };
}
// Place a direction cue on the longest clear screen segment. It never
// intercepts a tap intended for the terrain, a handle or a building.
const routeArrow = computed(() => {
  revision.value;
  if (!routing.value || !endsChosen.value || !view) return;
  const deck = conveyor.quote.value?.path ?? (mode.value === 'pipe' && raisedPipe(draft.value) ? preview.value as import('@/models/machines/Spatial').WorldPoint[] : undefined);
  const path = preview.value;
  if (deck?.length) {
    const i = Math.floor(deck.length / 2), start = deck[i-1], end = deck[i];
    const p = view.screenPoint(start, 0, start.y), q = view.screenPoint(end, 0, end.y);
    if (!p || !q) return;
    return { left: (p.x + q.x)/2 + 'px', top: (p.y + q.y)/2 + 'px',
      transform: 'translate(-50%, -50%) rotate(' + Math.atan2(q.y-p.y, q.x-p.x) + 'rad)' };
  }
  let longest = 60;
  let arrow;
  let previous = path[0] && view.screenPoint(path[0], 0.55);
  for (const point of path.slice(1)) {
    const next = view.screenPoint(point, 0.55);
    if (previous && next) {
      const dx = next.x - previous.x,
        dy = next.y - previous.y;
      const length = Math.hypot(dx, dy);
      if (length > longest) {
        longest = length;
        arrow = {
          left: (previous.x + next.x) / 2 + 'px',
          top: (previous.y + next.y) / 2 + 'px',
          transform: 'translate(-50%, -50%) rotate(' + Math.atan2(dy, dx) + 'rad)',
        };
      }
    }
    previous = next;
  }
  return arrow;
});
function lineAnchor(line: SiteLine) {
  const first = find(line.from), last = find(line.to);
  if (!first || !last) return;
  const deck =
    line.kind === 'belt'
      ? conveyorPath(line, first, last, conveyor.context.value)
      : raisedPipe(line)
        ? (linePath(line, first.position, last.position, conveyor.context.value.ground) as WorldPoint[])
        : undefined;
  const path = deck ?? linePath(line, first.position, last.position, conveyor.context.value.ground);
  if (path.length < 2) return;
  const i = Math.floor(path.length / 2);
  const p = path[i - 1], q = path[i];
  return {
    angle: tracked.value?.routes.get(line.id)?.active ? flowAngle(p, q) : undefined,
    style: project({ x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 }, deck ? 0 : 0.55,
      deck && (deck[i-1].y + deck[i].y)/2),
  };
}
const linePins = computed(() =>
  labelsOpen.value && mode.value === 'inspect'
    ? layoutLines.value.flatMap((line) => {
        if (tracked.value && tracking.value !== line.id && !tracked.value.routes.has(line.id)) return [];
        if (!find(line.from) || !find(line.to) || closeHub.value === line.from || closeHub.value === line.to) return [];
        const anchor = showLabel(line.id) ? lineAnchor(line) : undefined;
        return [{
          id: line.id,
          planned: production.data.lineSites?.[line.id],
          angle: anchor?.angle,
          style: anchor?.style ?? unprojected,
          line,
        }];
      })
    : []
);
const toolbar = ref<HTMLElement>();
watch(
  toolbar,
  (element, _, cleanup) => {
    if (!element) return;
    const measure = () => {
      const world = element.closest<HTMLElement>('.world');
      if (!world) return;
      const top = Math.ceil(
        element.getBoundingClientRect().bottom - world.getBoundingClientRect().top + 8
      );
      world.style.setProperty('--panel-top', `${top}px`);
    };
    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    observer?.observe(element);
    window.addEventListener('resize', measure);
    measure();
    cleanup(() => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    });
  },
  { flush: 'post' }
);
const aimControl = computed(() => {
  revision.value;
  const site = station.value;
  const camera = window.scene?.activeCamera;
  if (!aimingLamp.value || !site || !view || !camera) return;
  const beam = beamEndpoints(site, beamEditor.settings(site));
  const head = view.screenPoint(beam.head, 0, beam.head.y);
  const target = view.screenPoint(beam.target, 0, beam.target.y);
  if (!head || !target) return;
  const root = surfaceElement.value?.parentElement;
  const obstacles = [toolbar.value, commandPanel.value, root?.querySelector('.flow-toggle'), root?.querySelector('.navigation')]
    .map(el => el?.getBoundingClientRect());
  for (const [dx,dy] of [[0,-44],[-44,0],[44,0],[0,44]]) {
    const x = head.x + dx, y = head.y + dy;
    if (x < 23 || x > view.viewportWidth - 23 || y < 23 || y > innerHeight - 23 ||
        Math.hypot(x-target.x,y-target.y) < 34 ||
        obstacles.some(r => r?.width && x > r.left-23 && x < r.right+23 && y > r.top-23 && y < r.bottom+23)) continue;
    return { ...beam, grip: gripPosition(camera, beam.head, innerHeight, dx, dy), x, y };
  }
});
const callouts = computed<ReturnType<typeof layoutLabels>>(() => {
  if (!labelsOpen.value || !activeLabels.value.size) return new Map();
  revision.value;
  const markers: Marker[] = [];
  let aiming: {x: number; y: number; rx: number; ry: number} | undefined;
  const width = view?.viewportWidth ?? window.innerWidth;
  const h = window.innerHeight,
    small = window.innerWidth <= 580;
  const stacked = width >= window.innerWidth - 1;
  const touch = window.matchMedia('(pointer:coarse)').matches;
  for (const pin of pins.value) {
    if (!pin.style.left || !pin.style.top || (pin.mobile && haulOrder.value)) continue;
    const site = find(pin.id);
    if (!site) continue;
    const p = pinPosition(site);
    const radius = pin.mobile ? 1 : (BuildRegistry.getById(site.blueprintId)?.footprintRadius ?? 2);
    const x = parseFloat(pin.style.left),
      y = parseFloat(pin.style.top);
    const extent = [
      [radius, 0],
      [-radius, 0],
      [0, radius],
      [0, -radius],
    ].map(([dx, dz]) => view?.screenPoint({ x: p.x + dx, z: p.z + dz }, 0, p.y));
    // A post's footing is much smaller than its silhouette. Reserve the
    // projected head and beam centre too, especially in an oblique view.
    if (site.blueprintId === FLOODLIGHT.id) {
      const beam = beamEndpoints(site, beamEditor.settings(site));
      const head = view?.screenPoint(beam.head, 0, beam.head.y);
      const target = view?.screenPoint(beam.target, 0, beam.target.y);
      const grip = aimControl.value;
      if (head && target && grip && station.value?.id === site.id) {
        const left = Math.min(head.x, target.x, grip.x), right = Math.max(head.x, target.x, grip.x);
        const top = Math.min(head.y, target.y, grip.y), bottom = Math.max(head.y, target.y, grip.y);
        aiming = {
          x: (left + right) / 2, y: (top + bottom) / 2,
          rx: (right - left) / 2 + 24, ry: (bottom - top) / 2 + 24,
        };
      }
      extent.push(head, target);
    }
    const rx = Math.max(10, ...extent.map((k) => Math.abs((k?.x ?? x) - x)));
    const ry = Math.max(12, ...extent.map((k) => Math.abs((k?.y ?? y) - y)));
    // Reserve the name before hover so expanding an icon never moves its hit target.
    const compact = (small && !inspecting.value && pin.id !== selected.value) || !!haulOrder.value;
    markers.push({
      id: pin.id,
      x,
      y,
      rx,
      ry,
      width: compact ? 44 : Math.min(small ? 156 : 210, 36 + 8 * (pin.label?.length ?? 0)),
    });
  }
  for (const p of linePins.value)
    if (p.style.left && p.style.top)
      markers.push({
        id: p.id,
        x: parseFloat(p.style.left),
        y: parseFloat(p.style.top),
        width: 110,
        rx: 6,
        ry: 5,
      });
  if (!markers.length) return new Map();
  const inspectorTop =
    !inspectorLayout?.matches && (sharedInspector.value || featureInspector.value)
      ? commandPanel.value?.getBoundingClientRect().top
      : undefined;
  const lower = inspectorTop
    ? inspectorTop - 6
    : stacked && !minimized.value && !colonyOverview.value
      ? h * 0.47
      : h - 70;
  const toolbarBottom = (toolbar.value?.getBoundingClientRect().bottom ?? (small ? 120 : 76)) + 6;
  const card = colonyOverview.value ? commandPanel.value?.getBoundingClientRect() : undefined;
  const flow = inspecting.value && !inspectorTop
    ? surfaceElement.value?.parentElement?.querySelector('.flow-toggle')?.getBoundingClientRect()
    : undefined;
  // Leave the gap below the portrait toolbar for notices. A label above
  // Flow would send the pointer through that button on its way to the model.
  const portraitFlow = small && flow?.width && flow.top > toolbarBottom ? flow : undefined;
  const upper = portraitFlow?.top ?? toolbarBottom;
  // Keep phone pin labels outside the work area, especially above the belt
  // midpoint where a player needs to select a bend or tap a running deck.
  const xs = markers.map((m) => m.x), ys = markers.map((m) => m.y);
  const lane = small && mode.value === 'belt' && markers.length > 1
    ? { x: (Math.min(...xs)+Math.max(...xs))/2, y: (Math.min(...ys)+Math.max(...ys))/2,
        rx: (Math.max(...xs)-Math.min(...xs))/2, ry: (Math.max(...ys)-Math.min(...ys))/2 }
    : undefined;
  const labels = layoutLabels(
    markers,
    width,
    upper,
    Math.max(upper + 44, lower),
    touch || small || mode.value === 'belt' ? 44 : 30,
    card
      ? {
          x: card.x + card.width / 2,
          y: card.y + card.height / 2,
          rx: card.width / 2,
          ry: card.height / 2,
        }
      : aiming ?? lane,
    flow?.width
      ? {
          x: flow.x + flow.width / 2,
          y: flow.y + flow.height / 2,
          rx: flow.width / 2,
          ry: flow.height / 2,
        }
      : undefined,
    aimControl.value
  );
  // On a crowded screen even the best available slot can cover the handle.
  // Suppress just the colliding label until the camera or beam moves.
  if (aiming) {
    for (const marker of markers) {
      const label = labels.get(marker.id);
      if (label && Math.abs(label.end.x - aiming.x) < marker.width / 2 + aiming.rx &&
          Math.abs(label.end.y - aiming.y) < 22 + aiming.ry) {
        labels.delete(marker.id);
      }
    }
  }
  return labels;
});
// Supply lists can span the district. Keep only the active step and adjacent stops on the map.
const inspecting = computed(
  () => mode.value === 'inspect' && !tracked.value && !floorOpen.value && !flowOpen.value
);
const focusId = computed(() =>
  buildings.isBuildModeActive ? undefined : litSite.value ||
    (tracked.value ? (tracked.value.work ? tracking.value : tracked.value.labels.keys().next().value)
      : inspecting.value ? selected.value : undefined)
);
watch(focusId, illuminate, { immediate: true });
const compactLabels = computed(() => {
  revision.value;
  return innerWidth <= 580;
});
const linked = computed(() => {
  const id = focusId.value;
  if (id && tracked.value) {
    const nearby = new Set<string>();
    for (const route of tracked.value.routes.values()) {
      if (route.id !== id && route.from !== id && route.to !== id) continue;
      for (const key of [route.from, route.to, route.id])
        if (key && key !== id) nearby.add(key);
    }
    const work = tracked.value.work;
    if (work && 'line' in work && tracking.value === id) {
      nearby.add(work.line.from);
      nearby.add(work.line.to);
    }
    return nearby;
  }
  if (!id || !inspecting.value) return new Set<string>();
  const related = connectedLabels(
    id,
    layoutLines.value,
    machines.irrigation,
    lanes.get(toRaw(window.scene)) ?? [],
    sites.value
      .filter((s) => s.blueprintId === 'hauler_01')
      .map(({ id }) => {
        const unit = production.data.units[id];
        return { id, sourceId: unit?.sourceId, destinationId: unit?.destinationId };
      })
  );
  // Keep room for names on narrow screens and at busy junctions.
  // The run itself remains a direct target and reveals both ends.
  if (compactLabels.value || related.size > 4)
    for (const run of layoutLines.value) related.delete(run.id);
  return related;
});
const activeLabels = computed(() =>
  contextualLabels(
    focusId.value,
    linked.value,
    compactLabels.value,
    pickingPorts.value ? draft.value : haulOrder.value
  )
);
function showLabel(id: string) {
  return activeLabels.value.has(id);
}
function muted(id: string) {
  return !showLabel(id) || (aimingLamp.value && !callouts.value.has(id));
}

function cancelPlacement() {
  draftHistory.clear();
  buildings.cancelPlacement();
  buildings.worldAim = null;
  sizing.value = undefined;
}
function change(next: Mode, focus = '') {
  if (locked.value) return;
  receipt.value = false;
  toolsOpen.value = false;
  connectionHistory.value = [];
  clearHover();
  tracking.value = '';
  if (floorOpen.value) leaveSpatial();
  initialBay.value = undefined;
  marketOpen.value = false;
  cancelPlacement();
  drawing.value = false;
  corners.value = [];
  if (buildings.worldBuild) buildings.worldBuild.outline = undefined;
  pendingRun = undefined;
  fitting.value = undefined;
  branch.value = undefined;
  if (buildings.worldBuild) buildings.worldBuild.junctionLine = undefined;
  showSupply.value = false;
  mode.value = next;
  minimized.value = dockExpanded.value = false;
  selected.value = focus;
  removing.value = false;
  editId.value = '';
  hover.value = undefined;
  message.value = '';
  if (kinds.includes(next as LineKind)) draft.value = fresh(next as LineKind);
  beltSettings.value = false;
  beltSettingError.value = '';
  routeEditing.value = false;
  conveyor.reset();
}
function openConnection(kind: LineKind) {
  if (locked.value) return false;
  const previous: ConnectionScreen = {
    mode: mode.value,
    selected: selected.value,
    draft: copy(draft.value),
    original: expected.value,
    editId: editId.value,
    spatial: spatialMode.value,
    bay: initialBay.value,
    branch: branch.value ? { ...branch.value } : undefined,
    tracking: tracking.value,
  };
  const history = [...connectionHistory.value, previous];
  change(kind);
  connectionHistory.value = history;
  return true;
}
function backFromConnection() {
  if (locked.value) return;
  const history = [...connectionHistory.value];
  const previous = history.pop();
  if (!previous) return inspect();
  if (previous.machine) {
    const site = buildings.placedBuildings.find((s) => s.id === previous.selected);
    finish();
    if (site) machines.openMachine(site.id, site.blueprintId);
    return;
  }
  change(previous.mode, previous.selected);
  connectionHistory.value = history;
  draft.value = copy(previous.draft);
  editId.value = previous.editId;
  conveyor.reset(previous.original);
  branch.value = previous.branch;
  initialBay.value = previous.bay;
  beltSettings.value = !!draft.value.fast || !!draft.value.reserve;
  if (previous.tracking) trackSupply(previous.tracking);
  else if (previous.spatial && station.value) openSpatial(previous.spatial);
  void nextTick(() => {
    resize();
    commandPanel.value
      ?.querySelector<HTMLElement>('[role=tab][aria-selected=true],button')
      ?.focus({ preventScroll: true });
  });
}
function configureIn3D() {
  if (!station.value) return;
  if (residentSite.value && station.value.floorPlan) openSpatial('resident');
  else if (supportsStructurePlan(station.value)) {
    // Explicit Configure starts at the machine. Connection Back instead
    // restores the port directly through openSpatial, including its draft.
    inspector.session(station.value.id).feature = undefined;
    openSpatial('features');
    // The semantic action exposes scene handles without separate size controls.
    void nextTick(() => {
      if (station.value) inspector.session(station.value.id).collapsed = true;
    });
  }
}
// Only an explicit fit command may move the camera to the endpoints.
function fitConnections() {
  if (!view || !routing.value) return;
  const ends = [a.value, b.value].flatMap((site) => site ? [site.position] : []);
  const points = ends.length === 2
    ? [...ends, ...preview.value]
    : [...ends, ...visibleSites.value
        .filter((s) => nextPorts.value.has(s.id) && distance(ends[0] ?? home, s.position) <= tool.value.range)
        .map(pinPosition)];
  if (!points.length) return;
  dockExpanded.value = false;
  view.frameHaul(points, !inspectorLayout?.matches, !!branch.value);
  refresh();
}
watch(mode, () => commandPanel.value?.scrollTo(0, 0), { flush: 'post' });
function selectSocket(first: boolean, id: string) {
  if (locked.value || shapeLocked.value) return;
  const site = first ? a.value : b.value;
  if (site && resolveConveyorPort(site, first, id, origin)) {
    draft.value[first ? 'fromPort' : 'toPort'] = id;
    message.value = '';
  }
}
function selectPort(first: boolean, id: string) {
  if (locked.value || shapeLocked.value) return;
  if (id && !(first ? sources.value : destinations.value).some((option) => option.value === id))
    return;
  const d = draft.value;
  if (d.kind === 'belt') {
    if (id === (first ? d.from : d.to)) return;
    conveyor.clearPoint(first);
    if (first) repeating.value = false;
    plannedBelt.value = '';
  }
  if (first) {
    if (d.from !== id) d.bends = [];
    d.from = id;
  } else d.to = id;
  const required = requiredBufferItem(find(d.to)?.blueprintId);
  if (required && d.kind === 'belt') d.item = required;
  message.value = '';
}
const movable = computed(
  () => !!station.value && !['hauler_01', 'living_dome_01'].includes(station.value.blueprintId)
);
let fromReceipt = false;
function cancelMove() {
  const id = moving.value?.id;
  if (!id || locked.value) return;
  inspect(id);
  receipt.value = fromReceipt;
}
const inventory = useInventoryStore();
const repeatKit = computed(() =>
  station.value?.blueprintId === 'replicator_01'
    ? inventory.items.find(
        (item) => item.quantity > 0 && item.placeableBlueprintId === 'replicator_01'
      )
    : undefined
);
async function repeatSite() {
  const site = buildings.placedBuildings.find((s) => s.id === selected.value);
  if (!site || locked.value || !buildings.worldBuild) return;
  const stack = repeatKit.value?.stackId;
  const yaw = rotationYaw(site.rotation);
  change('structure');
  blueprint.value = site.blueprintId;
  if (site.blueprintId === 'residential_tower_01')
    buildings.worldBuild.floorPlan = copyPlan(site.floorPlan);
  if (site.foundationFootprint) {
    const shape = normalizeFoundation(site.foundationFootprint);
    if (shape.shape === 'polygon') buildings.worldBuild.outline = shape;
    else buildings.configureFoundation(shape);
  }
  surfaceElement.value?.focus({ preventScroll: true });
  await nextTick();
  if (mode.value !== 'structure' || !buildings.worldBuild || site.blueprintId !== blueprint.value)
    return;
  const service = activePlacement();
  if (stack) {
    if (!buildings.startPlacementFromInventory(stack, site.blueprintId)) {
      inspect(site.id);
      message.value = 'Kit unavailable. Check your pack.';
      return;
    }
    service?.setNextYaw(yaw);
  }
  previewStructure(null, yaw, true);
}
function relocate(id: string) {
  if (locked.value || !buildings.worldBuild) return;
  const site = find(id);
  if (!site) return;
  fromReceipt = receipt.value;
  change('structure');
  buildings.worldBuild.moving = { id, planned: !!production.data.worksites?.[id] };
  blueprint.value = site.blueprintId;
  // Begin at this object's current pose, so the height grip can make a truly
  // vertical correction. The unchanged-pose guard keeps Build unavailable.
  const source = BuildRegistry.getById(site.blueprintId)!;
  buildHeight.$patch({
    mode: 'level',
    level: site.position.y + structureSupport({ ...source, floorPlan: site.floorPlan }).floor,
    reference: '',
    quoting: true,
  });
  message.value = '';
  surfaceElement.value?.focus({ preventScroll: true });
  void nextTick(() => {
    if (moving.value?.id !== id) return;
    void position({ x: site.position.x, z: site.position.z });
    commandPanel.value?.scrollTo(0, 0);
  });
}
// Return to the very same site only once both the database and the scene are ready.
let movingId = '';
watch(
  () => buildings.isPlacementPending,
  (pending) => {
    if (pending) movingId = moving.value?.id ?? '';
    else if (movingId && !moving.value && buildings.worldBuild && !buildings.isPlacing) {
      const id = movingId;
      movingId = '';
      inspect(id);
      receipt.value = !tracking.value;
    }
  }
);
function inspect(id = '') {
  if (id && workAt(production.data, id)) {
    trackSupply(id);
    return;
  }
  change('inspect', id);
  if (id) inspector.activate(id);
  if (id) void nextTick(() => commandPanel.value?.scrollTo(0, 0));
}
function connect(kind: LineKind, source: boolean, item?: string) {
  const id = selected.value;
  if (!openConnection(kind)) return;
  if (source) draft.value.from = id;
  else draft.value.to = id;
  if (item) {
    draft.value.item = item;
    if (kind === 'belt') draft.value.auto = false;
  }
  draft.value.item = requiredBufferItem(find(id)?.blueprintId) ?? draft.value.item;
}
function edit(l: SiteLine) {
  if (production.data.lineSites?.[l.id]) {
    trackSupply(l.id);
    return;
  }
  if (!openConnection(l.kind)) return;
  editId.value = l.id;
  draft.value = copy(l);
  if (l.kind === 'belt') {
    draft.value.auto = !!l.auto;
    conveyor.reset(l);
  }
  beltSettings.value = !!l.reserve || !!l.fast;
}
async function beltSetting(
  field: 'auto' | 'item' | 'fast' | 'reserve' | 'cargo',
  value: boolean | string | number
) {
  beltSettingError.value = '';
  message.value = '';
  beltSettingField.value = field;
  const line = saved.value;
  const apply = (target: LineDraft, incoming: boolean | string | number) => {
    if (field === 'cargo') {
      target.auto = incoming === '__auto__';
      if (!target.auto) target.item = String(incoming);
    } else Object.assign(target, { [field]: incoming });
  };
  if (!line) {
    apply(draft.value, value);
    return;
  }
  const shown = expected.value ?? snapshot(line);
  const unchanged =
    field === 'cargo'
      ? value === '__auto__'
        ? !!line.auto
        : !line.auto && line.item === value
      : (field === 'auto' ? !!line.auto : line[field]) === value;
  if (unchanged) return;
  apply(draft.value, value);
  const ok = await plan.setBeltSetting(shown, field, value);
  if (editId.value !== shown.id) return;
  if (ok && saved.value) expected.value = snapshot(saved.value);
  if (!ok) {
    const current = saved.value ?? shown;
    if (field === 'cargo') {
      draft.value.auto = !!current.auto;
      draft.value.item = current.item;
    } else Object.assign(draft.value, { [field]: current[field] });
  }
  if (ok) message.value = 'Saved';
  else {
    beltSettingError.value = plan.message || 'Could not save. Try again.';
    await nextTick();
    commandPanel.value
      ?.querySelector<HTMLElement>('[data-testid="belt-setting-error"]')
      ?.scrollIntoView?.({ block: 'nearest' });
  }
}
const savingHaul = ref(false);
const vehicle = computed(() => production.data.units[selected.value]);
const stops = computed(() =>
  buildings.placedBuildings.filter((s) => port('belt', s.blueprintId, false))
);
const targetPickup = ref(true);
const haulOrder = computed(() => {
  if (mode.value === 'haul') return draft.value;
  if (mode.value === 'inspect' && station.value?.blueprintId === 'hauler_01')
    return { from: vehicle.value?.sourceId, to: vehicle.value?.destinationId };
  return undefined;
});
const haulEnds = computed(() => {
  const order = haulOrder.value;
  if (!order) return [];
  return [order.from, order.to].flatMap((id) => {
    const stop = stops.value.find((s) => s.id === id);
    return stop ? [stop.position] : [];
  });
});
const drivePath = computed(() => {
  const m = vehicle.value?.motion;
  if (!haulOrder.value || mode.value === 'haul' || !m) return [];
  return localDrive(m.path.slice(m.waypoint));
});
// Motion is saved globally. Both tracking modes project the same remaining waypoints.
function localDrive(path: WorldPoint[]) {
  return path.map((p) => ({ x: p.x - origin.x, y: p.y, z: p.z - origin.z }));
}
function trail(points: WorldPoint[]) {
  revision.value;
  let penDown = false,
    drawing = '';
  for (const point of points) {
    const screen = view?.screenPoint(point, 0.6, point.y);
    if (screen) drawing += (penDown ? 'L' : 'M') + screen.x.toFixed(1) + ' ' + screen.y.toFixed(1);
    penDown = !!screen;
  }
  return drawing.includes('L') ? drawing : '';
}
const queueDrives = computed(() =>
  mode.value === 'inspect' && !station.value && orders.value.length
    ? sites.value.flatMap((s) => {
        const u = production.data.units[s.id],
          motion = u?.motion;
        if (
          s.blueprintId !== 'hauler_01' ||
          !motion ||
          (!u.buildHaul && !priority.value.has(u.destinationId ?? ''))
        )
          return [];
        return [
          {
            kind: 'rover' as const,
            id: s.id,
            active: !!motion.path[motion.waypoint] && motion.phase.startsWith('to-'),
          },
        ];
      })
    : []
);
const supplyTrails = computed(
  () =>
    (tracked.value?.report.routes ?? queueDrives.value).flatMap((r) => {
      if (r.kind !== 'rover' || !r.active || !showLabel(r.id)) return [];
      const truck = find(r.id),
        m = production.data.units[r.id]?.motion;
      if (!truck || !m) return [];
      const position = pinPosition(truck),
        path = localDrive(m.path.slice(m.waypoint));
      return [
        {
          id: r.id,
          path: trail([position, ...path]),
          angle: path.length ? flowAngle(position, path[0]) : undefined,
        },
      ];
    }) ?? []
);
const trailWidth = computed(() => {
  revision.value;
  return (view?.viewportWidth ?? innerWidth) + 'px';
});
const draftHistory = usePlacementHistory(
  () => {
    const aim = buildings.worldAim;
    if (!aim || !buildings.isPlacing || isPad.value || fitting.value) return;
    return { aim: { ...aim }, yaw: activePlacement()?.placementYaw ?? 0, height: { mode: buildHeight.mode, level: buildHeight.level, reference: buildHeight.reference } };
  },
  ({ aim, yaw, height }) => {
    if (height) { buildHeight.$patch(height); buildHeight.quoting = true; }
    const service = activePlacement();
    void position(aim);
    if (service && service.placementYaw !== yaw) service.rotateGhost(yaw - service.placementYaw);
    refresh();
  }
);
let editingAngle = false;
function angleEdit(on: boolean) {
  editingAngle = on;
  if (on) draftHistory.begin();
  else draftHistory.finish();
}
function handleTurn(on: boolean) {
  turning.value = on;
  if (on) draftHistory.begin();
  else draftHistory.finish();
}
const draftActive = computed(() => mode.value === 'structure' && !marketOpen.value);
const historyScope = computed(
  () =>
    !planning.value &&
    !floorOpen.value &&
    !flowOpen.value &&
    !marketOpen.value &&
    (mode.value === 'inspect' || (draftActive.value && !isPad.value && !fitting.value))
);
function historyLabel(redo: boolean) {
  const entry = (redo ? buildings.redoStack : buildings.undoStack).at(-1);
  const label = redo ? buildings.redoLabel : buildings.undoLabel;
  const siteName = entry && colony.data.names[entry.after.id];
  return siteName ? label.split(' · ')[0] + ' · ' + siteName : label;
}
const otherTarget = computed(() => {
  const id = buildings.undoStack.at(-1)?.after.id;
  return (
    historyVisible.value &&
    !draftActive.value &&
    id &&
    (selected.value || tracking.value) &&
    id !== (selected.value || tracking.value)
  );
});
const undoLabel = computed(() =>
  draftActive.value ? (draftHistory.canUndo.value ? 'Undo preview' : '') : historyLabel(false)
);
const redoLabel = computed(() =>
  draftActive.value ? (draftHistory.canRedo.value ? 'Redo preview' : '') : historyLabel(true)
);
const historyVisible = computed(() => historyScope.value && !!(undoLabel.value || redoLabel.value));
async function historyStep(redo: boolean) {
  if (!historyScope.value || locked.value || gesture || !(redo ? redoLabel.value : undoLabel.value))
    return;
  toolsOpen.value = false;
  if (draftActive.value) {
    draftHistory.step(redo);
    return;
  }
  historyPending.value = true;
  message.value = 'Saving changes…';
  try {
    const result = await (redo ? buildings.redoConstruction() : buildings.undoConstruction());
    historyPending.value = false;
    if (!result) {
      message.value = buildings.placementError || 'Cannot reverse this change.';
      return;
    }
    message.value = '';
    inspect(result.removed ? '' : result.id);
    receipt.value = !result.removed && !result.planned;
    refresh();
  } catch (error) {
    message.value = error instanceof Error ? error.message : 'Change not saved. Try again.';
  } finally {
    historyPending.value = false;
  }
}
function rotatePreview(delta?: number) {
  if (locked.value || !buildings.isPlacing || marketOpen.value || drawing.value) return;
  if (!editingAngle) draftHistory.begin();
  activePlacement()?.rotateGhost(delta);
  if (!editingAngle) draftHistory.finish();
  refresh();
}
function boundaryPoint(point: Point2, deck?: number) {
  return view?.screenPoint(point, 0.12, deck);
}
const highlightedBoundary = computed(() => {
  revision.value;
  if (!view || flying.value || floorOpen.value || mode.value !== 'inspect') return;
  const site = focusId.value && find(focusId.value);
  if (!site) return;
  const ring = projectBoundary(siteBoundary(site, production.data, origin), boundaryPoint);
  return ring && { id: site.id, path: ring.path, d: ring.d };
});
// Use the snapped ground position and yaw from the placement service, even on a raised pad.
const renewable = computed(() => {
  const wind = blueprint.value === 'wind_turbine_01';
  if (mode.value !== 'structure' || (!wind && blueprint.value !== 'solar_array_01') || !colony.aim)
    return;
  const sample = climateAt(
    worldPosition({ position: { ...colony.aim, y: 0 } }, WorldManager.getSpatialOrigin())
  );
  const kw = (design.value?.powerOutputKw ?? 0) * (wind ? sample.windFactor : solarOperation(sample).powerFactor);
  const condition = wind
    ? (sample.valleyWind ? 'Valley wind · ' : '') + sample.windMps.toFixed(1) + ' m/s'
    : solarOperation(sample).label + ' · ' + Math.round(100 * sample.dust) + '% dust';
  return condition + ' · ' + kw.toFixed(1) + ' kW';
});
const elevationPoints = ref<Array<{ direction: -1 | 1; x: number; y: number }>>([]);
const heightExclusions = computed(() => elevationPoints.value.map(p => ({left:p.x-24,right:p.x+24,top:p.y-24,bottom:p.y+24})));
const footprint = computed(() => {
  revision.value;
  activePlacement()?.heightControl();
  const p = colony.aim;
  if (
    !p ||
    !view ||
    flying.value ||
    mode.value !== 'structure' ||
    !buildings.isPlacing ||
    sizing.value ||
    drawing.value
  )
    return;
  const placement = activePlacement()?.placementBoundaries();
  if (!placement) return;
  const { candidate, blockers, zones } = placement;
  const digs = zones.flatMap(zone => {
    const rim = projectBoundary({...candidate, contours:[zone.points]}, point => view?.screenPoint(point, 0.22));
    return rim ? [{id:zone.id, kind:zone.kind,d:rim.d}] : [];
  });
  const fillKey = zones.length && zones.every(zone => zone.kind === 'cut') && !blockers.length
    ? JSON.stringify(zones.map(zone => zone.id)) : '';
  const {
    radius: r,
    yaw,
    position: { y },
  } = candidate;
  const ring = projectBoundary(candidate, boundaryPoint);
  if (!ring) return;
  const { path, d, top, bottom } = ring;
  const conflicts = blockers.flatMap((boundary) => {
    const rim = projectBoundary(boundary, boundaryPoint);
    return rim ? [{ id: boundary.id, path: rim.path, d: rim.d }] : [];
  });
  const center = view.screenPoint(p, 0.15, y);
  const direction = view.screenPoint(
    { x: p.x + r * Math.sin(yaw), z: p.z + r * Math.cos(yaw) },
    0.15,
    y
  );
  if (!center || !direction) return;
  const pilot = view.screenPoint(home, 1, home.y);
  const title =
    blockers.length > 1 && buildings.placementBlock?.startsWith('Too close to ')
      ? blockers.length + ' structures too close'
      : (placementHint.value?.label ?? (stackTarget.value ? 'Stack' : 'Ready'));
  const reading = ice.value;
  let coverage: string | undefined;
  if (['restaurant_01','grocery_01'].includes(blueprint.value)) {
    const venue = {
      id: 'dining-preview', blueprintId: blueprint.value, position: { x: p.x, y, z: p.z },
      rotation: { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) },
    };
    const nearby = buildings.placedBuildings.filter(s => s.id !== moving.value?.id);
    const { homes } = diningStatus(venue, [...nearby, venue], [], colony.data.disabled);
    coverage = homes ? homes + (homes === 1 ? ' home' : ' homes') + ' in reach' : 'No clear walk';
  }
  const suffix = reading
    ? reading.left > 0
      ? reading.left.toFixed(1) + ' L'
      : '0 L'
    : coverage ?? renewable.value ?? distance(home, p).toFixed(1) + ' m';
  // A clearance warning has its own distance. Don't pair it with the unrelated
  // distance from the player, or shift the caption across the whole viewport.
  const caption = !reading && placementHint.value ? title : title + ' · ' + suffix;
  const width = Math.min(view.viewportWidth - 8, Math.max(112, caption.length * 7.4 + 20));
  const half = width / 2;
  const x = Math.min(view.viewportWidth - half - 4, Math.max(half + 4, center.x));
  let yLabel = bottom + 20;
  const limit = inspectorLayout?.matches
    ? innerHeight - 84
    : (commandPanel.value?.getBoundingClientRect().top ?? innerHeight) - 20;
  if (pilot && Math.abs(pilot.x - x) < half + 12 && Math.abs(pilot.y - yLabel) < 32)
    yLabel = pilot.y + 32;
  for (const point of elevationPoints.value)
    if (Math.abs(point.x-x) < half+24 && Math.abs(point.y-yLabel) < 38) yLabel = point.y+40;
  if (yLabel > limit) {
    yLabel = top - 20;
    for (const point of elevationPoints.value)
      if (Math.abs(point.x-x) < half+24 && Math.abs(point.y-yLabel) < 38) yLabel = point.y-40;
  }
  const old = moving.value && find(moving.value.id)?.position;
  const start = old && view.screenPoint(old, 0.2, old.y);
  return {
    path,
    d,
    conflicts,
    digs,
    fillKey,
    relocation: start && { start, center },
    heading: { center, direction, pivot: p, height: y, yaw, radius: r },
    label: 'translate(' + x + ',' + yLabel + ')',
    caption,
    width,
    x,
    yLabel,
  };
});
const elevationAnchor = computed(() => {
  revision.value;
  if (!view || flying.value || marketOpen.value || locked.value) return;
  if (mode.value === 'structure' && buildHeight.enabled && !buildHeight.fixed && !drawing.value && !sizing.value)
    return activePlacement()?.heightControl();
  if ((mode.value === 'belt' || mode.value === 'pipe') && shapeEditable.value && selectedBend.value !== undefined) {
    const point = conveyor.anchors.value[selectedBend.value + 1];
    return point && { position: point, height: 0 };
  }
});
const elevationValue = computed(() => mode.value === 'structure' ? buildHeight.target : bendHeight.value ?? 0);
let elevationBefore: { mode: 'ground' | 'level'; level: number; reference: string } | undefined;
let bendBefore: number | undefined;
function elevationEditing(active: boolean) {
  editingAngle = active;
  if (active) {
    elevationBefore = { mode: buildHeight.mode, level: buildHeight.level, reference: buildHeight.reference };
    bendBefore = selectedBend.value === undefined ? undefined : draft.value.bends[selectedBend.value]?.y;
    draftHistory.begin();
  } else draftHistory.finish();
}
function changeElevation(value: number, snap: boolean) {
  if (mode.value === 'structure') buildHeight.setBase(value, snap);
  else conveyor.height(value);
}
function cancelElevation() {
  if (!buildings.isPlacing && mode.value === 'structure') return;
  if (mode.value === 'structure' && elevationBefore) { buildHeight.$patch(elevationBefore); buildHeight.quoting = true; }
  else conveyor.height(bendBefore);
}
const levelGuide = computed(() => {
  revision.value;
  if (mode.value !== 'structure' || !buildHeight.reference || !view || !elevationAnchor.value) return;
  const reference = buildHeight.references.find((r) => r.id === buildHeight.reference);
  if (!reference) return;
  const a = view.screenPoint(reference.point, reference.floor, reference.point.y);
  const p = elevationAnchor.value.position;
  const b = view.screenPoint(p, buildHeight.floor, p.y);
  return a && b ? 'M' + a.x + ',' + a.y + ' L' + b.x + ',' + b.y : undefined;
});
function iceLabel(point: Point2) {
  revision.value;
  if (!view || flying.value || marketOpen.value || distance(point, home) < 2) return;
  const p = view.screenPoint(point, 0.15);
  if (!p || p.x < 32 || p.x > view.viewportWidth - 32 || p.y < 134 || p.y > innerHeight - 84)
    return;
  if (!inspectorLayout?.matches) {
    if (innerWidth <= 580 && p.y < 185) return;
    if (p.y > (commandPanel.value?.getBoundingClientRect().top ?? innerHeight) - 16) return;
  }
  const pin = footprint.value;
  if (pin && Math.abs(p.x - pin.x) < pin.width / 2 + 34 && Math.abs(p.y - pin.yLabel) < 30) return;
  if (colony.aim && distance(point, colony.aim) < 3) return;
  return p;
}
const orderLine = computed(() => trail(haulEnds.value));
const liveLine = computed(() =>
  station.value && drivePath.value.length
    ? trail([pinPosition(station.value), ...drivePath.value])
    : ''
);
// A drivable path ends on the clear apron beside the building, away from its map pin.
const driveDock = computed(() => {
  revision.value;
  const end = drivePath.value[drivePath.value.length - 1];
  return end && view?.screenPoint(end, 0.6, end.y);
});
function fitRoute() {
  if (!station.value) return;
  const points =
    haulEnds.value.length === 2
      ? haulEnds.value
      : sites.value.filter((s) => port('belt', s.blueprintId, false)).map((s) => s.position);
  dockExpanded.value = false;
  view?.frameHaul(
    [...points, pinPosition(station.value), ...drivePath.value],
    !inspectorLayout?.matches
  );
  refresh();
}
watch(
  [mode, selected],
  () => {
    if (haulOrder.value) commandPanel.value?.scrollTo(0, 0);
  },
  { flush: 'post' }
);
const pickup = computed(() => stops.value.find((s) => s.id === draft.value.from));
const delivery = computed(() => stops.value.find((s) => s.id === draft.value.to));
const haulIssue = computed(() => {
  if (vehicle.value?.cargo) return 'Deliver the current cargo before editing.';
  const m = vehicle.value?.motion;
  if (m?.path[m.waypoint]?.lane && !vehicle.value?.service)
    return 'Wait for the hauler to leave the road before editing.';
  if (!station.value || stops.value.length < 2)
    return 'Build two item buffers, such as a Replicator and Storage Zone.';
  if (!targetPickup.value && !delivery.value) return 'Tap a pin for B · delivery.';
  if (!pickup.value) return 'Tap a pin for A · pickup or drag from pickup to delivery.';
  if (servesMeals(pickup.value.blueprintId)) return 'Meal stock is for residents. Choose another pickup.';
  if (!delivery.value || pickup.value === delivery.value)
    return 'Tap another pin to change A or choose B to set delivery.';
  return '';
});
const haulTip = computed(() => {
  if (!station.value || !pickup.value || !delivery.value) return '';
  const home = station.value.position,
    start = pickup.value.position,
    end = delivery.value.position;
  if (
    Math.max(distance(home, start), distance(home, end), distance(start, end)) > ROVER_DRIVE.range
  )
    return 'Outside the ' + ROVER_DRIVE.range + ' m operating range. This order will wait.';
  if (deliverySpace.value <= 0) return 'Delivery is full. Make space for the next load.';
  if (!pickupStock.value) return 'No stock at pickup. The hauler will wait for supplies.';
  return 'Dashed line shows the order. The hauler chooses the driving path automatically.';
});
const pickupStock = computed(
  () => production.data.units[draft.value.from]?.stock[draft.value.item] ?? 0
);
const deliverySpace = computed(() =>
  delivery.value
    ? bufferCapacity(delivery.value.blueprintId) -
      usedCapacity(production.data.units[delivery.value.id])
    : 0
);
function haul() {
  if (locked.value) return;
  change('haul', selected.value);
  const unit = vehicle.value?.manualRoute ?? vehicle.value;
  draft.value = {
    ...fresh('belt'),
    from: unit?.sourceId || '',
    to: unit?.destinationId || '',
    item: unit?.itemId || 'regolith',
  };
  targetPickup.value = !pickup.value || !!delivery.value;
}
function setStop(from: boolean, id: string) {
  targetPickup.value = id ? !from : from;
  message.value = '';
  const d = draft.value;
  if (from) {
    d.from = id;
    const source = production.data.units[id];
    const ore = source?.oreDepositId && production.data.ore?.deposits[source.oreDepositId];
    d.item =
      (ore && ore.itemId) ||
      Object.entries(source?.stock ?? {}).find(([key, q]) => q > 0 && items.includes(key))?.[0] ||
      d.item;
  } else d.to = id;
  d.item = requiredBufferItem(delivery.value?.blueprintId) ?? d.item;
}
async function saveHaul() {
  if (locked.value || savingHaul.value || !production.ready || haulIssue.value) return;
  const { from, to, item } = draft.value;
  const rover = selected.value;
  savingHaul.value = true;
  try {
    const saved = await production.configureRoute(rover, from, to, item);
    if (mode.value !== 'haul' || selected.value !== rover) return;
    if (saved) inspect(rover);
    message.value = saved ? 'Route saved.' : production.message;
  } finally {
    savingHaul.value = false;
  }
}
function chooseSite(id: string) {
  const site = find(id);
  if (!site) return;
  if (mode.value === 'inspect') {
    inspect(id);
    return;
  }
  if (mode.value === 'haul') {
    const d = draft.value;
    if (!port('belt', site.blueprintId, false)) return;
    if (id === d.from || id === d.to) targetPickup.value = id === d.from;
    else setStop(targetPickup.value, id);
    return;
  }
  if (!routing.value || locked.value || shapeLocked.value) return;
  const d = draft.value;
  if (id === d.from || id === d.to) return;
  if (!branchPort(id)) {
    message.value = 'Already connected. Pick another port.';
    return;
  }
  if (nextPorts.value.has(id)) {
    selectPort(pickingSource.value, id);
    if (a.value && b.value) repeating.value = false;
  } else
    message.value = pickingSource.value
      ? 'Choose a highlighted supply.'
      : 'Choose a highlighted destination.';
}
watch(
  [draft, () => materials.useStorage],
  () => {
    if (routing.value) {
      dispatchItem.value = '';
      showSupply.value = false;
    }
  },
  { deep: true }
);
// Touch browsers can omit the compatibility click immediately after a
// conveyor drag. Accept a primary tap that starts and ends on this button,
// then consume only that pointer's compatibility click.
const beltTap = new TouchActionGesture();
function beltAction(token: string, run: () => void) {
  if (mode.value !== 'belt') return { click: run };
  return {
    pointerdown(e: PointerEvent) {
      if (e.isPrimary && !(e.currentTarget as HTMLButtonElement).disabled) beltTap.start(e, token);
    },
    pointermove: (e: PointerEvent) => beltTap.move(e),
    pointercancel: (e: PointerEvent) => beltTap.cancel(e),
    pointerup(e: PointerEvent) {
      const button = e.currentTarget as HTMLButtonElement;
      if (button.disabled || !e.isPrimary || !button.contains(document.elementFromPoint(e.clientX, e.clientY)))
        beltTap.cancel(e);
      else beltTap.end(e, token, run);
    },
    click: (e: MouseEvent) => beltTap.click(e, run),
  };
}
function guardElevationClick(event: MouseEvent) {
  if (document.querySelector('[data-elevating]') && !(event.target instanceof Element && event.target.closest('.height-hit'))) {
    event.preventDefault();
    event.stopPropagation();
  }
}
function clearSecondTouch(event: PointerEvent) {
  if (event.pointerType === 'touch' && !event.isPrimary) beltTap.clear();
}
function repeatBelt(id?: string) {
  conveyor.repeat(id);
  branch.value = undefined;
  routeEditing.value = beltSettings.value = false;
  message.value = id ? 'Planned' : 'Connected';
  commandPanel.value?.scrollTo(0, 0);
}
async function queueRun() {
  if (gesture || !canRouteNow.value || !canPlanLine.value) return;
  const belt = mode.value === 'belt';
  planningRun.value = true;
  let id: string | undefined;
  try {
    id = belt
      ? await production.planRun(conveyor.line.value, conveyor.quote.value)
      : await production.planRun(draft.value);
  } finally {
    planningRun.value = false;
  }
  if (id && belt) repeatBelt(id);
  else if (id) trackSupply(id);
  else message.value = production.message;
}
async function save() {
  if (document.querySelector('[data-elevating]') || gesture || !canRouteNow.value || ghostEnds.value || !funded.value) return;
  if (mode.value === 'belt') {
    if (!await plan.commitConveyor(conveyor.input.value)) message.value = plan.message;
    else if (editId.value) {
      backFromConnection();
      message.value = plan.message;
    } else repeatBelt();
    return;
  }
  if (await plan.commitLine(draft.value, editId.value)) {
    inspect(
      branch.value?.hub ??
        (plan.lines.filter((l) => l.from === draft.value.from && l.kind === draft.value.kind)
          .length > 1
          ? draft.value.from
          : undefined)
    );
    if (!station.value) message.value = plan.message;
  } else message.value = plan.message;
}
async function updateLine(remove = false) {
  if (await plan.changeLine(editId.value, remove, expected.value)) {
    if (remove) inspect();
    else if (expected.value && saved.value) expected.value.paused = saved.value.paused;
  }
  message.value = plan.message;
}
function finish() {
  if (locked.value || document.querySelector('[data-elevating]')) return;
  buildings.exitWorldBuild();
  document.getElementById('canvas')?.focus();
}
function consoleFor(id = selected.value) {
  const site = find(id);
  if (site && !workAt(production.data, id)) {
    spatialMode.value = undefined;
    inspect(id);
    inspector.session(id).expanded = true;
    expandInspector(true);
    return;
  }
  finish();
  machines.openMachine('terr_a', 'terr_a');
}
watch(machineSectionTarget, (target) => {
  if (target?.section === 'refinery-panel' && !buildings.isBuildModeActive && find(target.buildingId))
    consoleFor(target.buildingId);
});
function catalog() {
  if (locked.value) return;
  toolsOpen.value = false;
  resetControls();
  buildings.activeTab = 'craft';
  buildings.searchQuery = '';
  buildings.activeCategory = 'all';
  buildings.showAffordableOnly = false;
  buildings.isBuildModeActive = true;
}
function shoulder() {
  if (locked.value) return;
  if (buildings.placeOnFoot(blueprint.value)) document.getElementById('canvas')?.focus();
}
function overview() {
  if (mode.value === 'belt' && (editId.value || conveyor.points.value.from || conveyor.points.value.to)) {
    message.value = 'Finish or cancel this 3D route first.';
    return;
  }
  const id = routing.value ? a.value?.id || b.value?.id : selected.value;
  finish();
  plan.open(id, null, routing.value ? { draft: copy(draft.value), editId: editId.value } : null);
}
async function position(p: Point2, shape?: FoundationFootprint) {
  if (locked.value) return;
  if (shape && buildings.isPlacing) {
    cancelPlacement();
    await nextTick();
  }
  if (!buildings.worldBuild || mode.value !== 'structure') return;
  if (shape) buildings.configureFoundation(shape);
  if (!buildings.pendingPlacementRefund) buildings.placementError = null;
  message.value = '';
  buildings.placementBlock = '';
  if (!buildings.isPlacing) buildings.selectBlueprintToBuild(blueprint.value);
  buildings.worldAim = fitting.value
    ? (tapPoint(fitting.value.line, buildings.placedBuildings, p)?.point ?? null)
    : p;
  buildings.canPlace = false;
  buildings.canPlan = false;
}

const remodeling = computed(() => mode.value === 'inspect');
const planError = ref('');
function openPlan() {
  if (locked.value) return;
  planError.value = '';
  planning.value = true;
}
async function usePlan(plan?: FloorPlan) {
  if (locked.value || !buildings.worldBuild) return;
  const site = station.value;
  if (remodeling.value) {
    if (!site || !plan) return;
    if (!(await buildings.remodel(site.id, plan))) {
      planError.value = buildings.placementError || 'Keep the original foundation.';
      return;
    }
    planning.value = false;
    BuildingSpawnService.despawnSingleBuilding(window.scene, site.id);
    await BuildingSpawnService.spawnSingleBuilding(window.scene, buildings, site);
    message.value = 'Rooms saved.';
    return;
  }
  const aim = buildings.worldAim;
  cancelPlacement();
  buildings.worldBuild.floorPlan = copyPlan(plan);
  planning.value = false;
  await nextTick();
  if (aim) await position(aim);
}
function previewStructure(aim?: Point2 | null, yaw = 0, repeat = false) {
  if (!view || drawing.value || mode.value !== 'structure' || (isPad.value && !repeat)) return;
  const center = view.surface(view.viewportWidth / 2, window.innerHeight * 0.38);
  const service = activePlacement();
  const point = aim ?? (center && service?.suggestAim(design.value, center, yaw));
  if (!point) {
    message.value = 'Choose clear ground inside the build ring.';
    return;
  }
  if (!buildings.isPlacing) service?.setNextYaw(yaw);
  void position(aim ? point : placementPoint(point));
}
function openMarket() {
  if (locked.value) return;
  toolsOpen.value = false;
  if (mode.value !== 'structure' || moving.value) change('structure');
  view?.finishFlight();
  marketOpen.value = true;
  minimized.value = dockExpanded.value = false;
  resetControls();
}
let carryVersion = 0;
const carryingDesign = ref('');
async function carryStructure(id: string, event: CatalogDrag) {
  if (!view || locked.value || !marketOpen.value) return;
  const version = ++carryVersion;
  const hit =
    event.phase !== 'cancel' &&
    document.elementFromPoint(event.x, event.y)?.closest('[data-testid="world-ground"]');
  const point = hit ? view.surface(event.x, event.y) : undefined;
  if (!point) {
    if (event.phase !== 'move' && carryingDesign.value) {
      cancelPlacement();
      carryingDesign.value = '';
    }
    return;
  }
  if (carryingDesign.value !== id) {
    cancelPlacement();
    drawing.value = false;
    corners.value = [];
    fitting.value = undefined;
    if (buildings.worldBuild) buildings.worldBuild.junctionLine = undefined;
    carryingDesign.value = id;
    blueprint.value = id;
    await nextTick();
    if (version !== carryVersion) return;
  }
  await position(placementPoint(point));
  if (event.phase === 'drop' && version === carryVersion) {
    carryingDesign.value = '';
    marketOpen.value = false;
    surfaceElement.value?.focus({ preventScroll: true });
    await nextTick();
    resize();
  }
}
function chooseBlueprint(id: string, yaw = 0) {
  if (locked.value) return;
  const resuming =
    marketOpen.value &&
    mode.value === 'structure' &&
    id === blueprint.value &&
    (buildings.isPlacing || drawing.value);
  marketOpen.value = false;
  void nextTick(() => commandPanel.value?.scrollTo(0, 0));
  surfaceElement.value?.focus({ preventScroll: true });
  if (resuming) return;
  const previous = mode.value === 'structure' ? buildings.worldAim : null;
  change('structure');
  blueprint.value = id;
  // The placement service tears down the old model on the next Vue tick.
  if (id !== padId)
    void nextTick(() => {
      if (!buildings.worldAim && id === blueprint.value && mode.value === 'structure') {
        previewStructure(previous, yaw);
      }
    });
}
watch(
  () => buildings.worldBuild?.catalogChoice,
  (id) => {
    if (!id || !buildings.worldBuild) return;
    delete buildings.worldBuild.catalogChoice;
    if (id === blueprint.value && (buildings.isPlacing || drawing.value)) {
      marketOpen.value = false;
      return;
    }
    chooseBlueprint(id);
  }
);
function toggleShape() {
  if (locked.value) return;
  if (drawing.value || pad.value.shape === 'polygon') {
    chooseBlueprint(padId);
    return;
  }
  const shape: FoundationFootprint = {
    ...pad.value,
    shape: pad.value.shape === 'round' ? 'rectangle' : 'round',
  };
  if (buildings.worldAim) void position(buildings.worldAim, shape);
  else buildings.configureFoundation(shape);
}
watch(
  () => (buildings.isPlacementPending ? -1 : buildings.placedBuildings.length),
  (n, before) => {
    if (
      !staking &&
      !historyPending.value &&
      !movingId &&
      !moving.value &&
      n > 0 &&
      n > before &&
      !buildings.isPlacing &&
      mode.value === 'structure' &&
      !buildings.placedBuildings[n - 1]?.id.startsWith('site_') &&
      !production.data.worksites?.[tracking.value]
    ) {
      const site = buildings.placedBuildings[n - 1];
      // Use the same unique marker and history label even before the next colony tick.
      colony.identify(site.id, site.blueprintId);
      void nextTick(() => {
        if (buildings.worldBuild && mode.value === 'structure' && !buildings.isPlacing) {
          const tap = fitting.value;
          const cuts = site.pendingPipeSplice ?? [];
          if (site.blueprintId === 'pipe_joint_01' && cuts.length) {
            void buildings.finishPipeSplice(site.id).then(async (ok) => {
              if (!buildings.worldBuild) return;
              if (ok && tap) {
                continueBranch('pipe', site.id, tap.merge, tap.previous);
              } else {
                inspect(site.id);
                if (ok) {
                  await nextTick();
                  inspector.session(site.id).collapsed = true;
                  await nextTick();
                  resize();
                }
                message.value = ok
                  ? 'Junction connected.'
                  : buildings.placementError || 'Original pipes retained.';
              }
            });
            return;
          }
          if (
            tap &&
            site.blueprintId === blueprint.value &&
            buildings.worldAim &&
            distance(site.position, buildings.worldAim) < 0.05
          ) {
            void attach(tap.line, site.id, tap.merge);
            return;
          }
          const run = pendingRun;
          if (run) {
            change(run.draft.kind);
            draft.value = run.draft;
            editId.value = run.editId;
            conveyor.points.value = run.points;
            expected.value = run.expected;
            chooseSite(site.id);
          } else {
            inspect(site.id);
            receipt.value = true;
          }
          message.value = buildings.placementError || '';
        }
      });
    }
  }
);
const surveyingIce = computed(
  () =>
    mode.value === 'structure' &&
    blueprint.value === EXTRACTOR &&
    (!marketOpen.value || carryingDesign.value === EXTRACTOR) &&
    !buildings.isBuildModeActive
);
const ice = computed(() =>
  surveyingIce.value && colony.aim && !colony.data.waterFrameBroken
    ? colony.surveyWater(colony.aim)
    : undefined
);
const { rows: placementCosts } = useMaterialQuote(() => cost.value);
const outsideReach = computed(() => {
  const point = buildings.worldAim;
  return mode.value === 'structure' && !drawing.value && !!point && distance(point, home) > reach.value;
});
watch([outsideReach, () => buildings.worldAim], () => runner?.cancel());
function approach() {
  const site = activePlacement()?.droneSite();
  if (site?.outside) runner?.pan({ x: site.x, z: site.z });
}
const fillPrice = ref(0);
const filling = ref(false);
const fillError = ref('');
watch(() => footprint.value?.fillKey, () => {
  fillPrice.value = 0;
  fillError.value = '';
});
async function prepareGround() {
  const placement = activePlacement();
  if (!placement || locked.value || filling.value) return;
  filling.value = true;
  fillError.value = '';
  try {
    if (fillPrice.value) {
      await placement.fillGround();
      fillPrice.value = 0;
    } else fillPrice.value = placement.fillQuote();
  } catch (e) {
    fillPrice.value = 0;
    fillError.value = e instanceof Error ? e.message : 'Check the ground again';
  } finally {
    filling.value = false;
  }
}
const endsQuarry = computed(() => {
  const move = moving.value;
  return !!(move && !move.planned && colony.aim && production.data.units[move.id]?.quarryPlan &&
    movesExcavatorHome(buildings.moveSource(), { position: { ...colony.aim, y: 0 } }));
});
const placementHint = computed(() => {
  if (mode.value !== 'structure' || drawing.value) return;
  if (busy.value || historyPending.value) return { label: 'Working…', reason: 'Saving changes…' };
  if (sizing.value) return { label: 'Sizing', reason: 'Release to check the fill cost.' };
  if (buildings.placementBlock) {
    if (runner?.status.value === 'blocked' && /reach|suit/.test(buildings.placementBlock))
      return { label: 'Path blocked', reason: 'Path blocked · middle-click a clear spot or move the preview.' };
    if (runner?.clearing.value)
      return { label: 'Moving clear', reason: 'Terr-A is moving clear of the site.' };
    const reason = buildings.placementBlock;
    const brief = reason.split(' · ')[0];
    return { label: brief.length <= 32 ? brief : 'Site blocked', reason };
  }
  if (buildings.placementError) return { label: 'Check site', reason: buildings.placementError };
  if (fitting.value && !fittingQuote.value)
    return { label: 'Line changed', reason: 'Line changed. Reopen it to place a fitting.' };
  if (fittingQuote.value?.issue)
    return { label: 'Check fitting', reason: fittingQuote.value.issue };
  if (fitting.value?.previous && fittingBranchQuote.value?.issue)
    return { label: 'Check connection', reason: fittingBranchQuote.value.issue };
  if (fitting.value?.previous && fittingBranchQuote.value && !materials.canFund(fittingTotal.value))
    return { label: 'Need supplies', reason: 'Supply enough materials for both the junction and the later connection.' };
  if (!buildings.worldAim)
    return {
      label: 'Choose a site',
      reason: message.value || 'Tap the ground inside the dashed ring.',
    };
  if (!buildings.canPlan) return { label: 'Checking…', reason: 'Checking ground and fill cost…' };
  if (!materials.canFund(cost.value)) {
    const missing = placementCosts.value
      .filter((row) => row.missing > 0)
      .map((row) => row.missing + ' ' + getItemDisplayName(row.id));
    return {
      label: plannable.value ? 'Plan only' : 'Need supplies',
      reason: 'Need ' + missing.join(', '),
    };
  }
  if (!buildings.canPlace) {
    return buildings.placingFromInventoryStackId
      ? { label: 'Kit unavailable', reason: 'Check the building kit in your pack.' }
      : { label: 'Checking…', reason: 'Checking construction supply…' };
  }
  if (ice.value?.left === 0)
    return { label: 'Dry', reason: layers.water ? 'No water here · move to a blue patch.' : 'No water here · choose another site.' };
  return undefined;
});
const guidance = computed(() => {
  if (mode.value === 'road')
    return 'Freight roads carry haulers in both directions. Add an arm to a junction or draw across a road for a roundabout. Raise the span to pass over it. Switch to Pan or hold Shift to move the view.';
  if (mode.value === 'haul') return haulIssue.value || haulTip.value;
  if (mode.value === 'inspect' && orders.value.length && !station.value)
    return 'Select a blueprint to check deliveries.';
  if (mode.value === 'inspect' && !sites.value.length)
    return 'Start with Structures. Select a blueprint, then tap the ground inside the ring.';
  if (mode.value === 'inspect' && station.value) {
    const tips: Record<string, string> = {
      excavator_01:
        'Power Terr-C and empty its output for regolith collection. For ore, survey with Terr-A, then assign a vein 6–24 m away in Operate.',
      hauler_01: 'Haul up to four items per trip. Keep docks clear and use Terr-H to recharge.',
      rover_pad_01:
        'Connect power for rover charging. Supply Maintenance Kits for repairs; charging takes priority.',
      storage_depot_01: `Stock here can supply building within ${STORAGE_ACCESS_RADIUS} m when storage access is enabled. Only eligible local stock counts.`,
      polar_harvester_01:
        'Power Terr-E on exposed polar deposits. Use separate cargo routes for Frozen CO₂ and Water Ice.',
      water_tank_01: 'Use Inventory to bottle water or refill the tank.',
      industrial_factory_01:
        station.value.factoryLayout === 1
          ? 'Select a bay, install a machine and queue a recipe. Connect power and feed its buffer.'
          : 'Save an order, then load ingredients or connect a feed conveyor.',
      replicator_01: 'Load one batch from your pack or use Feed to connect a conveyor.',
    };
    return (
      tips[station.value.blueprintId] ||
      planetIndustry(station.value.blueprintId)?.pipeline ||
      BuildRegistry.getById(station.value.blueprintId)?.name ||
      'Select a station control.'
    );
  }
  if (mode.value === 'inspect') return 'Select a building or an existing line in the world.';
  if (mode.value === 'structure') {
    if (drawing.value)
      return (
        outlineError.value ||
        'Drag corners to adjust. Tap the first to close, or another to remove it.'
      );
    if (sizing.value) return 'Release to preview the pad and check the fill cost.';
    if (moving.value && !buildings.worldAim)
      return 'Tap new ground within ' + reach.value + ' m. The original stays until you confirm.';
    if (!buildings.worldAim)
      return blueprint.value === padId
        ? 'Drag opposite corners on the terrain to level a pad.'
        : 'Choose a site within ' + reach.value + ' m.';
    if (ice.value && !ice.value.left && readyToBuild.value)
      return layers.water ? 'This pump would start empty. Brighter blue means more water.' : 'This pump would start empty.';
    if (placementHint.value) {
      if (plannable.value && buildings.canPlan && !materials.canFund(cost.value))
        return 'Place a blueprint to supply later.';
      return placementHint.value.reason;
    }
    if (stackTarget.value) return 'Next capacity · ' + (stackCount.value + 1) * POWERPACK.capacityKwh + ' kWh';
    if (blueprint.value === POWERPACK.host && !moving.value && !buildings.placingFromInventoryStackId)
      return 'Tap a Powerpack to stack, or open ground for a new one.';
    if (ice.value && layers.water)
      return 'Tap a brighter blue cell for more water. Pumps in one cell share its ice.';
    if (fitting.value)
      return fitting.value.previous
        ? 'Install the junction, then review the cost of connecting your selected machine.'
        : 'Drag along the line or tap a bend. Install here to keep both ends connected.';
    if (pipeCuts.value.length) return 'Build to connect the overlapping pipes.';
    if (moving.value) return 'Ready to move';
    return plannable.value ? 'Plan can queue supplies and dispatch Terr-D.' : 'Confirm to place.';
  }
  if (branch.value && (!a.value || !b.value) && !suggestion.value)
    return branch.value.merge
      ? 'Choose another supply to feed this junction.'
      : mode.value === 'belt'
        ? 'Choose a new destination.'
        : 'Choose a new destination. Tap the ground to add bends.';
  if (suggestion.value)
    return a.value ? 'Add a compatible destination.' : 'Add a compatible supply.';
  if (!a.value)
    return b.value
      ? 'Tap a supply for this destination.'
      : mode.value === 'pipe'
        ? 'Tap a pipe to add a junction, or choose a supply.'
        : 'Tap a supply or drag to a destination.';
  if (!b.value)
    return shapeEditable.value
      ? 'Tap a destination or add bends on the ground.'
      : 'Tap a destination.';
  if (quote.value.issue) return quote.value.issue;
  if (ghostEnds.value) return 'Plan now. Delivery starts when both buildings are ready.';
  if (!funded.value)
    return saved.value
      ? 'Supply the missing parts to save.'
      : 'Tap a missing part to queue delivery.';
  return shapeEditable.value ? 'Tap ground to add a bend.' : 'Ready to connect.';
});
interface Gesture {
  pointer: number;
  previewing?: boolean;
  x: number;
  y: number;
  camera: 'pan' | 'orbit' | 'pick';
  pin?: string;
  line?: string;
  doubleLine?: string;
  navigationTarget?: string;
  aimOnTap?: boolean;
  ambiguousPipe?: boolean;
  bend?: number;
  height?: number;
  vertical?: boolean;
  points?: typeof conveyor.points.value;
  selectedBend?: number;
  repeating?: boolean;
  planned?: string;
  roadHandle?: string;
  roadHeight?: number;
  corner?: number;
  originalCorner?: Point2;
  start?: Point2;
  before: LineDraft;
  aim: Point2 | null;
  moved: boolean;
}
let gesture: Gesture | undefined;
let lastFactoryTap: { id: string; at: number } | undefined;
function target(e: PointerEvent) {
  return document
    .elementFromPoint(e.clientX, e.clientY)
    ?.closest<HTMLElement>('[data-pin],[data-bend],[data-route],[data-corner],[data-road-pin]')
    ?.dataset;
}
function roadTarget(e: PointerEvent, g: Gesture) {
  if (g.moved && g.roadHeight !== undefined) return view?.plane(e.clientX, e.clientY, g.roadHeight);
  if (roads.value?.pickingSection) return view?.road(e.clientX, e.clientY) ?? ground(e);
  return ground(e);
}
function ground(e: PointerEvent) {
  return view?.surface(e.clientX, e.clientY);
}
// Pointer motion can outpace rendering. Share the click ray with hover, pick
// at most once per frame, and never scan the scene on idle frames.
let hoverFrame = 0;
let holdTimer = 0;
let leaveTimer = 0;
let hoverOrigin: { x: number; y: number } | undefined;
function stopHover() {
  cancelAnimationFrame(hoverFrame);
  clearTimeout(leaveTimer);
  clearTimeout(holdTimer);
  hoverFrame = leaveTimer = holdTimer = 0;
  hoverOrigin = undefined;
}
function clearHover() {
  stopHover();
  lightSite();
}
function pickTarget(e: PointerEvent, hit = target(e)) {
  if (hit?.pin || hit?.route) return { site: hit.pin, line: hit.route };
  const picked = view?.pick(e.clientX, e.clientY);
  // A rail and its fitting overlap. Prefer a socket at the actual deck hit,
  // including on a high span, while leaving any lower crossing independent.
  if (picked?.line && picked.point && (mode.value === 'inspect' || mode.value === 'belt')) {
    const p = picked.point;
    const hub = production.data.conveyorJunctions?.find((j) => {
      const q = localPosition(j.globalPosition, origin);
      return Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) < 0.5;
    });
    if (hub) return { ...picked, site: hub.id, line: undefined };
  }
  return picked;
}
// Expand the tap target around the actual model, never around an invisible
// callout. Only a miss on a tap or stationary hold needs the extra projections.
function touchAnchor(e: PointerEvent) {
  const anchors = new Map<string, { anchor: { x: number; y: number } }>();
  const add = (id: string, style?: { left?: string; top?: string }) => {
    if (style?.left && style.top)
      anchors.set(id, { anchor: { x: parseFloat(style.left), y: parseFloat(style.top) } });
  };
  for (const pin of pins.value) add(pin.id, siteAnchor(pin.site));
  for (const item of linePins.value) add(item.id, lineAnchor(item.line)?.style);
  return nearbyLabel(anchors, e.clientX, e.clientY);
}
function hoverAt(e: PointerEvent) {
  hoverFrame = 0;
  if (!view || cameraMode.value !== 'pick' || locked.value || gesture) return;
  const hit = pickTarget(e);
  const id = pickingPorts.value
    ? pins.value.find((pin) => pin.id === hit?.site)?.id
    : hit?.site ?? hit?.line;
  if (id) {
    stopHover();
    hoverOrigin = { x: e.clientX, y: e.clientY };
    lightSite(id, true);
  } else if (litSite.value) {
    // Preserve a slow crossing to any revealed button. Leaving the corridor
    // or stopping on open ground dismisses the group after a short grace period.
    if (leaveTimer) {
      const origin = hoverOrigin;
      if (
        !origin ||
        ![litSite.value, ...linked.value].some((key) => {
          const label = callouts.value.get(key);
          return label && followsLeader({ anchor: origin, end: label.end }, e.clientX, e.clientY);
        })
      )
        return;
      clearTimeout(leaveTimer);
    }
    leaveTimer = window.setTimeout(clearHover, 240);
  }
}
function hoverLabel(e: PointerEvent, id: string) {
  if (e.pointerType === 'touch' || gesture || cameraMode.value !== 'pick' || locked.value) return;
  stopHover();
  hoverOrigin = { x: e.clientX, y: e.clientY };
  lightSite(id, true);
}
watch([inspecting, cameraMode, labelsOpen], clearHover);

// Accept the nearest unambiguous pipe even when a crossing conveyor is above it.
// Dragging remains a camera/route gesture.
function nearbyRoute(x: number, y: number, kinds: readonly LineKind[]) {
  if (!view) return;
  const matches: { id: string; distance: number }[] = [];
  for (const line of plan.lines) {
    if (!kinds.includes(line.kind)) continue;
    const a = find(line.from),
      b = find(line.to);
    if (!a || !b) continue;
    const points = line.kind === 'belt'
      ? conveyorPath(line, a, b, conveyor.context.value).map((p) => view?.screenPoint(p, 0, p.y))
      : linePath(line, a.position, b.position, conveyor.context.value.ground).map((p) => view?.screenPoint(p, raisedPipe(line) ? 0 : 0.55, raisedPipe(line) ? (p as {y:number}).y : undefined));
    let best = Infinity;
    for (let i = 1; i < points.length; i++) {
      const start = points[i - 1],
        end = points[i];
      if (!start || !end) continue;
      const dx = end.x - start.x,
        dy = end.y - start.y;
      const t = Math.max(
        0,
        Math.min(1, ((x - start.x) * dx + (y - start.y) * dy) / (dx * dx + dy * dy || 1))
      );
      best = Math.min(best, Math.hypot(x - start.x - t * dx, y - start.y - t * dy));
    }
    if (best <= 22) matches.push({ id: line.id, distance: best });
  }
  matches.sort((a, b) => a.distance - b.distance);
  if (matches[1] && matches[1].distance - matches[0].distance < 4) return { ambiguous: true };
  return matches[0] ? { id: matches[0].id, ambiguous: false } : undefined;
}
let lastRunTap: { id: string; x: number; y: number; at: number } | undefined;
function down(e: PointerEvent) {
  const dismissLayers = layersMenu.value?.open;
  if (dismissLayers) layersMenu.value?.close();
  toolsOpen.value = false;
  if (locked.value || !view || !controls || e.button > 2) return;
  // Resolve a double click on release so a subsequent drag remains a drag.
  const doubleLine = (
    e.button === 0 &&
    e.pointerType !== 'touch' &&
    lastRunTap &&
    performance.now() - lastRunTap.at < 650 &&
    Math.hypot(e.clientX - lastRunTap.x, e.clientY - lastRunTap.y) < 8
  ) ? lastRunTap.id : undefined;
  stopHover();
  const hit = target(e);
  surfaceElement.value?.focus({ preventScroll: true });
  if (gesture && e.pointerType !== 'touch') return;
  captureControlPointer(e);
  if (controls.touchDown(e)) {
    cancelGesture();
    return;
  }
  if (gesture) return;
  view.finishFlight();
  const camera =
    e.button === 1
      ? 'orbit'
      : e.shiftKey || e.button === 2 || (dismissLayers && cameraMode.value === 'pick')
        ? 'pan'
        : marketOpen.value && cameraMode.value === 'pick'
          ? 'orbit'
          : cameraMode.value;
  if (mode.value === 'road' && camera === 'pick') roads.value?.record();
  if (mode.value === 'structure' && camera === 'pick') draftHistory.begin();
  const rawStart = ground(e);
  const start = rawStart && mode.value === 'structure' && isPad.value ? gridPoint(rawStart) : rawStart;
  const navigationTarget =
    camera !== 'pick' && !dismissLayers && labelsOpen.value && e.button === 0 && !e.shiftKey
      ? pickTarget(e, hit)
      : undefined;
  const picked =
    !floorOpen.value && camera === 'pick' && (pickingPorts.value || mode.value === 'inspect')
      ? pickTarget(e, hit)
      : undefined;
  const pin = picked?.site;
  const directPipe =
    picked?.line && plan.lines.some((line) => line.id === picked.line && line.kind === 'pipe')
      ? picked.line
      : undefined;
  const nearPipe =
    mode.value === 'pipe' &&
    !pin &&
    !directPipe &&
    !(draft.value.from && draft.value.to) &&
    !editId.value
      ? nearbyRoute(e.clientX, e.clientY, ['pipe'])
      : undefined;
  const nearBelt =
    mode.value === 'belt' && !pin && !draft.value.from && !draft.value.to && !editId.value
      ? nearbyRoute(e.clientX, e.clientY, ['belt'])
      : undefined;
  const nearInspect =
    mode.value === 'inspect' && !pin && !picked?.line
      ? nearbyRoute(e.clientX, e.clientY, ['pipe', 'belt'])
      : undefined;
  gesture = {
    pointer: e.pointerId,
    doubleLine: camera === 'pick' ? doubleLine : undefined,
    navigationTarget: navigationTarget?.site ?? navigationTarget?.line,
    aimOnTap: !dismissLayers && camera !== 'pick' && e.button === 0 && !e.shiftKey &&
      mode.value === 'structure' && !marketOpen.value && !drawing.value && !isPad.value,
    x: e.clientX,
    y: e.clientY,
    camera,
    pin,
    line:
      mode.value === 'inspect'
        ? (picked?.line ?? nearInspect?.id)
        : mode.value === 'pipe'
          ? (directPipe ?? nearPipe?.id)
          : nearBelt?.id,
    ambiguousPipe: nearPipe?.ambiguous,
    corner: hit?.corner !== undefined ? Number(hit.corner) : undefined,
    originalCorner: hit?.corner !== undefined ? corners.value[Number(hit.corner)] : undefined,
    bend: hit?.bend !== undefined ? Number(hit.bend) : undefined,
    start: hit?.roadPin !== undefined ? roads.value?.pins[Number(hit.roadPin)]?.point : start,
    roadHeight: hit?.roadPin !== undefined ? roads.value?.pins[Number(hit.roadPin)]?.y : undefined,
    roadHandle:
      hit?.roadPin !== undefined ? roads.value?.pins[Number(hit.roadPin)]?.label : undefined,
    before: copy(draft.value),
    points: { ...conveyor.points.value },
    selectedBend: selectedBend.value,
    repeating: repeating.value,
    planned: plannedBelt.value,
    aim: buildings.worldAim,
    moved: false,
  };
  message.value = '';
  // Touch has no hover. A stationary hold previews the same label until
  // release. Quick taps keep their single-step inspection behaviour.
  if (e.pointerType === 'touch' && inspecting.value && !haulOrder.value && camera === 'pick') {
    const pressed = gesture;
    holdTimer = window.setTimeout(() => {
      if (gesture !== pressed || pressed.moved) return;
      const id = pin ?? pressed.line ?? touchAnchor(e);
      if (!id) return;
      pressed.previewing = true;
      lightSite(id);
    }, 380);
  }
  if (camera !== 'pick' || !routing.value) return;
  if (mode.value === 'pipe' && gesture.bend !== undefined) { selectedBend.value = gesture.bend; gesture.height = bendHeight.value; gesture.vertical = e.altKey; return; }
  if (mode.value === 'belt') {
    conveyor.snap.value = undefined;
    if (gesture.bend !== undefined) {
      selectedBend.value = gesture.bend;
      gesture.height = bendHeight.value;
      gesture.vertical = e.altKey;
      return;
    }
    // A repeat drag starts a fresh pair. A single tap still continues from A.
    if (repeating.value || shapeLocked.value) return;
    if (!pin && !a.value && !b.value && start && !routeEditing.value) {
      const point = conveyor.deckPoint(start, true, e.altKey, picked);
      if (point) {
        conveyor.setPoint(true, point);
        conveyor.snap.value = undefined;
      }
      return;
    }
  }
  if (pin && hit?.bend === undefined) chooseSite(pin);
}
function relative(p: Point2, origin: Point2) {
  return { x: Math.round((p.x - origin.x) * 2) / 2, z: Math.round((p.z - origin.z) * 2) / 2 };
}
function move(e: PointerEvent) {
  if (turning.value || controls?.touchMove(e)) return;
  const g = gesture;
  if (!g && (labelsOpen.value || flowOpen.value) && e.pointerType !== 'touch') {
    cancelAnimationFrame(hoverFrame);
    hoverFrame = requestAnimationFrame(() => hoverAt(e));
    return;
  }
  if (!view || !g || g.pointer !== e.pointerId) return;
  const dx = e.clientX - g.x,
    dy = e.clientY - g.y;
  if (!g.moved && Math.hypot(dx, dy) < 5) return;
  if (!g.moved) {
    clearHover();
    if (g.camera === 'pick' && mode.value === 'belt' && repeating.value && g.pin &&
        sources.value.some((s) => s.value === g.pin)) {
      selectPort(false, '');
      selectPort(true, g.pin);
      repeating.value = false;
    }
  }
  g.moved = true;
  // A tap can select a different site. A drag while inspecting rotates in place,
  // even when it starts on a site label. Keep deliberate pan and edit tools separate.
  if (g.camera === 'pick' && (sharedInspector.value || featureInspector.value)) g.camera = 'orbit';
  if (g.camera !== 'pick' || (mode.value === 'inspect' && !g.pin && !g.line)) {
    if (g.camera === 'orbit') view.orbit(dx, dy);
    else view.pan(dx, dy, g.x, g.y);
    g.x = e.clientX;
    g.y = e.clientY;
    refresh();
    return;
  }
  if (mode.value === 'pipe' && g.bend !== undefined && a.value) {
    if (g.vertical && g.height !== undefined) { conveyor.height(g.height - Math.round(dy / 12) * 0.1); return; }
    const from = conveyor.anchors.value[0]; const bend = draft.value.bends[g.bend];
    const p = bend.y === undefined ? ground(e) : view.plane(e.clientX, e.clientY, from.y + bend.y);
    if (p) Object.assign(bend, relative(p, a.value.position));
    return;
  }
  if (mode.value === 'belt') {
    if (shapeLocked.value || (branch.value?.merge && a.value && !routeEditing.value)) return;
    if (g.bend !== undefined && g.vertical && g.height !== undefined) {
      conveyor.height(g.height - Math.round(dy / 12) * 0.1);
      return;
    }
    const from = conveyor.anchors.value[0];
    const bend = g.bend === undefined ? undefined : draft.value.bends[g.bend];
    const height = from && bend?.y !== undefined ? from.y + bend.y : undefined;
    const p = height === undefined ? ground(e) : view.plane(e.clientX, e.clientY, height);
    if (!p) return;
    const point = conveyor.deckPoint(p, !routeEditing.value, e.altKey,
      routeEditing.value ? undefined : pickTarget(e), height);
    if (!point) return;
    if (bend && from) Object.assign(bend, bendOffset(point, from));
    else hover.value = point;
    return;
  }
  const rawPoint = mode.value === 'road' ? roadTarget(e, g) : ground(e);
  const p = rawPoint && mode.value === 'structure' ? placementPoint(rawPoint) : rawPoint;
  if (!p) return;
  if (mode.value === 'road') {
    roads.value?.pick(p, g.start, g.roadHandle);
    return;
  }
  if (mode.value === 'structure') {
    if (drawing.value) {
      if (g.corner !== undefined) corners.value[g.corner] = mark(p);
      return;
    }
    if (!moving.value && blueprint.value === padId && g.start && pad.value.shape !== 'polygon') {
      const { x, z } = g.start;
      sizing.value = {
        point: { x: (x + p.x) / 2, z: (z + p.z) / 2 },
        shape: normalizeFoundation({
          shape: pad.value.shape,
          width: Math.abs(p.x - x),
          depth: Math.abs(p.z - z),
        }),
      };
    } else void position(p);
  } else if (routing.value) {
    if (shapeEditable.value && g.bend !== undefined && a.value)
      draft.value.bends[g.bend] = relative(p, a.value.position);
    else hover.value = p;
  }
}
function bendOffset(p: Point2, from: Point2) {
  return conveyor.snap.value?.kind === 'parallel'
    ? { x: p.x - from.x, z: p.z - from.z }
    : relative(p, from);
}
function addBend(p: Point2) {
  if (!a.value) {
    message.value = 'Start at a supply port.';
    return;
  }
  const d = draft.value;
  if (d.bends.length >= 8) {
    message.value = 'Eight bends maximum. Remove a bend first.';
    return;
  }
  // Insert on the closest leg, so a finished route can be reshaped in either direction.
  const points = mode.value === 'belt' ? conveyor.anchors.value : quote.value.points;
  let best = Infinity,
    index = d.bends.length;
  for (let i = 1; i < points.length; i++) {
    const n =
      distance(points[i - 1], p) + distance(p, points[i]) - distance(points[i - 1], points[i]);
    if (n < best) {
      best = n;
      index = i - 1;
    }
  }
  if (mode.value === 'belt') {
    if (!points[0]) return;
    d.bends.splice(index, 0, bendOffset(p, points[0]));
    selectedBend.value = index;
  } else d.bends.splice(index, 0, relative(p, a.value.position));
}
function cancelGesture() {
  const g = gesture;
  clearTimeout(holdTimer);
  if (g?.previewing) clearHover();
  gesture = undefined;
  hover.value = undefined;
  sizing.value = undefined;
  if (!g || g.camera !== 'pick') return;
  if (mode.value === 'road') roads.value?.restore();
  if (g.corner !== undefined && g.originalCorner) corners.value[g.corner] = g.originalCorner;
  if (mode.value === 'structure' && g.aim !== buildings.worldAim) {
    if (g.aim) void position(g.aim);
    else if (moving.value || buildings.placingFromInventoryStackId) {
      // A canceled drag or a pinch discards its destination, never the source.
      buildings.worldAim = null;
      buildings.canPlan = buildings.canPlace = false;
      buildings.placementBlock = '';
    } else cancelPlacement();
  }
  draft.value = g.before;
  conveyor.points.value = g.points ?? {};
  selectedBend.value = g.selectedBend;
  repeating.value = !!g.repeating;
  plannedBelt.value = g.planned ?? '';
  conveyor.snap.value = undefined;
}
function resetControls() {
  clearHover();
  controls?.reset();
  cancelGesture();
}
function up(e: PointerEvent, cancel = false) {
  const touch = controls?.touchUp(e.pointerId);
  // Selection can mount controls under the release point. The same gesture's
  // compatibility click belongs to the scene, never to that new overlay.
  if (!cancel && (touch || gesture?.pointer === e.pointerId))
    rememberHandledPointer(e.pointerId, e.clientX, e.clientY, e.pointerType);
  if (touch) return;
  const g = gesture;
  if (!g || g.pointer !== e.pointerId) return;
  if (cancel || (mode.value === 'belt' && !surfaceElement.value?.contains(document.elementFromPoint(e.clientX, e.clientY))))
    return cancelGesture();
  if (e.button === 1 && !g.moved && !floorOpen.value && !locked.value) {
    const point = ground(e);
    cancelGesture();
    if (point) runner?.redirect(point);
    else message.value = 'Pick loaded ground for Terr-A.';
    return;
  }
  if (g.doubleLine && !g.moved) {
    const line = plan.lines.find((run) => run.id === g.doubleLine);
    lastRunTap = undefined;
    if (line && (line.kind === 'pipe' || line.kind === 'belt')) {
      cancelGesture();
      // A first click on a belt can arm a provisional source. Double-click
      // opens inspection and must not restore that unpaid endpoint on Back.
      if (conveyor.points.value.from && !b.value) {
        conveyor.clearPoint(true);
        draft.value.from = '';
      }
      edit(line);
      return;
    }
  }
  clearTimeout(holdTimer);
  gesture = undefined;
  if (g.previewing) return clearHover();
  hover.value = undefined;
  const size = sizing.value;
  sizing.value = undefined;
  if (!view || floorOpen.value) return;
  const tap = !g.moved && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 5;
  // A primary tap can change the ghost in Pan/Orbit. Only Build commits.
  if (g.aimOnTap && tap && mode.value === 'structure') draftHistory.begin();
  else if (g.camera !== 'pick') {
    lastRunTap = undefined;
    const id = g.navigationTarget;
    if (id && labelsOpen.value && tap) {
      const run = linePins.value.find((item) => item.id === id);
      if (run) edit(run.line);
      else if (pins.value.some((pin) => pin.id === id)) chooseSite(id);
    }
    return;
  }
  const hit = target(e);
  const rawPoint = mode.value === 'road' ? roadTarget(e, g) : ground(e);
  const p = rawPoint && mode.value === 'structure' ? placementPoint(rawPoint) : rawPoint;
  if (!g.moved && g.line && e.pointerType !== 'touch')
    lastRunTap = { id: g.line, x: e.clientX, y: e.clientY, at: performance.now() };
  else lastRunTap = undefined;
  if (mode.value === 'road') {
    const node = hit?.roadPin !== undefined ? roads.value?.pins[Number(hit.roadPin)] : undefined;
    if (!g.moved && (node?.label === 'A' || node?.label === 'B')) return;
    roads.value?.pick(
      g.moved ? p : (node?.point ?? p),
      g.moved ? g.start : undefined,
      g.roadHandle
    );
    return;
  }
  if (mode.value === 'structure') {
    if (drawing.value) {
      if (g.corner !== undefined) {
        if (!g.moved) tapCorner(g.corner);
      } else if (!p) message.value = 'Pick a point on loaded terrain.';
      else if (corners.value.length >= MAX_CORNERS)
        message.value = '16 corners maximum. Drag a point or remove one.';
      else corners.value.push(mark(p));
      return;
    }
    if (blueprint.value === POWERPACK.host && !moving.value && !buildings.placingFromInventoryStackId) {
      const picked = pickTarget(e, hit)?.site;
      const site = picked && find(picked);
      if (site && site.blueprintId === POWERPACK.host) {
        void position({ x: site.position.x, z: site.position.z });
        draftHistory.finish();
        return;
      }
    }
    if (size) void position(size.point, size.shape);
    else if (p) {
      void position(p);
      draftHistory.finish();
    } else {
      // A missed tap must not leave Build armed at the previous point.
      buildings.worldAim = null;
      buildings.canPlace = buildings.canPlan = false;
      buildings.placementBlock = '';
      message.value = 'Choose loaded terrain within reach.';
    }
    return;
  }
  if (g.bend !== undefined) {
    if (mode.value === 'belt' || mode.value === 'pipe') {
      conveyor.snap.value = undefined; selectedBend.value = g.bend;
      return;
    }
    if (shapeEditable.value && !g.moved) draft.value.bends.splice(g.bend, 1);
    return;
  }
  if (mode.value === 'inspect') {
    if (g.moved) return;
    // Retain the pressed target even if a rover or its label moves under the finger.
    // Only expand small touch targets after a tap, never while panning.
    const id =
      g.pin ??
      g.line ??
      (e.pointerType === 'touch' ? touchAnchor(e) : undefined);
    const line = id && layoutLines.value.find((l) => l.id === id);
    if (line) edit(line);
    else {
      const double = id && lastFactoryTap?.id === id && performance.now() - lastFactoryTap.at < 450;
      const factory = id && find(id)?.factoryLayout === 1;
      inspect(id);
      if (double && factory) { lastFactoryTap = undefined; openSpatial('factory'); }
      else lastFactoryTap = factory && id ? { id, at: performance.now() } : undefined;
    }
    return;
  }
  const picked = pickTarget(e, hit);
  const id = picked?.site ?? (
    e.pointerType === 'touch' && !picked?.line && !g.line && pickingPorts.value &&
    !routeEditing.value && !(a.value && b.value) ? touchAnchor(e) : undefined
  );
  if (mode.value === 'belt') {
    try {
      if (shapeLocked.value) return;
      if (!g.moved && g.pin) {
        if (g.repeating && !nextPorts.value.has(g.pin) && sources.value.some((s) => s.value === g.pin))
          selectPort(true, g.pin);
        else if (g.repeating) chooseSite(g.pin);
        return;
      }
      if (id) return chooseSite(id);
      if (!p || (!g.moved && !g.before.from && !g.before.to && a.value)) return;
      const point = conveyor.deckPoint(p, !routeEditing.value, e.altKey, picked);
      if (!point) return;
      if (routeEditing.value) return addBend(point);
      if (g.pin && !a.value && !b.value) return;
      // Releasing a supplier drag on terrain must not add another paid fitting.
      // Clear A first to deliberately start from a new junction.
      if (branch.value?.merge && a.value) return;
      conveyor.setPoint(pickingSource.value, point);
      repeating.value = false;
      plannedBelt.value = '';
    } finally {
      conveyor.snap.value = undefined;
    }
    return;
  }
  if (mode.value === 'haul') {
    const start = stops.value.find((s) => s.id === g.pin);
    if (g.moved && start && id && id !== start.id && stops.value.some((s) => s.id === id)) {
      draft.value.to = '';
      setStop(true, start.id);
      setStop(false, id);
    } else if (!g.moved) chooseSite(start?.id ?? id ?? '');
    return;
  }
  if (routing.value) {
    if (mode.value === 'pipe' && !g.moved && g.ambiguousPipe) {
      message.value = 'Several pipes overlap here. Zoom in and choose a pipe.';
      return;
    }
    if (
      mode.value === 'pipe' &&
      !g.moved &&
      !g.pin &&
      g.line &&
      p &&
      !(draft.value.from && draft.value.to) &&
      !editId.value
    ) {
      const line = plan.lines.find((item) => item.id === g.line && item.kind === 'pipe');
      if (line) {
        const previous = draft.value.from || draft.value.to ? copy(draft.value) : undefined;
        if (
          previous &&
          (gasPipe(line) ? line.item : 'water') !== (gasPipe(previous) ? previous.item : 'water')
        ) {
          message.value = 'Choose the same fluid as the existing pipe.';
          return;
        }
        return beginBranch(!!previous?.from, false, { line, point: p, previous });
      }
    }
    // A source tap can relayout the destination labels before pointer-up.
    // Only a real drag may also choose a second port in the same gesture.
    if (!g.moved && g.pin) return;
    if (id) chooseSite(id);
    else if (shapeEditable.value && p && (!g.pin || g.moved)) addBend(p);
    return;
  }
}
const transit = computed(() => !!station.value && automationCapability(station.value.blueprintId).conveyorTransit);
const sharedInspector = computed(
  () =>
    mode.value === 'inspect' &&
    !receipt.value &&
    !transit.value &&
    !!station.value &&
    !tracked.value &&
    !spatialMode.value
);
const featureInspector = computed(
  () =>
    mode.value === 'inspect' &&
    !!station.value &&
    !tracked.value &&
    spatialMode.value === 'features'
);
const inspectorSession = computed(() =>
  station.value ? inspector.session(station.value.id) : undefined
);
const aimingLamp = computed(() =>
  sharedInspector.value && station.value?.blueprintId === FLOODLIGHT.id &&
  inspectorSession.value?.tab === 'operate' && !inspectorSession.value.collapsed && !inspectorSession.value.expanded
);
function expandInspector(expanded: boolean) {
  dockExpanded.value = expanded;
  minimized.value = false;
  void nextTick(resize);
}
function closeInspector() {
  inspector.close();
  inspect();
  void nextTick(resize);
}
watch(
  () => station.value?.id,
  (id) => {
    if (id) {
      overviewUsed.value = true;
      inspector.activate(id);
      dockExpanded.value = inspector.session(id).expanded;
    }
    void nextTick(resize);
  },
  { immediate: true }
);
watch(
  () => [inspectorSession.value?.collapsed, inspectorSession.value?.expanded],
  () => void nextTick(resize)
);
// Use the uncovered area for labels and explicit framing commands.
function workingWidth() {
  if (colonyOverview.value && !flowOpen.value) return 1;
  if ((sharedInspector.value || featureInspector.value) && inspectorSession.value?.collapsed)
    return 1;
  const panel = flowOpen.value
    ? surfaceElement.value?.parentElement?.querySelector<HTMLElement>('.flow-dock')
    : commandPanel.value;
  if (!panel || !inspectorLayout?.matches) return 1;
  // The hidden command panel shares the catalog's inset, even during fly-in and drag.
  return (panel.getBoundingClientRect().left - 12) / innerWidth;
}
watch([mode, floorOpen, marketOpen, flowOpen, colonyOverview,
  () => station.value?.factoryLayout === 1 ? production.data.units[station.value.id]?.expanded : undefined,
], resize, { flush: 'post' });
// Reserve one ground band for portrait drawers. Switching tools changes
// the usable area for labels, never the camera projection.
let resetMenuLens: (() => void) | undefined;
function resizeScreen() {
  resetMenuLens?.();
  resetMenuLens = undefined;
  const camera = window.scene?.activeCamera;
  if (camera && !inspectorLayout?.matches)
    resetMenuLens = frameMenuCamera(camera, 0, innerHeight * 0.72);
  view?.setViewport(workingWidth());
  refresh();
}
function manageFromFlow(id: string) {
  inspect(id);
}
function resize() {
  if (inspectorLayout?.matches && !sharedInspector.value) {
    dockExpanded.value = minimized.value = false;
  }
  view?.setWorkArea(workingWidth());
  refresh();
}
const fitLabel = computed(() => {
  if (routing.value && (a.value || b.value || nextPorts.value.size))
    return a.value && b.value ? 'Fit route' : 'Show ports';
  if (mode.value === 'road') return 'Fit roads';
  if (station.value && !haulOrder.value) return 'Center on structure';
  if (mode.value === 'structure' && !marketOpen.value && buildings.worldAim) return 'Center on preview';
});
function fitSelection() {
  if (!view) return;
  view.finishFlight();
  view.setViewport(workingWidth());
  if (routing.value) return fitConnections();
  if (floorOpen.value && station.value) {
    const site = station.value;
    const size =
      spatialMode.value === 'factory'
        ? 16 + 2 * floorExtension(production.data.units[site.id]?.expanded)
        : residentSite.value
          ? site.floorPlan
            ? planRadius(site.floorPlan) * 3
            : 10
          : Math.max(11, (BuildRegistry.getById(site.blueprintId)?.footprintRadius ?? 3) * 3.5);
    view?.frameStructure(pinPosition(site), rotationYaw(site.rotation), size);
    // The portrait inspector lens already shifts the centre above the panel.
    if (featureInspector.value && !inspectorLayout?.matches) view?.centerOn(pinPosition(site));
  } else if (mode.value === 'road') view.frameRoads();
  else if (closeHub.value) return focusHub();
  else if (station.value) view.centerOn(pinPosition(station.value));
  else if (buildings.worldAim) view.centerOn(buildings.worldAim);
  refresh();
}
const layers = useDroneLayersStore();
const layersMenu = ref<InstanceType<typeof DroneLayers>>();
function key(e: KeyboardEvent) {
  if (layersMenu.value?.open) return;
  if (document.querySelector('[data-elevating]')) return;
  if (e.key === 'Escape' && document.querySelector('[data-aiming]')) return;
  if (document.querySelector('[data-testid="excavator-cab"]')) return;
  if (e.defaultPrevented) return;
  if (buildings.isBuildModeActive) {
    // Leave text, list navigation and shortcuts to the dialog.
    if (!e.ctrlKey && !e.metaKey && !e.altKey && /^Key[WASD]$/.test(e.code) &&
        !(e.target as HTMLElement)?.closest?.('input,select,textarea,[contenteditable],[role=listbox],[role=combobox]'))
      controls?.keyDown(e);
    return;
  }
  if (toolsOpen.value) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      closeTools();
      return;
    }
    if ((e.target as HTMLElement)?.closest?.('.world-tools')) return;
  }
  if (e.key === 'Escape') {
    const menu = document.querySelector<HTMLButtonElement>(
      '.site-actions .more[aria-expanded="true"]'
    );
    if (menu) {
      e.preventDefault();
      e.stopImmediatePropagation();
      menu.click();
      menu.focus();
      return;
    }
  }
  if (e.code === 'Escape' && document.querySelector('.catalog-card.carrying')) return;
  // Let automation controls receive their own key events before the world capture handler.
  const target = e.target as HTMLElement | null;
  if (
    e.key === 'Escape' &&
    target instanceof HTMLInputElement &&
    target.hasAttribute('data-belt-reserve')
  ) {
    e.preventDefault();
    e.stopImmediatePropagation();
    draft.value.reserve = reserveBeforeEdit.value;
    target.value = String(reserveBeforeEdit.value);
    void nextTick(() => target.blur());
    return;
  }
  if (target?.closest?.('.catalog-popover')) return;
  if (target?.closest?.('input,select,textarea,[contenteditable]')) {
    if (e.key !== 'Escape' || target.closest('.turn-dial,.build-height,.bend-height,[data-edit-building-name]')) return;
  }
  if (target?.closest?.('.market,.craft-catalog') && e.key !== 'Escape') return;
  const picker = target?.closest?.('.icon-select');
  if (
    target?.closest?.('.icon-select-popup') ||
    (picker &&
      (e.key !== 'Escape' ||
        picker.querySelector('[role="combobox"]')?.getAttribute('aria-expanded') === 'true')) ||
    (target?.closest?.('.quantity-control') && e.key !== 'Escape')
  )
    return;
  if (
    (e.ctrlKey || e.metaKey) &&
    !e.altKey &&
    historyScope.value &&
    ['KeyZ', 'KeyY'].includes(e.code)
  ) {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.repeat) void historyStep(e.code === 'KeyY' || e.shiftKey);
    return;
  }
  if (target?.closest?.('.building-inspector') && e.key !== 'Escape') return;
  // Let the information layer close or scroll before world controls consume its keys.
  if (
    (['Escape', 'PageUp', 'PageDown'].includes(e.key) &&
      document.querySelector('.command-tooltip[role="tooltip"]')) ||
    ((e.code === 'Escape' || e.key === 'Escape') &&
      document.querySelector('.catalog-popover[role="dialog"]'))
  )
    return;
  if (planning.value) {
    if (e.key !== 'Escape' && (e.target as HTMLElement)?.closest?.('.studio[role="dialog"]'))
      return;
    e.stopImmediatePropagation();
    if (e.key === 'Escape' && !locked.value) planning.value = false;
    return;
  }
  if (
    mode.value === 'belt' &&
    gesture &&
    ['Escape', 'PageUp', 'PageDown', 'Delete', 'Backspace'].includes(e.key)
  ) {
    e.preventDefault();
    e.stopImmediatePropagation();
    // The pointer owns its bend index until release. Alt-drag can still cancel.
    if (e.key === 'Escape') cancelGesture();
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const input = (e.target as HTMLElement)?.closest?.('input,select,textarea,[contenteditable]');
  e.stopImmediatePropagation();
  if ((input && e.key !== 'Escape') || locked.value) return;
  if (mode.value === 'belt' && e.key === 'Escape') {
    e.preventDefault();
    if (beltSettings.value) beltSettings.value = false;
    else backFromConnection();
    return;
  }
  if (!input && mode.value === 'structure' && buildHeight.enabled && !buildHeight.fixed && ['PageUp','PageDown'].includes(e.key)) {
    e.preventDefault(); buildHeight.setBase(buildHeight.target + (e.key === 'PageUp' ? 0.1 : -0.1), false); return;
  }
  if (selectedBend.value !== undefined && bendHeight.value !== undefined &&
      ['PageUp','PageDown','Delete','Backspace'].includes(e.key)) {
    e.preventDefault();
    if (e.key === 'PageUp' || e.key === 'PageDown')
      conveyor.height(bendHeight.value + (e.key === 'PageUp' ? 0.1 : -0.1));
    else if (!e.repeat) conveyor.remove();
    return;
  }
  if (controls?.keyDown(e) || e.repeat) return;
  if (mode.value === 'road' && e.code === 'Backspace') {
    e.preventDefault();
    roads.value?.undo();
    return;
  }
  if (marketOpen.value && e.key === 'Escape' && market.value?.backFromBook()) { e.preventDefault(); return; }
  if (routing.value && e.code === 'Escape') {
    e.preventDefault();
    backFromConnection();
    return;
  }
  if (fitting.value && e.code === 'Escape') {
    e.preventDefault();
    cancelFitting();
    return;
  }
  if (moving.value && e.key === 'Escape') {
    e.preventDefault();
    cancelMove();
    return;
  }
  if (floorOpen.value && e.code === 'Escape') {
    if (!residentPlan.value?.cancel?.()) leaveSpatial();
    return;
  }
  if (marketOpen.value && e.code === 'Escape' && (buildings.isPlacing || drawing.value)) {
    e.preventDefault();
    chooseBlueprint(blueprint.value);
    return;
  }
  const turn = placementTurnKey(e);
  if (marketOpen.value && (turn !== undefined || e.code === 'KeyF')) return;
  if (e.code === 'KeyB' && e.shiftKey) {
    e.preventDefault();
    catalog();
  } else if (e.code === 'Escape' || e.code === 'KeyN' || e.code === 'KeyB') {
    e.preventDefault();
    finish();
  } else if (turn !== undefined && buildings.isPlacing) rotatePreview(turn);
  else if (e.code === 'KeyX') inspect();
  else if (e.code === 'KeyF' && readyToBuild.value) activePlacement()?.confirmPlacementAttempt();
}
let roverTimer: number;
watch(() => useMineStore().previewId, async (id) => {
  const plan = production.data.units[id]?.quarryPlan;
  if (!id || !plan?.mine || !view) return;
  const survey = mineLiftSurvey(plan);
  if (survey.issue) return;
  await nextTick();
  if (!view || useMineStore().previewId !== id) return;
  const active = quarryAtWorkface(plan, engineToOre({ x: 0, y: 0, z: 0 }));
  const points = mineFeederPath(active, { ...survey, built: 0, assembly: 0, parcels: [] }).map(orePointToEngine);
  const a = points[0], b = points[points.length - 1];
  const middle = { x: (a.x+b.x)/2, y: (a.y+b.y)/2, z: (a.z+b.z)/2 };
  const stacked = !inspectorLayout?.matches;
  view.finishFlight();
  view.frameHaul([a,b,...points.slice(1,-1)], stacked);
  const top = (toolbar.value?.getBoundingClientRect().bottom ?? 70)+12;
  const bottom = stacked ? (commandPanel.value?.getBoundingClientRect().top ?? innerHeight*.25)-12 : innerHeight-24;
  const projected = view.screenPoint(middle,0,middle.y);
  if (projected) view.pan(view.viewportWidth/2-projected.x,(top+bottom)/2-projected.y);
  refresh();
});
onMounted(() => {
  roverTimer = window.setInterval(() => {
    const position = localPosition(materials.center(), origin);
    if (distance(position, home) > 0.01) {
      Object.assign(home, position);
      if (!marketOpen.value && (mode.value === 'structure' || mode.value === 'road'))
        view?.showReach(mode.value === 'road' ? 80 : reach.value);
    }
    if (mode.value === 'inspect' && sites.value.some((s) => s.blueprintId === 'hauler_01'))
      roverTick.value++;
  }, 100);
  surfaceElement.value?.focus({ preventScroll: true });
  view = new ConstructionView(window.scene, home);
  runner = new ConstructionRunner(window.scene, () => activePlacement()?.droneSite());
  // Only an explicit Approach starts a walk. Reframing or panning cancels it.
  view.onPan = runner.cancel;
  window.miniMap?.hide();
  resizeScreen();
  if (a.value && b.value) {
    const p = a.value.position,
      q = b.value.position;
    frame({ x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 }, Math.max(26, distance(p, q) * 1.7));
  } else frame(station.value ? pinPosition(station.value) : undefined);
  focusHub();
  if (entry.focusId && production.data.worksites?.[entry.focusId]) trackSupply(entry.focusId);
  if (entry.drawPad) drawPad();
  if (entry.marketplace) frame(undefined, 21);
  if (entry.blueprintId) {
    const widePreview = (design.value.footprintRadius ?? 0) >= 6;
    if (!isPad.value) frame(undefined, widePreview ? 44 : 21);
    view.showReach(reach.value);
    previewStructure(buildings.isPlacing ? colony.aim : undefined);
  }
  draw();
  controls = new DroneControls(view, refresh, () => !!gesture || planning.value || locked.value);
  droneMenuCamera.value = {
    controls,
    move(dx, dy, pan) {
      if (!buildings.isBuildModeActive || !view || turning.value) return;
      if (pan || cameraMode.value === 'pan') view.pan(dx, dy);
      else view.orbit(dx, dy);
      refresh();
    },
  };
  view.flyIn(refresh);
  refresh();
  window.addEventListener('blur', resetControls);
  window.addEventListener('keyup', controls.keyUp, true);
  window.addEventListener('resize', resizeScreen);
  inspectorLayout?.addEventListener('change', resizeScreen);
  window.addEventListener('keydown', key, true);
});
onBeforeUnmount(() => {
  if (!buildings.isPlacing) buildHeight.reset();
  beltTap.dispose();
  stopHover();
  illuminate();
  window.clearInterval(roverTimer);
  runner?.dispose();
  window.removeEventListener('keydown', key, true);
  inspectorLayout?.removeEventListener('change', resizeScreen);
  window.removeEventListener('resize', resizeScreen);
  window.removeEventListener('blur', resetControls);
  if (controls) window.removeEventListener('keyup', controls.keyUp, true);
  controls?.reset();
  droneMenuCamera.value = undefined;
  resetMenuLens?.();
  view?.dispose(!buildings.worldBuild?.quarryId, () => {
    if (!buildings.worldBuild?.quarryId) window.miniMap?.show();
  });
  view = undefined;
  if (buildings.worldBuild && !buildings.worldBuild.quarryId) buildings.exitWorldBuild();
});
</script>
<template>
  <section
    class="world"
    :inert="buildings.isBuildModeActive"
    :class="{
      'has-inspector': sharedInspector || featureInspector,
      spatial: floorOpen,
      balancing: floorOpen || (mode === 'inspect' && forks.length > 0),
      marketplace: marketOpen,
      crafting: buildings.isBuildModeActive,
      freight: mode === 'road',
      conveying: mode === 'belt',
      constructing: mode === 'structure',
    }"
    data-testid="world-build-view"
    @pointerdown.capture="clearSecondTouch"
    @click.capture="guardElevationClick"
    :data-ground-width="trailWidth"
    :data-camera="flying ? 'launching' : 'drone'"
    :style="{ '--accent': routing ? tool.color : '#79e4fb' }"
  >
    <button class="skip-sites" @click="toolbar?.querySelector('button:enabled')?.focus()">Skip to build controls</button>
    <div
      class="surface"
      :data-drone-focus="inspecting ? (focusId ?? '') : undefined"
      :class="{ targeting: inspecting && litSite && cameraMode === 'pick' }"
      ref="surfaceElement"
      tabindex="-1"
      aria-label="Construction terrain"
      data-testid="world-ground"
      :data-walk="runner?.status.value"
      @contextmenu.prevent
      @auxclick.prevent
      @wheel.prevent="!turning && controls?.wheel($event)"
      @pointerdown.prevent="down"
      @pointermove="move"
      @pointerleave="clearHover"
      @touchend="$event.cancelable && $event.preventDefault()"
      @pointerup="up"
      @pointercancel="up($event, true)"
      @lostpointercapture="up($event, true)"
    >
      <DroneWorkLayers
        v-if="view && !buildings.isBuildModeActive && !marketOpen && !floorOpen && !flowOpen"
        :view="view"
        :revision="revision"
        :sites="sites"
        :orders="orders"
        :line-anchor="lineAnchor"
      />
      <svg
        v-if="highlightedBoundary"
        class="site-boundary"
        aria-hidden="true"
        :style="{ width: trailWidth }"
      >
        <path
          :data-site-boundary="highlightedBoundary.id"
          :d="highlightedBoundary.d"
          fill="none"
          stroke="#89f7ff"
          stroke-opacity="0.68"
          stroke-dasharray="4 5"
          stroke-width="1.5"
        />
      </svg>
      <svg
        v-if="footprint"
        aria-hidden="true"
        class="footprint"
        :class="{
          valid: !placementHint || (buildings.canPlan && plannable && !materials.canFund(cost)),
        }"
        :style="{ width: trailWidth }"
        data-testid="world-footprint"
      >
        <g v-if="footprint.relocation" stroke="#fdd7a3" fill="none">
          <line
            :x1="footprint.relocation.start.x"
            :y1="footprint.relocation.start.y"
            :x2="footprint.relocation.center.x"
            :y2="footprint.relocation.center.y"
            stroke-width="2"
            stroke-dasharray="4 5"
          />
          <circle
            :cx="footprint.relocation.start.x"
            :cy="footprint.relocation.start.y"
            r="5"
            stroke-width="2"
            fill="#102431"
          />
        </g>
        <path
          v-for="dig in footprint.digs"
          :key="dig.kind + dig.id"
          :data-excavation="dig.kind"
          :d="dig.d"
          fill="#ffad39"
          fill-opacity=".19"
          stroke="#ffcc73"
          stroke-width="2.5"
          stroke-linejoin="round"
          :stroke-dasharray="dig.kind === 'opening' ? '9 4' : undefined"
        />
        <defs v-if="footprint.conflicts.length">
          <pattern id="occupied-ground" width="12" height="12" patternUnits="userSpaceOnUse">
            <path
              d="M-1 1L1 -1M0 12L12 0M11 13L13 11"
              stroke="#ff8068"
              stroke-width="3"
              opacity=".55"
            />
          </pattern>
        </defs>
        <g v-if="footprint.conflicts.length">
          <path
            v-for="conflict in footprint.conflicts"
            :key="conflict.id"
            :data-blocking-site="conflict.id"
            :d="conflict.d"
            fill="url(#occupied-ground)"
            stroke="#ff7863"
            stroke-width="3"
            stroke-linejoin="round"
          />
        </g>
        <path
          :d="footprint.d"
          fill="currentColor"
          fill-opacity="0.08"
          stroke="currentColor"
          stroke-width="3"
          stroke-linejoin="round"
          stroke-dasharray="10 4"
        />
        <PlacementHeading
          v-if="view && !stackTarget"
          :heading="footprint.heading"
          :exclusions="heightExclusions"
          :view="view"
          :disabled="busy || marketOpen || planning || cameraMode !== 'pick'"
          @turning="handleTurn"
        />
        <g :transform="footprint.label">
          <rect
            :x="-footprint.width / 2"
            y="-12"
            :width="footprint.width"
            height="24"
            rx="6"
            fill="#081723"
          />
          <text text-anchor="middle" y="4" fill="currentColor">
            {{ footprint.caption }}
          </text>
        </g>
      </svg>
      <svg
        v-if="orderLine || liveLine"
        class="haul-trail"
        :style="{ width: trailWidth }"
        aria-hidden="true"
      >
        <path
          v-if="orderLine"
          :d="orderLine"
          data-testid="haul-order"
          stroke="#ffbe75"
          stroke-dasharray="7 7"
        />
        <path v-if="liveLine" :d="liveLine" data-testid="haul-path" stroke="#79e4fb" />
        <circle
          v-if="liveLine && driveDock"
          :cx="driveDock.x"
          :cy="driveDock.y"
          r="5"
          fill="#0c2631"
          stroke="#79e4fb"
          stroke-width="2.5"
        />
      </svg>
      <svg
        v-if="labelsOpen && routeArrow"
        class="direction"
        :style="routeArrow"
        viewBox="0 0 32 24"
        aria-hidden="true"
        data-testid="line-direction"
      >
        <path d="M7 6l7 6-7 6m10-12 7 6-7 6" stroke="#081b24" stroke-width="7" />
        <path d="M7 6l7 6-7 6m10-12 7 6-7 6" stroke="var(--accent)" stroke-width="3" />
      </svg>
      <template v-if="mode === 'road'">
        <button
          v-for="(marker, i) in roads?.pins"
          :key="marker.point.id"
          :data-road-pin="i"
          class="pin handle road-pin"
          :class="{
            chosen: marker.label === 'A' || marker.label === 'B',
            active: Number(marker.label) === (roads?.selected ?? -1) + 1,
          }"
          :style="project(marker.point, 0.18, marker.y)"
          :aria-label="'Road point ' + marker.label + ' ' + (i + 1)"
          @click="!$event.detail && roads?.pick(marker.point, undefined, marker.label)"
        >
          {{ marker.label }}
        </button>
      </template>
      <template v-if="drawing">
        <button
          v-for="(style, i) in cornerHandles"
          :key="i"
          class="pin handle corner"
          :class="{ chosen: i === 0 && !!outline }"
          :data-corner="i"
          :style="style"
          :aria-label="i === 0 && outline ? 'Close at first corner' : 'Remove corner ' + (i + 1)"
          @click="!$event.detail && tapCorner(i)"
        >
          {{ i + 1 }}
        </button>
      </template>
      <svg
        v-if="labelsOpen && supplyTrails.length"
        class="leaders"
        :style="{ width: trailWidth }"
        aria-hidden="true"
      >
        <path
          v-for="r of supplyTrails"
          :key="r.id"
          :d="r.path"
          fill="none"
          stroke="#86fbd9"
          :stroke-width="litSite === r.id ? 5 : 3"
          stroke-dasharray="8 5"
          class="supply-trail"
        />
      </svg>
      <svg class="leaders" aria-hidden="true" v-if="labelsOpen && callouts.size">
        <g
          v-for="[id, c] in callouts"
          :key="id"
          :class="{ muted: muted(id), linked: linked.has(id), lit: litSite === id }"
        >
          <line :x1="c.anchor.x" :y1="c.anchor.y" :x2="c.end.x" :y2="c.end.y" />
          <circle :cx="c.anchor.x" :cy="c.anchor.y" r="3" />
        </g>
      </svg>
      <button
        v-for="pin in pins"
        :key="pin.id"
        :data-pin="pin.id"
        :data-worksite="pin.work?.building.id"
        :aria-label="pin.label"
        :aria-describedby="flowLayer?.hintId === pin.id ? 'drone-blockage' : undefined"
        :style="callouts.get(pin.id)?.style ?? pin.style"
        @pointerenter="hoverLabel($event, pin.id)"
        @pointerleave="!inspecting && !pickingPorts && clearHover()"
        @focus="lightSite(pin.id, true)"
        @blur="clearHover"
        class="pin"
        :class="{
          lit: litSite === pin.id,
          linked: linked.has(pin.id),
          muted: muted(pin.id),
          branching: !!branch,
          vehicle: pin.mobile,
          compact: (haulOrder && !pin.mobile) || (forks.length && pin.id === selected),
          hauling: haulOrder && pin.mobile,
          pickup: pin.stop === 'A',
          delivery: pin.stop === 'B',
          chosen:
            pin.id === selected || (pickingPorts && (pin.id === draft.from || pin.id === draft.to)),
        }"
        @click="!$event.detail && chooseSite(pin.id)"
      >
        <template v-if="!muted(pin.id)">
          <FlowGlyph
            v-if="pin.work && production.siteGround[pin.id]"
            kind="blocked"
            style="color: #ffc07e"
          />
          <WorldBuildIcon v-else-if="pin.work" name="build" />
          <FlowGlyph
            v-else-if="tracked?.routes.has(pin.id)"
            :style="supplyTrails.find((r) => r.id === pin.id)?.angle"
            :kind="
              tracked.routes.get(pin.id)?.blocked
                ? 'blocked'
                : tracked.routes.get(pin.id)?.active
                  ? 'go'
                  : 'idle'
            "
          />
          <FlowGlyph
            v-else-if="queueDrives.some((r) => r.id === pin.id && r.active)"
            kind="go"
            :style="supplyTrails.find((r) => r.id === pin.id)?.angle"
          />
          <FlowGlyph v-else-if="tracked?.working.has(pin.id)" kind="work" />
          <b v-else-if="pin.stop">{{ pin.stop }}</b>
          <WorldBuildIcon v-else-if="!pickingPorts" :name="pin.mobile ? 'robot' : 'pin'" />
          <img v-else-if="pin.icon && pin.id !== draft.from && pin.id !== draft.to"
            :src="pin.icon" width="28" height="28" alt="" draggable="false" />
          <b v-else>{{ draft.from === pin.id ? 'A' : draft.to === pin.id ? 'B' : '+' }}</b
          ><span>{{ pin.label }}</span>
        </template>
      </button>
      <button
        v-for="item in linePins"
        :key="item.id"
        :data-route="item.id"
        :aria-describedby="flowLayer?.hintId === item.id ? 'drone-blockage' : undefined"
        :data-planned-run="item.planned?.line.id"
        class="pin run"
        @pointerenter="hoverLabel($event, item.id)"
        @pointerleave="!inspecting && clearHover()"
        @focus="lightSite(item.id, true)"
        @blur="clearHover"
        :class="{
          lit: litSite === item.id,
          linked: linked.has(item.id),
          muted: muted(item.id),
        }"
        :style="{
          ...(callouts.get(item.id)?.style ?? item.style),
          '--accent': gasPipe(item.line)
            ? gases[item.line.item].color
            : lineTools[item.line.kind].color,
        }"
        @click="!$event.detail && edit(item.line)"
      >
        <template v-if="muted(item.id)">{{ lineTools[item.line.kind].name }}</template>
        <template v-else-if="item.planned"
          ><WorldBuildIcon :name="item.line.kind" />#{{ priority.get(item.id) }}
          {{ lineTools[item.line.kind].name }} ·
          {{ Math.floor(progressOf(item.planned).fraction * 100) }}%</template
        >
        <template v-else-if="tracked"
          ><FlowGlyph
            :style="item.angle"
            :kind="
              tracked.routes.get(item.id)?.blocked
                ? 'blocked'
                : tracked.routes.get(item.id)?.active
                  ? 'go'
                  : 'idle'
            "
          />{{ item.line.auto ? 'Auto' : getItemDisplayName(item.line.item) }}</template
        >
        <template v-else
          ><WorldBuildIcon :name="item.line.paused ? 'pause' : item.line.kind" />
          {{
            rates[item.id] ||
            (gasPipe(item.line) ? gases[item.line.item].symbol : lineTools[item.line.kind].name)
          }}
          {{
            item.line.paused ? 'Ⅱ' : glance.network.lines.get(item.line.id)?.reverse ? '←' : '→'
          }}</template
        >
      </button>
      <template v-if="labelsOpen && mode === 'belt'">
        <span v-for="mark in beltMarkers" :key="mark.label" class="belt-marker"
          :style="project(mark.point, 0, mark.point.y)" data-testid="belt-snap">{{ mark.label }}</span>
      </template>
      <template v-if="labelsOpen && routing && shapeEditable">
        <button
          v-for="(style, i) in handles"
          :key="i"
          class="pin handle"
          :style="style"
          :data-bend="i"
          :aria-label="(mode === 'belt' || mode === 'pipe' ? 'Select bend ' : 'Remove bend ') + (i + 1)"
          :class="{ chosen: selectedBend === i }"
          :title="mode === 'belt' ? 'Alt-drag vertically or use Page Up / Page Down' : undefined"
          @click="!$event.detail && (mode === 'belt' || mode === 'pipe' ? selectedBend = i : draft.bends.splice(i, 1))"
        >
          {{ i + 1 }}
        </button>
      </template>
    </div>
    <svg v-if="levelGuide" class="level-guide" aria-hidden="true"><path :d="levelGuide" /></svg>
    <ElevationHandle v-if="view" :anchor="elevationAnchor" :value="elevationValue"
      :disabled="locked || buildHeight.fixed && mode === 'structure'" :step="0.1"
      :label="mode === 'structure' ? 'building' : mode === 'pipe' ? 'pipe bend' : 'conveyor bend'"
      @change="changeElevation" @editing="elevationEditing" @cancel="cancelElevation" @project="elevationPoints = $event" />
    <FloodlightAim
      v-if="aimingLamp && view && station"
      :key="station.id"
      :site="station"
      :camera="view"
      :control="aimControl"
    />
    <BuildGrid
      v-if="!spatialMode && !marketOpen && !buildings.isBuildModeActive"
      :home="home" :water="surveyingIce && waterVisible"
    />
    <ConstructionIce
      v-if="surveyingIce"
      :home="home"
      :reach="reach"
      :focus="ice?.key"
      :project="iceLabel"
      @visibility="waterVisible = $event"
    />
    <div class="world-toolbar">
      <header
        ref="toolbar"
        class="glass primary-toolbar"
        :class="{ 'with-history': historyVisible, 'with-other-target': otherTarget }"
      >
        <button :aria-pressed="mode === 'inspect'" :disabled="locked" @click="inspect()">
          <WorldBuildIcon name="manage" />Manage
        </button>
        <button v-if="station?.factoryLayout === 1" class="factory-layout-action"
          data-testid="open-factory-routing" aria-label="Factory layout" title="Factory layout"
          :aria-pressed="spatialMode === 'factory'" :disabled="locked"
          @click="spatialMode === 'factory' ? leaveSpatial() : openSpatial('factory')">
          <WorldBuildIcon name="factoryFloor" />
        </button>
        <button
          :aria-pressed="marketOpen || (mode === 'structure' && blueprint !== padId)"
          :disabled="locked"
          @click="openMarket"
        >
          <WorldBuildIcon name="structures" />Structures
        </button>
        <template v-if="historyVisible">
          <button
            v-for="(label, i) in [undoLabel, redoLabel]"
            :key="i"
            class="history-step"
            :data-testid="i ? 'construction-redo' : 'construction-undo'"
            :aria-label="label || (i ? 'Redo' : 'Undo')"
            :title="label"
            :disabled="!label || locked"
            @click="historyStep(i === 1)"
          >
            <WorldBuildIcon :name="i ? 'redo' : 'undo'" />
          </button>
        </template>
        <div class="world-tools">
          <button
            ref="toolsTrigger"
            type="button"
            aria-haspopup="menu"
            :aria-expanded="toolsOpen"
            aria-controls="site-tools-menu"
            :aria-label="activeTool ? 'Site tools · ' + activeTool.name : 'Site tools'"
            :aria-pressed="!!activeTool"
            :disabled="locked"
            @click="toolsOpen ? closeTools() : openTools()"
            @keydown.down.prevent="openTools()"
            @keydown.up.prevent="openTools(true)"
          >
            <WorldBuildIcon :name="activeTool?.icon || 'settings'" />{{
              activeTool?.name || 'Tools'
            }}
            <span aria-hidden="true">▾</span>
          </button>
          <div
            v-if="toolsOpen"
            class="tools-shade"
            @pointerdown.stop.prevent
            @pointerup.stop.prevent="dismissTools"
            @click.stop
          />
          <nav
            v-if="toolsOpen"
            id="site-tools-menu"
            ref="toolsMenu"
            class="tools-menu"
            role="menu"
            aria-label="Site tools"
            @keydown="toolKeys"
          >
            <template v-for="(tool, index) in siteTools" :key="tool.name">
              <span
                v-if="index === 0 || tool.name === 'Craft'"
                class="tool-group"
                role="presentation"
                >{{ index === 0 ? 'Infrastructure' : 'Colony' }}</span
              >
              <button
                role="menuitem"
                type="button"
                :data-active="tool.active || undefined"
                :data-testid="tool.name === 'Craft' ? 'craft-guide' : undefined"
                @click="tool.active ? closeTools() : useTool(tool.run)"
              >
                <WorldBuildIcon :name="tool.icon" />{{ tool.name }}
                <WorldBuildIcon v-if="tool.active" name="check" class="tool-check" />
              </button>
            </template>
          </nav>
        </div>
        <button data-gamepad-close @click="finish" :disabled="locked"><WorldBuildIcon name="check" />Done</button>
        <small v-if="otherTarget" class="undo-target">{{ undoLabel }}</small>
      </header>
    </div>
    <aside class="glass navigation" aria-label="Drone controls">
      <DroneLayers ref="layersMenu" :water-unavailable="colony.data.waterFrameBroken" />
      <span class="drone" title="Drone altitude"><b>{{ altitude }} m</b></span>
      <InfoTooltip hint label="Zoom in" text="Zoom in · Scroll or pinch" @activate="zoom(0.8)">
        <WorldBuildIcon name="zoomIn" />
      </InfoTooltip>
      <InfoTooltip hint label="Zoom out" text="Zoom out · Scroll or pinch" @activate="zoom(1.25)">
        <WorldBuildIcon name="zoomOut" />
      </InfoTooltip>
      <InfoTooltip hint label="Center on player" text="Center on player" @activate="frame()">
        <WorldBuildIcon name="center" />
      </InfoTooltip>
      <InfoTooltip v-if="fitLabel" hint class="fit-view" :label="fitLabel" :text="fitLabel" @activate="fitSelection">
        <WorldBuildIcon :name="routing ? 'route' : 'pin'" />
      </InfoTooltip>
      <InfoTooltip
        v-for="m in ['pan', 'orbit'] as const"
        :key="m"
        hint
        :pressed="cameraMode === m"
        :label="m === 'pan' ? 'Pan' : 'Orbit'"
        :text="cameraMode === m ? (m === 'pan' ? 'Stop panning' : 'Stop orbiting') :
          m === 'pan' ? 'Pan · Drag to move the view' : 'Orbit · Drag to rotate the view'"
        @activate="cameraMode = cameraMode === m ? 'pick' : m"
      >
        <WorldBuildIcon :name="m" />
      </InfoTooltip>
      <InfoTooltip
        class="camera-help"
        label="Camera controls"
        text="Middle-click ground to direct Terr-A. Pan with WASD, arrows, right drag or two fingers. Middle drag or twist to orbit. Scroll or pinch to zoom. Tap an active tool again to exit."
      />
      <BuildViewControls :altitude="altitude" />
    </aside>
    <div
      v-if="mode === 'structure'"
      v-show="marketOpen && !flying && !buildings.isBuildModeActive"
      class="market-frame"
    >
      <StructureMarket
        ref="market"
        @busy="mixing = $event"
        @carry="carryStructure"
        @track="trackSupply"
        @open-station="consoleFor"
        :current="blueprint"
        :supply-position="home"
        :open="marketOpen"
        :locked="locked"
        @choose="chooseBlueprint($event)"
        @make="craft"
        @survey="consoleFor('')"
      />
    </div>
    <footer
      :inert="marketOpen"
      class="glass command-panel"
      ref="commandPanel"
      :class="{
        'colony-overview': colonyOverview,
        expanded: sharedInspector || featureInspector ? inspectorSession?.expanded : dockExpanded,
        minimized: sharedInspector || featureInspector ? inspectorSession?.collapsed : minimized,
      }"
      role="complementary"
      aria-label="Site inspector"
      data-testid="command-panel"
    >
      <div
        v-if="!receipt && !colonyOverview && !sharedInspector && !featureInspector && !routing"
        class="dock-bar"
        :class="{ 'design-header': designHeader }"
      >
        <div
          v-if="designHeader"
          class="selected-design"
          data-testid="selected-structure"
          :data-blueprint-id="blueprint"
        >
          <button
            class="market-back"
            type="button"
            data-testid="back-to-market"
            aria-label="Back to marketplace"
            :disabled="locked"
            @click="openMarket"
          >
            <WorldBuildIcon name="back" />
          </button>
          <span class="chosen-model"><BlueprintTurntable :blueprint="design" /></span>
          <b>{{ design.name }}</b>
        </div>
        <InfoTooltip
          v-if="designHeader"
          label="Tool information"
          :text="
            cameraMode !== 'pick'
              ? 'Drag to move the view. Tap to aim the preview.'
              : plannable && !materials.canFund(cost)
                ? guidance + ' Deliver supplies by hand or with Terr-D.'
                : guidance
          "
        />
        <button
          type="button"
          :aria-expanded="!minimized"
          :aria-label="minimized ? 'Show site tools' : 'Minimize site tools'"
          @click="
            minimized = !minimized;
            dockExpanded = false;
          "
        >
          <WorldBuildIcon :name="minimized ? 'menu' : 'back'" />
          <template v-if="!designHeader">{{
            mode === 'inspect'
              ? 'Inspector'
              : mode === 'structure' && minimized
                ? design.name
                : 'Site tools'
          }}</template>
        </button>
        <button
          type="button"
          :aria-label="dockExpanded ? 'Collapse command dock' : 'Expand command dock'"
          :aria-expanded="dockExpanded"
          @click="
            dockExpanded = !dockExpanded;
            minimized = false;
          "
        >
          <WorldBuildIcon :name="dockExpanded ? 'zoomOut' : 'zoomIn'" />
          <template v-if="!designHeader">{{ dockExpanded ? 'Collapse' : 'Expand' }}</template>
        </button>
      </div>
      <div
        v-if="mode === 'inspect' && (haulOrder || tracking) && message && cameraMode === 'pick'"
        class="dispatch-note"
        role="status"
      >
        {{ message }}
      </div>
      <div
        v-else-if="
          !tracking &&
          !moving &&
          !(
            placementHint &&
            (guidance === placementHint.reason || message === placementHint.reason)
          ) &&
          (!colonyOverview || message) &&
          (mode !== 'inspect' || !station || message)
        "
        class="row prompt"
        :class="{ 'design-instruction': designHeader }"
        role="status"
      >
        <button
          v-if="routing && (mode !== 'belt' || beltEntryBack)"
          type="button"
          class="connection-back"
          data-testid="connection-back"
          aria-label="Back to previous screen"
          title="Back to previous screen"
          :disabled="locked"
          @click="backFromConnection"
        >
          <WorldBuildIcon name="back" />
        </button>
        <strong v-if="mode === 'belt' && repeating && !endsChosen && message">{{ message }}</strong>
        <strong v-else-if="mode === 'belt' && recheck" data-testid="line-length">Recheck route</strong>
        <strong v-else-if="mode === 'belt'" data-testid="line-length"
          :class="{ exceeds: quote.length > tool.range }">{{
            endsChosen ? quote.length.toFixed(1) + ' / ' : 'Up to '
          }}{{ tool.range }} m<template v-if="selectedBend !== undefined || blockedAutoBelt"> · {{ conveyor.rate(draft.fast) }}</template></strong>
        <strong v-else-if="!designHeader">{{
          mode === 'road'
            ? 'Freight roads'
            : mode === 'structure'
              ? moving
                ? 'Move'
                : design.name
              : routing
                ? tool.name
                : mode === 'haul'
                  ? 'Rover route'
                  : 'Manage'
        }}</strong>
        <button
          v-if="routing && mode === 'belt'"
          type="button"
          data-testid="edit-route"
          :aria-label="routeEditing ? 'Finish editing route' : 'Edit route shape'"
          :title="routeEditing ? 'Finish editing route' : 'Edit route shape'"
          :aria-pressed="routeEditing"
          :disabled="locked"
          v-on="beltAction('shape', toggleRouteShape)"
        >
          <WorldBuildIcon name="route" />{{ routeEditing ? 'Lock route' : 'Edit route' }}
        </button>
        <button v-if="mode === 'belt' && plannedBelt && production.data.lineSites?.[plannedBelt]"
          @click="trackSupply(plannedBelt)">Track</button>
        <span v-if="(plan.pending || planningRun) && mode === 'belt'" class="command-message">Saving…</span>
        <span v-else-if="message && !(mode === 'belt' && repeating && !endsChosen)" class="command-message">{{ message }}</span>
        <span
          v-else-if="
            (routing && mode !== 'belt') ||
            (mode === 'structure' && !(buildings.worldAim && plannable && buildings.canPlan && !materials.canFund(cost))) ||
            (mode === 'inspect' && !sites.length)
          "
          class="next-step"
          data-testid="next-build-step"
          >{{ guidance }}</span
        >
        <InfoTooltip
          v-if="!designHeader"
          label="Tool information"
          :text="
            cameraMode !== 'pick'
              ? 'Drag the view. Select the active camera tool again to edit.'
              : routing
                ? guidance + (mode === 'belt'
                  ? ' Drop an end on a belt to join, beside it to align, or on clear ground for a junction. Edit route adds bends. Alt bypasses snap. Alt-drag a bend vertically or use Page Up / Down. Height is relative to A. '
                  : ' ') +
                  (gasPipe(draft)
                    ? 'One gas per junction. Make gas in an ore mill or Replicator. Connect storage or a factory.'
                    : tool.guide)
                : guidance
          "
        />
        <button v-if="mode === 'haul'" @click="inspect(selected)">
          <WorldBuildIcon name="back" />
          Back
        </button>
      </div>
      <RoadTools v-if="mode === 'road'" ref="roads" :locked="locked" :grid-snap="buildView.grid === 'snap' ? gridPoint : undefined" @mix="craft('mix_concrete')" />
      <template v-if="mode === 'inspect'">
        <ConstructionQueue
          ref="queuePanel"
          v-if="orders.length && !station && (!tracking || tracked?.work)"
          :orders="orders"
          :name="name"
          :active="tracking"
          :lit="litSite"
          @light="lightSite"
          @choose="trackSupply"
          @center="focusSupply"
          @relocate="relocate"
        />
        <SupplyTracker
          v-if="tracked"
          :key="tracking"
          :work="tracked.work"
          ref="tracker"
          :title="tracked.bp.name"
          :cost="tracked.bp.resourceCost"
          :report="tracked.report"
          :site-name="supplyName"
          :highlight="litSite"
          @light="lightSite"
          @relocate="relocate"
          @route="manageSupplyRoute"
          @center="focusSupply"
          @manage="inspect"
          @back="returnSupply"
          @place="chooseBlueprint(tracking)"
        >
          <div class="row" v-if="tracked.work && 'line' in tracked.work">
            <button
              v-for="id in [tracked.work.line.from, tracked.work.line.to]"
              :key="id"
              @click="inspect(id)"
            >
              <WorldBuildIcon name="pin" />{{ plannedPortName(id) }}
            </button>
          </div>
        </SupplyTracker>
        <ResidentPlan
          ref="residentPlan"
          v-else-if="spatialMode === 'resident' && station && view && surfaceElement && !planning"
          :key="station.id"
          :site="station"
          :view="view"
          :revision="revision"
          :surface="surfaceElement"
          @back="leaveSpatial()"
          @design="openPlan"
        />
        <StructurePlan
          v-else-if="spatialMode === 'features' && station && view && surfaceElement"
          :key="station.id"
          :site="station"
          :view="view"
          :revision="revision"
          :surface="surfaceElement"
          @back="leaveSpatial()"
          @console="consoleFor()"
          @connect="connect"
          @edit="edit"
          @haul="haul"
          @fit="
            leaveSpatial();
            fitRoute();
          "
        />
        <FactoryRouting
          v-else-if="spatialMode === 'factory' && station && view && surfaceElement"
          :id="station.id"
          :view="view"
          :revision="revision"
          :surface="surfaceElement"
          :focus="entry.focusId === station.id ? entry.floorBelt : undefined"
          @back="leaveSpatial"
          @route="(item, inbound) => connect('belt', !inbound, item)"
        />
        <section v-else-if="receipt && station" class="site-receipt" data-testid="site-receipt">
          <div class="receipt-heading">
            <WorldBuildIcon name="ready" />
            <strong>{{ name(station.id) }}</strong>
            <button data-testid="open-inspector" @click="inspect(station.id)">
              <WorldBuildIcon name="console" />Inspect
            </button>
          </div>
          <ProcessorOrders
            v-if="station.blueprintId === 'replicator_01'"
            :key="station.id"
            :site="station"
            compact
          />
          <ConstructionActions
            :kit="!!repeatKit"
            :movable="movable"
            :locked="locked"
            @move="relocate(station.id)"
            @repeat="repeatSite"
          />
        </section>
        <section v-else-if="station && transit" class="conveyor-fitting" aria-label="Conveyor junction">
          <div class="row">
            <strong>{{ name(station.id) }}</strong>
            <button @click="inspect()">Back</button>
          </div>
          <JunctionPorts :hub="station.id" kind="belt" :key="station.id"
            @edit="edit" @branch="continueBranch('belt', station.id, $event)" />
          <BranchControls v-for="group in forks" :lines="group"
            :key="group.map((l) => l.id).join()" @rates="showRates" />
        </section>
        <BuildingInspector
          v-else-if="station"
          :site="station"
          :initial-bay="initialBay"
          @connect="connect"
          spatial
          :can-configure="
            !!(
              (residentSite && station.floorPlan) ||
              (!residentSite && supportsStructurePlan(station))
            )
          "
          @configure="configureIn3D"
          @close="closeInspector"
          @expand="expandInspector"
          @rooms="openSpatial('resident')"
          @haul="haul"
          @fit="fitRoute"
          @deployed="frame(station?.position)"
          @console="consoleFor"
        >
          <template #siteActions>
            <ConstructionActions
              :kit="!!repeatKit"
              :movable="movable"
              :locked="locked"
              @move="relocate(station.id)"
              @repeat="repeatSite"
            />
          </template>

          <template #connections>
            <BranchControls
              v-for="group in forks"
              :lines="group"
              :key="group.map((l) => l.id).join()"
              @rates="showRates"
            />
            <JunctionPorts
              v-if="hubKind"
              :hub="station.id"
              :kind="hubKind"
              :key="station.id"
              @edit="edit"
              @branch="continueBranch(hubKind, station.id, $event)"
            />
          </template>
        </BuildingInspector>
        <div v-else class="row">
          <RecoveryPanel />
          <FactoryPowerSummary
            :dashboard="colonyOverview"
            :hint="!sites.length ? 'Choose Structures to begin.' : overviewUsed ? '' : undefined"
          />
        </div>
      </template>
      <div class="haul-editor" v-if="mode === 'haul'">
        <div class="haul-row" v-for="from in [true, false]" :key="String(from)">
          <button
            :aria-label="from ? 'Choose source A on map' : 'Choose destination B on map'"
            :aria-pressed="targetPickup === from"
            :class="from ? 'pickup' : 'delivery'"
            @click="targetPickup = from"
          >
            {{ from ? 'A' : 'B' }}
          </button>
          <IconSelect
            :model-value="from ? draft.from : draft.to"
            :label="from ? 'Pickup' : 'Delivery'"
            :placeholder="from ? 'Choose pickup' : 'Choose delivery'"
            @change="(value) => setStop(from, String(value))"
            :options="
              stops.map((stop) => ({
                value: stop.id,
                label:
                  colony.data.names[stop.id] ||
                  BuildRegistry.getById(stop.blueprintId)?.name ||
                  stop.id,
                image: getBlueprintIcon(stop.blueprintId),
                description: `${Math.round(stop.position.x)}, ${Math.round(stop.position.z)} · ${production.data.units[stop.id]?.stock[draft.item] ?? 0} ${getItemDisplayName(draft.item)}`,
                disabled: stop.id === (from ? draft.to : draft.from) || (from ? servesMeals(stop.blueprintId) : stop.blueprintId === 'hydroponics_01'),
              }))
            "
          />
        </div>
        <div class="haul-row">
          <IconSelect
            class="haul-cargo"
            v-model="draft.item"
            label="Rover cargo"
            :disabled="!!requiredBufferItem(delivery?.blueprintId)"
            :options="
              items.map((item) => ({
                value: item,
                label: getItemDisplayName(item),
                item,
                description: pickup
                  ? `${production.data.units[pickup.id]?.stock[item] ?? 0} at pickup`
                  : 'Choose a pickup to see stock',
              }))
            "
          />
        </div>
        <div class="haul-breakdown">
          <span v-if="pickup">{{ pickupStock }} at pickup</span>
          <span v-if="delivery">{{ deliverySpace }} spaces at delivery</span>
        </div>
        <div role="status" class="haul-note">
          <strong v-if="pickup && delivery"
            >Tap a pin to replace {{ targetPickup ? 'A · pickup' : 'B · delivery' }}.
          </strong>
          {{ haulIssue || haulTip }}
          <span v-if="vehicle?.autopilot">Saving switches to a manual route.</span>
        </div>
        <div class="row">
          <button
            @click="
              draft = fresh('belt');
              targetPickup = true;
            "
          >
            <WorldBuildIcon name="reset" />Reset stops
          </button>
          <button :aria-label="pickup && delivery ? 'Fit route' : 'Show stops'" @click="fitRoute">
            <WorldBuildIcon name="center" />
          </button>
          <button
            class="primary"
            @click="saveHaul"
            :disabled="locked || savingHaul || !production.ready || !!haulIssue"
          >
            <WorldBuildIcon name="save" />{{ savingHaul ? 'Saving route…' : 'Save route' }}
          </button>
        </div>
      </div>
      <template v-if="mode === 'structure'">
        <div class="row move-quote" v-if="moving">
          <button :disabled="locked" @click="cancelMove">
            <WorldBuildIcon name="back" />Cancel move
          </button>
          <strong>{{ design.name }}</strong>
          <span data-testid="move-cost">{{ cost.Regolith }} Regolith</span>
          <span v-if="cost.Regolith > MOVE_FEE">
            {{ MOVE_FEE }} move + {{ cost.Regolith - MOVE_FEE }} fill
          </span>
        </div>
        <div class="row" v-else-if="fitting">
          <span
            >{{ fitting.merge ? 'Merge supply' : 'Split flow' }} · {{ name(fitting.line.from) }} →
            {{ name(fitting.line.to) }}</span
          >
          <span v-if="pipeCuts.length" data-testid="junction-pipe-count"
            >Connect {{ pipeCuts.length }} {{ pipeCuts.length === 1 ? 'pipe' : 'pipes' }}</span
          >
          <span v-if="fitting.previous && fittingBranchQuote && !fittingBranchQuote.issue" data-testid="junction-branch-cost">
            · Then connect {{ name(fitting.previous.from || fitting.previous.to) }} · {{ Object.entries(fittingBranchQuote.cost).map(([item, amount]) => amount + ' ' + item).join(', ') || 'no extra materials' }} (paid separately)
          </span>
          <button :disabled="locked" @click="cancelFitting">Cancel fitting</button>
        </div>
        <div v-else class="row designs">
          <span v-if="pipeCuts.length" data-testid="junction-pipe-count" role="status"
            >Connect {{ pipeCuts.length }} {{ pipeCuts.length === 1 ? 'pipe' : 'pipes' }}</span
          >
          <span class="kit" v-if="buildings.placingFromInventoryStackId"
            >Using 1 kit from your pack</span
          >
          <details v-if="blueprint === 'habitat_dome_01'" class="habitat-draft">
            <summary>Plan rooms</summary>
            <HabitatPlan
              :layout="buildings.habitatDraft"
              @change="buildings.habitatDraft = $event"
            />
          </details>
          <button v-if="blueprint === 'residential_tower_01'" :disabled="locked" @click="openPlan">
            <WorldBuildIcon name="rooms" />{{
              design.floorPlan
                ? design.floorPlan.floors.length + ' floors · Edit plan'
                : 'Design floors'
            }}
          </button>
          <template v-if="blueprint === padId">
            <button @click="toggleShape" :disabled="locked">
              <WorldBuildIcon name="shapes" />
              <template v-if="drawing || pad.shape === 'polygon'">Presets</template>
              <template v-else> {{ pad.shape === 'round' ? 'Oval' : 'Rectangle' }} ⇄ </template>
            </button>
            <button v-if="!drawing" @click="drawPad" :disabled="locked">
              <WorldBuildIcon name="polygon" />
              {{ pad.shape === 'polygon' ? 'Edit outline' : 'Polygon' }}
            </button>
            <template v-else>
              <span>{{ corners.length }} / {{ MAX_CORNERS }} corners</span>
              <label v-if="buildView.grid !== 'snap'"><input type="checkbox" v-model="snapPoints" /> Snap 0.5 m</label>
              <span v-else>Snap 3 m</span>
              <button
                :disabled="!corners.length || locked"
                @click="
                  corners.pop();
                  message = '';
                "
              >
                <WorldBuildIcon name="undo" />
                Undo
              </button>
              <button class="primary" :disabled="!outline || locked" @click="closeOutline">
                <WorldBuildIcon name="outline" />
                Close outline
              </button>
              <span v-if="corners.length >= 3 && outlineError" role="alert" class="outline-error">
                {{ outlineError }}
              </span>
            </template>
            <span v-if="measure" data-testid="pad-area">
              <template v-if="measure.shape !== 'polygon'"
                >{{ measure.width }} × {{ measure.depth }} m ·
              </template>
              {{ foundationArea(measure).toFixed(1) }} m²
            </span>
            <button v-if="!drawing" :disabled="locked" @click="consoleFor('')">
              <WorldBuildIcon name="auger" />
              Auger ↗
            </button>
            <button
              v-if="needsConcrete"
              :disabled="locked || !buildings.canCraftRecipe('mix_concrete').ok"
              @click="craft('mix_concrete')"
            >
              <WorldBuildIcon name="mix" />
              Mix concrete
            </button>
          </template>
        </div>
      </template>
      <PlacementSurvey v-if="mode === 'structure' && !drawing" />
      <template v-if="routing">
        <div v-if="saved && gasPipe(saved) && !sites.some(s => s.id === saved?.to && s.blueprintId === 'methane_generator_01')" class="row" data-testid="gas-direction-control">
          <IconSelect
            :model-value="saved.gasDirection ?? 'auto'"
            :disabled="locked || plan.pending"
            label="Gas direction"
            :options="[
              { value: 'auto', label: 'Automatic' },
              { value: 'forward', label: 'A → B · ' + name(saved.from) + ' to ' + name(saved.to) },
              { value: 'reverse', label: 'B → A · ' + name(saved.to) + ' to ' + name(saved.from) },
            ]"
            @update:model-value="setGasDirection"
          />
        </div>
        <div class="row" v-if="saved && !routeEditing && !routeDirty && (splitSource || saved.kind === 'belt')">
          <button v-if="splitSource" data-testid="edit-split" :disabled="locked" @click="inspect(splitSource)">
            Adjust split
          </button>
          <button v-if="saved.kind === 'belt'" :disabled="locked" @click="addBelt(saved)">
            Add {{ saved.auto ? 'auto' : getItemDisplayName(saved.item) }} outlet
          </button>
        </div>
        <section
          class="junction-tools"
          v-if="saved && saved.kind !== 'belt'"
          aria-label="Branch connections"
        >
          <div v-if="relay && !waitingHub" class="row">
            <b>{{ name(relay.id) }}</b>
            <button :disabled="locked" @click="beginBranch(false, true)">Add outlet</button>
            <button :disabled="locked" @click="beginBranch(true, true)">Add supply</button>
          </div>
          <div class="row">
            <span>{{
              waitingHub
                ? 'Use installed fitting'
                : saved.kind === 'wire'
                  ? 'Insert a power pylon'
                  : 'Insert a pipe junction'
            }}</span>
            <button data-testid="split-run" :disabled="locked" @click="beginBranch(false)">
              <WorldBuildIcon name="connect" />Split flow
            </button>
            <button data-testid="merge-run" :disabled="locked" @click="beginBranch(true)">
              <WorldBuildIcon name="connect" />Merge supply
            </button>
          </div>
        </section>
        <div class="line-editor">
          <LineEndpoints
            v-if="!blockedAutoBelt"
            :draft="draft"
            :sources="sources"
            :destinations="destinations"
            :fixed="branch?.hub"
            :locked="locked || shapeLocked"
            :from-site="a" :to-site="b"
            @socket="selectSocket"
            @pick="selectPort"
            @highlight="lightSite"
          />
          <p v-if="(endsChosen || recheck) && quote.issue && !blockedAutoBelt" class="outline-error" role="status">
            {{ quote.issue }} {{ stranded?.issue }}
          </p>
          <button v-if="suggestion" @click="placeEndpoint(suggestion.id)">
            <WorldBuildIcon name="place" />Place {{ suggestion.name }}
          </button>
          <PipeFluid v-if="draft.kind === 'pipe' && !branch" :draft="draft" />
          <ConveyorHeight
            v-if="selectedBend !== undefined && bendHeight !== undefined"
            :index="selectedBend"
            :height="bendHeight"
            :ground="draft.bends[selectedBend]?.y === undefined"
            :disabled="locked"
            :kind="mode === 'pipe' ? 'pipe' : 'belt'" @height="conveyor.height" @remove="conveyor.remove"
          />
          <div v-else-if="mode === 'belt' && !blockedAutoBelt" class="belt-tools">
            <IconSelect
              :model-value="draft.auto ? '__auto__' : draft.item"
              :disabled="locked || plan.pending"
              @update:model-value="beltSetting('cargo', $event)"
              label="Cargo"
              :options="cargoOptions"
            />
            <button
              class="settings-toggle"
              aria-label="Belt settings"
              :aria-expanded="beltSettings"
              :disabled="locked"
              @click="beltSettings = !beltSettings"
            >
              <WorldBuildIcon name="settings" />{{ conveyor.rate(draft.fast) }}
            </button>
            <InfoTooltip
              label="How automatic cargo works"
              :text="'Auto moves source outputs needed by connected destinations. Storage supplies requested stock. Choose an item for manual cargo. Max is the span limit. Other belts and demand can slow delivery.' + (cargoAvailability ? ' ' + cargoAvailability : '')"
            />
          </div>
          <p
            v-if="beltSettingError && beltSettingField === 'cargo'"
            class="outline-error"
            role="alert"
            data-testid="belt-setting-error"
          >
            {{ beltSettingError }}
          </p>
          <div v-if="mode !== 'belt'" class="line-tools">
            <span data-testid="line-length" :class="{ exceeds: quote.length > tool.range }">
              <WorldBuildIcon name="route" />{{
                endsChosen ? quote.length.toFixed(1) + ' / ' : 'Up to '
              }}{{ tool.range }} m
            </span>
            <button
              v-if="shapeEditable && draft.bends.length"
              aria-label="Remove last bend"
              title="Remove last bend"
              @click="draft.bends.pop()"
            >
              <WorldBuildIcon name="undo" />
            </button>
            <button
              v-if="draft.kind !== 'belt' && (draft.from || draft.to || saved)"
              @click="saved ? backFromConnection() : change(draft.kind)"
              :aria-label="saved ? 'Cancel edit' : 'Reset'"
              :title="saved ? 'Cancel edit' : 'Reset'"
            >
              <WorldBuildIcon :name="saved ? 'cancel' : 'reset'" />
            </button>
          </div>
          <div v-if="mode === 'belt' && beltSettings && selectedBend === undefined" class="belt-tuning">
            <QuantityControl
              v-model="draft.reserve"
              data-belt-reserve
              @focusin="beginReserveEdit"
              :disabled="locked || plan.pending"
              @commit="beltSetting('reserve', $event)"
              label="Keep at A"
              :min="0"
              :max="240"
              :increments="[]"
              compact
              :hint="
                draft.auto
                  ? 'Keep this many of each item at the source'
                  : 'Leave this many items at the source'
              "
            />
            <p
              v-if="beltSettingError && beltSettingField === 'reserve'"
              class="outline-error"
              role="alert"
              data-testid="belt-setting-error"
            >
              {{ beltSettingError }}
            </p>
            <IconSelect
              :model-value="draft.fast"
              :disabled="locked || plan.pending"
              @update:model-value="beltSetting('fast', $event)"
              label="Rate"
              :options="rateOptions"
            />
            <p
              v-if="beltSettingError && beltSettingField === 'fast'"
              class="outline-error"
              role="alert"
              data-testid="belt-setting-error"
            >
              {{ beltSettingError }}
            </p>
          </div>
          <WorldSupply
            v-if="showSupply && routing && !materials.canFund(cost)"
            :cost="cost"
            :locked="locked"
            @make="craft"
            @survey="consoleFor('')"
          />
          <div v-if="!beltEntryBack" class="line-checkout" data-testid="line-checkout">
          <LineEndpoints
            v-if="blockedAutoBelt && editingBlockedEndpoints"
            :draft="draft"
            :sources="sources"
            :destinations="destinations"
            :fixed="branch?.hub"
            :locked="locked || shapeLocked"
            :from-site="a" :to-site="b"
            @socket="selectSocket"
            @pick="selectPort"
            @highlight="lightSite"
          />
          <button
            v-if="blockedAutoBelt"
            type="button"
            :aria-expanded="editingBlockedEndpoints"
            @click="editingBlockedEndpoints = !editingBlockedEndpoints"
          >
            {{ editingBlockedEndpoints ? 'Back to cargo' : 'Change endpoints' }}
          </button>
          <IconSelect
            v-if="blockedAutoBelt && !editingBlockedEndpoints"
            :model-value="draft.auto ? '__auto__' : draft.item"
            :disabled="locked || plan.pending"
            @update:model-value="beltSetting('cargo', $event)"
            label="Cargo"
            :options="cargoOptions"
          />
          <p v-if="blockedAutoBelt" class="outline-error" role="status" data-testid="belt-incompatible">
            {{ blockedAutoBelt }}
          </p>
          <LineMaterials
            v-if="endsChosen && !recheck && (!saved || saved.kind !== 'belt' || routeDirty) && !(blockedAutoBelt && editingBlockedEndpoints)"
            :cost="cost"
            :pending="locked"
            :interactive="canPlanLine && canRouteNow"
            :selected="dispatchItem"
            @preview="previewDispatch"
            v-slot="{ missing }"
          >
            <LineDispatch
              v-if="dispatchItem && missing.length && !saved"
              :cost="cost"
              :missing="missing"
              :selected="dispatchItem"
              :site-name="supplyName"
              :disabled="!canRouteNow"
              @close="dispatchItem = ''"
              @queue="queueRun"
            />
            <button
              v-if="!funded"
              class="supply-help"
              :aria-expanded="showSupply"
              @click="
                dispatchItem = '';
                showSupply = !showSupply;
              "
            >
              <WorldBuildIcon name="supply" />{{ showSupply ? 'Hide steps' : 'How to supply' }}
            </button>
          </LineMaterials>
          <div class="line-actions">
            <button
              v-if="draft.kind === 'belt' || saved || draft.from || draft.to"
              type="button"
              :disabled="locked || plan.pending"
              v-on="beltAction('back', backFromConnection)"
            >
              {{
                saved && draft.kind === 'belt'
                  ? (routeEditing || routeDirty ? 'Cancel' : 'Back')
                  : saved ? (lineDirty ? 'Discard route' : 'Done') : 'Cancel'
              }}
            </button>
            <button
              v-if="stranded"
              type="button"
              class="return-cargo"
              data-testid="return-cargo"
              :disabled="locked || returning || !!stranded.issue"
              v-on="beltAction('returnCargo', returnCargo)"
            >
              {{ returning ? 'Returning…' : 'Return 1 ' + getItemDisplayName(stranded.parcel.item) + ' to ' + (stranded.source ? stationName(stranded.source, colony.data.names) : 'source') }}
            </button>
            <button
              v-if="endsChosen && (!dispatchItem || funded || saved) && canPlanLine"
              data-testid="plan-run"
              v-on="beltAction('queueRun', queueRun)"
              :class="{ primary: ghostEnds || !funded }"
              :disabled="!canRouteNow"
              :title="'Queue a ' + tool.name + ' blueprint'"
            >
              <WorldBuildIcon name="outline" />Plan {{ tool.name.toLowerCase() }}
            </button>
            <button
              v-if="
                endsChosen &&
                (!dispatchItem || funded || saved) &&
                !ghostEnds &&
                (!saved || (saved.kind === 'belt' ? routeDirty : lineDirty))
              "
              :class="{ primary: funded }"
              data-testid="world-connect"
              v-on="beltAction('save', save)"
              :disabled="!canRouteNow || !funded"
            >
              <WorldBuildIcon :name="saved ? 'save' : 'connect'" />{{
                saved ? 'Save changes' : 'Connect'
              }}
            </button>
          </div>
          </div>
        </div>
        <div class="row line-state" v-if="saved && !routeEditing && !routeDirty">
          <span v-if="lineState && lineState.label !== quote.issue" data-testid="route-reading">{{ lineState.label }}</span>
          <InfoTooltip v-if="lineState" label="Connection details" :text="returnFailure || lineState.detail" />
          <button
            @click="updateLine()"
            :disabled="locked"
            :aria-label="saved.paused ? 'Resume' : 'Pause'"
            :title="saved.paused ? 'Resume' : 'Pause'"
          >
            <WorldBuildIcon :name="saved.paused ? 'play' : 'pause'" />
          </button>
          <button
            @click="removing ? updateLine(true) : (removing = true)"
            :disabled="locked || !!stranded"
            :aria-label="removing ? 'Remove without refund' : 'Remove'"
            title="Remove"
          >
            <WorldBuildIcon name="remove" />
            <span v-if="removing">Remove without refund</span>
          </button>
        </div>
      </template>
      <div v-if="needsConcrete" class="row">
        <span>3 Regolith + 1 Water → 4 Concrete</span>
        <small v-if="!buildings.canCraftRecipe('mix_concrete').ok">{{
          buildings.canCraftRecipe('mix_concrete').reason
        }}</small>
      </div>
      <div
        v-if="
          mode === 'structure' &&
          !stackFull &&
          (buildings.earthworksPreview.regolithYield ||
            !materials.canFund(cost) ||
            (!moving && packOnly))
        "
        class="row supply-actions"
      >
        <span v-if="buildings.earthworksPreview.regolithYield"
          >+{{ buildings.earthworksPreview.regolithYield }} Regolith</span
        >
        <span v-if="!moving && packOnly">Pack only</span>
        <button
          v-if="!materials.canFund(cost)"
          :aria-expanded="showSupply"
          @click="showSupply = !showSupply"
        >
          <WorldBuildIcon name="supply" />
          {{ showSupply ? 'Hide steps' : 'How to supply' }}
        </button>
      </div>
      <MaterialSupplySummary
        v-if="mode === 'structure' && !stackFull && (!moving || !materials.canFund(cost))"
        :cost="cost"
        compact
      />
      <WorldSupply
        v-if="showSupply && mode === 'structure' && !stackFull && !materials.canFund(cost)"
        :cost="cost"
        :locked="locked"
        @make="craft"
        @survey="consoleFor('')"
      />
      <div v-if="mode === 'structure' && !drawing" class="construction-actions">
        <div v-if="!stackTarget" class="build-price" data-testid="build-regolith-price" aria-live="polite">
          <span>{{ cost.Regolith ?? 0 }} Regolith required</span>
          <span v-if="buildings.earthworksPreview.regolithYield">+{{ buildings.earthworksPreview.regolithYield }} returned</span>
        </div>
        <div
          v-if="placementHint || endsQuarry"
          id="placement-reason"
          data-testid="placement-reason"
          role="status"
        >
          <WorldBuildIcon name="warning" />
          <span v-if="!placementHint">Moving ends this quarry order and resets digging progress.</span>
          <template v-else-if="footprint?.fillKey && buildings.placementBlock.startsWith('Excavation')">
            <span>{{ fillError || (fillPrice ? 'Fill stays if you cancel.' : 'Excavation') }}</span>
            <button
              data-testid="fill-ground"
              :disabled="locked || filling || materials.count('Regolith') < fillPrice"
              @click="prepareGround"
            >
              <WorldBuildIcon name="terrain" />
              {{ filling ? 'Checking…' : !fillPrice ? 'Check fill' :
                materials.count('Regolith') < fillPrice ? 'Need ' + (fillPrice - materials.count('Regolith')) + ' Regolith' :
                'Fill · ' + fillPrice + ' Regolith' }}
            </button>
          </template>
          <template v-else>{{ placementHint.reason }}</template>
        </div>
        <strong v-if="stackTarget">{{ stackCount }} installed · {{ stackCount * POWERPACK.capacityKwh }} kWh</strong>
        <BuildHeightControl v-if="!stackTarget" :disabled="locked || marketOpen" @editing="elevationEditing" />
        <PlacementTurn
          v-if="!stackTarget"
          :disabled="!buildings.isPlacing || locked || marketOpen"
          @turn="rotatePreview"
          @editing="angleEdit"
        />
        <button
          v-if="
            !moving &&
            !stackTarget &&
            !fitting &&
            canPlaceOnFoot(blueprint) &&
            (materials.canFund(cost) || buildings.placingFromInventoryStackId)
          "
          :disabled="
            locked ||
            (!buildings.placingFromInventoryStackId && !materials.canFund(design.resourceCost))
          "
          @click="shoulder"
          aria-label="On foot"
          data-testid="place-on-foot"
          title="Continue from your suit"
        >
          <WorldBuildIcon name="helmet" /><span>On foot</span>
        </button>
        <button
          v-if="plannable"
          data-testid="world-plan"
          :class="{ primary: !materials.canFund(cost) }"
          aria-label="Place blueprint"
          title="Mark site, queue missing batches and dispatch available Terr-D rovers"
          :disabled="locked || !buildings.canPlan || !!sizing"
          @click="stakeSite"
        >
          <WorldBuildIcon name="outline" />Plan
        </button>
        <button v-if="stackFull && stackTarget" class="stacking" :disabled="locked" @click="inspect(stackTarget.id)">
          <WorldBuildIcon name="console" />Inspect
        </button>
        <button v-else-if="outsideReach" :disabled="locked" @click="approach">
          <WorldBuildIcon name="helmet" />Approach
        </button>
        <BuildAction
          v-else-if="!drawing"
          data-testid="world-place"
          binding="place"
          :class="{ stacking: stackTarget }"
          :aria-describedby="placementHint || endsQuarry ? 'placement-reason' : undefined"
          :disabled="locked || !readyToBuild"
          @click="activePlacement()?.confirmPlacementAttempt()"
        >
          <WorldBuildIcon name="build" />
          {{ moving ? 'Place here' : fitting ? 'Install fitting' : stackTarget ? 'Stack +' + POWERPACK.capacityKwh + ' kWh' : 'Build' }}
        </BuildAction>
      </div>
      <button
        v-if="mode === 'inspect' && !receipt && !floorOpen && station?.floorPlan"
        @click="openPlan"
        :disabled="locked"
      >
        Edit floor plan
      </button>
    </footer>
    <FloorDesigner
      :remodel-id="remodeling ? station?.id : undefined"
      v-if="planning"
      :initial="remodeling ? station?.floorPlan : buildings.worldBuild?.floorPlan"
      :placed="remodeling"
      :busy="locked"
      :error="planError"
      @cancel="planning = false"
      @classic="usePlan()"
      @apply="usePlan"
    />
    <WorldFlow
      v-if="mode === 'inspect' && !floorOpen && !tracking"
      ref="flowLayer"
      :hovered="!haulOrder && cameraMode === 'pick' ? litSite : undefined"
      @light="lightSite"
      :revision="revision"
      :sites="visibleSites"
      :selected="selected"
      :project="project"
      @frame="frame"
      @visibility="flowOpen = $event"
      @manage="manageFromFlow"
      @edit="edit"
    />
  </section>
</template>
<style scoped>
@media (prefers-reduced-motion: no-preference) {
  .supply-trail {
    animation: supply-drive 0.8s linear infinite;
  }
}
@keyframes supply-drive {
  to {
    stroke-dashoffset: -26;
  }
}
.junction-tools {
  display: grid;
  gap: 8px;
  background: #102e3b;
  border-left: 3px solid var(--accent);
  padding: 12px;
  color: #d9f5fa;
}
.junction-tools small {
  color: #b4ced7;
  line-height: 1.4;
}
.junction-tools .row > span,
.junction-tools .row > b {
  flex-basis: 100%;
  overflow-wrap: anywhere;
}

.world {
  position: fixed;
  inset: 0;
  overflow: hidden;
  z-index: 145;
  isolation: isolate;
  pointer-events: auto;
  color: #d5e7ef;
  text-transform: none;
  letter-spacing: normal;
  font:
    14px/1.35 system-ui,
    sans-serif;
  --accent: #79e4fb;
  --panel-width: clamp(334px, 38vw, 396px);
  --panel-inset: max(10px, env(safe-area-inset-right));
  --panel-top: max(84px, calc(env(safe-area-inset-top) + 72px));
}
.surface {
  position: absolute;
  isolation: isolate;
  inset: 0;
  touch-action: none;
  user-select: none;
  cursor: crosshair;
}
:global(.world:has(.world-flow) .surface .haul-trail) {
  display: none;
}
.haul-trail {
  position: absolute;
  overflow: hidden;
  height: 100%;
  pointer-events: none;
  stroke-width: 3.5;
  stroke-linecap: round;
  fill: none;
  stroke-linejoin: round;
  filter: drop-shadow(0 1px 2px #000c);
}
.dispatch-note {
  padding: 5px 16px;
  color: var(--accent);
  font-size: 12px;
  background: #123546;
}
.haul-editor {
  display: grid;
  gap: 8px;
  padding: 12px 16px;
}
.haul-row {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
}
.haul-row img {
  width: 30px;
  height: 30px;
  justify-self: center;
}
.haul-note,
.haul-breakdown {
  color: #b7cfda;
  font-size: 13px;
}
.haul-breakdown {
  display: flex;
  justify-content: space-between;
}
.haul-breakdown:empty {
  display: none;
}
.haul-note strong {
  color: #ffcf91;
  font-weight: 500;
}
.world .pin.vehicle {
  transform: translate(-50%, calc(-100% - 15px));
  z-index: 1;
  min-width: 44px;
  justify-content: center;
}
.world .pin.vehicle.hauling {
  transform: translate(-50%, calc(-100% - 48px));
  overflow: visible;
}
.world .pin.vehicle.hauling::after {
  content: '';
  position: absolute;
  top: 100%;
  left: 50%;
  height: 40px;
  width: 2px;
  background: linear-gradient(var(--accent), #79e4fb66);
  pointer-events: none;
}
@media (max-width: 580px) {
  .world .pin.vehicle.hauling {
    transform: translate(-50%, calc(-100% - 32px));
  }
  .world .pin.vehicle.hauling::after {
    height: 29px;
  }
  .world .pin.vehicle.hauling span {
    display: none;
  }
}
.world .pin.compact {
  border-radius: 50%;
  width: 44px;
  padding: 0;
  justify-content: center;
  font-size: 15px;
}
.world .pin.compact span {
  display: none;
}
.world .pickup {
  --accent: #ffbe75;
}
.world .pin.pickup,
.world .pin.delivery,
.world .haul-row button[aria-pressed='true'] {
  color: #071824;
  background: var(--accent);
  border-color: var(--accent);
  font-weight: 700;
}
.world .pin.pickup,
.world .pin.delivery {
  z-index: 1;
}
.glass {
  position: absolute;
  background: #081723eb;
  border: 1px solid #68849b9c;
  box-shadow: 0 6px 28px #0004;
  border-radius: 12px;
  padding: 9px;
  backdrop-filter: blur(10px);
}
.world-toolbar {
  display: contents;
}
header,
footer {
  left: 50%;
  transform: translateX(-50%);
  width: max-content;
  max-width: calc(100% - 28px);
  box-sizing: border-box;
}
header {
  top: max(env(safe-area-inset-top), 12px);
  display: flex;
  align-items: center;
  gap: 18px;
  justify-content: space-between;
}
footer {
  bottom: max(env(safe-area-inset-bottom), 16px);
  max-height: 38dvh;
  overflow-y: auto;
  max-width: min(880px, calc(100% - 20px));
  padding: 12px 16px;
}
.world :deep(.row) {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  flex-wrap: wrap;
}
footer :deep(.row + .row),
.world :deep(.station) {
  margin-top: 7px;
}
.world :deep(button),
.world :deep(select),
.world :deep(input) {
  font: inherit;
  color: #e0f0fa;
  border-radius: 7px;
  border: 1px solid #426078;
  background: #132b3d;
  padding: 7px 10px;
  cursor: pointer;
  min-height: 44px;
  box-sizing: border-box;
  max-width: 100%;
  min-width: 0;
  overflow-wrap: anywhere;
}
.world :deep(input[type='number']) {
  width: 65px;
}
.world :deep(label) {
  min-height: 44px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
}
.world :deep(select) {
  min-width: 0;
  text-overflow: ellipsis;
}
.world :deep(input[type='checkbox']) {
  min-height: 0;
  vertical-align: middle;
}
.world :deep(button:has(> .build-icon)) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  --build-icon-color: var(--accent);
}
.world :deep(button:has(> .build-icon):focus-visible) {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.world :deep(button:disabled) {
  cursor: default;
  opacity: 0.48;
}
.world :deep(button:hover),
.world :deep(button[aria-pressed='true']),
.world .pin {
  border-color: var(--accent);
  color: var(--accent);
}
.world button.primary,
.world .pin.chosen {
  background: var(--accent);
  color: #071824;
  font-weight: 700;
  --build-icon-color: currentColor;
}
.world .pin {
  display: inline-flex;
  align-items: center;
  max-width: min(240px, calc(100vw - 24px));
  overflow: hidden;
  position: absolute;
  transform: translate(-50%, -50%);
  white-space: nowrap;
  font-size: 12px;
  box-shadow: 0 2px 9px #0005;
  min-height: 44px;
  background: #091c29e8;
  touch-action: none;
}
.world .pin span {
  display: block;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.world .pin b {
  flex-shrink: 0;
}
.pin :deep(.build-icon) {
  width: 14px;
  height: 14px;
}
@media (pointer: coarse), (max-width: 820px) {
  .world .pin.branching {
    width: 44px;
    padding: 0;
    justify-content: center;
    border-radius: 50%;
  }
  .world .pin.branching span {
    display: none;
  }
}
.world .pin.handle {
  border-radius: 50%;
  width: 44px;
  padding: 0;
}
.world .pin.corner {
  min-height: 44px;
  width: 44px;
  font-weight: 700;
}
.world .pin.run {
  font-size: 11px;
  padding: 5px;
  min-height: 44px;
}
.world .pin.road-pin {
  width: 32px;
  min-height: 32px;
  justify-content: center;
  font-size: 17px;
  border-color: #81d9ee;
  font-variant-numeric: tabular-nums;
}
.world .pin.road-pin.active {
  background: #ffce83;
  color: #162430;
  border-color: #fff1c5;
  font-weight: 700;
}
.world .pin.road-pin.chosen {
  background: #71def4;
  color: #071b24;
  font-weight: 700;
}
.world .pin.room {
  font-size: 14px;
  min-height: 44px;
}
.world :deep(strong) {
  color: var(--accent);
}
.short {
  color: #ff967e;
}
@media (max-width: 820px), (max-height: 560px) {
  .world {
    font-size: 12px;
  }
  header {
    gap: 6px;
    top: 6px;
    padding: 5px;
  }
  .world :deep(.row) {
    gap: 4px;
  }
  .world :deep(button),
  .world :deep(select) {
    min-height: 44px;
    padding: 6px;
  }
  footer {
    bottom: 6px;
    padding: 8px;
  }
  .world .pin {
    font-size: 11px;
    min-height: 44px;
  }
}
@media (max-width: 580px) and (orientation: portrait) {
  .world-toolbar {
    position: absolute;
    inset: max(6px, env(safe-area-inset-top)) 6px auto;
    display: grid;
    justify-items: center;
    gap: 6px;
    pointer-events: none;
  }
  .world-toolbar > .glass {
    position: static;
    transform: none;
    pointer-events: auto;
  }
  header {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    max-width: 100%;
    width: 100%;
  }
  header .row:first-child {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
  header .row:last-child {
    flex-direction: column;
  }
  header .row :deep(button:has(> .build-icon)) {
    width: 100%;
    padding: 3px;
    flex-direction: column;
    gap: 2px;
  }
  header .row button :deep(.build-icon) {
    width: 17px;
    height: 17px;
  }
  .world .pin:not(.room):not(.handle):not(.chosen):not(.lit):not(.linked) span,
  .desktop {
    display: none;
  }
  .world .pin:not(.room) {
    max-width: 100px;
  }
  .world .pin span {
    text-overflow: ellipsis;
    overflow: hidden;
  }
  .world .surface .pin[data-pin]:is(.lit, .linked, .chosen) {
    width: max-content;
    max-width: 156px;
    min-height: 44px;
  }
  .world .surface .pin[data-pin]:is(.lit, .linked, .chosen) span {
    white-space: normal;
    overflow-wrap: anywhere;
    line-height: 1.2;
  }
  .world .pin.room {
    min-height: 44px;
  }
}
@media (max-height: 460px) {
  .world :deep(button) {
    min-height: 44px;
  }
  footer {
    max-height: 40dvh;
  }
}
.dock-bar {
  display: none;
}
.world > footer.command-panel {
  left: auto;
  right: max(14px, env(safe-area-inset-right));
  top: 90px;
  bottom: max(14px, env(safe-area-inset-bottom));
  transform: none;
  width: 396px;
  max-width: calc(100% - 28px);
  max-height: calc(100dvh - 104px);
  padding: 0;
  background: #0c202c;
  scrollbar-width: thin;
  scrollbar-color: #456779 #0c202c;
  overscroll-behavior: contain;
  scroll-padding-block: 76px;
}
.command-panel .outline-error {
  color: #ffbc91;
  flex-basis: 100%;
}
.command-panel > .prompt strong {
  white-space: nowrap;
}
.command-panel > .prompt {
  margin: 0;
  padding: 12px 16px;
  justify-content: space-between;
  border-bottom: 1px solid #345361;
}
.command-panel > .row:not(.prompt),
.command-panel > :deep(.material-summary),
.command-panel > :deep(.world-supply) {
  margin: 12px 16px;
}
.command-panel > :deep(.station) {
  margin-top: 0;
}
#placement-reason button {
  margin-left: auto;
  flex-shrink: 0;
  min-height: 44px;
}
#placement-reason {
  display: flex;
  flex: 1 0 100%;
  align-items: center;
  gap: 7px;
  overflow-wrap: anywhere;
  color: #ffce94;
  font: 600 12px/1.35 system-ui;
}
.command-panel > .construction-actions {
  flex-wrap: wrap;
  position: sticky;
  bottom: 0;
  z-index: 3;
  background: #0b1d29;
  border-top: 1px solid #345361;
  padding: 12px 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.world .pin[data-planned-run] {
  border-style: dashed;
  color: #beefff;
}
.world .pin[data-worksite] {
  border-color: #5ce7fe;
  color: #adf6ff;
}
.command-panel .construction-actions > button.stacking,
.command-panel .construction-actions > button[data-testid='world-plan'] {
  min-width: 44px;
  flex: 0 0 auto;
}
.command-panel .construction-actions > button[data-testid='world-place']:disabled {
  background: #102432;
  color: #7995a0;
  border-color: #2d495b;
}
.command-panel > .construction-actions > button {
  flex: 1;
}
.world .command-panel :deep(button),
.world .command-panel :deep(select),
.world .command-panel :deep(input:not([type='checkbox'])),
.world .command-panel :deep(summary) {
  min-height: 44px;
  box-sizing: border-box;
}
.command-panel :deep(button:focus-visible),
.command-panel :deep(select:focus-visible),
.command-panel :deep(input:focus-visible),
.command-panel :deep(summary:focus-visible) {
  outline: 2px solid #79e4fb;
  outline-offset: 2px;
}
.connection-back {
  width: 44px;
  min-width: 44px;
  height: 44px;
  padding: 0;
  display: grid;
  place-items: center;
  flex: none;
}
.connection-back :deep(svg) {
  width: 16px;
  height: 16px;
}
.command-panel :deep(button.primary) {
  background: #79e4fb;
  color: #071824;
  --build-icon-color: currentColor;
  font-weight: 600;
}
.command-panel :deep(button[aria-label='Pause production']),
.command-panel :deep(button[aria-label='Resume production']) {
  min-width: 44px;
}
@media (orientation: portrait) and (pointer: coarse),
  (orientation: portrait) and (max-width: 820px) {
  .world > footer.command-panel {
    top: auto;
    left: 50%;
    right: auto;
    bottom: max(6px, env(safe-area-inset-bottom));
    transform: translateX(-50%);
    width: min(760px, calc(100% - 16px));
    max-width: calc(100% - 16px);
    max-height: 52dvh;
    padding: 0;
  }
  .command-panel :deep(select),
  .command-panel :deep(input[type='number']) {
    font-size: 16px;
  }
}
@media (max-width: 580px) and (orientation: portrait) {
  .world > footer.command-panel {
    max-height: 51dvh;
  }
}
@media (orientation: portrait) and (max-height: 460px) {
  .world > footer.command-panel {
    max-height: 48dvh;
  }
  .world-toolbar > header {
    max-width: calc(100% - 10px);
  }
}
@media (orientation: portrait) and (pointer: coarse),
  (orientation: portrait) and (max-width: 820px) {
  .dispatch-note {
    padding: 2px 12px;
  }
  .dock-bar {
    position: sticky;
    top: 0;
    z-index: 5;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 12px;
    background: #0a1b27;
    border-bottom: 1px solid #345361;
    color: #abc6d0;
    font-size: 12px;
  }
  .world > footer.command-panel.expanded {
    max-height: calc(100dvh - 16px);
    z-index: 10;
  }
  .world:has(.command-panel.expanded) > .world-toolbar {
    visibility: hidden;
  }
}
@media (min-width: 700px) and (max-height: 540px) {
  .freight .command-panel > .prompt {
    display: none;
  }
  .freight header {
    max-width: calc(100% - 12px);
    top: 6px;
    gap: 7px;
    padding: 5px;
  }
  .freight header .row {
    gap: 3px;
    flex-wrap: nowrap;
  }
  .freight header .row button {
    font-size: 12px;
    gap: 2px;
    padding-inline: 4px;
  }
  .freight header .row button :deep(.build-icon) {
    width: 15px;
  }
  .freight :deep(.roads) {
    padding: 6px 8px 0;
    font-size: 12px;
    gap: 5px;
  }
  .freight :deep(.tabs button) {
    gap: 4px;
    padding-inline: 3px;
  }
}
@media (min-width: 700px) and (max-width: 750px) and (max-height: 540px) {
  .freight header .row button {
    flex-direction: column;
  }
}

.world .next-step {
  flex: 1 1 155px;
  font-size: 13px;
  line-height: 1.35;
  color: #c2f3f7;
  text-align: left;
}
.direction {
  position: absolute;
  pointer-events: none;
  width: 32px;
  height: 24px;
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.line-editor .route-hint,
.line-editor .outline-error {
  margin: 0;
  font-size: 13px;
}
.line-editor {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
  margin: 10px 12px;
}
.line-editor :deep(.select-label) {
  font-size: 12px;
}
.line-editor :deep(.select-trigger) {
  padding: 4px 8px;
  min-height: 44px;
}
.line-editor :deep(.resource-item-icon) {
  width: 30px;
  height: 30px;
}
.line-editor :deep(.select-copy small) {
  display: none;
}
.line-tools,
.line-tools span,
.line-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}
.line-tools span {
  margin-right: auto;
  color: #b9d5df;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.line-tools .exceeds {
  color: #ffc090;
}
.line-tools button {
  width: 44px;
}
.world > footer.command-panel:has(.line-checkout) {
  scroll-padding-bottom: 190px;
}
.line-checkout {
  position: sticky;
  bottom: 0;
  z-index: 4;
  display: grid;
  gap: 6px;
  margin: 0 -12px -10px;
  padding: 8px 12px max(10px, env(safe-area-inset-bottom));
  background: #0c202c;
  border-top: 1px solid #345361;
}
.line-actions {
  flex-wrap: wrap;
}
.line-actions button {
  touch-action: manipulation;
  flex: 1 1 auto;
}
.world .line-actions:has(.return-cargo) > button:first-child {
  flex: 0 0 80px;
}
.world .line-actions button.return-cargo {
  font-size: 14px;
  white-space: normal;
  overflow-wrap: anywhere;
}
.line-actions button:only-child {
  flex: 0 0 auto;
  min-width: 88px;
}
.line-editor button.supply-help {
  font-size: 12px;
  padding: 0 6px;
}
.belt-marker {
  position: absolute;
  pointer-events: none;
  transform: translate(-50%, -50%);
  background: #102331;
  color: #a5ea92;
  border: 2px solid currentColor;
  padding: 4px 7px;
  border-radius: 12px;
}
.world.conveying .surface .pin[data-pin] > * {
  pointer-events: none;
}
.world.conveying .surface .pin[data-pin] {
  min-height: 44px;
  min-width: 44px;
}
@media(max-width: 580px) {
  .world.conveying .surface .pin[data-pin] {
    max-width: 44px;
    width: 44px;
    justify-content: center;
  }
  .world.conveying .surface .pin[data-pin] span {
    display: none;
  }
}
.world.conveying .command-panel :is([data-testid='line-length'],.line-editor .outline-error) {
  font-size: 14px;
}
.world.conveying .pin.handle {
  justify-content: center;
  font-size: 14px;
  font-weight: 700;
}
.world .pin.handle.chosen {
  background: #a5ea92;
  border-color: white;
  color: #102331;
  z-index: 4;
}
.conveyor-fitting {
  display: grid;
  gap: 8px;
  padding: 12px;
}
.line-state button {
  min-width: 44px;
}
.line-editor .belt-tools {
  display: grid;
  align-items: center;
  grid-template-columns: minmax(0,1fr) auto 44px;
  gap: 4px;
}
.belt-tools :deep(.select-label) {
  display: none;
}
.belt-tools :deep(.select-trigger) {
  gap: 5px;
}
.belt-tools button.settings-toggle {
  width: auto;
  padding-inline: 6px;
  font-size: 14px;
}
.belt-tools button[aria-expanded='true'] {
  border-color: var(--accent);
  color: var(--accent);
}
.belt-tuning {
  padding-bottom: 8px;
  border-bottom: 1px solid #345361;
}
.belt-tuning :deep(.quantity-control) {
  margin-bottom: 8px;
}
.belt-tuning :deep(.quantity-control.compact) {
  width: 157px;
}
.designs .habitat-draft {
  width: 100%;
}
.habitat-draft summary {
  cursor: pointer;
  line-height: 44px;
}
.kit {
  color: #a4f5cb;
}
.flight-strip {
  position: absolute;
  left: max(14px, env(safe-area-inset-left));
  bottom: max(16px, env(safe-area-inset-bottom));
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 9px 14px;
  border: 1px solid #a3d3ea55;
  border-radius: 9px;
  background: #081723e3;
  color: #d5e4ed;
  font-size: 12px;
  pointer-events: none;
}
.drone {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: #8ceaff;
}
.drone b {
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.flight-strip kbd {
  color: #f3faff;
  font: 600 11px system-ui;
  letter-spacing: 0.06em;
}
.touch-help {
  display: none;
}
@media (max-width: 1060px) {
  .world header {
    gap: 6px;
  }
  .world header :deep(button) {
    font-size: 12px;
    padding-inline: 6px;
  }
  .mouse-help {
    display: none;
  }
}
@media (pointer: coarse), (max-width: 820px) {
  .mouse-help {
    display: none;
  }
  .flight-strip {
    /* Leave the top left available for Flow and its issue counter. */
    left: min(195px, 32vw);
    bottom: auto;
    top: 94px;
  }
}
@media (pointer: coarse) {
  .touch-help {
    display: inline;
  }
}
@media (max-width: 580px) and (orientation: portrait) {
  .flight-strip {
    position: static;
    margin-left: 106px;
    gap: 8px;
    padding: 4px 8px;
    font-size: 11px;
  }
  .flight-strip .build-icon {
    width: 15px;
    height: 15px;
  }
}
@media (max-height: 540px), (max-width: 320px) {
  .flight-strip {
    display: none;
  }
}
.world .next-step {
  flex: 1 1 155px;
  font-size: 13px;
  line-height: 1.35;
  color: #c2f3f7;
  text-align: left;
}
.surface:focus {
  outline: none;
}
.world.crafting > :not(.surface) {
  visibility: hidden;
}
.world.crafting {
  pointer-events: none;
}
.world.crafting .surface {
  pointer-events: none;
}
@media (orientation: portrait) and (pointer: coarse),
  (orientation: portrait) and (max-width: 820px) {
  .world.freight > footer.command-panel:not(.expanded) {
    max-height: 38dvh;
  }
}
@media (min-width: 700px) and (max-height: 540px) {
  .world.freight > footer.command-panel:not(.expanded) {
    max-height: none;
  }
}
/* Keep the selected rig visible at screen centre on wide touch displays. */
@media (pointer: coarse) and (min-width: 1120px) and (min-height: 660px) {
  .world:has(.quarry) .navigation {
    top: 94px;
    right: 14px;
    width: 396px;
  }
  .world > footer.command-panel:has(.quarry):not(.expanded):not(.minimized) {
    inset: 156px 14px 14px auto;
    transform: none;
    width: 396px;
    max-height: calc(100dvh - 170px);
  }
}
.site-boundary,
.footprint {
  position: absolute;
  inset: 0;
  height: 100%;
  pointer-events: none;
  color: #ffbd83;
  font: 600 12px system-ui;
  filter: drop-shadow(0 1px 2px #06111ea3);
}
.footprint.valid {
  color: #76ffdc;
}
@media (orientation: portrait) and (pointer: coarse),
  (orientation: portrait) and (max-width: 820px) {
  .world.constructing > footer.command-panel:not(.expanded) {
    max-height: 36dvh;
  }
  .world .dock-bar {
    padding: 2px 7px;
  }
  .world .dock-bar button {
    background: transparent;
    border: none;
    padding: 3px 6px;
  }
  .dock-bar > button:first-of-type[aria-expanded='true'] .build-icon {
    transform: rotate(-90deg);
  }
  .world.constructing .command-panel > .prompt {
    padding: 2px 12px;
    flex-wrap: nowrap;
  }
  .world.constructing .command-panel > .prompt strong {
    display: none;
  }
  .world.constructing .command-panel > .row.designs {
    margin: 6px 12px;
  }
  .world.constructing .command-panel > .construction-actions {
    padding: 6px 12px;
  }
  .world > footer.command-panel.minimized {
    max-height: 50px;
    overflow: hidden;
  }
  .world .command-panel.minimized > :not(.dock-bar) {
    visibility: hidden;
  }
}
@media (pointer: coarse), (max-width: 820px) {
  .world.balancing .command-panel:not(.expanded) :deep(.station-controls) {
    position: static;
  }
  .world.balancing .command-panel:not(.expanded) :deep(.station-body) {
    padding: 5px 10px;
  }
  .world.balancing .command-panel:not(.expanded) :deep(.station-heading) {
    padding: 2px 12px;
  }
  .world.balancing .command-panel:not(.expanded) :deep(.station-heading small) {
    display: none;
  }
}
/* A sticky action row can hide most of the live chart on a short phone. */
@media (max-height: 460px) {
  .world .command-panel :deep(.station-controls) {
    position: static;
  }
}
/* The camera dock stays clear of both the build surface and the scrolling inspector. */
.world > .navigation {
  display: flex;
  align-items: center;
  gap: 1px;
  left: max(14px, env(safe-area-inset-left));
  bottom: max(14px, env(safe-area-inset-bottom));
  padding: 3px;
  border-radius: 12px;
}
.world .navigation :deep(button) {
  display: grid;
  place-items: center;
  min-width: 44px;
  width: 44px;
  min-height: 44px;
  height: 44px;
  padding: 0;
  background: transparent;
  border: 4px solid transparent;
  background-clip: padding-box;
  border-radius: 11px;
}
.world .navigation :deep(button:hover),
.world .navigation :deep(button[aria-expanded='true']),
.world .navigation :deep(button[aria-pressed='true']) {
  background-color: #215267;
  color: #98f4ff;
}
.world .navigation :deep(button[aria-pressed='true']) {
  box-shadow: inset 0 -3px #8cebd1;
}
.skip-sites {
  position: absolute;
  top: 8px;
  left: 8px;
  z-index: 20;
}
.skip-sites:not(:focus-visible) {
  clip-path: inset(50%);
  pointer-events: none;
}
.world .navigation :deep(.build-icon) {
  width: 17px;
  height: 17px;
}
.drone {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  color: #9ae8f6;
  font-size: 12px;
  border-right: 1px solid #487081;
  font-variant-numeric: tabular-nums;
}
@media (orientation: portrait) and (pointer: coarse),
  (orientation: portrait) and (max-width: 820px) {
  .world:has(.command-panel.expanded) > .navigation {
    visibility: hidden;
  }
  .world > .navigation {
    bottom: max(4px, env(safe-area-inset-bottom));
    left: 50%;
    transform: translateX(-50%);
  }
  .world > footer.command-panel:not(.expanded) {
    bottom: calc(60px + env(safe-area-inset-bottom));
    max-height: calc(51dvh - 54px);
  }
  .world > footer.command-panel:not(.expanded):has(.line-checkout) {
    max-height: calc(52dvh - 54px);
  }
  .world > .command-panel:has(.belt-tools, .belt-tuning, .bend-height) > .prompt {
    padding: 2px 12px;
  }
  .world.conveying .line-editor:has(.outline-error) {
    margin-top: 2px;
  }
  /* Reserve room for two-line cargo choices above the sticky invoice. */
  .world.conveying .line-editor .line-checkout {
    gap: 2px;
    padding-block: 2px max(4px, env(safe-area-inset-bottom));
  }
  .world.conveying .line-editor:has(.outline-error) :deep(.requirements > div) {
    padding-block: 2px;
  }
  .world .line-editor {
    margin-top: 6px;
    gap: 2px;
  }
  .world.constructing > footer.command-panel:not(.expanded) {
    max-height: clamp(130px, calc(36dvh - 54px), 36dvh);
  }
  /* Leave room for the larger recipe buttons without covering the camera dock. */
  .world > footer.command-panel:not(.expanded, .minimized):has(.delivery-preview) {
    max-height: min(54dvh, max(280px, calc(51dvh - 54px)));
  }
  .world > footer.command-panel.minimized:not(.expanded) {
    max-height: 50px;
  }
}
@media (max-width: 380px) {
  .drone {
    display: none;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .world.marketplace .market-frame {
    animation: reveal-market 160ms ease-out;
  }
}
@keyframes reveal-market {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
.market-frame {
  position: absolute;
  right: max(14px, env(safe-area-inset-right));
  bottom: 14px;
  top: 94px;
  width: clamp(440px, 44vw, 680px);
  border: 1px solid #4b6e81;
  border-radius: 14px;
  box-shadow: 0 16px 45px #0005;
  overflow: hidden;
}
.world.marketplace .command-panel {
  visibility: hidden;
  pointer-events: none;
}
@media (min-width: 581px) and (max-width: 1070px), (min-width: 581px) and (max-height: 600px) {
  .world .world-toolbar > header {
    top: 6px;
    width: min(900px, calc(100% - 12px));
    max-width: none;
    display: grid;
    grid-template-columns: repeat(10, minmax(0, 1fr));
    gap: 3px;
    padding: 5px;
  }
  .world .world-toolbar > header .row {
    display: contents;
  }
  .world .world-toolbar > header .row button {
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    width: 100%;
    font-size: clamp(10px, 1.52vw, 12px);
    padding: 2px 0;
  }
  .world .world-toolbar > header .row button .build-icon {
    width: 17px;
    height: 17px;
  }
}
.world.marketplace .surface {
  cursor: grab;
}
.world.marketplace .surface:active {
  cursor: grabbing;
}
.world.marketplace .navigation {
  top: auto;
  right: auto;
  height: fit-content;
  max-width: calc(100% - 490px);
}
.world.marketplace .flight-strip .mouse-help {
  display: none;
}
.world.constructing .command-panel > .prompt strong {
  display: none;
}
.world .selected-design {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
}
.world .selected-design b {
  text-align: left;
  font-size: 14px;
  line-height: 1.15;
}
.world .selected-design .market-back {
  white-space: nowrap;
  flex-shrink: 0;
  padding-inline: 7px;
  border: 0;
  background: #18384c;
  color: #9ee8ff;
  font-size: 13px;
}
.world .selected-design .market-back:hover {
  background: #26566c;
  color: #fff;
}
.chosen-model {
  display: block;
  flex: 0 0 82px;
  height: 62px;
  background: radial-gradient(ellipse at center, #244656, #142d3d);
  border-radius: 8px;
}
@media (max-width: 1100px) {
  .world.marketplace .market-frame {
    width: 405px;
  }
  .world.marketplace .navigation {
    max-width: calc(100% - 450px);
  }
}
@media (max-width: 820px), (pointer: coarse) {
  .world.marketplace .market-frame {
    width: min(calc(100% - 16px), 640px);
    right: 8px;
    top: 130px;
    bottom: 8px;
  }
  .world.marketplace .navigation,
  .world.marketplace .flight-strip {
    display: none;
  }
  .world .selected-design .market-back {
    white-space: nowrap;
    flex-shrink: 0;
    font-size: 12px;
  }
  .world .chosen-model {
    height: 50px;
    flex-basis: 64px;
  }
  .world .selected-design b {
    font-size: 13px;
  }
}
@media (max-height: 600px) and (min-width: 650px) {
  .world.marketplace .market-frame {
    top: 82px;
    width: calc(100% - 16px);
    right: 8px;
    bottom: 8px;
  }
  .world.marketplace .navigation,
  .world.marketplace .flight-strip {
    display: none;
  }
}
@media (max-width: 445px) {
  .world .navigation:has(.fit-view) .drone { display: none; }
}
@media (orientation: portrait) and (max-width: 379px) {
  .world > .navigation {
    gap: 0;
    padding: 1px;
    max-width: calc(100vw - 8px);
    overflow-x: auto;
  }
}
</style>

<style scoped>
.surface.targeting {
  cursor: pointer;
}
.surface .leaders g,
.world .surface .pin[data-pin],
.world .surface .pin[data-route] {
  transition: opacity 140ms ease;
}
@media (prefers-reduced-motion: reduce) {
  .surface .leaders g,
  .world .surface .pin[data-pin],
  .world .surface .pin[data-route] {
    transition: none;
  }
}
.surface .leaders g.muted,
.world .surface .pin.muted {
  opacity: 0;
  pointer-events: none;
}
.world .surface .pin.muted {
  clip-path: inset(50%);
  transition: none;
}
.leaders g.linked,
.leaders g.lit {
  stroke: #72ffda;
  stroke-width: 2;
}
.leaders g.linked {
  stroke-dasharray: 4 3;
}
.world .surface .pin.linked:not(.chosen) {
  background: #143e4b;
  border-color: #72ffda;
  color: #b5fff2;
}
.world .surface .pin.lit {
  z-index: 3;
  outline: 2px solid #72ffda;
  background: #135469;
  color: #e0ffff;
}
.haul-cargo {
  grid-column: 1 / -1;
}
</style>

<style scoped>
/* Short landscape phones need the full ground height for a visible fitting. */
@media (min-width: 700px) and (max-height: 540px) {
  .world .world-toolbar header {
    top: 6px;
    gap: 8px;
    padding: 4px;
  }
  .world .world-toolbar header .row {
    flex-wrap: nowrap;
    gap: 3px;
  }
  .world .world-toolbar header .row button {
    font-size: 0;
    padding: 0;
    gap: 0;
    width: 46px;
  }
  .world .world-toolbar header .row button .build-icon {
    width: 18px;
    height: 18px;
  }
  .world.balancing .command-panel:not(.expanded) :deep(.station-body) {
    padding: 4px 6px;
  }
}
.leaders {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  stroke: #c4f5ff;
  fill: #60e6f3;
  filter: drop-shadow(0 1px 1px #001523);
}
.leaders circle {
  stroke: #0a2b37;
}
.world .pin[data-pin]:not(.hauling),
.world .pin[data-route] {
  transform: translate(-50%, -50%);
  min-height: 30px;
  padding: 3px 6px;
  gap: 4px;
  border-radius: 6px;
}
.world .pin[data-pin]:hover,
.world .pin[data-route]:hover {
  box-shadow: 0 0 0 2px #78f4df;
  z-index: 3;
}
@media (pointer: coarse) {
  .world .pin[data-pin]:not(.hauling),
  .world .pin[data-route] {
    min-height: 44px;
    min-width: 44px;
  }
}

/* Match the camera split across every landscape tool, irrespective of input device. */
@media (orientation: landscape) {
  .world {
    --panel-width: min(48vw, clamp(280px, 38vw, 396px));
    --panel-inset: max(8px, env(safe-area-inset-right));
  }
  .world.marketplace {
    --panel-width: min(48vw, 510px);
  }
  .world > footer.command-panel,
  .world.marketplace > .market-frame {
    inset: var(--panel-top) var(--panel-inset) max(8px, env(safe-area-inset-bottom)) auto;
    width: var(--panel-width);
    box-sizing: border-box;
    transform: none;
    max-height: none;
  }
  .world > footer.command-panel {
    overflow-y: auto;
    scroll-padding-block: 8px 74px;
  }
  .world .command-panel :deep(input[type='number']) {
    font-size: 16px;
  }
  .world > .navigation {
    left: max(6px, env(safe-area-inset-left));
    transform: none;
    top: auto;
    right: auto;
    bottom: max(6px, env(safe-area-inset-bottom));
    max-width: calc(100% - var(--panel-width) - var(--panel-inset) - 18px);
    box-sizing: border-box;
    overflow-x: auto;
  }
  .world.constructing .command-panel > .construction-actions {
    padding: 8px;
    gap: 5px;
  }
  .world.constructing .command-panel > .construction-actions button {
    padding-inline: 5px;
    font-size: 13px;
  }
  .world.constructing .command-panel .selected-design {
    flex-wrap: wrap;
  }
  .world.constructing .command-panel .selected-design b {
    flex: 1;
    min-width: 94px;
  }
  .world.constructing .command-panel .market-back {
    font-size: 12px;
  }
  .world.constructing .command-panel .chosen-model {
    flex-basis: 52px;
  }
}
@media (orientation: landscape) and (max-width: 760px) {
  .world > .navigation .drone {
    display: none;
  }
}
@media (orientation: landscape) and (max-height: 600px) {
  .world {
    --panel-top: max(68px, calc(env(safe-area-inset-top) + 60px));
  }
  .world .command-panel > .row:not(.prompt) {
    margin: 8px;
  }
}
@media (orientation: landscape) and (max-width: 580px) {
  .world .world-toolbar > header {
    width: calc(100% - 8px);
    max-width: none;
    overflow-x: auto;
    top: max(4px, env(safe-area-inset-top));
    padding: 4px;
    gap: 3px;
  }
  .world .world-toolbar > header .row {
    flex-wrap: nowrap;
    gap: 3px;
  }
  .world .world-toolbar > header .row button {
    font-size: 0;
    flex: 0 0 44px;
    gap: 0;
    padding: 0;
    min-width: 44px;
  }
}
@media (orientation: portrait) {
  .world.constructing > footer.command-panel:not(.expanded):not(.minimized) {
    max-height: min(52dvh, max(207px, calc(36dvh - 54px)));
  }
  /* Keep endpoint feedback, Cargo and the sticky purchase controls reachable together. */
  .world > footer.command-panel:not(.expanded):not(.minimized):has(.line-checkout),
  .world.constructing > footer.command-panel:not(.expanded):not(.minimized):has(.line-checkout) {
    max-height: min(calc(100dvh - 140px), max(355px, calc(58dvh - 54px)));
  }
}
</style>

<style scoped>
#level .world.has-inspector > footer.command-panel.command-panel {
  position: absolute;
  transform: none;
  top: max(68px, var(--panel-top, 68px));
  bottom: max(8px, env(safe-area-inset-bottom));
  right: max(8px, env(safe-area-inset-right));
  left: auto;
  width: min(440px, calc(100vw - 16px));
  max-width: none;
  max-height: none;
  padding: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-sizing: border-box;
}
#level .world.has-inspector > footer.command-panel.command-panel.expanded {
  width: min(640px, calc(100vw - 16px));
}
#level .world.has-inspector > footer.command-panel.command-panel.minimized {
  bottom: auto;
  max-height: none;
  height: auto;
}
#level .world.has-inspector > footer.command-panel.command-panel.minimized > :not(.dock-bar) {
  visibility: visible;
}
#level .world.has-inspector > footer.command-panel.command-panel :deep(.building-inspector) {
  flex: 1;
  min-height: 0;
}
#level .world.has-inspector > footer.command-panel.command-panel :deep(.inspector-content) {
  overflow: auto;
}
#level .world.has-inspector > footer.command-panel.command-panel :deep(.station-body) {
  overflow: visible;
  max-height: none;
}
@media (max-height: 460px) {
  #level .world.has-inspector > footer.command-panel.command-panel {
    top: max(56px, var(--panel-top, 56px));
  }
}
@media (orientation: portrait) and (max-width: 820px), (orientation: portrait) and (pointer: coarse) {
  /* Keep a strip of live terrain accessible above full-width drawers. */
  #level .world.marketplace > .market-frame,
  #level .world.has-inspector > footer.command-panel.command-panel {
    top: calc(var(--panel-top) + clamp(80px, 16dvh, 140px));
  }
  #level .world.has-inspector:has(.building-inspector:not(.collapsed)) :deep(.flow-toggle),
  #level .world.has-inspector:has(.building-inspector:not(.collapsed)) > .navigation {
    visibility: hidden;
  }
}
#level .world.has-inspector :deep(.quantity-entry input[type='number']) {
  width: 100%;
}
#level .world.has-inspector > footer.command-panel > :deep(.editor) {
  min-height: 0;
  flex: 1;
  overflow: auto;
}
</style>

<style scoped>
#level .world > footer.command-panel.colony-overview {
  top: max(90px, var(--panel-top, 90px));
  bottom: auto;
  width: 320px;
  max-height: calc(100dvh - 170px - env(safe-area-inset-bottom));
  border-color: #4b7887;
  background: linear-gradient(135deg, #112e3a, #0c202c 75%);
}
#level .world > .command-panel.colony-overview > .row:not(.prompt) {
  display: block;
  margin: 0;
}
@media (orientation: portrait) and (max-width: 820px) {
  #level .world > footer.command-panel.colony-overview {
    top: auto;
    left: 50%;
    right: auto;
    transform: translateX(-50%);
    bottom: calc(66px + env(safe-area-inset-bottom));
    width: min(360px, calc(100% - 16px));
    max-height: calc(100dvh - 210px - env(safe-area-inset-bottom));
  }
}
@media (orientation: landscape) and (max-height: 460px) {
  #level .world > footer.command-panel.colony-overview {
    top: max(68px, var(--panel-top, 68px));
    width: 280px;
    max-height: calc(100dvh - max(68px, var(--panel-top, 68px)) - 8px - env(safe-area-inset-bottom));
  }
}
</style>

<style scoped>
/* Override the former ten-column mobile toolbar while preserving its safe-area inset. */
#level .world {
  --panel-top: calc(max(5px, env(safe-area-inset-top)) + 60px);
}
#level .world .world-toolbar > .primary-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  justify-content: center;
  gap: 6px;
  width: max-content;
  max-width: calc(100% - 10px);
  right: auto;
  left: 50%;
  transform: translateX(-50%);
  padding: 5px;
  margin: 0;
  z-index: 8;
}
#level .world .primary-toolbar > button,
#level .world .world-tools > button {
  display: inline-flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  gap: 5px;
  width: auto;
  min-width: 44px;
  min-height: 44px;
  height: 44px;
  padding: 6px 10px;
  white-space: nowrap;
  font: 500 14px/1.1 system-ui;
}
.world-tools {
  position: relative;
}
.world-tools > button[aria-expanded="true"] {
  position: relative;
  z-index: 2;
}
.tools-shade {
  position: fixed;
  inset: -100vh -100vw;
  z-index: 1;
}
.tools-menu {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 2;
  display: grid;
  gap: 3px;
  width: 200px;
  max-width: calc(100vw - 16px);
  max-height: calc(100dvh - 80px);
  overflow: auto;
  box-sizing: border-box;
  padding: 8px;
  background: #102331;
  border: 1px solid #588596;
  border-radius: 10px;
  box-shadow: 0 8px 24px #0006;
}
.tools-menu > button {
  justify-content: flex-start;
  gap: 8px;
  width: 100%;
}
.tools-menu > button[data-active] {
  background: #24596b;
  border-color: #89e3e7;
}
.tool-check {
  margin-left: auto;
}
.tool-group {
  padding: 4px 6px;
  color: #afc9d7;
  font-size: 12px;
}
@media (max-width: 580px) {
  #level .world .world-toolbar > .primary-toolbar {
    gap: 4px;
  }
  #level .world .primary-toolbar > button,
  #level .world .world-tools > button {
    font-size: 13px;
    padding: 5px 8px;
  }
  .primary-toolbar > button:not(.factory-layout-action) :deep(.build-icon) {
    display: none;
  }
  .tools-menu {
    position: fixed;
    top: calc(100% + 8px);
    right: 0;
    width: min(200px, calc(100vw - 16px));
  }
}
</style>

<style scoped>
@media (orientation: landscape) and (max-height: 450px) {
  #level .world.has-inspector > .world-toolbar {
    visibility: hidden;
  }
  #level .world.has-inspector > footer.command-panel.command-panel {
    top: max(8px, env(safe-area-inset-top));
  }
}
</style>

<style scoped>
#level .world .primary-toolbar > .history-step {
  flex: 0 0 44px;
  width: 44px;
  padding: 6px;
}
#level .world .primary-toolbar > .history-step :deep(.build-icon) {
  display: block;
}
#level .world .primary-toolbar.with-other-target {
  flex-wrap: wrap;
}
.undo-target {
  flex-basis: 100%;
  text-align: center;
  color: #cee3ee;
}
.world > footer.command-panel:has(.site-receipt) {
  height: fit-content;
  max-height: calc(100dvh - var(--panel-top) - 70px);
  overflow: auto;
}
.site-receipt .receipt-heading {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 6px 8px;
  color: #8af0d1;
}
.receipt-heading strong {
  flex: 1;
  overflow-wrap: anywhere;
}
@media (max-width: 580px) {
  #level .world .primary-toolbar.with-history > button:not(.history-step),
  #level .world .primary-toolbar.with-history .world-tools > button {
    padding-inline: 4px;
  }
}
@media (pointer: coarse), (max-width: 820px) {
  #level .world .command-panel .construction-actions [data-testid='place-on-foot'] {
    flex: 0 0 44px;
  }
  #level .world .command-panel .construction-actions [data-testid='place-on-foot'] span,
  #level .world .command-panel .construction-actions [data-testid='world-plan'] .build-icon {
    display: none;
  }
}
</style>

<style scoped>
.world-toolbar .primary-toolbar .factory-layout-action { min-width: 44px; width: 44px; padding-inline: 10px; }
</style>

<style scoped>
.level-guide { position:absolute; inset:0; width:100%; height:100%; pointer-events:none; z-index:1; }
.level-guide path { fill:none; stroke:#b8f6ff; stroke-width:1.5; stroke-dasharray:5 5; }
</style>

<style scoped>
.build-price { display:flex; flex:1 0 100%; gap:8px; flex-wrap:wrap; color:#e2f6ff; font:600 13px/1.3 system-ui; }
.build-price span + span { color:#8af0d1; }
@media (max-width:580px) {
  #level .world .primary-toolbar.with-history { display:grid; grid-template-columns:auto auto 1fr auto; width:calc(100vw - 12px); box-sizing:border-box; }
  #level .world .primary-toolbar.with-history > button:not(.history-step),
  #level .world .primary-toolbar.with-history .world-tools > button { width:auto; min-width:44px; font-size:13px; padding-inline:6px; }
  #level .world .primary-toolbar.with-history > .history-step { grid-row:2; grid-column:1; }
  #level .world .primary-toolbar.with-history > .history-step + .history-step { grid-column:2; }
}
@media (orientation:landscape) and (max-height:450px) {
  .world.constructing .command-panel > .prompt { display:none; }
  .world.constructing .command-panel > .supply-actions { display:none; }
  .world.constructing .command-panel > .construction-actions { padding:5px 8px; gap:4px; }
}
</style>
