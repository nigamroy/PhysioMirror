import { describe, expect, it } from 'vitest';

import { filterByRange, inRange, presetDays, rangeStartIso } from '@/lib/date-range';

const NOW = new Date('2025-03-10T12:00:00Z');

describe('rangeStartIso', () => {
  it('returns null for the unbounded preset', () => {
    expect(rangeStartIso('all', NOW)).toBeNull();
  });

  it('returns the trailing window start', () => {
    expect(rangeStartIso('7d', NOW)).toBe('2025-03-03T12:00:00.000Z');
    expect(rangeStartIso('30d', NOW)).toBe('2025-02-08T12:00:00.000Z');
  });
});

describe('presetDays / inRange', () => {
  it('maps presets to day counts', () => {
    expect(presetDays('7d')).toBe(7);
    expect(presetDays('90d')).toBe(90);
    expect(presetDays('all')).toBeNull();
  });

  it('includes boundary and newer timestamps', () => {
    const start = '2025-03-03T12:00:00.000Z';
    expect(inRange('2025-03-03T12:00:00Z', start)).toBe(true);
    expect(inRange('2025-03-09T00:00:00Z', start)).toBe(true);
    expect(inRange('2025-03-03T11:59:59Z', start)).toBe(false);
    expect(inRange('anything', null)).toBe(true);
  });
});

describe('filterByRange', () => {
  it('drops items before the window start', () => {
    const items = [
      { id: 'old', ts: '2025-01-01T00:00:00Z' },
      { id: 'new', ts: '2025-03-05T00:00:00Z' },
    ];
    const start = rangeStartIso('7d', NOW);
    expect(filterByRange(items, start, (i) => i.ts).map((i) => i.id)).toEqual(['new']);
    expect(filterByRange(items, null, (i) => i.ts)).toHaveLength(2);
  });
});
