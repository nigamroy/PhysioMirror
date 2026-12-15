import AsyncStorage from '@react-native-async-storage/async-storage';
import { beforeEach, describe, expect, test } from '@jest/globals';

import {
  getExercisePrefs,
  getPoseModelVariant,
  getVoiceRate,
  isLargeTextEnabled,
  isVoiceCoachEnabled,
  PREF_LARGE_TEXT,
  PREF_POSE_MODEL_VARIANT,
  PREF_VOICE_COACH,
  PREF_VOICE_RATE,
  setLargeTextEnabled,
  setPoseModelVariant,
  setVoiceCoachEnabled,
  setVoiceRate,
  VOICE_RATE_SPEEDS,
} from '../src/lib/exercisePrefs';
import { PREF_SPEAK_REPS, setPref } from '../src/lib/storage';

beforeEach(async () => {
  await AsyncStorage.clear();
});

describe('voice coach pref', () => {
  test('defaults to enabled when unset', async () => {
    expect(await isVoiceCoachEnabled()).toBe(true);
  });

  test('persists on/off round-trip', async () => {
    await setVoiceCoachEnabled(false);
    expect(await isVoiceCoachEnabled()).toBe(false);
    expect(await AsyncStorage.getItem(PREF_VOICE_COACH)).toBe('no');
    await setVoiceCoachEnabled(true);
    expect(await isVoiceCoachEnabled()).toBe(true);
  });
});

describe('pose model variant pref', () => {
  test('defaults to lite', async () => {
    expect(await getPoseModelVariant()).toBe('lite');
  });

  test('persists lite/full round-trip', async () => {
    await setPoseModelVariant('full');
    expect(await getPoseModelVariant()).toBe('full');
    expect(await AsyncStorage.getItem(PREF_POSE_MODEL_VARIANT)).toBe('full');
    await setPoseModelVariant('lite');
    expect(await getPoseModelVariant()).toBe('lite');
  });

  test('unknown stored values fall back to lite', async () => {
    await AsyncStorage.setItem(PREF_POSE_MODEL_VARIANT, 'heavy');
    expect(await getPoseModelVariant()).toBe('lite');
  });
});

describe('voice rate pref', () => {
  test('defaults to normal when unset', async () => {
    expect(await getVoiceRate()).toBe('normal');
    expect(VOICE_RATE_SPEEDS.normal).toBe(1.0);
    expect(VOICE_RATE_SPEEDS.slow).toBe(0.8);
  });

  test('persists the choice round-trip', async () => {
    await setVoiceRate('slow');
    expect(await getVoiceRate()).toBe('slow');
    expect(await AsyncStorage.getItem(PREF_VOICE_RATE)).toBe('slow');
    await setVoiceRate('normal');
    expect(await getVoiceRate()).toBe('normal');
  });
});

describe('large text pref', () => {
  test('defaults to off when unset', async () => {
    expect(await isLargeTextEnabled()).toBe(false);
  });

  test('persists on/off round-trip', async () => {
    await setLargeTextEnabled(true);
    expect(await isLargeTextEnabled()).toBe(true);
    expect(await AsyncStorage.getItem(PREF_LARGE_TEXT)).toBe('yes');
    await setLargeTextEnabled(false);
    expect(await isLargeTextEnabled()).toBe(false);
  });
});

describe('getExercisePrefs', () => {
  test('combines all five prefs', async () => {
    await setPref(PREF_SPEAK_REPS, 'yes');
    await setVoiceCoachEnabled(false);
    await setPoseModelVariant('full');
    await setVoiceRate('slow');
    await setLargeTextEnabled(true);
    expect(await getExercisePrefs()).toEqual({
      speakReps: true,
      voiceCoach: false,
      poseModelVariant: 'full',
      voiceRate: 'slow',
      largeText: true,
    });
  });

  test('defaults: normal rate, regular text', async () => {
    const prefs = await getExercisePrefs();
    expect(prefs.voiceRate).toBe('normal');
    expect(prefs.largeText).toBe(false);
  });
});
