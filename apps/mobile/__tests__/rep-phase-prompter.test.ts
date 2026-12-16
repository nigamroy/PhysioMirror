import { describe, expect, test } from '@jest/globals';

import { RepPhasePrompter } from '../src/voice/repPhasePrompter';

/** Exercise-specific keys exist for calf_raise only in this fake catalog. */
const has = (key: string) => key.startsWith('phaseCue.calf_raise.');

function run(prompter: RepPhasePrompter, ticks: [string, number | null, number][]) {
  return ticks.map(([state, holdRemainingMs, repCount]) =>
    prompter.tick({
      state: state as never,
      holdRemainingMs,
      repCount,
    }),
  );
}

describe('RepPhasePrompter', () => {
  test('one rep: go at rest, hold on target, back when the hold is done — each once', () => {
    const p = new RepPhasePrompter('calf_raise', has);
    expect(
      run(p, [
        ['idle', null, 0],
        ['idle', null, 0],
        ['moving_to_target', null, 0],
        ['holding', 1500, 0],
        ['holding', 500, 0],
        ['holding', 0, 0],
        ['holding', 0, 0],
        ['returning', null, 0],
        ['rep_complete', null, 1],
      ]),
    ).toEqual([
      'phaseCue.calf_raise.go',
      null,
      null,
      'phaseCue.hold',
      null,
      'phaseCue.calf_raise.back',
      null,
      null,
      null,
    ]);
  });

  test('the next rep is prompted again after the rep completes', () => {
    const p = new RepPhasePrompter('calf_raise', has);
    run(p, [
      ['idle', null, 0],
      ['holding', 0, 0],
      ['returning', null, 0],
      ['rep_complete', null, 1],
    ]);
    expect(run(p, [['idle', null, 1]])).toEqual(['phaseCue.calf_raise.go']);
  });

  test('an aborted rep (back to rest without completing) re-prompts the next attempt', () => {
    const p = new RepPhasePrompter('calf_raise', has);
    run(p, [
      ['idle', null, 0],
      ['moving_to_target', null, 0],
      ['returning', null, 0],
    ]);
    expect(run(p, [['idle', null, 0]])).toEqual(['phaseCue.calf_raise.go']);
  });

  test('no hold phase: the back cue fires when the user starts returning', () => {
    const p = new RepPhasePrompter('calf_raise', has);
    expect(
      run(p, [
        ['idle', null, 0],
        ['moving_to_target', null, 0],
        ['returning', null, 0],
      ]),
    ).toEqual(['phaseCue.calf_raise.go', null, 'phaseCue.calf_raise.back']);
  });

  test('falls back to generic cues for exercises without specific wording', () => {
    const p = new RepPhasePrompter('heel_slide', has);
    expect(run(p, [['idle', null, 0]])).toEqual(['phaseCue.go']);
    expect(run(p, [['returning', null, 0]])).toEqual(['phaseCue.back']);
  });
});
