/** RAF alone runs before paint. Its following task lets the browser paint first. */
export class AtlasPaintYield {
  readonly ready: Promise<boolean>;
  private resolve!: (painted: boolean) => void;
  private frame: number | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private settled = false;
  constructor() {
    this.ready = new Promise((resolve) => {
      this.resolve = resolve;
    });
    this.frame = requestAnimationFrame(() => {
      this.frame = undefined;
      if (this.settled) return;
      this.timer = setTimeout(() => {
        this.timer = undefined;
        this.finish(true);
      }, 0);
    });
  }
  private finish(painted: boolean) {
    if (!this.settled) {
      this.settled = true;
      this.resolve(painted);
    }
  }
  cancel(): void {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.frame = undefined;
    this.timer = undefined;
    this.finish(false);
  }
}
