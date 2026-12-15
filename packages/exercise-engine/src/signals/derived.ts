/**
 * Derived signals: combinators that wrap other {@link Signal}s — temporal
 * (`speed`), bilateral (`symmetryDiff`), and algebraic (`affine`, `ratio`).
 * An unavailable input always propagates its `unavailable` reason.
 */

import type { CorrectedFrame } from '../geometry/frame.js';
import type { SidedSignal, Signal, SignalResult } from './types.js';

/**
 * Trailing window (ms) `speed` differentiates over — long enough to smooth
 * single-frame jitter, short enough to track a real rep.
 */
const SPEED_WINDOW_MS = 250;

interface Sample {
  t: number;
  v: number;
}

/**
 * Smoothed |d/dt| of `of`, in `of`-units per second. Evaluates `of` on the
 * current frame and every in-window history frame (each history frame sees
 * its own preceding history, so time-aware signals nest correctly), then
 * averages |Δv/Δt| over consecutive successful samples. Needs ≥2 samples.
 */
export function speed(of: Signal): Signal {
  return (frame, history) => {
    const cutoff = frame.timestampMs - SPEED_WINDOW_MS;
    const samples: Sample[] = [];
    for (let i = 0; i < history.length; i++) {
      const f = history[i];
      if (f.timestampMs < cutoff || f.timestampMs >= frame.timestampMs) continue;
      const r = of(f, history.slice(0, i));
      if ('value' in r) {
        samples.push({ t: f.timestampMs, v: r.value });
      }
    }
    const cur = of(frame, history);
    if (!('value' in cur)) {
      return cur;
    }
    samples.push({ t: frame.timestampMs, v: cur.value });

    let sum = 0;
    let n = 0;
    for (let i = 1; i < samples.length; i++) {
      const dt = (samples[i].t - samples[i - 1].t) / 1000;
      if (dt <= 0) continue;
      sum += Math.abs(samples[i].v - samples[i - 1].v) / dt;
      n += 1;
    }
    if (n === 0) {
      return { unavailable: 'insufficient samples in window' };
    }
    const value = sum / n;
    return Number.isFinite(value) ? { value } : { unavailable: 'non-finite result' };
  };
}

/**
 * Left-minus-right difference of a sided signal (e.g. left knee angle vs
 * right knee angle). Signed — magnitude is the asymmetry.
 */
export function symmetryDiff(of: SidedSignal): Signal {
  const left = of('left');
  const right = of('right');
  return (frame: CorrectedFrame, history: readonly CorrectedFrame[]): SignalResult => {
    const l = left(frame, history);
    if (!('value' in l)) {
      return l;
    }
    const r = right(frame, history);
    if (!('value' in r)) {
      return r;
    }
    const value = l.value - r.value;
    return Number.isFinite(value) ? { value } : { unavailable: 'non-finite result' };
  };
}

/** `scale * of + offset` — unit conversion or re-centering of a signal. */
export function affine(of: Signal, scale: number, offset: number): Signal {
  return (frame, history) => {
    const r = of(frame, history);
    if (!('value' in r)) {
      return r;
    }
    const value = r.value * scale + offset;
    return Number.isFinite(value) ? { value } : { unavailable: 'non-finite result' };
  };
}

/** `num / den` — e.g. shoulder-width ÷ torso for view-mismatch detection. */
export function ratio(num: Signal, den: Signal): Signal {
  return (frame, history) => {
    const n = num(frame, history);
    if (!('value' in n)) {
      return n;
    }
    const d = den(frame, history);
    if (!('value' in d)) {
      return d;
    }
    if (d.value === 0) {
      return { unavailable: 'zero denominator' };
    }
    const value = n.value / d.value;
    return Number.isFinite(value) ? { value } : { unavailable: 'non-finite result' };
  };
}
