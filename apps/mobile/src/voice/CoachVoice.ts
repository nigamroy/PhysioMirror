import type { FeedbackEvent, FeedbackType } from '@physiomirror/exercise-engine';

/**
 * Voice coaching cue engine (spec §6).
 *
 * Rules implemented here:
 * - Priority order safety > form > progress > encouragement. A
 *   higher-priority cue interrupts the currently speaking lower one via
 *   `Speech.stop()`; a lower-priority cue never interrupts.
 * - Same-cue cooldown: an identical messageKey is dropped if it was
 *   spoken within {@linkcode SAME_CUE_COOLDOWN_MS} (3 s).
 * - Global rate limit: at most one cue may *start* per
 *   {@linkcode GLOBAL_RATE_LIMIT_MS} (1.5 s). Cues arriving inside the
 *   window are queued (priority order) rather than dropped.
 * - Rep-count speech (`REP_COUNT` → "three") only fires when the
 *   speak-reps preference is enabled.
 * - The spoken language follows the UI language (en-IN / hi-IN / mr-IN
 *   voice codes); every spoken string resolves through i18n messageKeys.
 */

export const SAME_CUE_COOLDOWN_MS = 3000;
export const GLOBAL_RATE_LIMIT_MS = 1500;
const MAX_QUEUED_CUES = 4;

/** Minimal expo-speech surface — injected so tests can mock it. */
export interface SpeechLike {
  speak(text: string, options?: Record<string, unknown>): void;
  stop(): void;
}

/** i18n translator signature (i18next `t`). */
export type TranslateFn = (key: string, params?: Record<string, unknown>) => string;

export interface VoiceCueOptions {
  speech: SpeechLike;
  /** Resolve a messageKey to spoken text in the current language. */
  t: TranslateFn;
  /** BCP-47 voice code for the current UI language (e.g. 'en-IN'). */
  getLanguageTag: () => string;
  /** Whether rep counts may be spoken (settings pref). */
  isSpeakRepsEnabled: () => boolean;
  /** Master switch for all spoken cues (settings pref). Defaults on. */
  isEnabled?: () => boolean;
  /** Speech rate for utterances (settings pref; 1.0 normal, 0.8 slow). */
  getRate?: () => number;
  now?: () => number;
  /** Timer injection for the rate-limit flush; defaults to setTimeout. */
  schedule?: (cb: () => void, delayMs: number) => void;
}

const PRIORITY: Record<FeedbackType, number> = {
  safety: 3,
  form: 2,
  progress: 1,
  encouragement: 0,
};

interface Cue {
  event: FeedbackEvent;
  /** 1-based rep index for REP_COUNT cues. */
  repCount?: number;
}

export class VoiceCueEngine {
  private readonly speech: SpeechLike;
  private readonly t: TranslateFn;
  private readonly getLanguageTag: () => string;
  private readonly isSpeakRepsEnabled: () => boolean;
  private readonly isEnabled: () => boolean;
  private readonly getRate: () => number;
  private readonly now: () => number;
  private readonly schedule: (cb: () => void, delayMs: number) => void;

  private speaking: Cue | null = null;
  private queue: Cue[] = [];
  private lastStartedAt = Number.NEGATIVE_INFINITY;
  private lastSpokenByKey = new Map<string, number>();
  private flushScheduled = false;

  constructor(options: VoiceCueOptions) {
    this.speech = options.speech;
    this.t = options.t;
    this.getLanguageTag = options.getLanguageTag;
    this.isSpeakRepsEnabled = options.isSpeakRepsEnabled;
    this.isEnabled = options.isEnabled ?? (() => true);
    this.getRate = options.getRate ?? (() => 1);
    this.now = options.now ?? Date.now;
    this.schedule = options.schedule ?? ((cb, ms) => setTimeout(cb, ms));
  }

  /**
   * Offer a feedback event for speaking. The engine decides whether it
   * is spoken now, queued, or dropped — callers just forward events.
   */
  enqueue(event: FeedbackEvent, repCount?: number): void {
    if (!this.isEnabled()) return;
    // Rep counts are opt-in (settings pref).
    if (event.code === 'REP_COUNT' && !this.isSpeakRepsEnabled()) return;

    const now = this.now();
    const last = this.lastSpokenByKey.get(event.messageKey);
    if (last !== undefined && now - last < SAME_CUE_COOLDOWN_MS) return;

    const cue: Cue = { event, repCount };

    // Interrupt a lower-priority utterance — speaks immediately,
    // bypassing the rate limit (safety cannot wait for a window).
    if (this.speaking !== null && PRIORITY[event.type] > PRIORITY[this.speaking.event.type]) {
      this.speech.stop();
      this.speaking = null;
      this.speak(cue);
      return;
    }

    if (this.speaking === null && now - this.lastStartedAt >= GLOBAL_RATE_LIMIT_MS) {
      this.speak(cue);
      return;
    }

    // Queue (dedupe by messageKey — a fresh copy replaces a stale one).
    this.queue = [...this.queue.filter((c) => c.event.messageKey !== event.messageKey), cue]
      .sort((a, b) => PRIORITY[b.event.type] - PRIORITY[a.event.type])
      .slice(0, MAX_QUEUED_CUES);
    this.scheduleFlush();
  }

  /** Cancel everything queued and stop current speech. */
  reset(): void {
    this.queue = [];
    if (this.speaking !== null) {
      this.speaking = null;
      this.speech.stop();
    }
  }

  private speak(cue: Cue): void {
    const { event, repCount } = cue;
    const text =
      event.code === 'REP_COUNT' && repCount !== undefined
        ? this.t('voice.repCount', { count: repCount })
        : this.t(event.messageKey);
    this.speaking = cue;
    this.lastStartedAt = this.now();
    this.lastSpokenByKey.set(event.messageKey, this.lastStartedAt);
    this.speech.speak(text, {
      language: this.getLanguageTag(),
      rate: this.getRate(),
      onDone: () => this.onSpeechEnd(cue),
      onStopped: () => this.onSpeechEnd(cue),
      onError: () => this.onSpeechEnd(cue),
    });
  }

  private onSpeechEnd(cue: Cue): void {
    // Ignore stale callbacks from utterances we interrupted — a newer
    // cue already owns `speaking`.
    if (this.speaking !== cue) return;
    this.speaking = null;
    this.flushQueue();
  }

  private flushQueue(): void {
    this.flushScheduled = false;
    if (this.speaking !== null || this.queue.length === 0) return;
    const now = this.now();
    const waitMs = GLOBAL_RATE_LIMIT_MS - (now - this.lastStartedAt);
    if (waitMs <= 0) {
      const next = this.queue.shift();
      if (next) this.speak(next);
    } else {
      this.schedule(() => this.flushQueue(), waitMs);
      this.flushScheduled = true;
    }
  }

  private scheduleFlush(): void {
    if (this.flushScheduled || this.speaking !== null) return;
    const waitMs = Math.max(0, GLOBAL_RATE_LIMIT_MS - (this.now() - this.lastStartedAt));
    this.flushScheduled = true;
    this.schedule(() => this.flushQueue(), waitMs);
  }
}

/** Map an app UI language to the BCP-47 tag expo-speech expects. */
export function voiceLanguageTag(language: string): string {
  switch (language) {
    case 'hi':
      return 'hi-IN';
    case 'mr':
      return 'mr-IN';
    default:
      return 'en-IN';
  }
}
