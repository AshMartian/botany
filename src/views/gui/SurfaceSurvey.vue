<template>
  <div
    class="surface-survey"
    :class="{ 'has-globe': globeAvailable }"
    :data-detail-span="span / latitudeScale"
    :data-span="span"
    :data-center-x="center.x"
    :data-center-z="center.z"
    :data-player-x="player?.x"
    :data-player-z="player?.z"
    :data-waypoint-x="waypoint?.x"
    :data-waypoint-z="waypoint?.z"
    :data-landing-target-x="landingTarget?.x"
    :data-landing-target-z="landingTarget?.z"
    data-map-source="procedural-elevation"
    :data-map-revision="mapDiagnostics.revision"
    :data-map-native="mapDiagnostics.native"
    :data-map-overview="mapDiagnostics.overview"
    :data-map-missing="mapDiagnostics.missing"
    :data-map-unavailable="mapDiagnostics.unavailable"
    :data-map-keys="mapDiagnostics.keys"
    :data-map-lod="visibleLod"
    :data-map-water="water ? 'sea-preview' : 'none'"
    :data-map-stale="mapDiagnostics.stale"
    :data-map-overview-state="overviewState"
    :data-map-refinement="acceptedRefinementStage"
    :data-map-requested-refinement="refinementStage"
  >
    <canvas
      @touchmove.capture.prevent
      @mousedown.prevent
      @contextmenu.prevent
      ref="canvas"
      aria-label="Surface survey. Drag to pan, scroll to zoom, click to select a destination."
      @pointerdown="down"
      @pointermove="move"
      @pointerup="up"
      @pointercancel="cancelPointer"
      @lostpointercapture="cancelPointer"
      @wheel.prevent="wheel"
    />
    <div class="survey-toolbar">
      <button aria-label="Zoom in on surface" :disabled="!active" @click="zoom(0.6)">+</button>
      <button aria-label="Zoom out on surface" :disabled="!active" @click="zoom(1.6)">−</button>
      <span>{{ Math.round(span) }} terrain units across</span>
      <details class="survey-legend">
        <summary>Legend</summary>
        <div>
          <p>Drag to pan · Pinch or ± to zoom · Zoom out for planet</p>
          <p>
            <span v-if="structures">Cyan structures · </span>
            <span v-if="patches">Green moss · </span>Ochre excavation
            <span v-if="player"> · White player</span>
            <span v-if="waypoint"> · Gold waypoint</span>
            <span v-if="wrecks.length"> · Coral wreck</span>
          </p>
        </div>
      </details>
    </div>
    <p class="survey-status" role="status">
      {{ status }}
      <span v-if="water"> · Blue shows planning water only</span>
      <span v-if="landingTarget"> · ▴ Landing · {{ landingTargetLabel }}</span>
      <span v-if="mapDiagnostics.unavailable"> · Dark areas unmapped</span>
    </p>
  </div>
</template>

<script setup lang="ts">
import { captureControlPointer } from '@/services/ControlPointer';
import {mapImageRect,mapTileInView,mapTilesOverlap,mapTilePriority} from '@/models/navigation/MapViewTiles';
import { usePerformanceStore } from '@/stores/performanceStore';
import performanceService from '@/services/PerformanceService';
import { computed, toRaw, ref, watch, onMounted, onBeforeUnmount } from 'vue';
import { useProductionStore } from '@/stores/productionStore';
import { period, stride } from '@/models/biology/ForestGrid';
import { paintForestTile } from '@/models/navigation/ForestAtlas';
import { clampPoint, type MapPoint, wrap } from '@/models/navigation/AtlasCoordinates';
import { getLiveMapTileAdapter, LiveMapCapacityError, type LiveMapTile } from '@/models/navigation/LiveMapTileAdapter';
import WorldManager from '@/models/terrain/WorldManager';
import { retainedSurfacePixels, surfaceRetentionEvictions, surfaceViewportCovered } from '@/models/navigation/SurfaceTileRetention';
import {
  SurveyOverview,
  MapDwellRefinement,
  cachedMapRefinementPixels,
  type MapRefinementStage,
} from '@/models/navigation/SurveyOverview';
import {
  latitudeScale as scaleAtLatitude,
  atlasViewCenter,
} from '@/models/navigation/AtlasViewScale';

interface Site {
  id: string;
  position: MapPoint;
  name: string;
  radius: number;
  yaw: number;
  footprint?: MapPoint[];
}
const props = withDefaults(
  defineProps<{
    focus: MapPoint;
    selected: MapPoint;
    player?: MapPoint | null;
    waypoint?: MapPoint | null;
    landingTarget?: MapPoint | null;
    landingTargetLabel?: string;
    sites: Site[];
    entrances?: { id: string; point: MapPoint; label: string }[];
    wrecks?: { id: string; point: MapPoint }[];
    level: number;
    water: boolean;
    patches: boolean;
    structures: boolean;
    active?: boolean;
    initialSpan?: number;
    entrySpan?: number;
    zoomOutEnabled?: boolean;
    externalZoom?: boolean;
    globeAvailable?: boolean;
    projectedPick?: (x: number, y: number) => { point: MapPoint; siteId?: string } | null;
  }>(),
  {
    active: true,
    initialSpan: 256,
    zoomOutEnabled: true,
    globeAvailable: false,
    player: null,
    waypoint: null,
    landingTarget: null,
    landingTargetLabel: 'Landing target',
    entrances: () => [],
    wrecks: () => [],
  }
);
const emit = defineEmits<{
  (event: 'select', point: MapPoint, siteId?: string): void;
  (event: 'height', point: MapPoint, height: number | null, source: string): void;
  (event: 'zoomout', point: MapPoint, span: number): void;
  (event: 'zoom', factor: number): void;
  (event: 'ready'): void;
  (event: 'viewchange', view: { point: MapPoint; span: number; covered: boolean }): void;
}>();
const canvas = ref<HTMLCanvasElement>();
function viewCenter(point: MapPoint): MapPoint {
  return props.globeAvailable ? atlasViewCenter(point) : clampPoint(point);
}
const center = ref<MapPoint>(viewCenter(props.focus));
const span = ref(props.initialSpan);
const returnSpan = ref(props.entrySpan ?? props.initialSpan);
const latitudeScale = computed(() => scaleAtLatitude(center.value));
const detailSpan = computed(() => span.value / latitudeScale.value);
const overview = new SurveyOverview(draw);
let zoomOutLatched = false;
let painted = false;
const status = ref('Loading surface survey');
let drag: { x: number; y: number; center: MapPoint; moved: boolean } | null = null;
const pointers = new Map<number, { x: number; y: number }>();
let pinch: { distance: number; span: number } | null = null;
function pointerDistance(): number {
  const [a, b] = [...pointers.values()];
  return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
}
function cancelPointer(event: PointerEvent): void {
  if (!pointers.delete(event.pointerId)) return;
  pinch = null;
  drag = null;
  stopCoast();
  void load();
}
let observer: ResizeObserver;
let pendingLoad: Promise<void> = Promise.resolve();
let drawFrame = 0;
let streamTimer: ReturnType<typeof setTimeout> | null = null;
let coastFrame = 0;
let coastPrevious = 0;
let coastStarted = 0;
let lastPan = { x: 0, y: 0, time: 0 };
let velocity = { x: 0, y: 0 };
const panSpeed = 2;
const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;
let tileKey = '';
let revision = 0;
interface LoadedTile {
  x: number;
  z: number;
  lod: number;
  image?: HTMLCanvasElement;
  previousImage?: HTMLCanvasElement;
  previousKey?: string;
  previousRevision?: number;
  previousStale?: boolean;
  hasUnavailable?: boolean;
  acceptedAt?: number;
  data?: LiveMapTile;
  controller?: AbortController;
  loading?: Promise<void>;
  attempted?: boolean;
  retryOnCapacity?: boolean;
  stale?: boolean;
  error?: string;
  requestedPixels?: number;
  invalidated?: boolean;
}
const tiles = new Map<string, LoadedTile>();
let renderedTiles: {key:string;revision:number;bounds:{x:number;z:number;width:number;height:number};width:number;height:number;stale:boolean;opacity:number;role:string;pixelDensity:number}[] = [];
let renderedView: {center:MapPoint;span:number;at:number}|null=null;
let visibleTileKeys = new Set<string>();
const MAX_CACHE_TILES = 16;
const production = useProductionStore();
const vegetation = new Map<string, { data: string; image: HTMLCanvasElement }>();
watch(() => Math.floor((production.data.biology?.forest?.time ?? -1) / period), draw);
const maxPixels =
  usePerformanceStore().quality === 'low' ||
  window.matchMedia?.('(pointer: coarse)')?.matches ||
  window.innerWidth < 701
    ? 128
    : 256;
const refinementStage = ref<MapRefinementStage>('coarse');
const acceptedRefinementStage = ref('loading');
let refinementPixels: 64 | 128 | 256 = 64;
let firstPaintAt = 0;
const refinement = new MapDwellRefinement((stage, pixels) => {
  refinementStage.value = stage;
  refinementPixels = pixels;
  tileKey = '';
  void loadStage();
}, maxPixels);
const adapter = getLiveMapTileAdapter();
const visibleLod = ref(0);
const mapDiagnostics = ref({ revision: 0, native: 0, overview: 0, missing: 0, unavailable: false, keys: '', stale: 0 });
const overviewState = ref('loading');
const tileBounds = (tile: LoadedTile) => {const size=128*2**tile.lod;return {x:tile.x*size,z:tile.z*size,width:size,height:size};};
const viewAspect = () => (canvas.value?.height ?? 1)/Math.max(1,canvas.value?.width ?? 1);
const inView = (tile:LoadedTile) => mapTileInView(tileBounds(tile),center.value,span.value,viewAspect(),latitudeScale.value);
let dirtyRefreshFrame = 0;
let capacityVersion = 0;
function refreshVisibleTiles(): void {
  if (!props.active) return;
  tileKey = '';
  if (!dirtyRefreshFrame) dirtyRefreshFrame = requestAnimationFrame(() => {
    dirtyRefreshFrame = 0;
    void loadStage();
  });
}
const unsubscribeCapacity = adapter.onCapacityAvailable?.(() => {
  capacityVersion++;
  if ([...visibleTileKeys].some(id => {
    const tile = tiles.get(id);
    return tile?.retryOnCapacity && !tile.loading;
  })) refreshVisibleTiles();
});
const unsubscribeTiles = adapter.subscribe((change) => {
  // Cap rectangles use native chart coordinates. The adapter conservatively
  // invalidates all geographic requests for these changes; mirror that contract
  // so internally superseded work cannot latch as a permanent consumer failure.
  const geographicChange = change.chart === 'raster';
  const halo={x:change.rect.x-2,z:change.rect.z-2,width:change.rect.width+4,height:change.rect.height+4};
  let visibleChanged=false;
  for (const tile of tiles.values()) {
    if (geographicChange && !mapTilesOverlap(tileBounds(tile),halo)) continue;
    tile.attempted=false;tile.stale=true;tile.invalidated=true;tile.controller?.abort();
    if (visibleTileKeys.has(`${tile.lod}:${tile.x}_${tile.z}`)) visibleChanged=true;
  }
  if (visibleChanged) {
    tileKey='';
    if (!dirtyRefreshFrame) dirtyRefreshFrame=requestAnimationFrame(()=>{dirtyRefreshFrame=0;void loadStage();});
  }
  updateDiagnostics();
});
function updateDiagnostics() {
  const required=[...visibleTileKeys].flatMap(id=>{const tile=tiles.get(id);return tile&&inView(tile)?[tile]:[];});
  const valid=[...tiles.values()].filter(tile=>tile.image&&tile.data&&!tile.stale&&!tile.invalidated&&inView(tile));
  const ready=valid.flatMap(tile=>tile.data?[tile.data]:[]);
  mapDiagnostics.value = {
    revision: Math.max(0, ...ready.map(tile=>tile.revision)),
    native: ready.reduce((sum,tile)=>sum+tile.coverage.native,0),
    overview: ready.reduce((sum,tile)=>sum+tile.coverage.overview,0),
    missing: ready.reduce((sum,tile)=>sum+tile.coverage.missing,0),
    unavailable: required.some(tile=>tile.hasUnavailable),
    keys: ready.map(tile=>tile.key).join(','),
    stale: required.filter(tile=>tile.stale).length,
  };
  const baseDensity=1/(128*2**visibleLod.value);
  acceptedRefinementStage.value=maxPixels===256&&viewportCovered(256*baseDensity)?'fine':viewportCovered(128*baseDensity)?'native':valid.length?'coarse':'loading';
  // Readiness describes what is already visible, independent of optional
  // neighbour/refinement requests which may still be running.
  status.value = detailSpan.value > 768 ? 'Surface ready · zoom closer for detail'
    : mapDiagnostics.value.unavailable ? 'Surface partly unavailable'
    : ['fine', 'native'].includes(acceptedRefinementStage.value) ? 'Surface ready'
    : required.some(tile => tile.error) ? 'Surface retained · update incomplete'
    : valid.length ? 'Refining surface' : 'Loading surface detail';
}

function screen(point: MapPoint, width: number, height: number): { x: number; y: number } {
  let dx = point.x - center.value.x;
  if (dx > WorldManager.WORLD_WIDTH / 2) dx -= WorldManager.WORLD_WIDTH;
  if (dx < -WorldManager.WORLD_WIDTH / 2) dx += WorldManager.WORLD_WIDTH;
  return {
    x: width / 2 + (dx / span.value) * width * latitudeScale.value,
    y: height / 2 + ((point.z - center.value.z) / span.value) * width,
  };
}
function draw(): void {
  if (!props.active) return;
  // The first paint must establish readiness before the parent starts its handoff.
  if (!painted) return paint();
  if (drawFrame) return;
  drawFrame = requestAnimationFrame(() => {
    drawFrame = 0;
    if (props.active) paint();
  });
}
function cancelDraw(): void {
  if (drawFrame) cancelAnimationFrame(drawFrame);
  drawFrame = 0;
}
function paint(): void {
  const start = performanceService.begin();
  try {
    drawMeasured();
  } finally {
    performanceService.end('survey.draw', start);
  }
}
function drawMeasured(): void {
  const element = canvas.value;
  const ctx = element?.getContext('2d');
  if (!element || !ctx) return;
  const width = element.width;
  const height = element.height;
  ctx.clearRect(0, 0, width, height);
  if (!props.globeAvailable) {
    ctx.fillStyle = '#111b25';
    ctx.fillRect(0, 0, width, height);
  }
  // Preserve the camera aspect ratio across the entire viewport.
  const mapHeight = height;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, (height - mapHeight) / 2, width, mapHeight);
  ctx.clip();
  if (!props.globeAvailable)
    overview.draw(ctx, {
      center: center.value,
      span: span.value,
      latitudeScale: latitudeScale.value,
      width,
      height,
      water: props.water,
      level: props.level,
      patches: props.patches,
    });
  const coarse = overview.getDiagnostics();
  overviewState.value = coarse.error ? 'stale-error' : coarse.stale ? 'loading' : 'current';
  if (detailSpan.value > 768) {
    // The globe owns the overview while it is the backdrop. An unused 2D
    // overview must not label that healthy image as failed, or leave old copy
    // latched after its own asynchronous refresh has recovered.
    status.value = !props.globeAvailable && coarse.error
      ? 'Surface retained · update incomplete'
      : 'Surface ready · zoom closer for detail';
  }
  const detailOpacity = Math.max(0, Math.min(1, (768 - detailSpan.value) / 512));
  let imageryBounds: { left: number; top: number; right: number; bottom: number } | null = null;
  ctx.globalAlpha = detailOpacity;
  let fading = false;
  let explicitUnavailable = false;
  renderedTiles = [];
  renderedView = {center:{...center.value},span:span.value,at:performance.now()};
  for (const tile of [...tiles.values()].sort((a, b) => b.lod - a.lod)) {
    if (!detailOpacity && !tile.hasUnavailable) continue;
    if (!tile.image || tile.invalidated || !inView(tile)) continue;
    const tileSize = 128 * 2 ** tile.lod;
    const p = screen(
      { x: tile.x * tileSize + tileSize / 2, z: tile.z * tileSize + tileSize / 2 },
      width,
      height
    );
    const size = (tileSize / span.value) * width,
      sizeX = size * latitudeScale.value;
    const left = p.x - sizeX / 2,
      top = p.y - size / 2;
    if (left + sizeX < 0 || top + size < 0 || left > width || top > height) continue;
    const imageRect = mapImageRect(left, top, sizeX, size);
    if (imageRect.width <= 0 || imageRect.height <= 0) continue;
    imageryBounds = {
      left: Math.min(imageryBounds?.left ?? left, left),
      top: Math.min(imageryBounds?.top ?? top, top),
      right: Math.max(imageryBounds?.right ?? left + sizeX, left + sizeX),
      bottom: Math.max(imageryBounds?.bottom ?? top + size, top + size),
    };
    explicitUnavailable ||= !!tile.hasUnavailable;
    const fade = tile.hasUnavailable ? 1 : Math.min(1, (performance.now() - (tile.acceptedAt ?? 0)) / 180);
    const opacity = tile.hasUnavailable ? 1 : detailOpacity;
    ctx.globalAlpha = opacity;
    const record = (image:HTMLCanvasElement,role:string,alpha:number) => {if(alpha>0) renderedTiles.push({key:(role === 'previous' ? tile.previousKey : tile.data?.key) ?? `${tile.lod}:${tile.x}_${tile.z}`,revision:(role === 'previous' ? tile.previousRevision : tile.data?.revision) ?? 0,bounds:tileBounds(tile),width:image.width,height:image.height,stale:role === 'previous' ? !!tile.previousStale : !!tile.stale,opacity:alpha,role,pixelDensity:image.width/tileSize});};
    if (tile.previousImage && !tile.previousStale && !tile.hasUnavailable) {ctx.drawImage(tile.previousImage, imageRect.left, imageRect.top, imageRect.width, imageRect.height);record(tile.previousImage,'previous',opacity);}
    ctx.globalAlpha = opacity * Math.max(0, fade);
    ctx.drawImage(tile.image, imageRect.left, imageRect.top, imageRect.width, imageRect.height);
    record(tile.image,'current',ctx.globalAlpha);
    const bio = toRaw(production.data.biology);
    if (bio?.forest) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, top, sizeX, size);
      ctx.clip();
      for (const [key, data] of Object.entries(bio.forest.chunks)) {
        const [x, z] = key.split('_').map(Number);
        const forestLeft = x * 128, forestTop = z * 128;
        if (forestLeft + 128 <= tile.x * tileSize || forestLeft >= (tile.x + 1) * tileSize ||
            forestTop + 128 <= tile.z * tileSize || forestTop >= (tile.z + 1) * tileSize) continue;
        let cached = vegetation.get(key);
        if (!cached || cached.data !== data) {
          const image = document.createElement('canvas');
          image.width = image.height = stride;
          const context = image.getContext('2d');
          if (!context) continue;
          const pixels = context.createImageData(stride, stride);
          paintForestTile(bio, data, pixels.data);
          context.putImageData(pixels, 0, 0);
          cached = { data, image };
          vegetation.set(key, cached);
        }
        const forestPoint = screen({ x: forestLeft, z: forestTop }, width, height);
        const forestSize = 128 / span.value * width;
        ctx.drawImage(cached.image, forestPoint.x, forestPoint.y, forestSize * latitudeScale.value, forestSize);
      }
      ctx.restore();
    }
    if (fade < 1) fading = true;
    else tile.previousImage = undefined;
  }
  if (fading) draw();
  const detailedCoverage = hasDetailedCoverage();
  if (props.globeAvailable && imageryBounds && !detailedCoverage && !explicitUnavailable) {
    // Feather the outer streamed sheet, never the shared edges between tiles.
    // Keep structures/labels/selection outside this imagery-only mask.
    const { left, top, right, bottom } = imageryBounds;
    const xFade = Math.min(24, (right - left) / 4) / (right - left);
    const yFade = Math.min(24, (bottom - top) / 4) / (bottom - top);
    const horizontal = ctx.createLinearGradient(left, 0, right, 0);
    const vertical = ctx.createLinearGradient(0, top, 0, bottom);
    if (horizontal && vertical) {
      for (const [gradient, fade] of [
        [horizontal, xFade],
        [vertical, yFade],
      ] as const) {
        gradient.addColorStop(0, 'rgba(0,0,0,0)');
        gradient.addColorStop(fade, 'rgba(0,0,0,1)');
        gradient.addColorStop(1 - fade, 'rgba(0,0,0,1)');
        gradient.addColorStop(1, 'rgba(0,0,0,0)');
      }
      ctx.save();
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'destination-in';
      ctx.fillStyle = horizontal;
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = vertical;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }
  }
  ctx.globalAlpha = props.globeAvailable ? detailOpacity : 1;
  const selected = screen(props.selected, width, height);
  const labels: { name: string; x: number; y: number; halfWidth: number; selected: boolean }[] = [];
  if (props.structures)
    for (const site of props.sites) {
      const p = screen(site.position, width, height);
      if (p.x < -30 || p.x > width + 30 || p.y < -30 || p.y > height + 30) continue;
      const size = Math.max(5, ((site.radius * 2) / span.value) * width);
      const sizeX = Math.max(5, size * latitudeScale.value);
      ctx.fillStyle = 'rgba(130, 222, 248, .65)';
      ctx.strokeStyle = '#c4f6ff';
      ctx.lineWidth = 1.5;
      if (site.footprint && site.footprint.length >= 3) {
        ctx.beginPath();
        site.footprint.forEach((point, index) => {
          const vertex = screen(point, width, height);
          if (index) ctx.lineTo(vertex.x, vertex.y);
          else ctx.moveTo(vertex.x, vertex.y);
        });
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(site.yaw);
        ctx.fillRect(-sizeX / 2, -size / 2, sizeX, size);
        ctx.strokeRect(-sizeX / 2, -size / 2, sizeX, size);
        ctx.restore();
      }
      if (span.value <= 100)
        labels.push({
          name: site.name,
          x: p.x,
          y: p.y,
          halfWidth:
            (Math.abs(Math.cos(site.yaw)) * sizeX + Math.abs(Math.sin(site.yaw)) * size) / 2,
          selected: Math.hypot(p.x - selected.x, p.y - selected.y) < 0.01,
        });
    }
  ctx.font = '12px sans-serif';
  ctx.fillStyle = '#f3fcff';
  const occupied: { left: number; right: number; top: number; bottom: number }[] = [];
  labels.sort((a, b) => Number(b.selected) - Number(a.selected));
  for (const label of labels) {
    const textWidth = ctx.measureText(label.name)?.width ?? label.name.length * 7;
    if (textWidth > width - 8) continue;
    const right = label.x + label.halfWidth + 5;
    const left = label.x - label.halfWidth - 5 - textWidth;
    const x =
      right + textWidth <= width - 4
        ? Math.max(4, right)
        : left >= 4
          ? left
          : Math.max(4, Math.min(width - textWidth - 4, label.x + 8));
    const y = Math.max(14, Math.min(height - 4, label.y + 4));
    const bounds = { left: x - 3, right: x + textWidth + 3, top: y - 13, bottom: y + 3 };
    if (
      occupied.some(
        (box) =>
          bounds.left < box.right &&
          bounds.right > box.left &&
          bounds.top < box.bottom &&
          bounds.bottom > box.top
      )
    )
      continue;
    occupied.push(bounds);
    ctx.fillText(label.name, x, y);
  }
  ctx.strokeStyle = '#ffd48a';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(selected.x, selected.y, 10, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
  // Body and persisted guidance are independent of destination selection and imagery opacity.
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = '#071522';
  ctx.lineWidth = 2.5;
  for (const door of props.entrances) {
    const p = screen(door.point, width, height);
    if (p.x < -8 || p.y < -8 || p.x > width + 8 || p.y > height + 8) continue;
    ctx.fillStyle = '#84ebff';
    ctx.fillRect(p.x - 3, p.y - 3, 6, 6);
    ctx.strokeRect(p.x - 3, p.y - 3, 6, 6);
  }
  for (const wreck of props.wrecks) {
    const p = screen(wreck.point, width, height);
    if (p.x < -8 || p.y < -8 || p.x > width + 8 || p.y > height + 8) continue;
    ctx.fillStyle = '#ff8c66';
    ctx.beginPath();
    ctx.moveTo(p.x, p.y - 7);
    ctx.lineTo(p.x + 7, p.y);
    ctx.lineTo(p.x, p.y + 7);
    ctx.lineTo(p.x - 7, p.y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  if (props.waypoint) {
    const p = screen(props.waypoint, width, height);
    if (p.x >= -8 && p.x <= width + 8 && p.y >= -8 && p.y <= height + 8) {
      ctx.fillStyle = '#ffcf72';
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - 7);
      ctx.lineTo(p.x + 7, p.y);
      ctx.lineTo(p.x, p.y + 7);
      ctx.lineTo(p.x - 7, p.y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }
  if (props.landingTarget) {
    const p = screen(props.landingTarget, width, height);
    if (p.x >= -12 && p.x <= width + 12 && p.y >= -12 && p.y <= height + 12) {
      ctx.fillStyle = '#73f5a1';
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - 10);
      for (const [x, y] of [
        [3, 0],
        [9, 4],
        [3, 3],
        [2, 8],
        [-2, 8],
        [-3, 3],
        [-9, 4],
        [-3, 0],
      ])
        ctx.lineTo(p.x + x, p.y + y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.font = 'bold 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeText('LANDING', p.x, p.y + 20);
      ctx.fillText('LANDING', p.x, p.y + 20);
    }
  }
  if (props.player) {
    const p = screen(props.player, width, height);
    if (p.x >= -6 && p.x <= width + 6 && p.y >= -6 && p.y <= height + 6) {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
  ctx.restore();
  emit('viewchange', {
    point: { ...center.value },
    span: span.value,
    covered: detailOpacity === 1 && detailedCoverage,
  });
  reportHeight();
  if (!painted) {
    firstPaintAt = performance.now();
    painted = true;
    emit('ready');
  }
}
function viewportCovered(density:number):boolean {
 const width=canvas.value?.width??0,height=canvas.value?.height??0;
 const halfX=span.value/latitudeScale.value/2,halfZ=span.value*height/width/2;
 return surfaceViewportCovered([...tiles.values()].map(tile=>({bounds:tileBounds(tile),density:(tile.data?.width??0)/(128*2**tile.lod),valid:!!tile.image&&!!tile.data&&!tile.stale&&!tile.invalidated&&tile.data.coverage.native>0&&!tile.data.coverage.overview&&!tile.data.coverage.missing})),{x:center.value.x-halfX,z:center.value.z-halfZ,width:halfX*2,height:halfZ*2},density,WorldManager.WORLD_WIDTH);
}
function hasDetailedCoverage():boolean {
 return viewportCovered(128/(128*2**visibleLod.value));
}

function reportHeight(): void {
  const candidates = [...tiles.values()].filter((tile) => tile.data && !tile.invalidated && !tile.stale).sort((a, b) => a.lod - b.lod);
  for (const tile of candidates) {
    const data = tile.data;
    if (!data) continue;
    const { bounds, width, height, heights } = data;
    const px = wrap(props.selected.x - bounds.x, WorldManager.WORLD_WIDTH),
      pz = props.selected.z - bounds.z;
    if (px < 0 || px >= bounds.width || pz < 0 || pz >= bounds.height) continue;
    const x = Math.max(0, Math.min(width - 1, Math.round((px / bounds.width) * width - 0.5)));
    const z = Math.max(0, Math.min(height - 1, Math.round((pz / bounds.height) * height - 0.5)));
    const value = heights[z * width + x];
    emit(
      'height',
      props.selected,
      Number.isFinite(value) ? value : null,
      data.unavailable?.[z * width + x] ? 'surface unavailable; cave floor not mapped' : data.coverage.native
        ? 'native terrain samples'
        : data.coverage.overview
          ? 'coarse elevation overview'
          : 'unavailable'
    );
    return;
  }
  emit('height', props.selected, null, 'unavailable');
}

function resize(): void {
  if (!canvas.value) return;
  canvas.value.width = Math.max(1, canvas.value.clientWidth);
  canvas.value.height = Math.max(1, canvas.value.clientHeight);
  draw();
}
function discardTile(tile: LoadedTile): void {
  tile.controller?.abort();
}
function loadTile(tile: LoadedTile): Promise<void> {
  const requestedPixels = Math.min(maxPixels, Math.max(refinementPixels, tile.data?.width ?? 0)) as 64 | 128 | 256;
  if (tile.data && !tile.stale && tile.data.width >= requestedPixels) return Promise.resolve();
  if (tile.loading && !tile.controller?.signal.aborted) return tile.loading;
  if (
    tile.attempted &&
    tile.requestedPixels === requestedPixels &&
    !tile.controller?.signal.aborted
  )
    return Promise.resolve();
  const requestCapacityVersion = capacityVersion;
  const controller = new AbortController();
  tile.retryOnCapacity = false;
  tile.controller = controller;
  tile.requestedPixels = requestedPixels;
  tile.stale = !!tile.invalidated || !tile.data;
  tile.error = '';
  let accepted = false;
  const pending = adapter
    .request(
      {
        chart: 'raster',
        x: tile.x,
        z: tile.z,
        lod: tile.lod,
        pixels: requestedPixels,
        paint: props.patches,
        ...(props.water ? { seaLevel: props.level } : {}),
      },
      controller.signal
    )
    .then((data) => {
      if (controller.signal.aborted || tile.controller !== controller) return;
      const hasUnavailable = !!data.unavailable?.some(value=>value!==0);
      if (!data.coverage.native && !data.coverage.overview && !hasUnavailable) return;
      const bitmap = document.createElement('canvas');
      bitmap.width = data.width;
      bitmap.height = data.height;
      const ctx = bitmap.getContext('2d');
      if (!ctx) return;
      const pixels = ctx.createImageData(data.width, data.height);
      pixels.data.set(data.rgba);
      ctx.putImageData(pixels, 0, 0);
      tile.hasUnavailable = hasUnavailable;
      tile.previousKey = tile.data?.key;
      tile.previousRevision = tile.data?.revision;
      tile.previousStale = !!tile.stale;
      tile.previousImage = hasUnavailable ? undefined : tile.image;
      tile.image = bitmap;
      tile.data = data;
      tile.acceptedAt = performance.now();
      tile.stale = false;
      tile.invalidated = false;
      accepted = true;
      updateDiagnostics();
      draw();
    })
    .catch((error) => {
      if (!controller.signal.aborted && tile.controller === controller) {
        if (error instanceof LiveMapCapacityError) {
          // Backpressure is temporary. Keep usable imagery and wait for an
          // actual freed queue slot rather than polling or latching a failure.
          tile.retryOnCapacity = true;
        } else {
          tile.error = error instanceof Error ? error.message : 'Tile refresh incomplete';
          tile.stale = true;
        }
        updateDiagnostics();
        draw();
      }
    })
    .finally(() => {
      if (tile.controller === controller) {
        tile.loading = undefined;
        tile.attempted = !controller.signal.aborted && !tile.retryOnCapacity;
        // A capacity event can arrive between rejection and this promise's
        // finalizer. Do not lose that wakeup while tile.loading was still set.
        if (tile.retryOnCapacity && capacityVersion !== requestCapacityVersion && visibleTileKeys.has(`${tile.lod}:${tile.x}_${tile.z}`)) refreshVisibleTiles();
        if (accepted && !controller.signal.aborted && props.active && tile.data && tile.data.width < refinementPixels && visibleTileKeys.has(`${tile.lod}:${tile.x}_${tile.z}`)) {
          tile.attempted = false; tileKey = ''; void loadStage();
        }
      }
    });
  tile.loading = pending;
  return pending;
}
function load(): Promise<void> {
  if (!props.active) return Promise.resolve();
  const key = `${center.value.x.toFixed(2)}:${center.value.z.toFixed(2)}:${span.value.toFixed(2)}:${props.patches}:${props.water ? props.level : 'none'}`;
  const ratio = (canvas.value?.height ?? 1) / Math.max(1, canvas.value?.width ?? 1);
  const lod = Math.max(
    -4,
    Math.min(8, Math.ceil(Math.log2(Math.max(detailSpan.value, span.value * ratio) / 256)))
  );
  const size = 128 * 2 ** lod,
    cx = Math.floor(center.value.x / size),
    cz = Math.floor(center.value.z / size);
  const requests = Array.from({ length: 9 }, (_, i) => ({
    chart: 'raster' as const,
    x: wrap(cx + (i % 3) - 1, Math.ceil(WorldManager.WORLD_WIDTH / size)),
    z: cz + Math.floor(i / 3) - 1,
    lod,
    paint: props.patches,
    ...(props.water ? { seaLevel: props.level } : {}),
  })).filter((r) => r.z >= 0 && r.z * size < WorldManager.WORLD_HEIGHT);
  const retained = retainedSurfacePixels([...tiles.values()].map(tile=>({lod:tile.lod,pixels:tile.data?.width ?? 0,inView:inView(tile),valid:!tile.invalidated && (!!tile.data || !!tile.loading),pendingPixels:tile.loading && !tile.controller?.signal.aborted ? tile.requestedPixels : 0})),lod,maxPixels);
  refinement.move(key, Math.max(retained,cachedMapRefinementPixels(adapter, requests, maxPixels)));
  return pendingLoad;
}
function loadStage(): Promise<void> {
  if (!props.active) return Promise.resolve();
  if (detailSpan.value > 768) {
    status.value = 'Surface ready · zoom closer for detail';
    tileKey = '';
    draw();
    return Promise.resolve();
  }
  const heightRatio = (canvas.value?.height ?? 1) / Math.max(1, canvas.value?.width ?? 1);
  const nativeLod = Math.max(
    -4,
    Math.min(8, Math.ceil(Math.log2(Math.max(detailSpan.value, span.value * heightRatio) / 256)))
  );
  const requestedLod = refinementStage.value === 'coarse' ? Math.max(2, nativeLod) : nativeLod;
  const lod = requestedLod;
  visibleLod.value = requestedLod;
  const size = 128 * 2 ** lod;
  const chunk = { x: Math.floor(center.value.x / size), z: Math.floor(center.value.z / size) };
  const key = `${lod}:${refinementPixels}:${chunk.x}_${chunk.z}:${props.patches}:${props.water ? props.level : 'none'}`;
  if (tileKey === key) {
    updateDiagnostics();
    draw();
    return pendingLoad;
  }
  tileKey = key;
  const currentRevision = ++revision;
  const visible = new Set<string>(),
    jobs: Promise<void>[] = [];
  const ordered = Array.from({length:9},(_,i)=>({x:wrap(chunk.x+(i%3)-1,Math.ceil(WorldManager.WORLD_WIDTH/size)),z:chunk.z+Math.floor(i/3)-1,lod})).filter(tile=>tile.z>=0&&tile.z<Math.ceil(WorldManager.WORLD_HEIGHT/size));
  ordered.sort((a,b)=>mapTilePriority(tileBounds(a),center.value,span.value,viewAspect(),latitudeScale.value)-mapTilePriority(tileBounds(b),center.value,span.value,viewAspect(),latitudeScale.value));
  for(const entry of ordered) {
    const id=`${lod}:${entry.x}_${entry.z}`;
    visible.add(id);
    const tile=tiles.get(id)??entry;
    tiles.delete(id);tiles.set(id,tile);
  }
  // source.sync can invalidate synchronously inside the first request. Publish
  // the complete target set first so even newly entered tiles get refreshed.
  visibleTileKeys = visible;
  for (const id of visible) {
    const tile = tiles.get(id);
    if (tile) jobs.push(loadTile(tile));
  }
  // Existing coarser imagery stays in the cache and remains visible during refinement.
  const evict = surfaceRetentionEvictions([...tiles].map(([id,tile])=>({id,inView:inView(tile),required:visible.has(id),density:(tile.data?.width ?? tile.requestedPixels ?? 0)/(128*2**tile.lod)})),MAX_CACHE_TILES);
  for (const id of evict) {const tile=tiles.get(id);if(tile) discardTile(tile);tiles.delete(id);}
  updateDiagnostics();
  draw();
  pendingLoad = Promise.allSettled(jobs).then(() => {
    if (revision !== currentRevision || !props.active) return;
    updateDiagnostics();
    draw();
  });
  return pendingLoad;
}

function stream(): void {
  if (streamTimer !== null) return;
  streamTimer = setTimeout(() => {
    streamTimer = null;
    void load();
  }, 120);
}
function stopCoast(): void {
  if (coastFrame) cancelAnimationFrame(coastFrame);
  coastFrame = 0;
  velocity = { x: 0, y: 0 };
}
function coast(): void {
  if (reducedMotion || Math.hypot(velocity.x, velocity.y) < 0.05) return;
  coastStarted = coastPrevious = performance.now();
  const tick = (now: number) => {
    coastFrame = 0;
    if (!props.active) return;
    const elapsed = Math.max(0, Math.min(48, now - coastPrevious));
    coastPrevious = now;
    const factor = (span.value / Math.max(1, canvas.value?.clientWidth ?? 1)) * panSpeed;
    center.value = viewCenter({
      x: center.value.x - (velocity.x * elapsed * factor) / latitudeScale.value,
      z: center.value.z - velocity.y * elapsed * factor,
    });
    const decay = Math.exp(-elapsed / 130);
    velocity.x *= decay;
    velocity.y *= decay;
    draw();
    stream();
    if (now - coastStarted < 650 && Math.hypot(velocity.x, velocity.y) > 0.03)
      coastFrame = requestAnimationFrame(tick);
    else {
      stopCoast();
      void load();
    }
  };
  coastFrame = requestAnimationFrame(tick);
}
function applySpan(requested: number): void {
  if (!props.active) return;
  stopCoast();
  if (
    props.zoomOutEnabled &&
    !zoomOutLatched &&
    span.value >= returnSpan.value * 0.98 &&
    requested > returnSpan.value * 1.08
  ) {
    zoomOutLatched = true;
    emit('zoomout', { ...center.value }, span.value);
  }
  span.value = Math.max(
    Math.min(16 * latitudeScale.value, returnSpan.value / 32),
    Math.min(returnSpan.value, requested)
  );
  if (span.value < returnSpan.value * 0.87) zoomOutLatched = false;
  void load();
  draw();
}
function zoom(factor: number): void {
  if (props.externalZoom) return emit('zoom', factor);
  applySpan(span.value * factor);
}
function wheel(event: WheelEvent): void {
  if (props.externalZoom) return;
  if (event.deltaY) zoom(event.deltaY > 0 ? 1.2 : 1 / 1.2);
}
function down(event: PointerEvent): void {
  if (!props.active || event.button !== 0 || !canvas.value) return;
  stopCoast();
  lastPan = { x: event.clientX, y: event.clientY, time: performance.now() };
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  captureControlPointer(event, canvas.value);
  if (pointers.size >= 2) {
    pinch = { distance: pointerDistance(), span: span.value };
    drag = null;
    return;
  }
  drag = { x: event.clientX, y: event.clientY, center: { ...center.value }, moved: false };
}
function move(event: PointerEvent): void {
  if (!pointers.has(event.pointerId)) return;
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (pinch && pointers.size >= 2) {
    const distance = pointerDistance();
    if (distance > 0 && pinch.distance > 0) applySpan((pinch.span * pinch.distance) / distance);
    draw();
    return;
  }
  if (!drag || !canvas.value) return;
  if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 5) drag.moved = true;
  if (!drag.moved) return;
  center.value = viewCenter({
    x:
      drag.center.x -
      (((event.clientX - drag.x) / canvas.value.clientWidth) * span.value * panSpeed) /
        latitudeScale.value,
    z:
      drag.center.z - ((event.clientY - drag.y) / canvas.value.clientWidth) * span.value * panSpeed,
  });
  const now = performance.now(),
    elapsed = Math.max(8, now - lastPan.time);
  velocity = {
    x: Math.max(-2.5, Math.min(2.5, (event.clientX - lastPan.x) / elapsed)),
    y: Math.max(-2.5, Math.min(2.5, (event.clientY - lastPan.y) / elapsed)),
  };
  lastPan = { x: event.clientX, y: event.clientY, time: now };
  draw();
  stream();
}
function up(event: PointerEvent): void {
  pointers.delete(event.pointerId);
  if (pinch) {
    if (pointers.size < 2) pinch = null;
    drag = null;
    void load();
    return;
  }
  if (!drag || !canvas.value) return;
  if (!drag.moved) {
    const rect = canvas.value.getBoundingClientRect();
    if (Math.abs(event.clientY - rect.top - rect.height / 2) <= rect.height / 2) {
      const projected =
        props.globeAvailable && detailSpan.value > 256
          ? props.projectedPick?.(
              (event.clientX - rect.left) / rect.width,
              (event.clientY - rect.top) / rect.height
            )
          : undefined;
      if (props.globeAvailable && detailSpan.value > 256 && !projected) {
        drag = null;
        return;
      }
      if (projected) {
        emit('select', projected.point, projected.siteId);
        drag = null;
        return;
      }
      const point = clampPoint({
        x:
          center.value.x +
          (((event.clientX - rect.left - rect.width / 2) / rect.width) * span.value) /
            latitudeScale.value,
        z:
          center.value.z + ((event.clientY - rect.top - rect.height / 2) / rect.width) * span.value,
      });
      const site = props.structures
        ? props.sites.find((site) => {
            const p = screen(site.position, rect.width, rect.height);
            return (
              Math.hypot(p.x - (event.clientX - rect.left), p.y - (event.clientY - rect.top)) <= 14
            );
          })
        : undefined;
      emit('select', site?.position ?? point, site?.id);
    }
  }
  const wasDrag = drag.moved;
  drag = null;
  if (wasDrag && performance.now() - lastPan.time < 100) coast();
  void load();
}
watch(
  () => props.focus,
  (point) => {
    stopCoast();
    center.value = viewCenter(point);
    void load();
  }
);
watch(
  () => [
    props.selected,
    props.player,
    props.waypoint,
    props.landingTarget,
    props.entrances,
    props.wrecks,
    props.level,
    props.water,
    props.patches,
    props.structures,
    props.sites,
  ],
  draw
);
watch(
  () => [props.patches, props.water, props.level],
  () => {
    tileKey = '';
    refinement.cancel();
    for (const tile of tiles.values()) {
      tile.stale = true;
      tile.invalidated = true;
      tile.attempted = false;
      tile.controller?.abort();
    }
    void load();
    draw();
  }
);
function prepareView(point: MapPoint, requestedSpan?: number): Promise<void> {
  stopCoast();
  center.value = viewCenter(point);
  span.value = requestedSpan ?? props.initialSpan;
  returnSpan.value = span.value;
  zoomOutLatched = false;
  const ready = load();
  draw();
  return Promise.all([props.globeAvailable ? Promise.resolve() : overview.load(), ready]).then(
    () => undefined
  );
}
function cancelGesture(): void {
  pointers.clear();
  pinch = null;
  drag = null;
  stopCoast();
}
function setViewSpan(requested: number): void {
  if (!props.active || !Number.isFinite(requested)) return;
  stopCoast();
  span.value = Math.max(16 * latitudeScale.value, requested);
  void load();
  draw();
}
defineExpose({
  getLiveMapDiagnostics: () => ({ ...mapDiagnostics.value, lod: visibleLod.value }),
  getViewCenter: () => ({ ...center.value }),
  getSpan: () => span.value,
  setViewSpan,
  cancelGesture,
  prepareView,
});
watch(
  () => props.active,
  (active) => {
    if (active) {
      resize();
      void load();
    } else {
      cancelDraw();
      pointers.clear();
      pinch = null;
      drag = null;
      revision++;
      refinement.cancel();
      stopCoast();
      if (streamTimer !== null) clearTimeout(streamTimer);
      streamTimer = null;
      tiles.forEach((tile) => tile.loading && tile.controller?.abort());
      tileKey = '';
    }
  }
);
onMounted(() => {
  if (!canvas.value) return;
  Object.defineProperty(canvas.value, 'liveMapDiagnostics', {
    configurable: true,
    value: () => ({
      ...mapDiagnostics.value,
      refinementStage: acceptedRefinementStage.value,
      requestedRefinementStage: refinementStage.value,
      pixelCap: maxPixels,
      firstPaintAt,
      tileCount: tiles.size,
      tileRequests: [...tiles].map(([id, tile]) => ({
        id, pixels: tile.requestedPixels, loading: !!tile.loading,
        retryOnCapacity: !!tile.retryOnCapacity, error: tile.error ?? '',
      })),
      renderedTiles: renderedTiles.map(tile=>({...tile,bounds:{...tile.bounds}})),
      renderedView: renderedView && {...renderedView,center:{...renderedView.center}},
      visibleTileCount: visibleTileKeys.size,
      maxVisibleTiles: 9,
      maxTiles: MAX_CACHE_TILES,
      retainedBytes: [...tiles.values()].reduce(
        (sum, row) => sum + (row.data ? row.data.rgba.byteLength + row.data.heights.byteLength + (row.data.unavailable?.byteLength ?? 0) : 0),
        0
      ),
      canvasCount: [...tiles.values()].reduce(
        (sum, row) => sum + Number(!!row.image) + Number(!!row.previousImage),
        0
      ),
      canvasBytes: [...tiles.values()].reduce(
        (sum, row) =>
          sum +
          (row.image ? row.image.width * row.image.height * 4 : 0) +
          (row.previousImage ? row.previousImage.width * row.previousImage.height * 4 : 0),
        0
      ),
      diagnostics: adapter.diagnostics(),
      overview: overview.getDiagnostics(),
    }),
  });
  Object.defineProperty(canvas.value, 'liveMapSnapshot', {
    configurable: true,
    value: () => ({
      diagnostics: adapter.diagnostics(),
      overview: overview.getDiagnostics(),
      view: { ...mapDiagnostics.value, lod: visibleLod.value,renderedTiles:renderedTiles.map(tile=>({...tile,bounds:{...tile.bounds}})),renderedView: renderedView && {...renderedView,center:{...renderedView.center}} },
      tiles: [...tiles.values()].flatMap((tile) =>
        tile.data
          ? [
              {
                key: tile.data.key,
                bounds: { ...tile.data.bounds },
                width: tile.data.width,
                height: tile.data.height,
                revision: tile.data.revision,
                coverage: { ...tile.data.coverage },
                stale: !!tile.stale,
                error: tile.error ?? '',
                heights: tile.data.heights.slice(),
                rgba: tile.data.rgba.slice(),
                unavailable: tile.data.unavailable?.slice(),
              },
            ]
          : []
      ),
    }),
  });
  if (!props.globeAvailable) void overview.load();
  observer = new ResizeObserver(resize);
  observer.observe(canvas.value);
  resize();
  void load();
});
onBeforeUnmount(() => {
  unsubscribeTiles();
  unsubscribeCapacity?.();
  if (dirtyRefreshFrame) cancelAnimationFrame(dirtyRefreshFrame);
  dirtyRefreshFrame=0;
  refinement.cancel();
  if (canvas.value) {
    Reflect.deleteProperty(canvas.value, 'liveMapSnapshot');
    Reflect.deleteProperty(canvas.value, 'liveMapDiagnostics');
  }
  revision++;
  cancelDraw();
  stopCoast();
  if (streamTimer !== null) clearTimeout(streamTimer);
  observer?.disconnect();
  tiles.forEach(discardTile);
  tiles.clear();
  visibleTileKeys.clear();
  overview.dispose();
});
</script>

<style scoped>
.surface-survey.has-globe {
  background: transparent;
}
.surface-survey {
  position: absolute;
  inset: 0;
  background: #111b25;
}
canvas {
  display: block;
  width: 100%;
  height: 100%;
  touch-action: none;
  cursor: grab;
}
canvas:active {
  cursor: grabbing;
}
.survey-toolbar {
  position: absolute;
  top: 18px;
  left: 18px;
  display: flex;
  align-items: center;
  gap: 10px;
  color: #dbe9ed;
  font: 12px monospace;
}
.survey-toolbar button {
  background: #142534;
  color: white;
  border: 1px solid #526878;
  border-radius: 5px;
  width: 44px;
  height: 44px;
  flex-shrink: 0;
  cursor: pointer;
}
.survey-legend {
  position: relative;
}
.survey-legend summary {
  display: list-item;
  cursor: pointer;
  box-sizing: border-box;
  min-height: 44px;
  padding: 13px 8px;
  border-radius: 5px;
  border: 1px solid #526878;
  background: #142534;
}
.survey-legend > div {
  position: absolute;
  top: 48px;
  right: 0;
  width: min(240px, 68vw);
  padding: 8px;
  background: #102331f5;
  line-height: 1.4;
  border-radius: 5px;
}
.survey-legend p {
  margin: 0;
}
.survey-legend p + p {
  margin-top: 6px;
}
.survey-status {
  position: absolute;
  bottom: 12px;
  left: 18px;
  right: 18px;
  color: #b9ced6;
  background: #101c28de;
  padding: 9px;
  font: 11px/1.5 monospace;
  pointer-events: none;
}
@media (pointer: coarse), (max-width: 540px) {
  .survey-toolbar {
    top: 10px;
    left: 12px;
    right: 12px;
    gap: 8px;
  }
  .survey-toolbar > span {
    font-size: 10px;
    line-height: 1.5;
  }
  .survey-status {
    left: 10px;
    right: 10px;
    bottom: 0;
    font-size: 9px;
    padding: 6px;
  }
}
</style>
