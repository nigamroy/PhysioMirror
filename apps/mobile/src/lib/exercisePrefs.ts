/**
 * Exercise-session preferences (AsyncStorage, non-secret).
 *
 * Keys live here rather than in storage.ts so this feature area stays
 * self-contained; getPref/setPref are shared.
 *
 * - `PREF_VOICE_COACH` — master on/off for spoken coaching cues
 *   (safety / form / progress / encouragement). The rep-count sub-toggle
 *   is the pre-existing PREF_SPEAK_REPS.
 * - `PREF_POSE_MODEL_VARIANT` — 'lite' | 'full' BlazePose model for live
 *   tracking (see MediaPipeLiveSource's `modelVariant` ctor arg).
 * - `PREF_VOICE_RATE` — 'slow' | 'normal' speech rate for spoken cues.
 * - `PREF_LARGE_TEXT` — 'yes'/'no' enlarged session-critical surfaces.
 *
 * The exercise screen reads all of them at mount via {@linkcode getExercisePrefs}.
 */
import type { PoseModelVariant } from '@physiomirror/pose-landmarker';

import { getPref, PREF_SPEAK_REPS, setPref } from './storage';

export const PREF_VOICE_COACH = 'rc.pref.voiceCoach';
export const PREF_POSE_MODEL_VARIANT = 'rc.pref.poseModelVariant';
export const PREF_VOICE_RATE = 'rc.pref.voiceRate';
export const PREF_LARGE_TEXT = 'rc.pref.largeText';

/** Settings expose the two shipped variants; 'heavy' stays engine-only. */
export type PoseModelChoice = Extract<PoseModelVariant, 'lite' | 'full'>;
export const DEFAULT_POSE_MODEL: PoseModelChoice = 'lite';

/** Voice-guidance pace — 'slow' suits users who need cues spoken gently. */
export type VoiceRate = 'normal' | 'slow';

/** expo-speech `rate` option for each VoiceRate. */
export const VOICE_RATE_SPEEDS: Record<VoiceRate, number> = {
  normal: 1.0,
  slow: 0.8,
};

export interface ExercisePrefs {
  /** Speak rep counts aloud (existing pref). */
  speakReps: boolean;
  /** Master voice-coaching switch — default on. */
  voiceCoach: boolean;
  poseModelVariant: PoseModelChoice;
  /** Spoken-cue pace — default 'normal'. */
  voiceRate: VoiceRate;
  /** Enlarged cue/rep/hold surfaces on the session screen — default off. */
  largeText: boolean;
}

export async function isVoiceCoachEnabled(): Promise<boolean> {
  return (await getPref(PREF_VOICE_COACH)) !== 'no';
}

export async function setVoiceCoachEnabled(enabled: boolean): Promise<void> {
  await setPref(PREF_VOICE_COACH, enabled ? 'yes' : 'no');
}

export async function getPoseModelVariant(): Promise<PoseModelChoice> {
  return (await getPref(PREF_POSE_MODEL_VARIANT)) === 'full' ? 'full' : DEFAULT_POSE_MODEL;
}

export async function setPoseModelVariant(variant: PoseModelChoice): Promise<void> {
  await setPref(PREF_POSE_MODEL_VARIANT, variant);
}

export async function getVoiceRate(): Promise<VoiceRate> {
  return (await getPref(PREF_VOICE_RATE)) === 'slow' ? 'slow' : 'normal';
}

export async function setVoiceRate(rate: VoiceRate): Promise<void> {
  await setPref(PREF_VOICE_RATE, rate);
}

export async function isLargeTextEnabled(): Promise<boolean> {
  return (await getPref(PREF_LARGE_TEXT)) === 'yes';
}

export async function setLargeTextEnabled(enabled: boolean): Promise<void> {
  await setPref(PREF_LARGE_TEXT, enabled ? 'yes' : 'no');
}

/** Everything the exercise screen needs in one read. */
export async function getExercisePrefs(): Promise<ExercisePrefs> {
  const [speakReps, voiceCoach, poseModelVariant, voiceRate, largeText] = await Promise.all([
    getPref(PREF_SPEAK_REPS),
    isVoiceCoachEnabled(),
    getPoseModelVariant(),
    getVoiceRate(),
    isLargeTextEnabled(),
  ]);
  return {
    speakReps: speakReps === 'yes',
    voiceCoach,
    poseModelVariant,
    voiceRate,
    largeText,
  };
}
