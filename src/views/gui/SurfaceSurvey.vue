<template>
  <div
    class="surface-survey"
    :class="{ 'has-globe': globeAvailable }"
    :data-detail-span="span / latitudeScale"
    :data-span="span"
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
      <span
        >{{ Math.round(span) }} terrain units across · drag or flick to pan · pinch or ± to zoom ·
        zoom out for planet</span
      >
    </div>
    <p class="survey-status" role="status">
      {{ status }} · Cyan: structures · Green: moss · Ochre: excavation<span v-if="water">
        · Blue: potential inundation</span
      >
    </p>
  </div>
</template>

<script setup lang="ts">
import performanceService from '@/services/PerformanceService';
import { computed, toRaw, ref, watch, onMounted, onBeforeUnmount } from 'vue';
import { clampPoint, chunkAt, type MapPoint, wrap } from '@/models/navigation/AtlasCoordinates';
import {
  buildSurveyPositions,
  sampleSurvey,
  type SurveyTile,
} from '@/models/navigation/SurveyTile';
import { useProductionStore } from '@/stores/productionStore';
import { period, stride } from '@/models/biology/ForestGrid';
import { paintForestTile } from '@/models/navigation/ForestAtlas';
import { useTerrainStore, type TerrainChunkData } from '@/stores/terrainStore';
import WorldManager from '@/models/terrain/WorldManager';
import { SurveyOverview } from '@/models/navigation/SurveyOverview';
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
}
const props = withDefaults(
  defineProps<{
    focus: MapPoint;
    selected: MapPoint;
    sites: Site[];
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
  { active: true, initialSpan: 256, zoomOutEnabled: true, globeAvailable: false }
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
interface LoadedTile extends SurveyTile {
  image?: HTMLImageElement | HTMLCanvasElement;
  requestImage?: HTMLImageElement;
  edits: TerrainChunkData | null;
  flood?: HTMLCanvasElement;
  floodLevel?: number;
  controller?: AbortController;
  loading?: Promise<void>;
  attempted?: boolean;
}
const tiles = new Map<string, LoadedTile>();
const MAX_CACHE_TILES = 16;
const terrain = useTerrainStore();
const production = useProductionStore();
const vegetation = new WeakMap<LoadedTile, { data: string; image: HTMLCanvasElement }>();
watch(() => Math.floor((production.data.biology?.forest?.time ?? -1) / period), draw);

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
    });
  const detailOpacity = Math.max(0, Math.min(1, (768 - detailSpan.value) / 512));
  let imageryBounds: { left: number; top: number; right: number; bottom: number } | null = null;
  ctx.globalAlpha = detailOpacity;
  for (const tile of tiles.values()) {
    if (!detailOpacity) break;
    const p = screen({ x: tile.x * 128 + 64, z: tile.z * 128 + 64 }, width, height);
    const size = (128 / span.value) * width;
    const sizeX = size * latitudeScale.value;
    const left = p.x - sizeX / 2;
    const top = p.y - size / 2;
    if (left + sizeX < 0 || top + size < 0 || left > width || top > height) continue;
    imageryBounds = {
      left: Math.min(imageryBounds?.left ?? left, left),
      top: Math.min(imageryBounds?.top ?? top, top),
      right: Math.max(imageryBounds?.right ?? left + sizeX, left + sizeX),
      bottom: Math.max(imageryBounds?.bottom ?? top + size, top + size),
    };
    ctx.fillStyle = '#513a30';
    ctx.fillRect(left, top, sizeX, size);
    if (
      tile.image &&
      (tile.image instanceof HTMLCanvasElement || (tile.image.complete && tile.image.naturalWidth))
    )
      ctx.drawImage(tile.image, left, top, sizeX, size);
    const bio = toRaw(production.data.biology);
    const data = bio?.forest?.chunks[tile.x + '_' + tile.z];
    if (bio && data) {
      let cached = vegetation.get(tile);
      if (!cached || cached.data !== data) {
        const image = document.createElement('canvas');
        image.width = image.height = stride;
        const context = image.getContext('2d');
        if (context) {
          const pixels = context.createImageData(stride, stride);
          paintForestTile(bio, data, pixels.data);
          context.putImageData(pixels, 0, 0);
          cached = { data, image };
          vegetation.set(tile, cached);
        }
      }
      if (cached) ctx.drawImage(cached.image, left, top, sizeX, size);
    }
    if (props.water && tile.positions) {
      if (!tile.flood || tile.floodLevel !== props.level) {
        const overlay = document.createElement('canvas');
        overlay.width = 64;
        overlay.height = 64;
        const overlayContext = overlay.getContext('2d');
        if (overlayContext) {
          const image = overlayContext.createImageData(64, 64);
          for (let z = 0; z < 64; z++)
            for (let x = 0; x < 64; x++) {
              const h = sampleSurvey(
                tile,
                tile.x * 128 + (x + 0.5) * 2,
                tile.z * 128 + (z + 0.5) * 2
              );
              if (h !== null && h <= props.level) {
                const i = (z * 64 + x) * 4;
                image.data[i] = 35;
                image.data[i + 1] = 148;
                image.data[i + 2] = 207;
                image.data[i + 3] = 153;
              }
            }
          overlayContext.putImageData(image, 0, 0);
        }
        tile.flood = overlay;
        tile.floodLevel = props.level;
      }
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(tile.flood, left, top, sizeX, size);
      ctx.imageSmoothingEnabled = true;
    }
    if (props.patches)
      for (const texel of tile.edits?.splatOverrides ?? []) {
        if (texel.idx < 0 || texel.idx >= 4096) continue;
        const x = texel.idx % 64;
        const z = Math.floor(texel.idx / 64);
        if (texel.g > 0) {
          ctx.fillStyle = `rgba(221, 170, 94, ${(texel.g / 255) * 0.8})`;
          ctx.fillRect(
            left + (x * sizeX) / 64,
            top + (z * size) / 64,
            sizeX / 64 + 0.5,
            size / 64 + 0.5
          );
        }
        if (texel.r > 0) {
          ctx.fillStyle = `rgba(65, 223, 137, ${(texel.r / 255) * 0.85})`;
          ctx.fillRect(
            left + (x * sizeX) / 64,
            top + (z * size) / 64,
            sizeX / 64 + 0.5,
            size / 64 + 0.5
          );
        }
      }
    ctx.strokeStyle = 'rgba(225, 236, 243, .20)';
    ctx.lineWidth = 1;
    ctx.strokeRect(left, top, sizeX, size);
    ctx.fillStyle = '#e6d1b6';
    ctx.font = '11px monospace';
    if (detailSpan.value <= 384)
      ctx.fillText(
        `PATCH ${tile.x}:${tile.z}${tile.positions ? '' : ' · HEIGHT UNKNOWN'}`,
        left + 8,
        top + 18
      );
  }
  const detailedCoverage = hasDetailedCoverage(width, height);
  if (props.globeAvailable && imageryBounds && !detailedCoverage) {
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
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(site.yaw);
      ctx.fillStyle = 'rgba(130, 222, 248, .65)';
      ctx.strokeStyle = '#c4f6ff';
      ctx.lineWidth = 1.5;
      ctx.fillRect(-sizeX / 2, -size / 2, sizeX, size);
      ctx.strokeRect(-sizeX / 2, -size / 2, sizeX, size);
      ctx.restore();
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
  emit('viewchange', {
    point: { ...center.value },
    span: span.value,
    covered: detailOpacity === 1 && detailedCoverage,
  });
  reportHeight();
  if (!painted) {
    painted = true;
    emit('ready');
  }
}
function hasDetailedCoverage(width: number, height: number): boolean {
  const halfX = span.value / latitudeScale.value / 2;
  const halfZ = (span.value * height) / width / 2;
  if (center.value.z - halfZ < 0 || center.value.z + halfZ >= WorldManager.WORLD_HEIGHT)
    return false;
  const x0 = Math.floor((center.value.x - halfX) / 128),
    x1 = Math.floor((center.value.x + halfX) / 128);
  const z0 = Math.floor((center.value.z - halfZ) / 128),
    z1 = Math.floor((center.value.z + halfZ) / 128);
  if ((x1 - x0 + 1) * (z1 - z0 + 1) > MAX_CACHE_TILES) return false;
  for (let z = z0; z <= z1; z++)
    for (let x = x0; x <= x1; x++) {
      const tile = tiles.get(`${wrap(x, 144)}_${z}`);
      if (!tile?.image || !tile.positions) return false;
    }
  return true;
}
function reportHeight(): void {
  const chunk = chunkAt(props.selected);
  const tile = tiles.get(chunk.id);
  emit(
    'height',
    props.selected,
    tile ? sampleSurvey(tile, props.selected.x, props.selected.z) : null,
    tile?.source ?? 'unavailable'
  );
}
function resize(): void {
  if (!canvas.value) return;
  canvas.value.width = Math.max(1, canvas.value.clientWidth);
  canvas.value.height = Math.max(1, canvas.value.clientHeight);
  draw();
}
function discardTile(tile: LoadedTile): void {
  tile.controller?.abort();
  if (tile.requestImage) tile.requestImage.src = '';
}
function loadTile(tile: LoadedTile): Promise<void> {
  if (tile.loading && !tile.controller?.signal.aborted) return tile.loading;
  if (tile.attempted && !tile.controller?.signal.aborted) return Promise.resolve();
  const request = new AbortController();
  tile.controller = request;
  const { signal } = request;
  let finishImage: () => void;
  const imageReady = new Promise<void>((resolve) => {
    finishImage = resolve;
  });
  const image = new Image();
  tile.requestImage = image;
  const finish = () => {
    finishImage();
    if (!signal.aborted) draw();
  };
  image.onload = () => {
    if (signal.aborted) return finish();
    // Keep decoded cached imagery bounded even if the remote source is enormous.
    const bitmap = document.createElement('canvas');
    const scale = Math.min(1, 512 / image.naturalWidth, 512 / image.naturalHeight);
    bitmap.width = Math.max(1, Math.round(image.naturalWidth * scale));
    bitmap.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = bitmap.getContext('2d');
    if (context) {
      context.drawImage(image, 0, 0, bitmap.width, bitmap.height);
      tile.image = bitmap;
      image.onload = null;
      image.onerror = null;
      image.src = '';
      tile.requestImage = undefined;
    } else tile.image = image;
    finish();
  };
  image.onerror = finish;
  signal.addEventListener(
    'abort',
    () => {
      if (tile.requestImage === image) {
        image.src = '';
        tile.requestImage = undefined;
      }
      finishImage();
    },
    { once: true }
  );
  image.src = `https://ashmartian.com/mars/patch_${tile.z}_${tile.x}_color.jpg`;
  const heightReady = (async () => {
    tile.edits = await terrain.loadPersistedChunk(`${tile.x}_${tile.z}`);
    if (signal.aborted) return;
    const live = window.terrainManager?.loadedChunks.get(`${tile.x}_${tile.z}`);
    const positions = live?.getMutablePositions();
    if (positions && live) {
      tile.positions = positions.slice();
      tile.resolution = live.getResolution();
      tile.source = 'live terrain';
    } else {
      try {
        const response = await fetch(`https://ashmartian.com/mars/patch_${tile.z}_${tile.x}.raw`, {
          signal,
        });
        if (!response.ok) throw new Error('Heightmap unavailable');
        const grid = buildSurveyPositions(await response.arrayBuffer(), tile.x, tile.z, tile.edits);
        if (signal.aborted) return;
        if (grid.resolution !== 128) throw new Error('Unverified terrain resolution');
        tile.positions = grid.positions;
        tile.resolution = grid.resolution;
        tile.source = 'heightmap';
      } catch {
        /* Unknown height remains unknown. */
      }
    }
    if (!signal.aborted) draw();
  })();
  const timeout = window.setTimeout(() => request.abort(), 8000);
  const pending = Promise.allSettled([heightReady, imageReady]).then(() => {
    window.clearTimeout(timeout);
    if (tile.controller === request) {
      tile.loading = undefined;
      tile.attempted = !signal.aborted;
    }
  });
  tile.loading = pending;
  return pending;
}
function load(): Promise<void> {
  if (!props.active) return Promise.resolve();
  if (detailSpan.value > 768) {
    status.value = 'Planetary overview · zoom closer for chunk imagery and edited elevation';
    tileKey = '';
    draw();
    return Promise.resolve();
  }
  const chunk = chunkAt(center.value);
  if (tileKey === chunk.id) {
    draw();
    return pendingLoad;
  }
  tileKey = chunk.id;
  const currentRevision = ++revision;
  status.value = 'Loading surface survey';
  const visible = new Set<string>();
  const jobs: Promise<void>[] = [];
  for (let dz = -1; dz <= 1; dz++)
    for (let dx = -1; dx <= 1; dx++) {
      const x = wrap(chunk.x + dx, 144),
        z = chunk.z + dz;
      if (z < 0 || z >= 72) continue;
      const key = `${x}_${z}`;
      visible.add(key);
      const tile = tiles.get(key) ?? {
        x,
        z,
        positions: null,
        resolution: 128,
        source: 'unavailable',
        edits: null,
      };
      tiles.delete(key);
      tiles.set(key, tile);
      jobs.push(loadTile(tile));
    }
  for (const [key, tile] of tiles) {
    if (tiles.size <= MAX_CACHE_TILES) break;
    if (!visible.has(key)) {
      discardTile(tile);
      tiles.delete(key);
    }
  }
  draw();
  pendingLoad = Promise.allSettled(jobs).then(() => {
    if (revision !== currentRevision || !props.active) return;
    const known = [...visible].filter((key) => tiles.get(key)?.positions).length;
    status.value = `${known}/${visible.size} elevation tiles available; imagery may be unavailable`;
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
  canvas.value.setPointerCapture(event.pointerId);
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
  () => [props.selected, props.level, props.water, props.patches, props.structures, props.sites],
  draw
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
  if (!props.globeAvailable) void overview.load();
  observer = new ResizeObserver(resize);
  observer.observe(canvas.value);
  resize();
  void load();
});
onBeforeUnmount(() => {
  revision++;
  cancelDraw();
  stopCoast();
  if (streamTimer !== null) clearTimeout(streamTimer);
  observer.disconnect();
  tiles.forEach(discardTile);
  tiles.clear();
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
  .survey-toolbar span {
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
