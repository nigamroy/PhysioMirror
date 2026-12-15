/**
 * Cue arbiter (P1-T5): at most one cue at a time, and silence beats a wrong
 * correction.
 *
 * Selection per frame, over the currently-violated constraints:
 *
 * 1. **Suppress self-correction** — a violation whose deviation is shrinking
 *    is already heading to the target; the patient gets no cue for it.
 * 2. **Rank** the rest by fault category: safety 100 > compensation 80 >
 *    form 60 > rom 40 > tempo 20; ties break toward the larger deviation.
 * 3. **Cooldowns** — a cue key cannot be re-raised within
 *    `perCueCooldownMs` (default 5 s) of last being shown, and the displayed
 *    cue cannot *change* more often than `minGapMs` (default 2.5 s). The
 *    currently-active cue is exempt while its violation persists.
 * 4. **Escalation** — after `maxCorrectionsPerRep` (default 3) cue decisions
 *    in one rep, the next correction instead emits a pause-session decision
 *    telling the app to show the demo. `onRepBoundary()` resets the counter.
 *
 * The engine emits {@link CueDecision}/{@link EscalationDecision} objects —
 * rendering and voice are the app layer's job.
 */

import type { FaultCategory } from '@physiomirror/exercise-schema';
import type { ActiveFault, ArbiterResult, CueDecision } from './types.js';

export interface ArbiterOptions {
  /** Minimum ms before the same cueKey may be shown again. Default 5000. */
  perCueCooldownMs?: number;
  /** Minimum ms between cue changes. Default 2500. */
  minGapMs?: number;
  /** Cue decisions allowed per rep before escalation. Default 3. */
  maxCorrectionsPerRep?: number;
}

const DEFAULTS = {
  perCueCooldownMs: 5000,
  minGapMs: 2500,
  maxCorrectionsPerRep: 3,
} satisfies Required<ArbiterOptions>;

/** Category rank per spec: safety 100 > compensation 80 > form 60 > rom 40 > tempo 20. */
const CATEGORY_RANK: Record<FaultCategory, number> = {
  safety: 100,
  compensation: 80,
  form: 60,
  rom: 40,
  tempo: 20,
};

export class CueArbiter {
  private readonly opts: Required<ArbiterOptions>;

  private activeCue: CueDecision | null = null;
  /** cueKey → last timestamp it became the displayed cue. */
  private readonly lastShownAt = new Map<string, number>();
  /** Timestamp of the last cue *change*. */
  private lastChangeAt: number | null = null;
  private correctionsThisRep = 0;
  private escalatedThisRep = false;

  constructor(options: ArbiterOptions = {}) {
    this.opts = { ...DEFAULTS, ...options };
  }

  /** Decide what to display for this frame's active faults. */
  update(nowMs: number, active: readonly ActiveFault[]): ArbiterResult {
    const candidates = active
      .filter((f) => !f.improving)
      .sort(
        (a, b) =>
          CATEGORY_RANK[b.category] - CATEGORY_RANK[a.category] ||
          b.peakDeviation - a.peakDeviation ||
          a.onsetTs - b.onsetTs,
      );

    const top = candidates[0];

    // Same cue still on top — keep displaying it, no new decision.
    if (top !== undefined && this.activeCue !== null && top.cueKey === this.activeCue.cueKey) {
      return { cue: this.activeCue, cueChanged: false, escalation: null };
    }

    const desired: CueDecision | null =
      top === undefined
        ? null
        : {
            cueKey: top.cueKey,
            highlightLandmarks: top.highlightLandmarks,
            severity: top.severity,
            constraintId: top.constraintId,
          };

    if (desired === null) {
      // Nothing worth saying — silence always wins over a stale cue.
      const wasCued = this.activeCue !== null;
      this.activeCue = null;
      return { cue: null, cueChanged: wasCued, escalation: null };
    }

    // Cooldowns gate switching to a *different* cue.
    const lastShown = this.lastShownAt.get(desired.cueKey);
    const cooledDown = lastShown === undefined || nowMs - lastShown >= this.opts.perCueCooldownMs;
    const gapOk =
      this.activeCue === null ||
      this.lastChangeAt === null ||
      nowMs - this.lastChangeAt >= this.opts.minGapMs;
    if (!cooledDown || !gapOk) {
      // Desired cue is gated — if the current cue is still violated keep it,
      // else go silent rather than show a stale correction.
      const cue = this.activeCue;
      const stillActive = cue !== null && active.some((f) => f.cueKey === cue.cueKey);
      if (!stillActive) {
        this.activeCue = null;
      }
      return { cue: this.activeCue, cueChanged: false, escalation: null };
    }

    // Emit a new decision — counts as one correction for the rep.
    if (this.correctionsThisRep >= this.opts.maxCorrectionsPerRep) {
      if (!this.escalatedThisRep) {
        this.escalatedThisRep = true;
        this.activeCue = null;
        return {
          cue: null,
          cueChanged: true,
          escalation: {
            kind: 'pause_session',
            reason: 'max_corrections_per_rep',
            showDemo: true,
          },
        };
      }
      this.activeCue = null;
      return { cue: null, cueChanged: false, escalation: null };
    }
    this.correctionsThisRep += 1;
    this.lastShownAt.set(desired.cueKey, nowMs);
    this.lastChangeAt = nowMs;
    this.activeCue = desired;
    return { cue: desired, cueChanged: true, escalation: null };
  }

  /** Called when a rep completes or a new attempt starts — per-rep budget resets. */
  onRepBoundary(): void {
    this.correctionsThisRep = 0;
    this.escalatedThisRep = false;
  }

  reset(): void {
    this.activeCue = null;
    this.lastShownAt.clear();
    this.lastChangeAt = null;
    this.correctionsThisRep = 0;
    this.escalatedThisRep = false;
  }
}
