import * as Sharing from 'expo-sharing';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { EXERCISE_DEFINITIONS } from '@physiomirror/exercise-engine';

import { PrimaryButton } from '../../components/PrimaryButton';
import { Screen } from '../../components/Screen';
import { hasRecordingUploadConsent } from '../../lib/consent';
import { updateRecordingUploadConsent } from '../../lib/outbox';
import { listRecordingUploads, type RecordingUploadListEntry } from '../../lib/recordingUpload';
import type { RecordingFileInfo } from '../../lib/sessionRecorder';
import { FIXTURE_EXERCISES, listScenarios } from '../../pose/fixtures';

/**
 * Developer menu: launch the exercise screen against any recorded
 * landmark fixture — exercise × scenario — without a camera. This is the
 * primary verification path for the pose pipeline before a device is
 * available (see docs/MANUAL_TESTING.md).
 */
export default function DevMenu() {
  const { t } = useTranslation();
  // Only exercises with synthesized landmark fixtures are replayable —
  // guided isometrics and torso-normalized signals have no pose builder.
  const replayable = EXERCISE_DEFINITIONS.filter((d) => FIXTURE_EXERCISES.includes(d.id));
  const [exerciseId, setExerciseId] = useState(replayable[0]?.id ?? '');
  const scenarios = listScenarios(exerciseId);
  const [scenario, setScenario] = useState<string>(scenarios[0] ?? 'correct_reps');
  // Saved landmark recordings (P3-T5) + the upload-consent flag they gate on.
  const [recordings, setRecordings] = useState<RecordingUploadListEntry[]>([]);
  const [uploadConsent, setUploadConsent] = useState(false);

  useEffect(() => {
    // Deferred past the effect body — synchronous setState in an effect
    // trips react-hooks/set-state-in-effect.
    void (async () => {
      const list = await listRecordingUploads();
      const consent = await hasRecordingUploadConsent();
      setRecordings(list);
      setUploadConsent(consent);
    })();
  }, []);

  const selectExercise = (id: string) => {
    setExerciseId(id);
    const next = listScenarios(id);
    setScenario(next[0] ?? 'correct_reps');
  };

  const start = () => {
    router.push({
      pathname: '/exercise/[itemId]',
      params: {
        itemId: exerciseId,
        mode: 'replay',
        exerciseId,
        scenario,
        speed: '4',
      },
    });
  };

  const shareRecording = useCallback(
    (info: RecordingFileInfo) => {
      void (async () => {
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(info.uri, {
            mimeType: 'application/json',
            dialogTitle: t('dev.recordingShareTitle'),
          });
        }
      })();
    },
    [t],
  );

  const toggleUploadConsent = (next: boolean) => {
    setUploadConsent(next);
    void updateRecordingUploadConsent(next);
  };

  const chip = (selected: boolean) =>
    `m-1 rounded-lg border px-3 py-2 ${
      selected ? 'border-sky-700 bg-sky-700' : 'border-slate-300 bg-white'
    }`;

  return (
    <Screen>
      <Text className="mt-4 text-2xl font-bold text-slate-900">{t('dev.title')}</Text>
      <Text className="mt-1 text-sm text-slate-500">{t('dev.replayBody')}</Text>

      <Text className="mt-4 text-xs font-semibold uppercase text-slate-500">
        {t('dev.exerciseLabel')}
      </Text>
      <View className="mt-1 flex-row flex-wrap">
        {replayable.map((def) => (
          <Pressable
            key={def.id}
            testID={`dev-exercise-${def.id}`}
            accessibilityRole="button"
            onPress={() => selectExercise(def.id)}
            className={chip(exerciseId === def.id)}
          >
            <Text
              className={`text-sm font-medium ${
                exerciseId === def.id ? 'text-white' : 'text-slate-800'
              }`}
            >
              {t(def.displayNameKey)}
            </Text>
          </Pressable>
        ))}
      </View>

      <Text className="mt-4 text-xs font-semibold uppercase text-slate-500">
        {t('dev.scenarioLabel')}
      </Text>
      <View className="mt-1 flex-row flex-wrap">
        {scenarios.map((s) => (
          <Pressable
            key={s}
            testID={`dev-scenario-${s}`}
            accessibilityRole="button"
            onPress={() => setScenario(s)}
            className={chip(scenario === s)}
          >
            <Text
              className={`text-sm font-medium ${scenario === s ? 'text-white' : 'text-slate-800'}`}
            >
              {s}
            </Text>
          </Pressable>
        ))}
      </View>

      <View className="mt-6">
        <PrimaryButton testID="dev-start-replay" label={t('dev.startReplay')} onPress={start} />
      </View>

      <Text className="mt-6 text-xs font-semibold uppercase text-slate-500">
        {t('dev.toolsLabel')}
      </Text>
      <View className="mt-2">
        <PrimaryButton
          testID="dev-noise-floor"
          label={t('dev.noiseFloor')}
          variant="ghost"
          onPress={() => router.push('/noise-floor')}
        />
      </View>

      <Text className="mt-6 text-xs font-semibold uppercase text-slate-500">
        {t('dev.recordingsLabel')}
      </Text>
      <View className="mt-1 rounded-xl border border-slate-200 bg-white p-3">
        {recordings.length === 0 ? (
          <Text className="py-1 text-sm text-slate-500">{t('dev.recordingsEmpty')}</Text>
        ) : (
          recordings.map((entry) => (
            <View
              key={entry.sessionId}
              className="flex-row items-center justify-between border-b border-slate-100 py-2"
              testID={`dev-recording-${entry.sessionId}`}
            >
              <View className="flex-1 pr-2">
                <Text className="text-xs text-slate-800" numberOfLines={1}>
                  {entry.file?.name ?? entry.sessionId}
                </Text>
                <Text className="text-xs text-slate-500">
                  {entry.file
                    ? t('dev.recordingSize', {
                        kb: Math.max(1, Math.round(entry.file.size / 1024)),
                      })
                    : t('dev.recordingFileGone')}
                  {' · '}
                  {t(`dev.recordingStatus.${entry.status}`)}
                  {entry.error ? ` (${entry.error})` : ''}
                </Text>
              </View>
              {entry.file ? (
                <Pressable
                  testID={`dev-recording-share-${entry.sessionId}`}
                  accessibilityRole="button"
                  onPress={() => shareRecording(entry.file as RecordingFileInfo)}
                  className="rounded-lg border border-sky-700 px-3 py-1.5"
                >
                  <Text className="text-xs font-semibold text-sky-700">
                    {t('dev.recordingShare')}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ))
        )}
        <View className="mt-2 flex-row items-center justify-between pt-1">
          <Text className="flex-1 pr-2 text-sm text-slate-800">
            {t('dev.recordingUploadConsent')}
          </Text>
          <Switch
            testID="dev-recording-upload-consent"
            value={uploadConsent}
            onValueChange={toggleUploadConsent}
          />
        </View>
      </View>

      <View className="mt-3">
        <PrimaryButton label={t('common.back')} variant="ghost" onPress={() => router.back()} />
      </View>
    </Screen>
  );
}
