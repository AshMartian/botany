import WorldManager from '@/models/terrain/WorldManager';
import type { MapPoint } from './AtlasCoordinates';

/** A bounded overview underneath streamed chunks; never stretch a handful of local tiles over a continent. */
export class SurveyOverview {
  private color: HTMLCanvasElement | null = null;
  private heightPixels: Uint8ClampedArray | null = null;
  private flood: HTMLCanvasElement | null = null;
  private floodLevel = NaN;
  private pending: Promise<void> | null = null;
  private requests: { image: HTMLImageElement; finish: () => void }[] = [];
  private disposed = false;
  constructor(private redraw: () => void) {}

  load(): Promise<void> {
    if (this.pending) return this.pending;
    const image = (url: string, decode: (source: HTMLImageElement) => void) =>
      new Promise<void>((resolve) => {
        const source = new Image();
        const finish = () => {
          source.onload = source.onerror = null;
          resolve();
          if (!this.disposed) this.redraw();
        };
        this.requests.push({ image: source, finish });
        source.onload = () => {
          try {
            if (!this.disposed) decode(source);
          } catch {
            /* Overview remains unavailable. */
          }
          source.src = '';
          finish();
        };
        source.onerror = finish;
        source.src = url;
      });
    this.pending = Promise.all([
      image('/resources/images/mars/mars_2k_color.jpg', (source) => {
        const bitmap = document.createElement('canvas');
        const scale = Math.min(1, 2048 / source.naturalWidth, 1024 / source.naturalHeight);
        bitmap.width = Math.max(1, Math.round(source.naturalWidth * scale));
        bitmap.height = Math.max(1, Math.round(source.naturalHeight * scale));
        bitmap.getContext('2d')?.drawImage(source, 0, 0, bitmap.width, bitmap.height);
        this.color = bitmap;
      }),
      image('/resources/images/mars/mars-height-overview.png', (source) => {
        const bitmap = document.createElement('canvas');
        bitmap.width = 576;
        bitmap.height = 288;
        const context = bitmap.getContext('2d');
        if (!context) return;
        // Nearest sampling preserves the PNG's two-byte height encoding.
        context.imageSmoothingEnabled = false;
        context.drawImage(source, 0, 0, bitmap.width, bitmap.height);
        this.heightPixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      }),
    ]).then(() => undefined);
    return this.pending;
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
    }
  ): void {
    const { center, span, latitudeScale, width, height, water, level } = options;
    if (water && this.heightPixels && this.floodLevel !== level) {
      this.flood ??= document.createElement('canvas');
      this.flood.width = 576;
      this.flood.height = 288;
      const ctx = this.flood.getContext('2d');
      if (ctx) {
        const output = ctx.createImageData(576, 288);
        for (let index = 0; index < output.data.length; index += 4) {
          const value =
            ((this.heightPixels[index] * 256 + this.heightPixels[index + 1]) / 65535) * 512;
          if (this.heightPixels[index + 3] && value <= level) {
            output.data[index] = 35;
            output.data[index + 1] = 148;
            output.data[index + 2] = 207;
            output.data[index + 3] = 120;
          }
        }
        ctx.putImageData(output, 0, 0);
        this.floodLevel = level;
      }
    }
    const worldWidth = WorldManager.WORLD_WIDTH,
      worldHeight = WorldManager.WORLD_HEIGHT;
    const pixelsPerUnit = width / span;
    const leftWorld = center.x - span / latitudeScale / 2;
    const rightWorld = center.x + span / latitudeScale / 2;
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
      const drawWidth = worldWidth * pixelsPerUnit * latitudeScale;
      const drawHeight = worldHeight * pixelsPerUnit;
      if (this.color) context.drawImage(this.color, left, top, drawWidth, drawHeight);
      if (water && this.flood) context.drawImage(this.flood, left, top, drawWidth, drawHeight);
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const { image, finish } of this.requests) {
      finish();
      image.src = '';
    }
    this.requests = [];
    this.color = this.flood = null;
    this.heightPixels = null;
  }
}
