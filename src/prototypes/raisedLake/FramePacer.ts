/** A phase-locked render deadline; late callbacks do not permanently lower cadence. */
export class FramePacer {
  private deadline: number | undefined;
  private readonly interval: number;

  constructor(fps = 30) {
    if (!Number.isFinite(fps) || fps <= 0) throw new Error('Invalid render cadence.');
    this.interval = 1000 / fps;
  }

  shouldRender(now: number): boolean {
    if (!Number.isFinite(now)) return false;
    if (this.deadline === undefined) {
      this.deadline = now + this.interval;
      return true;
    }
    if (now + 0.25 < this.deadline) return false;
    // Drop a long hidden/stalled interval instead of rendering a catch-up burst.
    if (now - this.deadline >= this.interval * 2) this.deadline = now + this.interval;
    else this.deadline += this.interval;
    return true;
  }
}
