import type { PoseFrame } from '@physiomirror/exercise-engine';

import type { LandmarkFixture } from './fixtureTypes';
import type { PoseSource } from './PoseSource';

/** Timer abstraction so tests can inject fake timers. */
export interface ReplayScheduler {
  setTimeout(cb: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

const defaultScheduler: ReplayScheduler = {
  setTimeout: (cb, ms) => setTimeout(cb, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export interface ReplaySourceOptions {
  /**
   * Playback speed multiplier applied to the recorded `timestampMs` deltas.
   * `1` = real time, `2` = double speed. Pass `'asap'` to deliver every
   * frame synchronously inside {@link ReplaySource.start} — used by tests
   * that pump a whole fixture through an `ExerciseSession` without waiting.
   * In `'asap'` mode `loop` is ignored (it would never yield).
   */
  speed?: number | 'asap';
  /** Restart from frame 0 when the recording ends (timed mode only). */
  loop?: boolean;
  /** Called once when playback reaches the end without looping. */
  onEnd?: () => void;
  /** Timer override for tests. Defaults to the global timers. */
  scheduler?: ReplayScheduler;
}

/**
 * Replays a recorded landmark fixture as a {@link PoseSource}.
 *
 * In timed mode frames are delivered at their recorded pace
 * (`timestampMs` deltas ÷ `speed`); in `'asap'` mode the whole fixture is
 * emitted synchronously when `start()` is called.
 */
export class ReplaySource implements PoseSource {
  private readonly frames: PoseFrame[];
  private readonly options: ReplaySourceOptions;
  private readonly scheduler: ReplayScheduler;
  private readonly listeners = new Set<(frame: PoseFrame) => void>();

  private running = false;
  private index = 0;
  private timer: unknown = null;
  private donePromise: Promise<void> | null = null;
  private resolveDone: (() => void) | null = null;

  constructor(fixture: LandmarkFixture, options: ReplaySourceOptions = {}) {
    this.frames = fixture.frames;
    this.options = options;
    this.scheduler = options.scheduler ?? defaultScheduler;
  }

  /** Resolves when playback finishes (never in loop mode). */
  get done(): Promise<void> {
    this.donePromise ??= new Promise((resolve) => {
      this.resolveDone = resolve;
    });
    return this.donePromise;
  }

  onFrame(callback: (frame: PoseFrame) => void): () => void {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  }

  start(): Promise<void> {
    if (this.running) return Promise.resolve();
    this.running = true;

    if (this.options.speed === 'asap') {
      // Deliver the entire recording in one synchronous pass — loop is
      // ignored here because it would never yield.
      for (const frame of this.frames) {
        this.emit(frame);
      }
      this.running = false;
      this.finish();
      return Promise.resolve();
    }

    this.index = 0;
    this.deliverNext();
    return Promise.resolve();
  }

  stop(): Promise<void> {
    this.running = false;
    if (this.timer !== null) {
      this.scheduler.clearTimeout(this.timer);
      this.timer = null;
    }
    this.finish();
    return Promise.resolve();
  }

  private finish(): void {
    this.options.onEnd?.();
    this.resolveDone?.();
  }

  /** Emit the current frame and schedule the following one. */
  private deliverNext(): void {
    if (!this.running) return;
    const frame = this.frames[this.index];
    if (frame === undefined) {
      this.running = false;
      this.finish();
      return;
    }
    this.emit(frame);

    this.index += 1;
    if (this.index >= this.frames.length) {
      if (this.options.loop) {
        this.index = 0;
      } else {
        this.running = false;
        this.finish();
        return;
      }
    }
    this.scheduleNext(this.nextDelay());
  }

  private scheduleNext(delayMs: number): void {
    if (!this.running) return;
    this.timer = this.scheduler.setTimeout(() => {
      this.timer = null;
      this.deliverNext();
    }, delayMs);
  }

  /** Recorded gap to the upcoming frame, scaled by the speed multiplier. */
  private nextDelay(): number {
    const speed = this.options.speed;
    const multiplier = typeof speed === 'number' && speed > 0 ? speed : 1;
    const prev = this.frames[this.index - 1];
    const next = this.frames[this.index];
    if (!prev || !next) return 0;
    return Math.max(0, (next.timestampMs - prev.timestampMs) / multiplier);
  }

  private emit(frame: PoseFrame): void {
    for (const cb of [...this.listeners]) {
      cb(frame);
    }
  }
}
