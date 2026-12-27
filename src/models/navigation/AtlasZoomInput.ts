export interface AtlasZoomInputOptions {
  readSpan: () => number;
  applySpan: (span: number) => void;
  limits?: () => { min: number; max: number };
}

/** Positive wheel motion zooms outward, in CSS-pixel-equivalent units. */
export function normalizeWheelDelta(deltaY: number, deltaMode = 0, viewportHeight = 1): number {
  if (!Number.isFinite(deltaY)) return 0;
  const multiplier = deltaMode === 1 ? 40 : deltaMode === 2 ? viewportHeight : 1;
  if (!Number.isFinite(multiplier) || multiplier <= 0) return 0;
  return Math.max(-Number.MAX_VALUE, Math.min(Number.MAX_VALUE, deltaY * multiplier));
}

/** Keep one instance for the atlas lifetime, independently of its active renderer. */
export class AtlasZoomInput {
  private target: number | null = null;
  private frame: number | null = null;
  private previous = 0;
  private disposed = false;

  constructor(private readonly options: AtlasZoomInputOptions) {}

  private bounds(): { min: number; max: number } {
    const supplied = this.options.limits?.();
    const min = supplied && Number.isFinite(supplied.min) && supplied.min > 0 ? supplied.min : 1e-6;
    const max =
      supplied && Number.isFinite(supplied.max) && supplied.max > 0
        ? Math.max(min, supplied.max)
        : Number.MAX_VALUE;
    return { min, max };
  }

  wheel(deltaY: number, deltaMode = 0, viewportHeight = 1): void {
    if (this.disposed) return;
    const delta = normalizeWheelDelta(deltaY, deltaMode, viewportHeight);
    if (!delta) return;
    const base = this.target ?? this.options.readSpan();
    if (!Number.isFinite(base) || base <= 0) return;
    const { min, max } = this.bounds();
    // Clamp in log space so even a large valid wheel delta cannot overflow.
    const logTarget = Math.log(base) + delta * 0.0015;
    this.target =
      logTarget >= Math.log(max) ? max : logTarget <= Math.log(min) ? min : Math.exp(logTarget);
    if (this.frame === null) {
      this.previous = performance.now();
      this.schedule();
    }
  }

  private schedule(): void {
    if (this.disposed || this.target === null || this.frame !== null) return;
    this.frame = requestAnimationFrame((now) => {
      this.frame = null;
      if (this.disposed || this.target === null) return;
      const actual = this.options.readSpan();
      if (!Number.isFinite(actual) || actual <= 0) return this.cancel();
      const { min, max } = this.bounds();
      const target = Math.max(min, Math.min(max, this.target));
      this.target = target;
      const current = Math.max(min, Math.min(max, actual));
      const elapsed = Math.max(0, now - this.previous);
      this.previous = now;
      let next = current + (target - current) * (1 - Math.exp(-elapsed / 40));
      if (Math.abs(target - next) <= Math.max(1e-12, target * 1e-8)) {
        next = target;
        this.target = null;
      }
      this.options.applySpan(next);
      this.schedule();
    });
  }

  /** factor = previous finger separation / current separation. */
  pinch(factor: number): void {
    if (this.disposed || !Number.isFinite(factor) || factor <= 0) return;
    this.cancel();
    const current = this.options.readSpan();
    if (!Number.isFinite(current) || current <= 0) return;
    const { min, max } = this.bounds();
    this.options.applySpan(Math.max(min, Math.min(max, current * factor)));
  }

  cancel(): void {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    this.target = null;
  }

  reset(): void {
    this.cancel();
  }

  dispose(): void {
    this.disposed = true;
    this.cancel();
  }
}
