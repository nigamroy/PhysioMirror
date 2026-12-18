import { describe, expect, test } from '@jest/globals';

import {
  NO_PERSON_KEY,
  POSITIONING_REPEAT_MS,
  PositioningPrompter,
} from '../src/voice/positioningPrompter';

const WATCHDOG = 1200;

describe('PositioningPrompter', () => {
  test('asks the user to step into view when no frame has arrived', () => {
    const p = new PositioningPrompter(WATCHDOG);
    expect(p.tick({ now: 1000, lastFrameAt: 0 })).toBe(NO_PERSON_KEY);
  });

  test('asks to step into view when frames stopped (person left the frame)', () => {
    const p = new PositioningPrompter(WATCHDOG);
    expect(p.tick({ now: 5000, lastFrameAt: 3000, instructionKey: 'positioning.move_back' })).toBe(
      NO_PERSON_KEY,
    );
  });

  test('speaks the current instruction once, then repeats it only after the repeat interval', () => {
    const p = new PositioningPrompter(WATCHDOG);
    const at = (now: number) =>
      p.tick({ now, lastFrameAt: now - 100, instructionKey: 'positioning.show_full_body' });
    expect(at(1000)).toBe('positioning.show_full_body');
    expect(at(2000)).toBeNull();
    expect(at(1000 + POSITIONING_REPEAT_MS - 1)).toBeNull();
    expect(at(1000 + POSITIONING_REPEAT_MS)).toBe('positioning.show_full_body');
  });

  test('a changed instruction is spoken immediately', () => {
    const p = new PositioningPrompter(WATCHDOG);
    p.tick({ now: 1000, lastFrameAt: 900, instructionKey: 'positioning.show_full_body' });
    expect(p.tick({ now: 1500, lastFrameAt: 1400, instructionKey: 'positioning.move_back' })).toBe(
      'positioning.move_back',
    );
  });

  test('stays quiet when there is nothing to correct', () => {
    const p = new PositioningPrompter(WATCHDOG);
    expect(p.tick({ now: 1000, lastFrameAt: 900 })).toBeNull();
  });
});
