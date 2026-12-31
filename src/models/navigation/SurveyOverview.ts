import WorldManager from '@/models/terrain/WorldManager';
import type { MapPoint } from './AtlasCoordinates';
import { getLiveMapTileAdapter, type LiveMapTile, type LiveMapRequest } from './LiveMapTileAdapter';

interface OverviewOptions {
  paint?: boolean;
  seaLevel?: number;
}
export type MapRefinementStage = 'coarse' | 'native' | 'fine';
export function cachedMapRefinementPixels(
  adapter: { peek: (request: LiveMapRequest) => LiveMapTile | undefined },
  requests: LiveMapRequest[],
  cap: 128 | 256
): number {
  if (!requests.length) return 0;
  for (const pixels of cap === 128 ? ([128] as const) : ([256, 128] as const))
    if (requests.every((request) => !!adapter.peek({ ...request, pixels }))) return pixels;
  return 0;
}
/** Real source refinement after a stable view; never manufactures visual detail. */
export class MapDwellRefinement {
  private key = '';
  private timers: ReturnType<typeof setTimeout>[] = [];
  private epoch = 0;
  stage: MapRefinementStage = 'coarse';
  constructor(
    private readonly apply: (
      stage: MapRefinementStage,
      pixels: 64 | 128 | 256,
      epoch: number
    ) => void,
    private readonly maxPixels: 128 | 256 = 256
  ) {}
  move(key: string, cachedPixels = 0): void {
    if (key === this.key) return;
    this.cancel();
    this.key = key;
    const epoch = this.epoch;
    const apply = (stage: MapRefinementStage, pixels: 64 | 128 | 256) => {
      if (epoch === this.epoch) {
        this.stage = stage;
        this.apply(stage, pixels, epoch);
      }
    };
    if (cachedPixels >= this.maxPixels) {
      apply(this.maxPixels === 256 ? 'fine' : 'native', this.maxPixels);
      return;
    }
    apply(cachedPixels >= 128 ? 'native' : 'coarse', cachedPixels >= 128 ? 128 : 64);
    if (cachedPixels < 128) this.timers.push(setTimeout(() => apply('native', 128), 250));
    if (this.maxPixels === 256) this.timers.push(setTimeout(() => apply('fine', 256), 750));
  }
  cancel(): void {
    this.epoch++;
    this.timers.forEach(clearTimeout);
    this.timers = [];
    this.key = '';
  }
}

/** Geographic procedural overview retained while visible detail or a revised overview loads. */
export class SurveyOverview {
  private color: HTMLCanvasElement | null = null;
  private previousColor: HTMLCanvasElement | null = null;
  private heights: Float32Array | null = null;
  private waterMask: HTMLCanvasElement | null = null;
  private maskLevel: number | null = null;
  private acceptedAt = 0;
  private pending: Promise<void> | null = null;
  private request: AbortController | null = null;
  private requestKey = '';
  private options: OverviewOptions = {};
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;
  private fadeFrame = 0;
  private disposed = false;
  private started = false;
  private readonly adapter = getLiveMapTileAdapter();
  private readonly unsubscribe: () => void;
  private latest: Pick<LiveMapTile, 'revision' | 'coverage' | 'waterMode'> | null = null;
  private incomplete = true;
  private error = '';
  constructor(private redraw: () => void) {
    this.unsubscribe = this.adapter.subscribe(() => {
      // The globe may own every coarse frame. A never-used 2D fallback has no
      // image to invalidate and must not compete for global bake work or memory.
      if (this.disposed || !this.started) return;
      clearTimeout(this.refreshTimer);
      this.refreshTimer = setTimeout(() => {
        this.requestKey = '';
        if (!this.disposed) void this.load(this.options);
      }, 120);
    });
  }

  load(options: OverviewOptions = this.options): Promise<void> {
    if (this.disposed) return Promise.resolve();
    // Keep validation/error reporting in the adapter, but an invalid explicit
    // request must not activate ongoing source-driven overview work.
    if (options.seaLevel === undefined || Number.isFinite(options.seaLevel)) this.started = true;
    this.options = { ...options };
    const invalidLevel = options.seaLevel !== undefined && !Number.isFinite(options.seaLevel);
    const key = `${options.paint !== false}:${invalidLevel ? 'invalid' : 'dry-base'}`;
    if (key === this.requestKey) return this.pending ?? Promise.resolve();
    this.requestKey = key;
    this.incomplete = true;
    this.error = '';
    this.request?.abort();
    const request = new AbortController();
    this.request = request;
    const pending = this.adapter
      .overview(
        {
          width: 1152,
          height: 576,
          paint: options.paint !== false,
          ...(invalidLevel ? { seaLevel: options.seaLevel } : {}),
        },
        request.signal
      )
      .then((tile) => {
        if (this.disposed || request.signal.aborted || this.request !== request) return;
        if (!tile.coverage.native && !tile.coverage.overview) {
          this.error = 'Overview elevation source unavailable';
          this.redraw();
          return;
        }
        const bitmap = document.createElement('canvas');
        bitmap.width = tile.width;
        bitmap.height = tile.height;
        const ctx = bitmap.getContext('2d');
        if (!ctx) return;
        const pixels = ctx.createImageData(tile.width, tile.height);
        pixels.data.set(tile.rgba);
        ctx.putImageData(pixels, 0, 0);
        this.previousColor = this.color;
        this.color = bitmap;
        this.heights = tile.heights.slice();
        this.waterMask = null;
        this.maskLevel = null;
        this.latest = {
          revision: tile.revision,
          coverage: { ...tile.coverage },
          waterMode: tile.waterMode,
        };
        this.incomplete = false;
        this.acceptedAt = performance.now();
        this.redraw();
      })
      .catch((error) => {
        if (!this.disposed && !request.signal.aborted && this.request === request) {
          this.error = error instanceof Error ? error.message : 'Overview refresh incomplete';
          this.redraw();
        }
      })
      .finally(() => {
        if (this.request === request) {
          this.pending = null;
          if (!this.disposed) this.redraw();
        }
      });
    this.pending = pending;
    return pending;
  }

  getDiagnostics() {
    return {
      source: 'procedural-elevation',
      revision: this.latest?.revision ?? 0,
      coverage: this.latest?.coverage ?? { native: 0, overview: 0, missing: 0 },
      waterMode: this.options.seaLevel !== undefined ? 'sea-preview' : 'none',
      stale: this.incomplete,
      pending: !!this.pending,
      error: this.error,
      retainedRGBAHeightBytes: this.heights?.byteLength ?? 0,
      canvasCount: Number(!!this.color) + Number(!!this.previousColor) + Number(!!this.waterMask),
      canvasBytes:
        (this.color ? this.color.width * this.color.height * 4 : 0) +
        (this.previousColor ? this.previousColor.width * this.previousColor.height * 4 : 0) +
        (this.waterMask ? this.waterMask.width * this.waterMask.height * 4 : 0),
    };
  }

  /** Planning water is presentation over a retained dry source, never stale baked RGB. */
  private previewMask(level: number): HTMLCanvasElement | null {
    if (!this.color || !this.heights || !Number.isFinite(level)) return null;
    if (this.waterMask && this.maskLevel === level) return this.waterMask;
    const mask = this.waterMask ?? document.createElement('canvas');
    mask.width = this.color.width;
    mask.height = this.color.height;
    const ctx = mask.getContext('2d');
    if (!ctx) return null;
    const pixels = ctx.createImageData(mask.width, mask.height);
    for (let i = 0; i < this.heights.length; i++) {
      const h = this.heights[i];
      if (Number.isFinite(h) && h <= level) {
        const offset = i * 4;
        pixels.data[offset] = 35;
        pixels.data[offset + 1] = 148;
        pixels.data[offset + 2] = 207;
        pixels.data[offset + 3] = 166;
      }
    }
    ctx.putImageData(pixels, 0, 0);
    this.waterMask = mask;
    this.maskLevel = level;
    return mask;
  }

  draw(
    context: CanvasRenderingContext2D,
    options: {
      center: MapPoint;
      span: number;
      latitudeScale: number;
      width: number;
      height: number;
      water: boolean;
      level: number;
      patches?: boolean;
    }
  ): void {
    const { center, span, latitudeScale, width, height, water, level } = options;
    void this.load({ paint: options.patches !== false, ...(water ? { seaLevel: level } : {}) });
    const mask = water ? this.previewMask(level) : null;
    const worldWidth = WorldManager.WORLD_WIDTH,
      worldHeight = WorldManager.WORLD_HEIGHT;
    const pixelsPerUnit = width / span;
    const leftWorld = center.x - span / latitudeScale / 2;
    const rightWorld = center.x + span / latitudeScale / 2;
    const fade = this.previousColor
      ? Math.min(1, Math.max(0, (performance.now() - this.acceptedAt) / 180))
      : 1;
    const alpha = context.globalAlpha ?? 1;
    for (
      let copy = Math.max(
        Math.floor(leftWorld / worldWidth),
        Math.floor(center.x / worldWidth) - 1
      );
      copy <= Math.min(Math.floor(rightWorld / worldWidth), Math.floor(center.x / worldWidth) + 1);
      copy++
    ) {
      const left = width / 2 + (copy * worldWidth - center.x) * pixelsPerUnit * latitudeScale;
      const top = height / 2 - center.z * pixelsPerUnit;
      const drawWidth = worldWidth * pixelsPerUnit * latitudeScale,
        drawHeight = worldHeight * pixelsPerUnit;
      context.globalAlpha = alpha;
      if (this.previousColor)
        context.drawImage(this.previousColor, left, top, drawWidth, drawHeight);
      context.globalAlpha = alpha * fade;
      if (this.color) context.drawImage(this.color, left, top, drawWidth, drawHeight);
      context.globalAlpha = alpha;
      if (mask) context.drawImage(mask, left, top, drawWidth, drawHeight);
    }
    context.globalAlpha = alpha;
    if (fade === 1) this.previousColor = null;
    else if (!this.fadeFrame)
      this.fadeFrame = requestAnimationFrame(() => {
        this.fadeFrame = 0;
        if (!this.disposed) this.redraw();
      });
  }

  dispose(): void {
    this.disposed = true;
    this.request?.abort();
    this.unsubscribe();
    clearTimeout(this.refreshTimer);
    if (this.fadeFrame) cancelAnimationFrame(this.fadeFrame);
    this.color = this.previousColor = null;
    this.latest = null;
    this.heights = null;
    this.waterMask = null;
  }
}
