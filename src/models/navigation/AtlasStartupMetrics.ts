type Stage = 'engine' | 'globe-mesh' | 'overview-texture' | 'stars' | 'overview-upload';
interface Sample {
  count: number;
  totalMs: number;
  maxMs: number;
  lastMs: number;
}
/** Bounded attribution counters; elapsed setup/first-frame time is not a device benchmark. */
export class AtlasStartupMetrics {
  private readonly samples = new Map<Stage, Sample>();
  private readonly began: number;
  private firstFrameMs: number | null = null;
  constructor(private readonly now: () => number = () => performance.now()) {
    this.began = now();
  }
  measure<T>(name: Stage, work: () => T): T {
    const start = this.now();
    try {
      return work();
    } finally {
      const end = this.now(),
        ms = Math.max(0, end - start);
      const old = this.samples.get(name) ?? { count: 0, totalMs: 0, maxMs: 0, lastMs: 0 };
      this.samples.set(name, {
        count: old.count + 1,
        totalMs: old.totalMs + ms,
        maxMs: Math.max(old.maxMs, ms),
        lastMs: ms,
      });
      const label = `atlas:startup:${name}`;
      performance.clearMeasures?.(label);
      performance.measure?.(label, { start, end });
    }
  }
  firstFrame(): void {
    if (this.firstFrameMs === null) this.firstFrameMs = Math.max(0, this.now() - this.began);
  }
  diagnostics() {
    return {
      firstFrameMs: this.firstFrameMs,
      stages: Object.fromEntries([...this.samples].map(([name, value]) => [name, { ...value }])),
    };
  }
}
