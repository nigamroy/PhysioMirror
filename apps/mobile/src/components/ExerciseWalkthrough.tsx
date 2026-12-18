import * as Speech from 'expo-speech';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import {
  instructionStepKeys,
  STEP_ILLUSTRATIONS,
  type ExerciseId,
} from '../lib/exerciseInstructions';
import { PrimaryButton } from './PrimaryButton';

/** Each step picture shows this long in the loop (user-requested ~1 s). */
export const STEP_IMAGE_MS = 1000;

export interface ExerciseWalkthroughProps {
  exerciseId: ExerciseId;
  /** BCP-47 voice tag for the UI language (voiceLanguageTag). */
  languageTag: string;
  /** Speech rate from the voice-rate preference. */
  rate: number;
  /** Voice coach preference — off means no speech, manual start only. */
  voiceEnabled: boolean;
  /** Walkthrough finished (spoken through, or the user tapped start). */
  onDone: () => void;
}

/**
 * Pre-session "How to do it": the exercise's step pictures loop (~1 s
 * each) while every numbered step is read aloud, then a get-ready line
 * hands over to positioning. Copy is the existing generic movement
 * guidance (`instructions.<id>.stepN`) — no thresholds; the plan decides
 * the dose.
 */
export function ExerciseWalkthrough({
  exerciseId,
  languageTag,
  rate,
  voiceEnabled,
  onDone,
}: ExerciseWalkthroughProps) {
  const { t } = useTranslation();
  const steps = useMemo(() => instructionStepKeys(exerciseId), [exerciseId]);
  const images = STEP_ILLUSTRATIONS[exerciseId];
  const [imageIndex, setImageIndex] = useState(0);
  /** Step being read aloud (-1 = none yet / get-ready line). */
  const [spokenStep, setSpokenStep] = useState(-1);
  const finishedRef = useRef(false);
  // Parents pass inline callbacks; keying narration on them would restart
  // it on every parent render.
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);
  /** Bumped to restart narration ("hear it again"). */
  const [run, setRun] = useState(0);

  const finish = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    Speech.stop();
    onDoneRef.current();
  }, []);

  useEffect(() => {
    if (images.length < 2) return;
    const id = setInterval(() => setImageIndex((i) => (i + 1) % images.length), STEP_IMAGE_MS);
    return () => clearInterval(id);
  }, [images.length]);

  useEffect(() => {
    if (!voiceEnabled) return;
    let cancelled = false;
    const say = (index: number) => {
      if (cancelled) return;
      const last = index >= steps.length;
      setSpokenStep(last ? -1 : index);
      Speech.speak(last ? t('walkthrough.getReady') : t(steps[index]), {
        language: languageTag,
        rate,
        onDone: () => {
          if (cancelled) return;
          if (last) finish();
          else say(index + 1);
        },
      });
    };
    say(0);
    return () => {
      cancelled = true;
      Speech.stop();
    };
  }, [run, voiceEnabled, steps, languageTag, rate, t, finish]);

  return (
    <View testID="exercise-walkthrough">
      <Text className="text-lg font-semibold text-slate-900">{t('walkthrough.title')}</Text>
      <Image
        testID="walkthrough-image"
        source={images[imageIndex]}
        accessibilityLabel={t('walkthrough.imageLabel', { step: imageIndex + 1 })}
        resizeMode="contain"
        style={{ width: '100%', height: 240, marginTop: 12 }}
      />
      <View className="mt-3">
        {steps.map((key, i) => (
          <Text
            key={key}
            testID={`walkthrough-step-${i + 1}`}
            className={`mb-2 text-base ${
              i === spokenStep ? 'font-semibold text-sky-700' : 'text-slate-700'
            }`}
          >
            {`${i + 1}. ${t(key)}`}
          </Text>
        ))}
      </View>
      <View className="mt-2">
        <PrimaryButton testID="walkthrough-start" label={t('walkthrough.ready')} onPress={finish} />
      </View>
      {voiceEnabled ? (
        <View className="mt-2">
          <PrimaryButton
            testID="walkthrough-replay"
            label={t('walkthrough.replay')}
            variant="ghost"
            onPress={() => setRun((r) => r + 1)}
          />
        </View>
      ) : null}
    </View>
  );
}
