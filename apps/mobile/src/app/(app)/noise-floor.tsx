import { File, Paths } from 'expo-file-system';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCameraDevice, useCameraPermission } from 'react-native-vision-camera';
import type { PoseFrame } from '@physiomirror/exercise-engine';

import { GlassCard } from '../../components/camera/GlassCard';
import { LivePoseCamera } from '../../components/LivePoseCamera';
import { MessageView } from '../../components/MessageView';
import { PrimaryButton } from '../../components/PrimaryButton';
import { Screen } from '../../components/Screen';
import { getPoseModelVariant, type PoseModelChoice } from '../../lib/exercisePrefs';
import { analyzeNoiseFloor, type NoiseFloorReport, type SubtleVerdict } from '../../lib/noiseFloor';
import type { LandmarkFixture } from '../../pose/fixtureTypes';
import { MediaPipeLiveSource } from '../../pose/MediaPipeLiveSource';

/** Capture-duration presets (seconds). Default is 60 per Sanchalan P2. */
const DURATION_OPTIONS_S = [15, 30, 60, 120] as const;
const DEFAULT_DURATION_S = 60;

/** "No pose" indicator grace — flag the state after this much silence. */
const NO_POSE_SILENCE_MS = 1000;

type Phase = 'setup' | 'recording' | 'results';

const chip = (selected: boolean) =>
  `m-1 rounded-lg border px-3 py-2 ${
    selected ? 'border-sky-700 bg-sky-700' : 'border-slate-300 bg-white'
  }`;

const VERDICT_KEY: Record<SubtleVerdict, string> = {
  viable: 'noiseFloor.verdictViable',
  guided_only: 'noiseFloor.verdictGuidedOnly',
  insufficient_data: 'noiseFloor.verdictInsufficient',
};

const VERDICT_COLOR: Record<SubtleVerdict, string> = {
  viable: 'text-emerald-700',
  guided_only: 'text-amber-700',
  insufficient_data: 'text-slate-500',
};

function formatFixed(value: number | null, digits: number): string {
  return value === null ? '—' : value.toFixed(digits);
}

/**
 * Build the recording file payload in the landmark-fixture shape
 * (fixtures/README.md) so saved captures feed clinician replay / engine
 * tests unchanged. `expected` is intentionally empty — a stationary
 * capture asserts nothing about reps.
 */
function toRecordingFixture(frames: readonly PoseFrame[]): LandmarkFixture {
  const first = frames[0]?.timestampMs ?? 0;
  const last = frames[frames.length - 1]?.timestampMs ?? first;
  const spanSec = Math.max(0, last - first) / 1000;
  return {
    exerciseId: 'noise_floor',
    scenario: 'stationary',
    fps: spanSec > 0 ? Math.round(frames.length / spanSec) : 0,
    expected: {},
    frames: frames as PoseFrame[],
  };
}

/**
 * Noise-floor harness (developer-only, Sanchalan P2-T1): records a
 * stationary subject for a configurable window, then reports per-landmark
 * visibility + positional jitter (torso-length units), per-joint angle
 * jitter, and viability verdicts for the subtle exercises. The raw frame
 * sequence is saved to the documents directory in landmark-fixture format;
 * the report is shareable as JSON.
 */
const ZERO_INSETS = { top: 0, bottom: 0, left: 0, right: 0 };

export default function NoiseFloorScreen() {
  const { t } = useTranslation();
  // `?? ZERO_INSETS` keeps jest renders safe when the context is unmocked.
  const insets = useSafeAreaInsets() ?? ZERO_INSETS;
  const device = useCameraDevice('back');
  const { hasPermission, requestPermission, canRequestPermission } = useCameraPermission();

  const [phase, setPhase] = useState<Phase>('setup');
  const [durationSec, setDurationSec] = useState<number>(DEFAULT_DURATION_S);
  const [poseVariant, setPoseVariant] = useState<PoseModelChoice>('lite');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [poseLive, setPoseLive] = useState(false);
  const [report, setReport] = useState<NoiseFloorReport | null>(null);
  const [pluginError, setPluginError] = useState<string | null>(null);
  const [savedUri, setSavedUri] = useState<string | null>(null);
  const [saveError, setSaveError] = useState(false);

  const framesRef = useRef<PoseFrame[]>([]);
  const startedAtRef = useRef(0);
  const lastFrameAtRef = useRef<number | null>(null);

  const source = useMemo(() => new MediaPipeLiveSource(poseVariant), [poseVariant]);

  useEffect(() => {
    void getPoseModelVariant().then(setPoseVariant);
  }, []);

  useEffect(() => {
    if (!hasPermission && canRequestPermission) {
      void requestPermission();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasPermission, canRequestPermission]);

  const finishCapture = useCallback(() => {
    setReport(
      analyzeNoiseFloor(framesRef.current, {
        startedAtMs: startedAtRef.current,
        durationMs: durationSec * 1000,
        modelVariant: poseVariant,
      }),
    );
    setPhase('results');
  }, [durationSec, poseVariant]);

  // Recording phase: subscribe to frames, tick the progress clock, finish
  // when the window elapses.
  useEffect(() => {
    if (phase !== 'recording') return;
    const durationMs = durationSec * 1000;
    const unsubscribe = source.onFrame((frame) => {
      framesRef.current.push(frame);
      lastFrameAtRef.current = frame.timestampMs;
    });
    void source.start();
    const tick = setInterval(() => {
      const elapsed = Date.now() - startedAtRef.current;
      setElapsedMs(Math.min(elapsed, durationMs));
      const last = lastFrameAtRef.current;
      // Frame timestamps come from Date.now() inside the frame-processor
      // worklet — same wall clock as the RN thread.
      setPoseLive(last !== null && Date.now() - last < NO_POSE_SILENCE_MS);
      if (elapsed >= durationMs) finishCapture();
    }, 250);
    return () => {
      clearInterval(tick);
      unsubscribe();
      void source.stop();
    };
  }, [phase, durationSec, source, finishCapture]);

  const startCapture = useCallback(() => {
    framesRef.current = [];
    lastFrameAtRef.current = null;
    startedAtRef.current = Date.now();
    setElapsedMs(0);
    setPoseLive(false);
    setReport(null);
    setSavedUri(null);
    setSaveError(false);
    setPhase('recording');
  }, []);

  const cancelCapture = useCallback(() => setPhase('setup'), []);

  const shareReport = useCallback(() => {
    if (!report) return;
    void Share.share({
      title: t('noiseFloor.shareTitle'),
      message: JSON.stringify(report, null, 2),
    });
  }, [report, t]);

  const saveFrames = useCallback(() => {
    try {
      const fixture = toRecordingFixture(framesRef.current);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const file = new File(Paths.document, `noise-floor-${stamp}.json`);
      file.create({ overwrite: true, intermediates: true });
      file.write(JSON.stringify(fixture));
      setSavedUri(file.uri);
      setSaveError(false);
    } catch {
      setSaveError(true);
    }
  }, []);

  // ---- permission / plugin failure states -------------------------------

  if (!hasPermission) {
    return (
      <Screen>
        <MessageView title={t('exercise.cameraPermission')} />
        <PrimaryButton
          testID="noise-floor-grant-camera"
          label={t('exercise.grantPermission')}
          onPress={() => {
            void requestPermission();
          }}
        />
        <View className="mt-3">
          <PrimaryButton label={t('common.back')} variant="ghost" onPress={() => router.back()} />
        </View>
      </Screen>
    );
  }

  if (pluginError) {
    return (
      <Screen>
        <MessageView title={t('noiseFloor.pluginError')} body={pluginError} />
        <PrimaryButton label={t('common.back')} variant="ghost" onPress={() => router.back()} />
      </Screen>
    );
  }

  // ---- recording: full-screen camera + progress --------------------------

  if (phase === 'recording') {
    const durationMs = durationSec * 1000;
    const pct = Math.min(100, (elapsedMs / durationMs) * 100);
    const remainingSec = Math.ceil((durationMs - elapsedMs) / 1000);
    return (
      <View style={{ flex: 1, backgroundColor: '#020617' }} testID="noise-floor-recording">
        <LivePoseCamera
          source={source}
          isActive
          device={device}
          onPluginError={(e) => setPluginError(String(e))}
          style={StyleSheet.absoluteFill}
        />
        <View
          style={{ position: 'absolute', top: insets.top + 10, left: 14, right: 14 }}
          pointerEvents="box-none"
        >
          <GlassCard style={{ paddingHorizontal: 16, paddingVertical: 10 }}>
            <Text style={{ color: '#ffffff', fontSize: 16, fontWeight: '700' }}>
              {t('noiseFloor.recordingCue')}
            </Text>
            <View
              style={{
                marginTop: 8,
                height: 8,
                borderRadius: 4,
                backgroundColor: 'rgba(255,255,255,0.2)',
                overflow: 'hidden',
              }}
            >
              <View
                testID="noise-floor-progress"
                style={{ height: 8, borderRadius: 4, backgroundColor: '#38bdf8', width: `${pct}%` }}
              />
            </View>
            <Text style={{ marginTop: 6, color: '#e2e8f0', fontSize: 13 }}>
              {t('noiseFloor.remaining', { count: remainingSec })}
            </Text>
            {!poseLive ? (
              <Text
                testID="noise-floor-no-pose"
                style={{ marginTop: 4, color: '#fbbf24', fontSize: 13 }}
              >
                {device == null ? t('camera.preparing') : t('noiseFloor.noPose')}
              </Text>
            ) : null}
          </GlassCard>
        </View>
        <View
          style={{
            position: 'absolute',
            bottom: insets.bottom + 20,
            left: 20,
            right: 20,
          }}
        >
          <Pressable
            testID="noise-floor-cancel"
            accessibilityRole="button"
            onPress={cancelCapture}
            className="items-center rounded-xl border border-white/40 px-5 py-3"
          >
            <Text className="text-base font-semibold text-white">{t('common.cancel')}</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  // ---- results -------------------------------------------------------------

  if (phase === 'results' && report) {
    if (report.frameCount === 0) {
      return (
        <Screen>
          <MessageView title={t('noiseFloor.noPoseTitle')} body={t('noiseFloor.noPoseBody')} />
          <PrimaryButton
            testID="noise-floor-retry"
            label={t('noiseFloor.recapture')}
            onPress={startCapture}
          />
          <View className="mt-3">
            <PrimaryButton
              label={t('common.back')}
              variant="ghost"
              onPress={() => setPhase('setup')}
            />
          </View>
        </Screen>
      );
    }
    return (
      <Screen>
        <Text className="mt-4 text-2xl font-bold text-slate-900">
          {t('noiseFloor.resultsTitle')}
        </Text>
        <Text className="mt-1 text-sm text-slate-500" testID="noise-floor-summary">
          {t('noiseFloor.summary', {
            frames: report.frameCount,
            seconds: Math.round(report.durationMs / 1000),
            dropout: report.dropoutPct.toFixed(1),
            model: report.modelVariant ?? '—',
          })}
        </Text>

        <Text className="mt-4 text-xs font-semibold uppercase text-slate-500">
          {t('noiseFloor.verdictsLabel')}
        </Text>
        <View className="mt-1 rounded-xl border border-slate-200 bg-white p-3">
          {report.verdicts.map((v) => (
            <View key={v.exerciseId} className="flex-row items-center justify-between py-1">
              <Text className="text-sm text-slate-800">{v.exerciseId}</Text>
              <Text
                className={`text-sm font-semibold ${VERDICT_COLOR[v.verdict]}`}
                testID={`noise-floor-verdict-${v.exerciseId}`}
              >
                {t(VERDICT_KEY[v.verdict])}
                {v.jitterTorso !== null ? ` · σ ${v.jitterTorso.toFixed(3)}` : ''}
              </Text>
            </View>
          ))}
        </View>

        <Text className="mt-4 text-xs font-semibold uppercase text-slate-500">
          {t('noiseFloor.jointsLabel')}
        </Text>
        <View className="mt-1 rounded-xl border border-slate-200 bg-white p-3">
          {report.joints.map((j) => (
            <View
              key={`${j.exerciseId}-${j.role}`}
              className="flex-row items-center justify-between py-1"
            >
              <Text className="flex-1 text-xs text-slate-800">
                {j.exerciseId} · {j.role} · {j.vertexName}
              </Text>
              <Text className="text-xs font-semibold text-slate-800">
                {formatFixed(j.stddevDeg, 2)}° · n={j.sampleCount}
              </Text>
            </View>
          ))}
        </View>

        <Text className="mt-4 text-xs font-semibold uppercase text-slate-500">
          {t('noiseFloor.landmarksLabel')}
        </Text>
        <View className="mt-1 rounded-xl border border-slate-200 bg-white p-3">
          <View className="flex-row justify-between border-b border-slate-100 pb-1">
            <Text className="flex-1 text-xs font-semibold text-slate-500">
              {t('noiseFloor.colLandmark')}
            </Text>
            <Text className="w-16 text-right text-xs font-semibold text-slate-500">
              {t('noiseFloor.colVisibility')}
            </Text>
            <Text className="w-20 text-right text-xs font-semibold text-slate-500">
              {t('noiseFloor.colStddev')}
            </Text>
          </View>
          {report.landmarks.map((lm) => (
            <View
              key={lm.index}
              className="flex-row justify-between border-b border-slate-50 py-1"
              testID={`noise-floor-landmark-${lm.index}`}
            >
              <Text className="flex-1 text-xs text-slate-800">
                {lm.index} {lm.name}
              </Text>
              <Text className="w-16 text-right text-xs text-slate-600">
                {lm.meanVisibility.toFixed(2)}
              </Text>
              <Text className="w-20 text-right text-xs font-semibold text-slate-800">
                {formatFixed(lm.stddevTorso, 4)}
              </Text>
            </View>
          ))}
        </View>

        {savedUri ? (
          <Text className="mt-3 text-xs text-slate-500" testID="noise-floor-saved">
            {t('noiseFloor.savedAs', { path: savedUri })}
          </Text>
        ) : null}
        {saveError ? (
          <Text className="mt-3 text-xs text-red-700">{t('noiseFloor.saveError')}</Text>
        ) : null}

        <View className="mt-4">
          <PrimaryButton
            testID="noise-floor-share"
            label={t('noiseFloor.shareJson')}
            onPress={shareReport}
          />
        </View>
        <View className="mt-3">
          <PrimaryButton
            testID="noise-floor-save"
            label={t('noiseFloor.saveFrames')}
            variant="ghost"
            onPress={saveFrames}
          />
        </View>
        <View className="mt-3">
          <PrimaryButton
            testID="noise-floor-recapture"
            label={t('noiseFloor.recapture')}
            variant="ghost"
            onPress={startCapture}
          />
        </View>
        <View className="mt-3">
          <PrimaryButton
            label={t('common.back')}
            variant="ghost"
            onPress={() => setPhase('setup')}
          />
        </View>
      </Screen>
    );
  }

  // ---- setup ------------------------------------------------------------

  return (
    <Screen>
      <Text className="mt-4 text-2xl font-bold text-slate-900">{t('noiseFloor.title')}</Text>
      <Text className="mt-1 text-sm text-slate-500">{t('noiseFloor.body')}</Text>

      <Text className="mt-4 text-xs font-semibold uppercase text-slate-500">
        {t('noiseFloor.durationLabel')}
      </Text>
      <View className="mt-1 flex-row flex-wrap">
        {DURATION_OPTIONS_S.map((s) => (
          <Pressable
            key={s}
            testID={`noise-floor-duration-${s}`}
            accessibilityRole="button"
            onPress={() => setDurationSec(s)}
            className={chip(durationSec === s)}
          >
            <Text
              className={`text-sm font-medium ${
                durationSec === s ? 'text-white' : 'text-slate-800'
              }`}
            >
              {s}s
            </Text>
          </Pressable>
        ))}
      </View>

      <Text className="mt-4 text-xs font-semibold uppercase text-slate-500">
        {t('noiseFloor.modelLabel')}
      </Text>
      <View className="mt-1 flex-row flex-wrap">
        {(['lite', 'full'] as const).map((variant) => (
          <Pressable
            key={variant}
            testID={`noise-floor-model-${variant}`}
            accessibilityRole="button"
            onPress={() => setPoseVariant(variant)}
            className={chip(poseVariant === variant)}
          >
            <Text
              className={`text-sm font-medium ${
                poseVariant === variant ? 'text-white' : 'text-slate-800'
              }`}
            >
              {variant}
            </Text>
          </Pressable>
        ))}
      </View>

      <View className="mt-6">
        <PrimaryButton
          testID="noise-floor-start"
          label={t('noiseFloor.start')}
          onPress={startCapture}
        />
      </View>
      <View className="mt-3">
        <PrimaryButton label={t('common.back')} variant="ghost" onPress={() => router.back()} />
      </View>
    </Screen>
  );
}
