import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import type { FeedbackEvent, FeedbackSeverity, FeedbackType } from '@physiomirror/exercise-engine';

import {
  GLOBAL_RATE_LIMIT_MS,
  SAME_CUE_COOLDOWN_MS,
  VoiceCueEngine,
  voiceLanguageTag,
  type SpeechLike,
} from '../src/voice/CoachVoice';

function ev(
  type: FeedbackType,
  code: string,
  messageKey: string,
  severity: FeedbackSeverity = 'info',
): FeedbackEvent {
  return { type, code, severity, messageKey };
}

/** Controllable SpeechLike: records utterances, manual onDone/onStopped. */
function makeSpeech() {
  const calls: { text: string; options: Record<string, unknown> }[] = [];
  const speak = jest.fn<(text: string, options?: Record<string, unknown>) => void>(
    (text, options) => {
      calls.push({ text, options: options ?? {} });
    },
  );
  const stop = jest.fn<() => void>(() => {});
  const speech: SpeechLike = { speak, stop };
  return {
    calls,
    speak,
    stop,
    speech,
    endLast: () => {
      const last = calls[calls.length - 1];
      (last.options.onDone as (() => void) | undefined)?.();
    },
  };
}

const t = (key: string, params?: Record<string, unknown>) =>
  params?.count !== undefined ? `${key}#${params.count}` : key;

describe('VoiceCueEngine', () => {
  let now: number;
  let timers: { cb: () => void; at: number }[];
  let speakReps: boolean;
  let speech: ReturnType<typeof makeSpeech>;
  let engine: VoiceCueEngine;

  const runTimers = () => {
    const due = timers.filter((tm) => tm.at <= now);
    timers = timers.filter((tm) => tm.at > now);
    for (const tm of due) tm.cb();
  };

  beforeEach(() => {
    now = 0;
    timers = [];
    speakReps = false;
    speech = makeSpeech();
    engine = new VoiceCueEngine({
      speech,
      t,
      getLanguageTag: () => 'en-IN',
      isSpeakRepsEnabled: () => speakReps,
      now: () => now,
      schedule: (cb, ms) => {
        timers.push({ cb, at: now + ms });
      },
    });
  });

  test('speaks the translated cue with the voice language tag', () => {
    engine.enqueue(ev('form', 'X', 'feedback.form.keep_straight', 'warning'));
    expect(speech.speak).toHaveBeenCalledTimes(1);
    expect(speech.calls[0].text).toBe('feedback.form.keep_straight');
    expect(speech.calls[0].options.language).toBe('en-IN');
  });

  test('safety interrupts a speaking form cue', () => {
    engine.enqueue(ev('form', 'X', 'feedback.form.keep_straight', 'warning'));
    engine.enqueue(ev('safety', 'Y', 'feedback.safety.angle_above_max', 'critical'));
    expect(speech.stop).toHaveBeenCalledTimes(1);
    expect(speech.calls[1].text).toBe('feedback.safety.angle_above_max');
  });

  test('lower priority never interrupts higher', () => {
    engine.enqueue(ev('safety', 'Y', 'feedback.safety.angle_above_max', 'critical'));
    engine.enqueue(ev('form', 'X', 'feedback.form.keep_straight', 'warning'));
    expect(speech.stop).not.toHaveBeenCalled();
    // The form cue is queued; it speaks once safety finishes.
    speech.endLast();
    now += GLOBAL_RATE_LIMIT_MS;
    runTimers();
    expect(speech.calls[1].text).toBe('feedback.form.keep_straight');
  });

  test('same-cue cooldown drops repeats within 3 s', () => {
    const e = ev('form', 'X', 'feedback.form.keep_straight', 'warning');
    engine.enqueue(e);
    speech.endLast();
    now += 2000;
    engine.enqueue(e);
    expect(speech.speak).toHaveBeenCalledTimes(1);
    now += SAME_CUE_COOLDOWN_MS - 2000 + 1;
    engine.enqueue(e);
    expect(speech.speak).toHaveBeenCalledTimes(2);
  });

  test('global rate limit queues a second cue within 1.5 s', () => {
    engine.enqueue(ev('form', 'A', 'feedback.form.a', 'warning'));
    speech.endLast();
    now += 500;
    engine.enqueue(ev('form', 'B', 'feedback.form.b', 'warning'));
    expect(speech.speak).toHaveBeenCalledTimes(1); // still rate-limited
    now += GLOBAL_RATE_LIMIT_MS - 500;
    runTimers();
    expect(speech.speak).toHaveBeenCalledTimes(2);
    expect(speech.calls[1].text).toBe('feedback.form.b');
  });

  test('speak options carry the configured rate (default 1.0, slow 0.8)', () => {
    engine.enqueue(ev('form', 'X', 'feedback.form.keep_straight', 'warning'));
    expect(speech.calls[0].options.rate).toBe(1);

    const slow = new VoiceCueEngine({
      speech: speech.speech,
      t,
      getLanguageTag: () => 'en-IN',
      isSpeakRepsEnabled: () => false,
      getRate: () => 0.8,
      now: () => now,
      schedule: (cb, ms) => {
        timers.push({ cb, at: now + ms });
      },
    });
    slow.enqueue(ev('safety', 'Y', 'feedback.safety.angle_above_max', 'critical'));
    expect(speech.calls[1].options.rate).toBe(0.8);
  });

  test('rep counts only speak when the pref is enabled', () => {
    const rep = ev('progress', 'REP_COUNT', 'feedback.progress.rep_count');
    engine.enqueue(rep, 3);
    expect(speech.speak).not.toHaveBeenCalled();

    speakReps = true;
    engine.enqueue(rep, 3);
    expect(speech.speak).toHaveBeenCalledTimes(1);
    expect(speech.calls[0].text).toBe('voice.repCount#3');
  });

  test('voiceLanguageTag maps app languages to BCP-47 voice codes', () => {
    expect(voiceLanguageTag('en')).toBe('en-IN');
    expect(voiceLanguageTag('hi')).toBe('hi-IN');
    expect(voiceLanguageTag('mr')).toBe('mr-IN');
    expect(voiceLanguageTag('fr')).toBe('en-IN');
  });

  test('reset stops speech and clears the queue', () => {
    engine.enqueue(ev('form', 'A', 'feedback.form.a', 'warning'));
    now += 500; // A is still "speaking"
    engine.enqueue(ev('form', 'B', 'feedback.form.b', 'warning')); // queued
    engine.reset();
    expect(speech.stop).toHaveBeenCalledTimes(1);
    now += 5000;
    runTimers();
    expect(speech.speak).toHaveBeenCalledTimes(1); // B never speaks
  });
});
