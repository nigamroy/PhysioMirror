/**
 * Decides what to SAY while the user is getting into position.
 *
 * The positioning gate only produced on-screen text, so a user facing a
 * back camera (screen turned away) heard nothing and never learned why
 * coaching didn't start. The exercise screen ticks this once a second and
 * forwards any returned i18n key to the voice cue engine.
 */

/** Spoken when no pose has been delivered recently (nobody in view). */
export const NO_PERSON_KEY = 'positioning.step_into_view';

/**
 * An unresolved instruction is repeated after this long. 3 s matches the
 * voice engine's same-cue cooldown (SAME_CUE_COOLDOWN_MS) — anything
 * shorter would be dropped there anyway.
 */
export const POSITIONING_REPEAT_MS = 3000;

export interface PositioningTickInput {
  now: number;
  /** Wall-clock ms of the last delivered pose frame (0 = none yet). */
  lastFrameAt: number;
  /** Current positioning instruction, if the gate has one. */
  instructionKey?: string;
}

export class PositioningPrompter {
  private lastKey: string | null = null;
  private lastAt = Number.NEGATIVE_INFINITY;

  /** @param watchdogMs frame gap after which nobody is considered in view. */
  constructor(private readonly watchdogMs: number) {}

  /** Returns the i18n key to speak now, or null to stay quiet. */
  tick({ now, lastFrameAt, instructionKey }: PositioningTickInput): string | null {
    const noPerson = lastFrameAt <= 0 || now - lastFrameAt > this.watchdogMs;
    const key = noPerson ? NO_PERSON_KEY : (instructionKey ?? null);
    if (key === null) return null;
    if (key === this.lastKey && now - this.lastAt < POSITIONING_REPEAT_MS) return null;
    this.lastKey = key;
    this.lastAt = now;
    return key;
  }
}
