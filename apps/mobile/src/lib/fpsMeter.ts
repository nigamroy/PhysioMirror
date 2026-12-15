/**
 * Rolling-window frame-rate meter (P8 dev overlay): the exercise screen pushes
 * every frame the PoseSource delivers and samples the rate over the trailing
 * window. No deps — wall-clock timestamps only.
 */
export class FpsMeter {
  private stamps: number[] = [];

  constructor(private readonly windowMs = 2000) {}

  /** Record one delivered frame (pass `Date.now()`). */
  push(timestampMs: number): void {
    this.stamps.push(timestampMs);
  }

  /** Frames per second over the trailing window ending at `nowMs`. */
  sample(nowMs: number): number {
    const cutoff = nowMs - this.windowMs;
    let first = 0;
    while (first < this.stamps.length && this.stamps[first] <= cutoff) first += 1;
    if (first > 0) this.stamps = this.stamps.slice(first);
    return (this.stamps.length * 1000) / this.windowMs;
  }
}
