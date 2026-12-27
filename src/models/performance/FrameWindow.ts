export type PerformanceScope = 'surface' | 'globe' | 'survey';
export interface FrameSample {
  frameMs: number;
  elapsedMs: number;
  scope: PerformanceScope;
  sceneScope?: 'surface' | 'globe' | null;
  cpuMs?: number | null;
  gpuMs?: number | null;
  renderMs?: number | null;
  animationMs?: number | null;
  activeMeshMs?: number | null;
  renderTargetsMs?: number | null;
  drawCalls?: number | null;
  activeTriangles?: number | null;
  totalMeshes?: number | null;
  textures?: number | null;
  chunks?: number;
  pendingChunks?: number | null;
  zones?: Record<string, number>;
}
export interface FrameSummary {
  samples: number;
  fps: number | null;
  p50Ms: number | null;
  p95Ms: number | null;
  p99Ms: number | null;
  over16Ms: number;
  over33Ms: number;
  over50Ms: number;
  over100Ms: number;
}
/** Fixed-size ring; statistics are computed on demand, never on the render path. */
export class FrameWindow {
  private data: FrameSample[] = [];
  private next = 0;
  constructor(private capacity = 600) {
    if (!Number.isInteger(capacity) || capacity < 1)
      throw new Error('Frame capacity must be positive');
  }
  add(sample: FrameSample): void {
    if (!Number.isFinite(sample.frameMs) || sample.frameMs <= 0) return;
    if (this.data.length < this.capacity) this.data.push(sample);
    else this.data[this.next] = sample;
    this.next = (this.next + 1) % this.capacity;
  }
  values(): FrameSample[] {
    return this.data.length < this.capacity
      ? this.data.slice()
      : this.data.slice(this.next).concat(this.data.slice(0, this.next));
  }
  clear(): void {
    this.data = [];
    this.next = 0;
  }
  summary(scope?: PerformanceScope): FrameSummary {
    const values = this.values()
      .filter((sample) => !scope || sample.scope === scope)
      .map((sample) => sample.frameMs)
      .sort((a, b) => a - b);
    const count = values.length;
    const rank = (p: number) => (count ? values[Math.max(0, Math.ceil(count * p) - 1)] : null);
    return {
      samples: count,
      fps: count ? (count * 1000) / values.reduce((sum, n) => sum + n, 0) : null,
      p50Ms: rank(0.5),
      p95Ms: rank(0.95),
      p99Ms: rank(0.99),
      over16Ms: values.filter((n) => n > 1000 / 60 + 0.5).length,
      over33Ms: values.filter((n) => n > 1000 / 30 + 0.5).length,
      over50Ms: values.filter((n) => n > 50).length,
      over100Ms: values.filter((n) => n > 100).length,
    };
  }
}
