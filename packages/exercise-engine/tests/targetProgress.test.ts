import { describe, expect, it } from 'vitest';

import { progressToward } from '../src/session.js';

describe('progressToward', () => {
  it('maps rest → 0 and target → 1, clamped', () => {
    expect(progressToward(0.04, 0.04, 0.2)).toBe(0);
    expect(progressToward(0.12, 0.04, 0.2)).toBeCloseTo(0.5, 6);
    expect(progressToward(0.5, 0.04, 0.2)).toBe(1);
    expect(progressToward(-1, 0.04, 0.2)).toBe(0);
  });

  it('works when the target is below rest (e.g. a joint angle that closes)', () => {
    expect(progressToward(170, 170, 90)).toBe(0);
    expect(progressToward(130, 170, 90)).toBeCloseTo(0.5, 6);
    expect(progressToward(80, 170, 90)).toBe(1);
  });

  it('is null when the value or the plan range is unavailable', () => {
    expect(progressToward(null, 0, 1)).toBeNull();
    expect(progressToward(0.5, undefined, 1)).toBeNull();
    expect(progressToward(0.5, 1, 1)).toBeNull();
  });
});
