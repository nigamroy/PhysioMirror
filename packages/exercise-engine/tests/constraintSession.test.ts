import { describe, expect, it } from 'vitest';
import { ExerciseSession } from '../src/session.js';
import type { ExerciseDefinition, PoseFrame } from '../src/types.js';
import { BLAZEPOSE } from '../src/types.js';
import { dropVisibility, FRAME_MS, HOLD_DEF, holdPair, limbFrames, rampPair } from './helpers.js';

const LEG = [BLAZEPOSE.LEFT_KNEE, BLAZEPOSE.LEFT_ANKLE];

function session(def: ExerciseDefinition = HOLD_DEF, options = {}) {
  return new ExerciseSession(def, { nowMs: () => 0, ...options });
}

function feedAll(s: ExerciseSession, frames: PoseFrame[]) {
  return frames.map((f) => s.handleFrame(f));
}

/** Frames for a rep: rest → ramp → hold at target with the given knee → back. */
function repPairs(kneeDeg: number, holdFrames = 50): [number, number][] {
  return [
    ...rampPair(175, 140, 178, 20),
    ...holdPair(140, kneeDeg, holdFrames),
    ...rampPair(140, 175, kneeDeg, 20),
    ...holdPair(175, 178, 15),
  ];
}

describe('ExerciseSession — constraint path (P1)', () => {
  it('counts a clean rep and emits a RepScore with quality 100', () => {
    const s = session();
    const frames = limbFrames([...holdPair(175, 178, 20), ...repPairs(178)]);
    const ticks = feedAll(s, frames);
    expect(ticks.at(-1)?.repCount).toBe(1);
    const scoreTick = ticks.find((t) => t.repScore !== undefined);
    expect(scoreTick).toBeDefined();
    expect(scoreTick?.repScore).toMatchObject({
      counted: true,
      faultCount: 0,
      quality: 100,
    });
    expect(scoreTick?.repScore?.holdAchievedMs).toBeGreaterThanOrEqual(999);
    expect(scoreTick?.state).toBe('rep_complete');
    expect(scoreTick?.phase).toBe('rest');
  });

  it('blocksHold: a mid-hold knee bend pauses the timer; rep completes only on clean hold', () => {
    const s = session();
    const pairs: [number, number][] = [
      ...holdPair(175, 178, 20),
      ...rampPair(175, 140, 178, 20),
      ...holdPair(140, 178, 15), // ~500 ms clean hold
      ...holdPair(140, 140, 12), // knee bends — violation after 100 ms dwell
      ...holdPair(140, 178, 40), // corrected — ~800 ms more than enough
      ...rampPair(140, 175, 178, 20),
      ...holdPair(175, 178, 15),
    ];
    const ticks = feedAll(s, limbFrames(pairs));

    const scoreTick = ticks.find((t) => t.repScore !== undefined);
    expect(scoreTick).toBeDefined();
    const score = scoreTick!.repScore!;
    // Hold accumulated only clean time — the bent frames contributed nothing.
    expect(score.holdAchievedMs).toBeGreaterThanOrEqual(999);
    expect(score.holdAchievedMs).toBeLessThan(
      15 * FRAME_MS + 40 * FRAME_MS - 200, // less than wall-clock hold time
    );
    expect(score.counted).toBe(true);
    expect(score.faultCount).toBe(1);
    expect(score.quality).toBeLessThan(100);
    // Exactly one fault episode for the bend.
    const faults = ticks.flatMap((t) => t.faults ?? []);
    expect(faults.filter((f) => f.constraintId === 'knee_bend')).toHaveLength(1);
  });

  it('emits the knee-bend cue while violated and silences it on correction', () => {
    const s = session();
    const ticks = feedAll(
      s,
      limbFrames([
        ...holdPair(175, 178, 20),
        ...rampPair(175, 140, 178, 20),
        ...holdPair(140, 140, 20), // sustained bend
        ...holdPair(140, 178, 60),
        ...rampPair(140, 175, 178, 20),
        ...holdPair(175, 178, 15),
      ]),
    );
    const cued = ticks.filter((t) => t.cue != null);
    expect(cued.length).toBeGreaterThan(0);
    expect(cued[0].cue).toMatchObject({
      cueKey: 'feedback.form.keep_straight',
      severity: 'warning',
      constraintId: 'knee_bend',
    });
    expect(cued[0].cue?.highlightLandmarks).toContain(BLAZEPOSE.LEFT_KNEE);
  });

  it('suppresses the cue while the patient self-corrects', () => {
    const s = session();
    // Knee eases steadily back into band — deviation shrinking every frame.
    const correction = Array.from({ length: 20 }, (_, i) => 148 + i * 1.2) as number[];
    const ticks = feedAll(
      s,
      limbFrames([
        ...holdPair(175, 178, 20),
        ...rampPair(175, 140, 178, 20),
        ...holdPair(140, 145, 10), // hard bend → violation enters
        ...correction.map((k) => [140, k] as [number, number]),
        ...holdPair(140, 178, 40),
        ...rampPair(140, 175, 178, 20),
        ...holdPair(175, 178, 15),
      ]),
    );
    // A cue appears during the hard bend (deviation static → not improving).
    const bendEnd = 20 + 20 + 10;
    expect(ticks.slice(40, bendEnd).some((t) => t.cue != null)).toBe(true);
    // Once the patient is self-correcting the cue silences — allow ~4 frames
    // of smoother lag before the deviation starts shrinking.
    const correcting = ticks.slice(bendEnd + 4, bendEnd + 20);
    expect(correcting.every((t) => t.cue == null)).toBe(true);
  });

  it('tracking loss: 2 s leg occlusion → suspended scoring, one TRACKING_LOST, no faults', () => {
    const s = session();
    const frames = limbFrames([
      ...holdPair(175, 178, 20),
      ...rampPair(175, 140, 178, 20),
      ...holdPair(140, 178, 10),
    ]);
    const occluded = limbFrames(holdPair(140, 178, 60), 0).map((f, i) => {
      dropVisibility(f, LEG);
      f.timestampMs = frames.at(-1)!.timestampMs + (i + 1) * FRAME_MS;
      return f;
    });
    const tail = limbFrames([...holdPair(175, 178, 10)], occluded.at(-1)!.timestampMs + FRAME_MS);

    const ticks = feedAll(s, [...frames, ...occluded, ...tail]);

    const lost = ticks.filter((t) => t.events.some((e) => e.code === 'TRACKING_LOST'));
    expect(lost).toHaveLength(1);
    // While suspended: no faults, no cues, no rep progress.
    const dropStart = frames.length;
    const during = ticks.slice(dropStart, dropStart + 60);
    expect(during.every((t) => (t.faults ?? []).length === 0)).toBe(true);
    expect(during.every((t) => t.repScore === undefined)).toBe(true);
    expect(during.every((t) => t.tracking === 'grace' || t.tracking === 'lost')).toBe(true);
    // The in-flight attempt never counted; resume at rest aborts it.
    expect(ticks.at(-1)?.repCount).toBe(0);
    expect(ticks.some((t) => t.events.some((e) => e.code === 'REP_INCOMPLETE'))).toBe(true);
  });

  it('short occlusion inside the grace window keeps the hold alive', () => {
    const s = session(undefined, { gating: { dropoutGraceMs: 750 } });
    const pairs = [
      ...holdPair(175, 178, 20),
      ...rampPair(175, 140, 178, 20),
      ...holdPair(140, 178, 20),
    ];
    const frames = limbFrames(pairs);
    // ~330 ms blink mid-hold, then enough clean hold to finish.
    const blink = limbFrames(holdPair(140, 178, 10), frames.at(-1)!.timestampMs + FRAME_MS).map(
      (f) => {
        dropVisibility(f, LEG);
        return f;
      },
    );
    const tail = limbFrames(
      [...holdPair(140, 178, 30), ...rampPair(140, 175, 178, 20), ...holdPair(175, 178, 15)],
      blink.at(-1)!.timestampMs + FRAME_MS,
    );
    const ticks = feedAll(s, [...frames, ...blink, ...tail]);
    expect(ticks.every((t) => !t.events.some((e) => e.code === 'TRACKING_LOST'))).toBe(true);
    expect(ticks.at(-1)?.repCount).toBe(1);
    expect(ticks.find((t) => t.repScore !== undefined)?.repScore?.counted).toBe(true);
  });

  it('oscillating knee at the threshold produces exactly one fault episode', () => {
    const s = session();
    const flap = Array.from({ length: 30 }, (_, i) =>
      i % 2 === 0 ? ([140, 158] as [number, number]) : ([140, 162] as [number, number]),
    );
    const ticks = feedAll(
      s,
      limbFrames([
        ...holdPair(175, 178, 20),
        ...rampPair(175, 140, 178, 20),
        ...holdPair(140, 150, 8), // clear breach → violation enters
        ...flap, // flapping inside the exit margin — one episode
        ...holdPair(140, 178, 40),
        ...rampPair(140, 175, 178, 20),
        ...holdPair(175, 178, 15),
      ]),
    );
    const faults = ticks.flatMap((t) => t.faults ?? []);
    expect(faults.filter((f) => f.constraintId === 'knee_bend')).toHaveLength(1);
  });

  it('invalidatesRep leaves the rep uncounted but logged', () => {
    const def: ExerciseDefinition = {
      ...HOLD_DEF,
      id: 'test-hold-invalidating',
      constraints: [
        ...(HOLD_DEF.constraints ?? []),
        {
          id: 'too_far',
          signal: HOLD_DEF.primarySignal!,
          phases: ['lift', 'hold', 'lower'],
          require: { min: 120 },
          dwellMs: 0,
          exitMargin: 5,
          severity: 'critical',
          category: 'safety',
          invalidatesRep: true,
          cueKey: 'feedback.safety.angle_below_min',
        },
      ],
    };
    const s = session(def);
    // Overshoot past 140 down to 105 and dwell there — the smoothed signal
    // must sit below require.min 120 for long enough to fault (dwell 0).
    const ticks = feedAll(
      s,
      limbFrames([
        ...holdPair(175, 178, 20),
        ...rampPair(175, 105, 178, 30),
        ...holdPair(105, 178, 12),
        ...rampPair(105, 140, 178, 15),
        ...holdPair(140, 178, 50),
        ...rampPair(140, 175, 178, 20),
        ...holdPair(175, 178, 15),
      ]),
    );
    expect(ticks.at(-1)?.repCount).toBe(0);
    const scoreTick = ticks.find((t) => t.repScore !== undefined);
    expect(scoreTick?.repScore?.counted).toBe(false);
    expect(scoreTick?.repScore?.faultCount).toBeGreaterThanOrEqual(1);
    const summary = s.end();
    expect(summary.repScores?.[0]?.counted).toBe(false);
    expect(summary.completedReps).toBe(0);
    expect(summary.faults?.some((f) => f.constraintId === 'too_far')).toBe(true);
  });
});

describe('tracking-quality summary aggregation (P6-T5)', () => {
  it('counts one suspension episode and its duration for a mid-session occlusion', () => {
    let wall = 0;
    const s = new ExerciseSession(HOLD_DEF, { nowMs: () => wall });
    const frames = limbFrames(holdPair(175, 178, 30));
    const occluded = limbFrames(holdPair(175, 178, 60), frames.at(-1)!.timestampMs + FRAME_MS).map(
      (f) => {
        dropVisibility(f, LEG);
        return f;
      },
    );
    const tail = limbFrames(holdPair(175, 178, 20), occluded.at(-1)!.timestampMs + FRAME_MS);
    feedAll(s, [...frames, ...occluded, ...tail]);

    wall = tail.at(-1)!.timestampMs;
    const summary = s.end();
    expect(summary.trackingLostCount).toBe(1);
    // Suspension opens after the 750 ms grace, closes on the first clean frame.
    expect(summary.trackingLostMs).toBeGreaterThan(0);
    expect(summary.trackingLostMs).toBeLessThan(60 * FRAME_MS);
    expect(summary.trackingDropoutPct).toBeGreaterThan(0);
    expect(summary.trackingDropoutPct).toBeLessThan(100);
  });

  it('closes a suspension still open at end() and reports zero for a clean run', () => {
    let wall = 0;
    const open = new ExerciseSession(HOLD_DEF, { nowMs: () => wall });
    const frames = limbFrames(holdPair(175, 178, 30));
    const occluded = limbFrames(holdPair(175, 178, 60), frames.at(-1)!.timestampMs + FRAME_MS).map(
      (f) => {
        dropVisibility(f, LEG);
        return f;
      },
    );
    feedAll(open, [...frames, ...occluded]);
    wall = occluded.at(-1)!.timestampMs;
    const openSummary = open.end();
    expect(openSummary.trackingLostCount).toBe(1);
    expect(openSummary.trackingLostMs).toBeGreaterThan(0);

    const clean = session();
    feedAll(clean, limbFrames(holdPair(175, 178, 20)));
    const cleanSummary = clean.end();
    expect(cleanSummary.trackingLostCount).toBe(0);
    expect(cleanSummary.trackingLostMs).toBe(0);
    expect(cleanSummary.trackingDropoutPct).toBe(0);
  });
});
