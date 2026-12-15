import { describe, expect, it } from 'vitest';
import { ConstraintSchema } from '../src/index.js';

/** A fully-specified valid constraint to mutate per test. */
const VALID_CONSTRAINT = {
  id: 'knee-valgus',
  signal: { kind: 'angle', a: 23, vertex: 25, b: 27 },
  phases: ['hold', 'lower'],
  require: { min: 160, max: 185 },
  dwellMs: 250,
  exitMargin: 5,
  severity: 'warning',
  blocksHold: true,
  invalidatesRep: false,
  cueKey: 'feedback.form.knee_valgus',
  highlightLandmarks: [25, 26],
};

describe('ConstraintSchema', () => {
  it('parses a valid constraint', () => {
    const parsed = ConstraintSchema.parse(VALID_CONSTRAINT);
    expect(parsed.id).toBe('knee-valgus');
    expect(parsed.signal.kind).toBe('angle');
  });

  it('defaults dwellMs/exitMargin/blocksHold/invalidatesRep and allows omitted phases', () => {
    const minimal = {
      id: 'rom-floor',
      signal: { kind: 'angle', a: 11, vertex: 23, b: 25 },
      require: { min: 100 },
      severity: 'critical',
      cueKey: 'feedback.safety.rom_limit',
    };
    const parsed = ConstraintSchema.parse(minimal);
    expect(parsed.dwellMs).toBe(0);
    expect(parsed.exitMargin).toBe(0);
    expect(parsed.blocksHold).toBe(false);
    expect(parsed.invalidatesRep).toBe(false);
    expect(parsed.phases).toBeUndefined();
  });

  it('rejects a require band with min > max', () => {
    const bad = structuredClone(VALID_CONSTRAINT);
    bad.require = { min: 170, max: 120 };
    const result = ConstraintSchema.safeParse(bad);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toContain('require.min');
      expect(result.error.issues[0]?.path).toContain('require');
    }
  });

  it('rejects a require band with neither min nor max', () => {
    const bad = structuredClone(VALID_CONSTRAINT);
    bad.require = {} as { min: number; max: number };
    expect(ConstraintSchema.safeParse(bad).success).toBe(false);
  });

  it('rejects an unknown severity', () => {
    const bad = { ...structuredClone(VALID_CONSTRAINT), severity: 'fatal' };
    const result = ConstraintSchema.safeParse(bad);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(['severity']);
    }
  });

  it('rejects a signal referencing landmark 33', () => {
    const bad = structuredClone(VALID_CONSTRAINT);
    bad.signal = { kind: 'angle', a: 23, vertex: 25, b: 33 };
    const result = ConstraintSchema.safeParse(bad);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(['signal', 'b']);
    }
  });

  it('rejects negative dwellMs and exitMargin', () => {
    for (const key of ['dwellMs', 'exitMargin'] as const) {
      const bad = { ...structuredClone(VALID_CONSTRAINT), [key]: -1 };
      const result = ConstraintSchema.safeParse(bad);
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0]?.path).toEqual([key]);
      }
    }
  });

  it('rejects a missing or empty cueKey', () => {
    const missing = structuredClone(VALID_CONSTRAINT) as Record<string, unknown>;
    delete missing.cueKey;
    expect(ConstraintSchema.safeParse(missing).success).toBe(false);

    const empty = { ...structuredClone(VALID_CONSTRAINT), cueKey: '' };
    expect(ConstraintSchema.safeParse(empty).success).toBe(false);
  });

  it('rejects an unknown phase and a highlight landmark outside 0–32', () => {
    const badPhase = { ...structuredClone(VALID_CONSTRAINT), phases: ['jump'] };
    expect(ConstraintSchema.safeParse(badPhase).success).toBe(false);

    const badHighlight = { ...structuredClone(VALID_CONSTRAINT), highlightLandmarks: [32, 33] };
    expect(ConstraintSchema.safeParse(badHighlight).success).toBe(false);
  });

  it('accepts every signal kind', () => {
    const signals = [
      { kind: 'angle', a: 11, vertex: 23, b: 25 },
      { kind: 'distance', a: 11, b: 12 },
      { kind: 'visibility', landmark: 0 },
      { kind: 'ratio', numerator: { a: 13, b: 15 }, denominator: { a: 11, b: 23 } },
    ];
    for (const signal of signals) {
      const constraint = { ...structuredClone(VALID_CONSTRAINT), signal };
      expect(ConstraintSchema.safeParse(constraint).success).toBe(true);
    }
  });
});
