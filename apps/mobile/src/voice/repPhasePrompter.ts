import type { RepState } from '@physiomirror/exercise-engine';

/**
 * Spoken movement prompts that follow the rep state machine, so the user
 * hears WHAT to do next: "Rise up onto your toes" at rest → "Hold it there"
 * on reaching the target → "Slowly lower your heels" once the hold (the
 * plan's hold time, tracked by the screen) is done. Each prompt is offered
 * at most once per rep; the voice cue engine still rate-limits and lets
 * safety/form cues interrupt.
 *
 * Wording is generic movement guidance (`phaseCue.*`), never a threshold.
 */
export interface RepPhaseTickInput {
  state: RepState;
  /** Hold time left in ms while holding (null when not holding). */
  holdRemainingMs: number | null;
  repCount: number;
}

type Stage = 'go' | 'hold' | 'back';

export class RepPhasePrompter {
  private said = new Set<Stage>();
  private prevState: RepState | null = null;

  /**
   * @param exerciseId definition id — picks `phaseCue.<id>.go/back` wording.
   * @param hasKey i18n existence check (falls back to generic `phaseCue.*`).
   */
  constructor(
    private readonly exerciseId: string,
    private readonly hasKey: (key: string) => boolean,
  ) {}

  /** Returns the i18n key to speak for this frame, or null. */
  tick({ state, holdRemainingMs }: RepPhaseTickInput): string | null {
    const prev = this.prevState;
    this.prevState = state;
    // Any return to rest starts a new cycle — completed, aborted, or a
    // rep_complete tick the caller never saw.
    if (state === 'rep_complete' || (state === 'idle' && prev !== null && prev !== 'idle')) {
      this.said.clear();
    }
    if (state === 'rep_complete') return null;
    if (state === 'idle') return this.once('go');
    if (state === 'holding') {
      if (holdRemainingMs !== null && holdRemainingMs <= 0) return this.once('back');
      return this.once('hold');
    }
    if (state === 'returning') return this.once('back');
    return null;
  }

  private once(stage: Stage): string | null {
    if (this.said.has(stage)) return null;
    this.said.add(stage);
    if (stage === 'hold') return 'phaseCue.hold';
    const specific = `phaseCue.${this.exerciseId}.${stage}`;
    return this.hasKey(specific) ? specific : `phaseCue.${stage}`;
  }
}
