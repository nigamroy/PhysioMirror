import Constants from 'expo-constants';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import * as Speech from 'expo-speech';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTranslation } from 'react-i18next';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCameraDevice, useCameraPermission } from 'react-native-vision-camera';
import {
  correctFrame,
  EXERCISE_DEFINITIONS,
  ExerciseSession,
  PositioningMonitor,
  resolveFrameGeometry,
  type ActiveFault,
  type CueDecision,
  type EscalationDecision,
  type ExerciseDefinition,
  type ExerciseRules,
  type FeedbackEvent,
  type PoseFrame,
  type PositioningAssessment,
  type SessionSummary,
  type TrackingState,
} from '@physiomirror/exercise-engine';

import { CameraControls } from '../../../components/camera/CameraControls';
import { CueBanner, trackingSuspended } from '../../../components/camera/CueBanner';
import { CueToast } from '../../../components/camera/CueToast';
import { EscalationCard } from '../../../components/camera/EscalationCard';
import { GlassCard } from '../../../components/camera/GlassCard';
import { GuidedPanel, type GuidedMode } from '../../../components/camera/GuidedPanel';
import { HoldRing } from '../../../components/camera/HoldRing';
import { PositioningGuide } from '../../../components/camera/PositioningGuide';
import { PreparingCamera } from '../../../components/camera/PreparingCamera';
import { RepCounter } from '../../../components/camera/RepCounter';
import { RestBanner } from '../../../components/camera/RestBanner';
import { StatChip } from '../../../components/camera/StatChip';
import { TargetMeter } from '../../../components/camera/TargetMeter';
import { TrackingOverlay } from '../../../components/camera/TrackingOverlay';
import { DifficultyPrompt } from '../../../components/DifficultyPrompt';
import { DisclaimerBanner } from '../../../components/DisclaimerBanner';
import { LivePoseCamera } from '../../../components/LivePoseCamera';
import { MessageView } from '../../../components/MessageView';
import { PainEntry } from '../../../components/PainEntry';
import { PoseOverlay } from '../../../components/PoseOverlay';
import { PrimaryButton } from '../../../components/PrimaryButton';
import { Screen } from '../../../components/Screen';
import { useActivePlan } from '../../../hooks/useActivePlan';
import { useExerciseName, useTemplates } from '../../../hooks/useTemplates';
import i18n from '../../../i18n';
import {
  type ExerciseTemplateOut,
  type PainLocation,
  type PerceivedDifficulty,
  type PlanItemOut,
  type PlanOut,
  type RepResultIn,
  type FormEventIn,
  type SessionRepIn,
} from '../../../lib/client';
import { FpsMeter } from '../../../lib/fpsMeter';
import { getSyncEngine, newClientRequestId, onSessionRecordingSaved } from '../../../lib/outbox';
import { hasRecordingUploadConsent } from '../../../lib/consent';
import { saveSessionRecording, SessionRecorder } from '../../../lib/sessionRecorder';
import { AiSessionSummary } from '../../../components/AiSessionSummary';
import {
  DEFAULT_POSE_MODEL,
  getExercisePrefs,
  VOICE_RATE_SPEEDS,
  type PoseModelChoice,
} from '../../../lib/exercisePrefs';
import { getFixture, type LandmarkFixture } from '../../../pose/fixtures';
import {
  JOINT_STATUS_OK,
  reduceJointStatus,
  type JointStatusState,
} from '../../../pose/jointStatus';
import { MediaPipeLiveSource } from '../../../pose/MediaPipeLiveSource';
import type { PoseSource } from '../../../pose/PoseSource';
import { ReplaySource } from '../../../pose/ReplaySource';
import { VoiceCueEngine, voiceLanguageTag } from '../../../voice/CoachVoice';
import { ExerciseWalkthrough } from '../../../components/ExerciseWalkthrough';
import { isExerciseId } from '../../../lib/exerciseInstructions';
import { PositioningPrompter } from '../../../voice/positioningPrompter';
import { RepPhasePrompter } from '../../../voice/repPhasePrompter';

/** How long a coaching banner stays on screen. */
const BANNER_MS = 3000;

/** Advisory rest time shown between sets (the engine has no set concept). */
const SET_REST_MS = 10_000;

/** How often the angle readout may update — per-frame setState would
 * re-render the whole screen at inference rate, so the text is capped
 * at ~5 Hz (the skeleton overlay handles its own per-frame updates). */
const ANGLE_REFRESH_MS = 200;

/** Hold-countdown text granularity — avoids a setState per frame. */
const HOLD_QUANTUM_MS = 100;

/** How long the "Mirrored" hint stays visible after flipping to front. */
const MIRROR_HINT_MS = 2500;

/**
 * Frame-arrival watchdog: the pose source emits nothing when the detector
 * finds no pose at all, so the engine's tracking gate can never observe a
 * total dropout. If no frame arrives for this long during coaching, the UI
 * degrades to the tracking-lost state on its own.
 */
const FRAME_WATCHDOG_MS = 1200;
const FRAME_WATCHDOG_TICK_MS = 400;
/** How long the user must hold steady before coaching starts. */
const POSITIONING_STABLE_MS = 500;
/** How often the spoken positioning guidance is re-evaluated. */
const POSITIONING_VOICE_TICK_MS = 1000;

/** Fallback work/rest interval lengths for guided isometrics (seconds). */
const GUIDED_WORK_SEC = 5;
const GUIDED_REST_SEC = 5;

interface Resolution {
  definition: ExerciseDefinition;
  ruleOverrides: Partial<ExerciseRules>;
  /** Set only in replay mode. */
  fixture: LandmarkFixture | null;
  /** Set only in live mode (needed for the session upload). */
  planItem: PlanItemOut | null;
  replayScenario: string | null;
  replaySpeed: number;
}

/**
 * Screen state machine:
 *   live:   pain-before → positioning → coaching → difficulty → pain-after → done
 *   replay: coaching → done (dev-only; no prompts, no uploads)
 *
 * `difficulty` is the optional one-tap "How did that feel?" step; its answer
 * is folded into the session upload's summary blob, so the upload stays
 * queued (durable, un-sent) until the step resolves or the screen unmounts.
 */
type Phase =
  | 'pain-before'
  | 'walkthrough'
  | 'positioning'
  | 'coaching'
  | 'difficulty'
  | 'pain-after'
  | 'done';

/** Upload status for the finished session (via the offline outbox). */
type UploadState = 'idle' | 'syncing' | 'synced' | 'pending';

interface Banner {
  key: number;
  event: FeedbackEvent;
  text: string;
}

function findDefinition(exerciseId: string | undefined): ExerciseDefinition | undefined {
  return EXERCISE_DEFINITIONS.find((d) => d.id === exerciseId);
}

/** Resolve exercise definition + rule overrides from route params. */
function resolveExercise(
  params: {
    mode: 'live' | 'replay';
    itemId?: string;
    exerciseId?: string;
    scenario?: string;
    speed?: string;
  },
  plan: PlanOut | null | undefined,
  templates: ExerciseTemplateOut[] | null | undefined,
): { ok: true; value: Resolution } | { ok: false } {
  if (params.mode === 'replay') {
    const exerciseId = params.exerciseId ?? params.itemId;
    const scenario = params.scenario ?? 'correct_reps';
    const definition = findDefinition(exerciseId);
    if (!definition || !exerciseId) return { ok: false };
    let fixture: LandmarkFixture;
    try {
      fixture = getFixture(exerciseId, scenario);
    } catch {
      return { ok: false };
    }
    const speed = Number(params.speed);
    return {
      ok: true,
      value: {
        definition,
        // Replay targets come from the fixture's expected rep count so the
        // "goal reached" flow can be verified end-to-end.
        ruleOverrides:
          fixture.expected.repCount !== undefined
            ? { repTargetCount: fixture.expected.repCount }
            : {},
        fixture,
        planItem: null,
        replayScenario: scenario,
        replaySpeed: Number.isFinite(speed) && speed > 0 ? speed : 4,
      },
    };
  }

  // Live mode: plan item -> template -> definition by key.
  const item = plan?.items.find((entry) => entry.id === params.itemId);
  const template = templates?.find((tpl) => tpl.id === item?.exercise_template_id);
  const definition = findDefinition(template?.key);
  if (!item || !definition) return { ok: false };
  const overrides = item.parameter_overrides as Partial<ExerciseRules>;
  return {
    ok: true,
    value: {
      definition,
      ruleOverrides: {
        ...overrides,
        // One session covers the whole prescribed dose — "N sets × M reps"
        // means sets*reps total reps with rests between sets (the UI
        // infers set boundaries from the same numbers).
        repTargetCount: item.sets * item.reps,
        holdMs: item.hold_seconds > 0 ? item.hold_seconds * 1000 : undefined,
      },
      fixture: null,
      planItem: item,
      replayScenario: null,
      replaySpeed: 1,
    },
  };
}

/** Map an engine SessionSummary to the API's SessionCreate body. */
function toSessionCreate(
  summary: SessionSummary,
  planItemId: string,
  exerciseId: string,
  modelVariant: string,
) {
  const repResults: RepResultIn[] = summary.repResults.map((r) => ({
    rep_index: r.repIndex,
    peak_angle: r.peakAngleDeg,
    valid: r.valid,
    violations: r.violationCodes,
  }));
  const repScores = summary.repScores ?? [];
  // Phase 5 derived telemetry: fault/rep keys + timestamps only, never landmarks.
  const faults: FormEventIn[] = (summary.faults ?? []).map((f) => ({
    exercise_id: exerciseId,
    fault_key: f.constraintId,
    severity: f.severity,
    rep_index:
      repScores.find((r) =>
        r.faults.some((rf) => rf.onsetTs === f.onsetTs && rf.constraintId === f.constraintId),
      )?.repIndex ?? null,
    occurred_at_ms: Math.max(0, Math.round(f.onsetTs)),
  }));
  const repScoresIn: SessionRepIn[] = repScores.map((r) => ({
    rep_index: r.repIndex,
    counted: r.counted,
    quality_score: Math.min(100, Math.max(0, r.quality)),
    fault_codes: [...new Set(r.faults.map((f) => f.constraintId))],
  }));
  return {
    plan_item_id: planItemId,
    started_at: new Date(summary.startedAtMs).toISOString(),
    ended_at: new Date(summary.endedAtMs).toISOString(),
    completed: !summary.aborted,
    summary: {
      completedReps: summary.completedReps,
      targetReps: summary.targetReps,
      peakAngleDeg: summary.peakAngleDeg,
      maxRomDeg: summary.maxRomDeg,
      timeInValidRangeMs: summary.timeInValidRangeMs,
      formViolationCounts: summary.formViolationCounts,
      trackingLostCount: summary.trackingLostCount ?? 0,
      trackingLostMs: summary.trackingLostMs ?? 0,
      trackingDropoutPct: summary.trackingDropoutPct ?? 0,
    },
    app_version: Constants.expoConfig?.version ?? null,
    model_variant: modelVariant,
    rep_results: repResults,
    faults,
    rep_scores: repScoresIn,
  };
}

const ZERO_INSETS = { top: 0, bottom: 0, left: 0, right: 0 };

/** Mount-time fade-in wrapper (shared values — no layout presets). */
function FadeInOverlay({
  children,
  style,
  testID,
}: {
  children: ReactNode;
  style: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const opacity = useSharedValue(0);
  useEffect(() => {
    opacity.value = withTiming(1, { duration: 180 });
  }, [opacity]);
  const fadeStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <Animated.View testID={testID} pointerEvents="none" style={[style, fadeStyle]}>
      {children}
    </Animated.View>
  );
}

/**
 * Live guided-exercise screen: full-screen VisionCamera preview → BlazePose
 * frame processor → positioning gate → ExerciseSession coaching, with a
 * glassmorphism overlay (skeleton, angle arc, stat chips, camera controls,
 * feedback toasts and spoken cues). `mode=replay` swaps the camera for a
 * landmark fixture (developer menu).
 *
 * Per-frame data (landmarks, angle) is deliberately kept OUT of this
 * component's state — PoseOverlay subscribes to the frame source itself —
 * so React re-renders only on discrete events (rep counted, phase change,
 * set boundary, violation), not at inference rate.
 */
export default function ExerciseScreen() {
  const { t } = useTranslation();
  const params = useLocalSearchParams<{
    itemId: string;
    mode?: string;
    exerciseId?: string;
    scenario?: string;
    speed?: string;
  }>();
  const mode: 'live' | 'replay' = params.mode === 'replay' ? 'replay' : 'live';

  const plan = useActivePlan(undefined, mode === 'live');
  const templates = useTemplates();
  const insets = useSafeAreaInsets() ?? ZERO_INSETS;

  const resolution = useMemo(
    () =>
      resolveExercise(
        {
          mode,
          itemId: params.itemId,
          exerciseId: params.exerciseId,
          scenario: params.scenario,
          speed: params.speed,
        },
        plan.data,
        templates.data,
      ),
    [
      mode,
      params.itemId,
      params.exerciseId,
      params.scenario,
      params.speed,
      plan.data,
      templates.data,
    ],
  );

  const definition = resolution.ok ? resolution.value.definition : undefined;
  const exerciseName = useExerciseName(
    resolution.ok ? (resolution.value.planItem ?? undefined) : undefined,
  );

  // Guided/timer mode (D7): isometric exercises run an interval countdown
  // instead of camera scoring — no rep claims, no fault cues.
  const isGuided = definition?.guided === true;
  // Guided exercises have no camera scoring — they skip the positioning
  // gate and go straight to the interval timer.
  const afterWalkthrough: Phase = isGuided ? 'coaching' : 'positioning';
  /** Exercise with bundled step pictures + copy → show the walkthrough. */
  const walkthroughId = definition && isExerciseId(definition.id) ? definition.id : null;
  const afterPainBefore: Phase = walkthroughId ? 'walkthrough' : afterWalkthrough;

  // Replay mode skips pain prompts and the positioning gate — a recorded
  // fixture is dev-only and produces no server-side records.
  const initialPhase: Phase = mode === 'replay' ? 'coaching' : 'pain-before';

  // --- mutable pipeline refs -------------------------------------------
  const sessionRef = useRef<ExerciseSession | null>(null);
  const monitorRef = useRef<PositioningMonitor | null>(null);
  const sourceRef = useRef<PoseSource | null>(null);
  const jointStatusRef = useRef<JointStatusState>(JOINT_STATUS_OK);
  const phaseRef = useRef<Phase>(initialPhase);
  const endedRef = useRef(false);
  const speakRepsRef = useRef(false);
  const voiceCoachRef = useRef(true);
  /** expo-speech rate for cues (settings pref; 1.0 normal / 0.8 slow). */
  const voiceRateRef = useRef(1);
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bannerKeyRef = useRef(0);
  const voiceRef = useRef<VoiceCueEngine | null>(null);
  /** Spoken go/hold/back prompts following the rep state machine. */
  const repPromptRef = useRef<RepPhasePrompter | null>(null);
  /** Resolves to the synced SessionOut (or null when still queued). */
  const sessionSyncRef = useRef<Promise<unknown> | null>(null);
  /** Deferred outbox row id for the session upload (set at finish). */
  const sessionRowIdRef = useRef<Promise<number> | null>(null);
  /** The session upload body built at finish — amended at difficulty time. */
  const sessionBodyRef = useRef<Record<string, unknown> | null>(null);
  /** Frame timestamp when the current hold started (null = not holding). */
  const holdStartRef = useRef<number | null>(null);
  /** Last rep count seen — detects set boundaries on rep increments. */
  const lastRepCountRef = useRef(0);
  /** Plan-item set layout, captured when the session is built. */
  const setConfigRef = useRef({ setSize: 0, totalSets: 1, totalReps: 0 });
  /** Latest positioning assessment (render-gated copy lives in state). */
  const assessmentRef = useRef<PositioningAssessment | null>(null);
  /** Last joint status pushed to render state (dedupes per-frame updates). */
  const jointViewRef = useRef<JointStatusState>(JOINT_STATUS_OK);
  /** Wall-clock ms of the last angle-readout update (≤5 Hz). */
  const angleStampRef = useRef(0);
  /** Latest hold readout pushed to state (quantized, or null). */
  const holdShownRef = useRef<number | null>(null);
  /** Landmark recorder for the live session (P3-T5; null in replay mode). */
  const recorderRef = useRef<SessionRecorder | null>(null);
  /** Idempotency id shared by the session upload and the recording file. */
  const clientRequestIdRef = useRef<string | null>(null);
  /** 'Mirrored' hint shown at most once per mount. */
  const mirrorHintShownRef = useRef(false);
  const mirrorHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Latest gate state — transitions to lost/view_mismatch mute voice + cues. */
  const trackingRef = useRef<TrackingState>('tracking');
  /** Signature of the arbiter cue currently in render state (dedupe). */
  const cueSigRef = useRef<string | null>(null);
  /** Signature of the live-fault set in render state (dedupe). */
  const faultsSigRef = useRef('');
  /** Timestamp of the previous frame while holding (blocked-hold freeze). */
  const holdLastTsRef = useRef<number | null>(null);
  /** Last pushed hold-blocked flag (dedupes per-frame updates). */
  const holdBlockedRef = useRef(false);
  /** Wall-clock ms of the last received frame — total-dropout watchdog. */
  const lastFrameAtRef = useRef(0);
  /** Guided mode: work intervals completed (patched into the summary). */
  const guidedDoneRef = useRef(0);

  // --- render state ------------------------------------------------------
  const [phase, setPhase] = useState<Phase>(initialPhase);
  const [repCount, setRepCount] = useState(0);
  /** Primary-joint angle for the readout chip — updated ≤5 Hz. */
  const [angleDeg, setAngleDeg] = useState<number | null>(null);
  /** 0–1 progress toward the plan target, in 5 % steps (re-render budget). */
  const [targetProgress, setTargetProgress] = useState<number | null>(null);
  const targetProgressRef = useRef<number | null>(null);
  const [jointStatus, setJointStatus] = useState<JointStatusState>(JOINT_STATUS_OK);
  const [assessment, setAssessment] = useState<PositioningAssessment | null>(null);
  const [banner, setBanner] = useState<Banner | null>(null);
  const [summary, setSummary] = useState<SessionSummary | null>(null);
  const [uploadState, setUploadState] = useState<UploadState>('idle');
  /** Server id of the uploaded session (null while queued offline). */
  const [syncedSessionId, setSyncedSessionId] = useState<string | null>(null);
  const [painBefore, setPainBefore] = useState<number | null>(null);
  const [painAfter, setPainAfter] = useState<number | null>(null);
  const [pluginError, setPluginError] = useState<string | null>(null);
  const [overlaySize, setOverlaySize] = useState({ width: 0, height: 0 });
  /** ms left in the current hold, quantized (null when not in a hold). */
  const [holdRemainingMs, setHoldRemainingMs] = useState<number | null>(null);
  /** ms left in the between-sets rest (0 = not resting). */
  const [restRemainingMs, setRestRemainingMs] = useState(0);
  /** 1-based number of the set the rest banner follows. */
  const [restSet, setRestSet] = useState(0);
  /** BlazePose model variant for live tracking (settings pref). */
  const [poseVariant, setPoseVariant] = useState<PoseModelChoice>(DEFAULT_POSE_MODEL);
  /** Coaching paused — frames are ignored, timers frozen. */
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  /** Camera hardware controls owned here so the control row can use them. */
  // Front by default: a patient exercising alone must see the screen (the
  // iQOO test on the back camera left them with no visual guidance). At
  // ~2 m the front lens' ~62° long-side FOV covers ~2.4 m of height.
  const [cameraPosition, setCameraPosition] = useState<'back' | 'front'>('front');
  const [torchOn, setTorchOn] = useState(false);
  /** Landmarker exists (warm-up overlay clears / freezes otherwise). */
  const [cameraReady, setCameraReady] = useState(false);
  /** One-time 'Mirrored' hint after flipping to the front camera. */
  const [mirrorHint, setMirrorHint] = useState(false);
  /** Arbiter's current cue (constraint path); null = silence. */
  const [cue, setCue] = useState<CueDecision | null>(null);
  /** Bumped on each cueChanged edge so the banner replays its animation. */
  const [cueNonce, setCueNonce] = useState(0);
  /** Gate state — drives the tracking overlay, skeleton dim, cue gating. */
  const [tracking, setTracking] = useState<TrackingState>('tracking');
  /** Currently violated constraints — tints skeleton landmarks. */
  const [activeFaults, setActiveFaults] = useState<readonly ActiveFault[]>([]);
  /** Arbiter pause-session escalation (dismissible card). */
  const [escalation, setEscalation] = useState<EscalationDecision | null>(null);
  /** True while a blocksHold fault is pausing hold accumulation. */
  const [holdBlocked, setHoldBlocked] = useState(false);
  /** Guided mode: completed work-interval count (drives the chip). */
  const [guidedDone, setGuidedDone] = useState(0);
  /** "Larger text" preset — scales the session-critical surfaces ~1.25×. */
  const [largeText, setLargeText] = useState(false);
  /** Voice prefs as render state (the refs feed callbacks; render can't read refs). */
  const [voicePrefs, setVoicePrefs] = useState({ enabled: true, rate: 1 });

  const device = useCameraDevice(cameraPosition);
  const { hasPermission, requestPermission, canRequestPermission } = useCameraPermission();

  // Voice cue engine — built once in an effect (never during render);
  // speaks through expo-speech.
  useEffect(() => {
    const engine = new VoiceCueEngine({
      speech: Speech,
      t: (key, p) => i18n.t(key, p),
      getLanguageTag: () => voiceLanguageTag(i18n.language),
      isSpeakRepsEnabled: () => speakRepsRef.current,
      isEnabled: () => voiceCoachRef.current,
      getRate: () => voiceRateRef.current,
    });
    voiceRef.current = engine;
    return () => {
      engine.reset();
      voiceRef.current = null;
    };
  }, []);

  // Load exercise preferences once (speak-reps, voice coach, pose model,
  // voice rate, large-text).
  useEffect(() => {
    let cancelled = false;
    void getExercisePrefs().then((prefs) => {
      if (cancelled) return;
      speakRepsRef.current = prefs.speakReps;
      voiceCoachRef.current = prefs.voiceCoach;
      voiceRateRef.current = VOICE_RATE_SPEEDS[prefs.voiceRate];
      setPoseVariant(prefs.poseModelVariant);
      setLargeText(prefs.largeText);
      setVoicePrefs({ enabled: prefs.voiceCoach, rate: VOICE_RATE_SPEEDS[prefs.voiceRate] });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Camera permission (live mode only).
  useEffect(() => {
    if (mode === 'live' && !hasPermission && canRequestPermission) {
      void requestPermission();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, hasPermission, canRequestPermission]);

  // Between-sets rest: tick the countdown down while it's positive.
  const isResting = restRemainingMs > 0;
  useEffect(() => {
    if (!isResting) return;
    const id = setInterval(() => {
      if (!pausedRef.current) setRestRemainingMs((v) => Math.max(0, v - 250));
    }, 250);
    return () => clearInterval(id);
  }, [isResting]);

  // Guided mode: the session clock starts when the interval timer begins
  // (there is no positioning gate to flip the phase for these).
  useEffect(() => {
    if (isGuided && phase === 'coaching') sessionRef.current?.start();
  }, [isGuided, phase]);

  // Total-dropout watchdog: the pose source emits nothing when the detector
  // finds no pose at all, so the engine's gate can never observe a complete
  // dropout. Without this, walking out of frame would leave the last good
  // state on screen forever.
  useEffect(() => {
    if (phase !== 'coaching' || isGuided) return;
    const id = setInterval(() => {
      if (pausedRef.current || endedRef.current) return;
      const last = lastFrameAtRef.current;
      if (last > 0 && Date.now() - last > FRAME_WATCHDOG_MS && trackingRef.current !== 'lost') {
        trackingRef.current = 'lost';
        setTracking('lost');
        voiceRef.current?.reset();
      }
    }, FRAME_WATCHDOG_TICK_MS);
    return () => clearInterval(id);
  }, [phase, isGuided]);

  // Spoken positioning guidance: the gate's instructions were text-only, so a
  // user facing a back camera (screen turned away) got no guidance at all.
  // Also covers "nobody in view", which emits no frames to react to.
  useEffect(() => {
    if (phase !== 'positioning') return;
    const prompter = new PositioningPrompter(FRAME_WATCHDOG_MS);
    const id = setInterval(() => {
      if (pausedRef.current || endedRef.current) return;
      const a = assessmentRef.current;
      const key = prompter.tick({
        now: Date.now(),
        lastFrameAt: lastFrameAtRef.current,
        instructionKey: a?.ready ? undefined : a?.instructionKey,
      });
      if (key) {
        voiceRef.current?.enqueue({
          type: 'progress',
          code: 'POSITIONING',
          severity: 'info',
          messageKey: key,
        });
      }
    }, POSITIONING_VOICE_TICK_MS);
    return () => clearInterval(id);
  }, [phase]);

  const setPhaseBoth = useCallback(
    (next: Phase) => {
      phaseRef.current = next;
      setPhase(next);
    },
    [setPhase],
  );

  const showBanner = useCallback(
    (event: FeedbackEvent, text?: string) => {
      bannerKeyRef.current += 1;
      const key = bannerKeyRef.current;
      setBanner({ key, event, text: text ?? t(event.messageKey) });
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = setTimeout(() => {
        setBanner((b) => (b?.key === key ? null : b));
      }, BANNER_MS);
    },
    [t, setBanner],
  );

  const finish = useCallback(() => {
    if (endedRef.current) return;
    endedRef.current = true;
    const session = sessionRef.current;
    if (!session) return;
    let result = session.end();
    if (isGuided) {
      // Guided sessions never feed frames to the engine — report the
      // interval count as the dose instead.
      const target = resolution.ok
        ? (resolution.value.ruleOverrides.repTargetCount ?? result.targetReps)
        : result.targetReps;
      result = {
        ...result,
        completedReps: guidedDoneRef.current,
        targetReps: target,
        aborted: guidedDoneRef.current < target,
      };
    }
    setSummary(result);
    void sourceRef.current?.stop();
    voiceRef.current?.reset();
    holdStartRef.current = null;
    holdLastTsRef.current = null;
    holdShownRef.current = null;
    holdBlockedRef.current = false;
    cueSigRef.current = null;
    faultsSigRef.current = '';
    setHoldRemainingMs(null);
    setHoldBlocked(false);
    setCue(null);
    setActiveFaults([]);
    setEscalation(null);
    setRestRemainingMs(0);
    setTorchOn(false);

    // Save the recorded landmark sequence (P3-T5): local-only by default —
    // the `uploadable` stamp comes from the recording-upload consent flag.
    // Runs detached so a disk hiccup can't hold up the session-end flow.
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder) {
      void (async () => {
        try {
          const recording = recorder.stop({
            uploadConsented: await hasRecordingUploadConsent(),
          });
          if (recording) {
            saveSessionRecording(recording);
            // Records upload state + enqueues the upload when the session
            // row has already synced (otherwise the session sender's
            // post-sync hook or the startup sweep picks it up).
            await onSessionRecordingSaved(recording);
          }
        } catch {
          // Recording loss must never break session end.
        }
      })();
    }

    // Queue the session upload (live mode only — replay is dev-only and
    // must not pollute server metrics). The row is persisted in the on-device
    // outbox immediately but NOT sent: the optional "How did that feel?"
    // answer lands inside summary.perceived_difficulty first, then
    // finalizeUpload() pushes the row. A stranded row still ships on the
    // next automatic sync pass, so a session can never be lost.
    const item = resolution.ok ? resolution.value.planItem : null;
    if (mode === 'live' && item) {
      const body = toSessionCreate(result, item.id, definition?.id ?? 'unknown', 'blazepose_lite');
      // Reuse the recorder's client_request_id so the recording file name
      // correlates with the uploaded session row.
      const crid = clientRequestIdRef.current;
      const payload: Record<string, unknown> = crid
        ? { ...body, client_request_id: crid }
        : { ...body };
      sessionBodyRef.current = payload;
      sessionRowIdRef.current = getSyncEngine().enqueueDeferred('session', payload);
      // Optional difficulty prompt runs before the after-pain step so its
      // answer can still be folded into the queued upload body.
      setPhaseBoth('difficulty');
    } else {
      setPhaseBoth('done');
    }
  }, [mode, resolution, isGuided, definition?.id, setPhaseBoth, setSummary]);

  /**
   * Patch `perceived_difficulty` into the still-queued session payload (when
   * an answer was picked), then push the row. The row stays durable in the
   * outbox even if this never runs — a later sync pass ships it as-is.
   */
  const finalizeUpload = useCallback((difficulty: PerceivedDifficulty | null) => {
    const idPromise = sessionRowIdRef.current;
    const body = sessionBodyRef.current;
    sessionRowIdRef.current = null;
    sessionBodyRef.current = null;
    if (!idPromise || !body) return;
    if (difficulty) {
      body.summary = {
        ...((body.summary ?? {}) as Record<string, unknown>),
        perceived_difficulty: difficulty,
      };
    }
    const engine = getSyncEngine();
    setUploadState('syncing');
    sessionSyncRef.current = idPromise.then(async (rowId) => {
      await engine.updateQueuedPayload(rowId, body);
      const synced = await engine.syncQueuedRow(rowId);
      setUploadState(synced ? 'synced' : 'pending');
      setSyncedSessionId(
        synced && typeof synced === 'object' && 'id' in synced
          ? (synced as { id: string }).id
          : null,
      );
      return synced;
    });
  }, []);

  /** Resolve the optional difficulty step → after-pain prompt. */
  const resolveDifficulty = useCallback(
    (difficulty: PerceivedDifficulty | null) => {
      finalizeUpload(difficulty);
      setPhaseBoth('pain-after');
    },
    [finalizeUpload, setPhaseBoth],
  );

  /** Pain step (before/after): enqueue the entry, then move on. */
  const submitPain = useCallback(
    (
      timing: 'before' | 'after',
      score: number,
      note: string | null,
      location: PainLocation | null,
    ) => {
      const engine = getSyncEngine();
      if (timing === 'before') {
        // Session doesn't exist server-side yet → session_id stays null.
        setPainBefore(score);
        void engine.enqueue('pain', {
          session_id: null,
          timing: 'before',
          score,
          note,
          location,
        });
        setPhaseBoth(afterPainBefore);
        return;
      }
      setPainAfter(score);
      // Link to the uploaded session when it already synced; otherwise the
      // entry is still valid with session_id null (documented limitation —
      // the link is best-effort when offline).
      const link = sessionSyncRef.current ?? Promise.resolve(null);
      void link.then((synced) => {
        const sessionId =
          synced && typeof synced === 'object' && 'id' in synced
            ? (synced as { id: string }).id
            : null;
        void engine.enqueue('pain', {
          session_id: sessionId,
          timing: 'after',
          score,
          note,
          location,
        });
      });
      setPhaseBoth('done');
    },
    [setPhaseBoth, afterPainBefore],
  );

  /** Pause/resume coaching: frames are dropped in onPoseFrame, the rest
   * countdown skips paused ticks, and any speech in flight is stopped. */
  const togglePause = useCallback(() => {
    setPaused((current) => {
      const next = !current;
      pausedRef.current = next;
      if (next) voiceRef.current?.reset();
      return next;
    });
  }, []);

  /** Toggle the torch — only reachable when the device has one. */
  const toggleTorch = useCallback(() => {
    if (!device?.hasTorch) return;
    setTorchOn((v) => !v);
  }, [device]);

  /** Flip front/back. Front previews are mirrored — surface that once and
   * force the torch off (front cameras don't have one). */
  const flipCamera = useCallback(() => {
    setCameraPosition((pos) => {
      const next = pos === 'back' ? 'front' : 'back';
      if (next === 'front') {
        setTorchOn(false);
        if (!mirrorHintShownRef.current) {
          mirrorHintShownRef.current = true;
          setMirrorHint(true);
          if (mirrorHintTimerRef.current) clearTimeout(mirrorHintTimerRef.current);
          mirrorHintTimerRef.current = setTimeout(() => setMirrorHint(false), MIRROR_HINT_MS);
        }
      } else {
        // Back camera isn't mirrored — the hint must not linger after
        // flipping back.
        if (mirrorHintTimerRef.current) clearTimeout(mirrorHintTimerRef.current);
        setMirrorHint(false);
      }
      return next;
    });
  }, []);

  /** Guided interval transitions → spoken work/rest announcements. */
  const onGuidedTransition = useCallback(
    (guidedMode: GuidedMode) => {
      if (pausedRef.current) return;
      // cues = [setup, work, rest] — prefer the definition's own wording.
      const cueKey = guidedMode === 'work' ? definition?.cues?.[1] : definition?.cues?.[2];
      voiceRef.current?.enqueue({
        type: 'progress',
        code: guidedMode === 'work' ? 'GUIDED_WORK' : 'GUIDED_REST',
        severity: 'info',
        messageKey:
          cueKey !== undefined && i18n.exists(cueKey)
            ? cueKey
            : guidedMode === 'work'
              ? 'guided.work'
              : 'guided.rest',
      });
    },
    [definition],
  );

  /** Guided interval completion → interval counter + summary count. */
  const onGuidedInterval = useCallback((completed: number) => {
    guidedDoneRef.current = completed;
    setGuidedDone(completed);
    recorderRef.current?.markRepCompleted(completed);
  }, []);

  /** Frame pipeline: positioning gate → session tick → UI + voice.
   * Render-state updates are deliberately discrete — the skeleton overlay
   * reads landmarks straight off the source, and text readouts are
   * throttled — so the screen doesn't re-render at frame rate. */
  const onPoseFrame = useCallback(
    (frame: PoseFrame) => {
      if (pausedRef.current) return;
      lastFrameAtRef.current = Date.now();
      // Raw frames (pre-correction, imageSize stamped) feed the session
      // recording — live mode only; replay fixtures are already on disk.
      if (phaseRef.current === 'positioning' || phaseRef.current === 'coaching') {
        recorderRef.current?.recordFrame(frame);
      }
      if (phaseRef.current === 'positioning') {
        const monitor = monitorRef.current;
        if (!monitor) return;
        // Engine entry points take aspect-corrected frames; the frame's
        // stamped imageSize (or square for replay fixtures) supplies the
        // geometry. ExerciseSession corrects internally on its own input.
        const a = monitor.update(correctFrame(frame, resolveFrameGeometry(frame)));
        assessmentRef.current = a;
        // The monitor recomputes every frame; only re-render when the
        // visible outcome (ready / instruction) actually changes.
        setAssessment((prev) =>
          prev?.ready === a.ready && prev?.instructionKey === a.instructionKey ? prev : a,
        );
        if (a.ready) {
          voiceRef.current?.enqueue({
            type: 'progress',
            code: 'POSITIONING_READY',
            severity: 'info',
            messageKey: 'voice.positioningReady',
          });
          sessionRef.current?.start();
          setPhaseBoth('coaching');
        }
        return;
      }
      if (phaseRef.current !== 'coaching') return;
      // Guided sessions are timer-driven — frames are recorded above but
      // never scored (isometrics emit no reps or faults).
      if (isGuided) return;
      const session = sessionRef.current;
      if (!session) return;
      const result = session.handleFrame(frame);
      const tp = result.targetProgress ?? null;
      const tpStep = tp === null ? null : Math.round(tp * 20) / 20;
      if (tpStep !== targetProgressRef.current) {
        targetProgressRef.current = tpStep;
        setTargetProgress(tpStep);
      }

      // --- tracking gate (P1-T2) -----------------------------------------
      const trk = result.tracking ?? 'tracking';
      const suspended = trackingSuspended(trk);
      if (trk !== trackingRef.current) {
        trackingRef.current = trk;
        setTracking(trk);
        if (suspended) {
          // Scoring is frozen while tracking is lost — silence voice and
          // hide all form feedback until the gate reopens.
          voiceRef.current?.reset();
          if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
          setBanner(null);
          cueSigRef.current = null;
          setCue(null);
          faultsSigRef.current = '';
          setActiveFaults([]);
        }
      }

      // --- constraint-path surfaces (P1-T4/T5) ----------------------------
      // `cue` is present (possibly null) only on the constraint path — its
      // presence doubles as the "definition has constraints" signal.
      const constraintPath = result.cue !== undefined;
      if (constraintPath && !suspended) {
        const nextCue = result.cue ?? null;
        const cueSig = nextCue ? `${nextCue.constraintId}:${nextCue.cueKey}` : null;
        if (result.cueChanged === true || cueSig !== cueSigRef.current) {
          cueSigRef.current = cueSig;
          setCue(nextCue);
          setCueNonce((n) => n + 1);
        }
        if (result.cueChanged === true && nextCue !== null) {
          // Voice fires on the arbiter's decision edge only — repeat ticks
          // carrying the same cue must not re-speak. A synthesized
          // FeedbackEvent keeps the existing priority/cooldown machinery.
          voiceRef.current?.enqueue({
            type:
              nextCue.severity === 'critical'
                ? 'safety'
                : nextCue.severity === 'warning'
                  ? 'form'
                  : 'progress',
            code: `CUE_${nextCue.constraintId}`,
            severity: nextCue.severity,
            messageKey: nextCue.cueKey,
          });
        }
        const faults = result.activeFaults ?? [];
        const faultSig = faults
          .map((f) => `${f.constraintId}:${f.severity}:${f.highlightLandmarks.join('.')}`)
          .join(',');
        if (faultSig !== faultsSigRef.current) {
          faultsSigRef.current = faultSig;
          setActiveFaults(faults);
        }
        if (result.escalation) setEscalation(result.escalation);
      }

      // Angle readout — capped at ~5 Hz (ANGLE_REFRESH_MS).
      const nowMs = Date.now();
      if (nowMs - angleStampRef.current >= ANGLE_REFRESH_MS) {
        angleStampRef.current = nowMs;
        setAngleDeg(result.currentAngles.primaryDeg);
      }

      // Rep counter — discrete updates only.
      if (result.repCount !== lastRepCountRef.current) {
        setRepCount(result.repCount);
        // Rep boundary for the recording's per-rep ranges (P3-T5).
        recorderRef.current?.markRepCompleted(result.repCount);
      }

      // Hold countdown — the engine reports the `holding` state but not its
      // elapsed time, so the hold start is tracked locally from frame
      // timestamps. Leaving the state resets it, matching the rep machine.
      // The readout is quantized so holding doesn't setState per frame.
      // While a blocksHold fault is active (or tracking is suspended) the
      // engine's hold timer doesn't accumulate — the local start is pushed
      // forward by the frame delta so the ring visibly freezes too.
      const holdMs = session.resolvedDefinition.rules.holdMs ?? 0;
      if (result.state === 'holding' && holdMs > 0) {
        if (holdStartRef.current === null) holdStartRef.current = frame.timestampMs;
        const prevTs = holdLastTsRef.current;
        const delta = prevTs === null ? 0 : Math.max(0, frame.timestampMs - prevTs);
        holdLastTsRef.current = frame.timestampMs;
        const blocked = !suspended && (result.activeFaults ?? []).some((f) => f.blocksHold);
        if ((blocked || suspended) && delta > 0) holdStartRef.current += delta;
        if (blocked !== holdBlockedRef.current) {
          holdBlockedRef.current = blocked;
          setHoldBlocked(blocked);
        }
        const remaining = Math.max(0, holdMs - (frame.timestampMs - holdStartRef.current));
        const quantized = Math.ceil(remaining / HOLD_QUANTUM_MS) * HOLD_QUANTUM_MS;
        if (holdShownRef.current !== quantized) {
          holdShownRef.current = quantized;
          setHoldRemainingMs(quantized);
        }
      } else if (holdStartRef.current !== null) {
        holdStartRef.current = null;
        holdLastTsRef.current = null;
        holdShownRef.current = null;
        holdBlockedRef.current = false;
        setHoldRemainingMs(null);
        setHoldBlocked(false);
      }

      // Spoken movement prompts ("Rise up onto your toes" → "Hold it
      // there" → "Slowly lower your heels"). Silent while tracking is
      // suspended — the gate's own cue speaks then.
      const promptKey = repPromptRef.current?.tick({
        state: result.state,
        holdRemainingMs: holdShownRef.current,
        repCount: result.repCount,
      });
      if (promptKey && !suspended) {
        voiceRef.current?.enqueue({
          type: 'progress',
          code: 'PHASE_PROMPT',
          severity: 'info',
          messageKey: promptKey,
        });
      }

      // Rest between sets — the engine has no set concept, so a boundary is
      // inferred locally: every `setSize` reps (before the total target) a
      // set just finished and a short advisory rest is shown.
      const { setSize, totalSets, totalReps } = setConfigRef.current;
      if (
        setSize > 0 &&
        totalSets > 1 &&
        result.repCount > lastRepCountRef.current &&
        result.repCount % setSize === 0 &&
        result.repCount < totalReps
      ) {
        setRestSet(result.repCount / setSize);
        setRestRemainingMs(SET_REST_MS);
      }
      lastRepCountRef.current = result.repCount;

      const status = reduceJointStatus(jointStatusRef.current, result.events, frame.timestampMs);
      jointStatusRef.current = status;
      // Joints hold their colour for VIOLATION_HOLD_MS after an event, so
      // the status object changes every frame — only re-render on a real
      // primary/secondary change.
      if (
        status.primary !== jointViewRef.current.primary ||
        status.secondary !== jointViewRef.current.secondary
      ) {
        jointViewRef.current = status;
        setJointStatus(status);
      }
      for (const event of result.events) {
        // Constraint path: the cue banner owns form/safety display (the
        // arbiter already ranked the cues) and gate events surface via the
        // tracking overlay — toasting them too would double the guidance.
        // Voice: same split, plus safety events still speak (they are
        // edge-triggered hard stops, not persistent cues).
        const toastSuppressed =
          suspended || (constraintPath && (event.type === 'safety' || event.type === 'form'));
        const voiceSuppressed = suspended || (constraintPath && event.type === 'form');
        if (!voiceSuppressed) voiceRef.current?.enqueue(event, result.repCount);
        if (toastSuppressed) continue;
        if (event.type === 'safety' || event.type === 'form') {
          showBanner(event);
        } else if (event.code === 'REP_COUNT') {
          showBanner(event, t('feedback.progress.rep_count', { count: result.repCount }));
        } else {
          showBanner(event);
        }
      }
      if (result.goalReached) finish();
    },
    [
      finish,
      setPhaseBoth,
      showBanner,
      t,
      isGuided,
      setAssessment,
      setJointStatus,
      setRepCount,
      setAngleDeg,
    ],
  );

  // Build the frame source once the exercise resolves: ReplaySource for
  // dev-mode fixture replay, MediaPipeLiveSource for the real camera.
  const source = useMemo<PoseSource | null>(() => {
    if (!resolution.ok) return null;
    const { fixture, replaySpeed } = resolution.value;
    if (mode === 'replay') {
      return fixture ? new ReplaySource(fixture, { speed: replaySpeed }) : null;
    }
    return new MediaPipeLiveSource(poseVariant);
  }, [mode, resolution, poseVariant]);

  // Dev-only pipeline FPS: frames the PoseSource actually delivers, sampled
  // over a trailing 2 s window. Wall-clock `Date.now()` at delivery is used
  // instead of `frame.timestampMs` so the meter stays truthful even when a
  // replay fixture's timestamps don't track wall time.
  const [fps, setFps] = useState(0);
  useEffect(() => {
    if (!__DEV__ || !source) return;
    const meter = new FpsMeter();
    const unsubscribe = source.onFrame(() => meter.push(Date.now()));
    const id = setInterval(() => setFps(meter.sample(Date.now())), 500);
    return () => {
      clearInterval(id);
      unsubscribe();
    };
  }, [source]);

  // Wire source → session once both exist.
  useEffect(() => {
    if (!resolution.ok || !source) return;
    const { definition: def, ruleOverrides } = resolution.value;

    const session = new ExerciseSession(def, { ruleOverrides });
    sessionRef.current = session;
    // 0.5 s steady (engine default 1 s) — a tracking-quality gate, not a
    // clinical threshold; the user asked for a near-instant start.
    monitorRef.current = new PositioningMonitor(def, { stableWindowMs: POSITIONING_STABLE_MS });
    repPromptRef.current = new RepPhasePrompter(def.id, (key) => i18n.exists(key));
    endedRef.current = false;
    holdStartRef.current = null;
    holdLastTsRef.current = null;
    holdShownRef.current = null;
    holdBlockedRef.current = false;
    lastRepCountRef.current = 0;
    lastFrameAtRef.current = 0;
    trackingRef.current = 'tracking';
    cueSigRef.current = null;
    faultsSigRef.current = '';
    guidedDoneRef.current = 0;
    // Deferred past the effect body — synchronous setState in an effect
    // trips react-hooks/set-state-in-effect.
    void (async () => {
      setTracking('tracking');
      setCue(null);
      setActiveFaults([]);
      setEscalation(null);
      setHoldBlocked(false);
      setGuidedDone(0);
    })();
    // Set layout for the rest-between-sets UI (live mode only — replay has
    // no plan item, so it stays a single implied set).
    const planItem = resolution.value.planItem;
    setConfigRef.current = {
      setSize: planItem?.reps ?? 0,
      totalSets: planItem?.sets ?? 1,
      totalReps: (planItem?.sets ?? 1) * (planItem?.reps ?? 0),
    };
    sourceRef.current = source;
    const unsubscribe = source.onFrame(onPoseFrame);

    // Landmark recording (P3-T5) — live sessions only; replay mode is
    // dev-only and its frames already live in a fixture file. The
    // client_request_id doubles as the recording's file identity.
    if (mode === 'live') {
      const clientRequestId = newClientRequestId();
      clientRequestIdRef.current = clientRequestId;
      const recorder = new SessionRecorder();
      recorder.start({ exerciseId: def.id, sessionId: clientRequestId });
      recorderRef.current = recorder;
    }

    // End-of-recording → finish the session. `disposed` guards against
    // a stale `done` resolution firing after a teardown.
    let disposed = false;
    void source.done.then(() => {
      if (!disposed) finish();
    });

    source.start().catch((e: unknown) => setPluginError(String(e)));

    return () => {
      disposed = true;
      unsubscribe();
      void source.stop();
      voiceRef.current?.reset();
      sessionRef.current = null;
      monitorRef.current = null;
      sourceRef.current = null;
      recorderRef.current = null;
      clientRequestIdRef.current = null;
    };
  }, [resolution, source, onPoseFrame, finish, mode]);

  // ------------------------------------------------------------------ UI

  if (!resolution.ok || !definition) {
    return (
      <Screen>
        <MessageView title={t('exercise.unknownExercise')} />
        <PrimaryButton label={t('common.back')} variant="ghost" onPress={() => router.back()} />
      </Screen>
    );
  }

  if (mode === 'live' && !hasPermission) {
    return (
      <Screen>
        <MessageView title={t('exercise.cameraPermission')} />
        <PrimaryButton
          testID="grant-camera"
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

  const repTarget =
    resolution.value.ruleOverrides.repTargetCount ?? definition.rules.repTargetCount ?? 0;
  const displayName = exerciseName || t(definition.displayNameKey);

  // Set layout + hold duration for the coaching overlays (live mode only).
  const planItem = resolution.value.planItem;
  const setSize = planItem?.reps ?? 0;
  const totalSets = planItem?.sets ?? 1;
  const currentSet = setSize > 0 ? Math.min(totalSets, Math.floor(repCount / setSize) + 1) : 1;
  const holdMs = resolution.value.ruleOverrides.holdMs ?? definition.rules.holdMs ?? 0;
  const rules = resolution.value.ruleOverrides
    ? { ...definition.rules, ...resolution.value.ruleOverrides }
    : definition.rules;
  const angleLimits = { minDeg: rules.minAngleDeg, maxDeg: rules.maxAngleDeg };

  // Guided-mode timer params + per-phase instruction lines. The
  // definition's `cues` are i18n keys [setup, work, rest]; fall back to
  // the generic guided strings when a definition doesn't supply them.
  const guidedWorkSec = definition.guidedWorkSec ?? (holdMs > 0 ? holdMs / 1000 : GUIDED_WORK_SEC);
  const guidedRestSec = definition.guidedRestSec ?? GUIDED_REST_SEC;
  const guidedCueText = (key: string | undefined, fallbackKey: string) =>
    key !== undefined && i18n.exists(key) ? t(key) : t(fallbackKey);
  const guidedInstruction = guidedCueText(definition.cues?.[1], 'guided.work');
  const guidedRestInstruction = guidedCueText(definition.cues?.[2], 'guided.rest');

  // Optional post-session difficulty prompt — runs before the after-pain
  // step so the answer can still be folded into the queued session upload.
  if (phase === 'difficulty') {
    return (
      <Screen>
        <Text className="mt-2 text-xl font-bold text-slate-900">{displayName}</Text>
        <View className="mt-4">
          <DifficultyPrompt
            testID="difficulty-prompt"
            onSelect={(d) => resolveDifficulty(d)}
            onSkip={() => resolveDifficulty(null)}
          />
        </View>
        <DisclaimerBanner />
      </Screen>
    );
  }

  // "How to do it" walkthrough — step pictures + every step read aloud,
  // between the pain check and the camera.
  if (phase === 'walkthrough' && walkthroughId) {
    return (
      <Screen>
        <Text className="mt-2 text-xl font-bold text-slate-900">{displayName}</Text>
        <View className="mt-4">
          <ExerciseWalkthrough
            exerciseId={walkthroughId}
            languageTag={voiceLanguageTag(i18n.language)}
            rate={voicePrefs.rate}
            voiceEnabled={voicePrefs.enabled}
            onDone={() => setPhaseBoth(afterWalkthrough)}
          />
        </View>
        <View className="mt-3">
          <PrimaryButton label={t('common.back')} variant="ghost" onPress={() => router.back()} />
        </View>
        <DisclaimerBanner />
      </Screen>
    );
  }

  // Pain-entry steps (live mode only) — full-screen before the camera work.
  if (phase === 'pain-before' || phase === 'pain-after') {
    const timing = phase === 'pain-before' ? 'before' : 'after';
    return (
      <Screen>
        <Text className="mt-2 text-xl font-bold text-slate-900">{displayName}</Text>
        <View className="mt-4">
          <PainEntry
            testID={`pain-${timing}`}
            titleKey={timing === 'before' ? 'pain.beforeTitle' : 'pain.afterTitle'}
            onSubmit={(score, note, location) => submitPain(timing, score, note, location)}
            onSkip={() => setPhaseBoth(timing === 'before' ? afterPainBefore : 'done')}
          />
        </View>
        <View className="mt-3">
          <PrimaryButton label={t('common.back')} variant="ghost" onPress={() => router.back()} />
        </View>
        <DisclaimerBanner />
      </Screen>
    );
  }

  const inSession = phase === 'positioning' || phase === 'coaching';

  // Phase-aware cue line for the top glass bar.
  const topCue =
    phase === 'positioning'
      ? assessment?.instructionKey
        ? t(assessment.instructionKey)
        : t('positioning.show_full_body')
      : isGuided
        ? t('guided.interval', {
            current: Math.min(guidedDone + 1, Math.max(1, repTarget)),
            total: repTarget,
          })
        : isResting
          ? `${t('engagement.restNow')} · ${Math.ceil(restRemainingMs / 1000)}s`
          : holdRemainingMs !== null
            ? t('engagement.hold')
            : t('camera.stayInFrame');

  const latestBanner = banner;
  const bannerTone =
    latestBanner?.event.type === 'safety'
      ? ('safety' as const)
      : latestBanner?.event.type === 'form'
        ? ('form' as const)
        : ('info' as const);

  const cameraActive = inSession;
  const torchMode = torchOn && device?.hasTorch ? 'on' : 'off';
  const preparing =
    mode === 'live' && phase !== 'done' && !pluginError && (device == null || !cameraReady);

  return (
    <View style={{ flex: 1, backgroundColor: '#020617' }} testID="exercise-camera-screen">
      {/* full-bleed camera / replay stage */}
      <View
        style={StyleSheet.absoluteFill}
        onLayout={(e) =>
          setOverlaySize({
            width: e.nativeEvent.layout.width,
            height: e.nativeEvent.layout.height,
          })
        }
      >
        {mode === 'live' && source instanceof MediaPipeLiveSource ? (
          <LivePoseCamera
            source={source}
            isActive={cameraActive}
            device={device}
            torchMode={torchMode}
            onPluginError={(e) => setPluginError(String(e))}
            onReady={() => setCameraReady(true)}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
        {phase !== 'done' ? (
          <PoseOverlay
            source={source}
            isActive={!paused}
            width={overlaySize.width}
            height={overlaySize.height}
            primaryAngle={definition.primaryAngle}
            secondaryAngle={definition.secondaryAngle}
            jointStatus={jointStatus}
            angleLimits={angleLimits}
            faults={isGuided ? undefined : activeFaults}
            tracking={isGuided ? 'tracking' : tracking}
            mirrored={cameraPosition === 'front'}
          />
        ) : null}
      </View>

      {/* readability scrims over the camera feed */}
      <LinearGradient
        colors={['rgba(2,6,23,0.78)', 'rgba(2,6,23,0)']}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 170 }}
        pointerEvents="none"
      />
      <LinearGradient
        colors={['rgba(2,6,23,0)', 'rgba(2,6,23,0.85)']}
        style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 240 }}
        pointerEvents="none"
      />

      {/* top glass bar: exercise name + phase-aware cue */}
      <View
        style={{
          position: 'absolute',
          top: insets.top + 10,
          left: 14,
          right: 14,
        }}
        pointerEvents="box-none"
      >
        <GlassCard style={{ paddingHorizontal: 16, paddingVertical: 10 }}>
          <View
            style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
          >
            <Text style={{ color: '#ffffff', fontSize: 18, fontWeight: '800', flexShrink: 1 }}>
              {displayName}
            </Text>
            {mode === 'replay' ? (
              <View
                style={{
                  borderRadius: 6,
                  backgroundColor: 'rgba(217,119,6,0.35)',
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  marginLeft: 8,
                }}
              >
                <Text style={{ color: '#fcd34d', fontSize: 11, fontWeight: '700' }}>
                  {t('exercise.replayBadge', {
                    scenario: resolution.value.replayScenario,
                  })}
                </Text>
              </View>
            ) : null}
          </View>
          {phase !== 'done' ? (
            <Text
              testID="top-cue"
              style={{
                color: 'rgba(226,232,240,0.9)',
                fontSize: largeText ? 17 : 13,
                marginTop: 3,
              }}
            >
              {topCue}
            </Text>
          ) : null}
          {phase === 'coaching' && !isGuided && targetProgress !== null ? (
            <TargetMeter
              testID="target-meter"
              progress={targetProgress}
              label={t('exercise.howFarLabel')}
              targetLabel={t('exercise.targetLabel')}
            />
          ) : null}
        </GlassCard>
        {/* stats sit up top so the legs/feet stay visible below */}
        {inSession ? (
          <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 10, marginTop: 10 }}>
            <RepCounter
              testID="rep-counter"
              count={isGuided ? guidedDone : repCount}
              target={repTarget}
              label={isGuided ? t('exercise.intervalsLabel') : t('exercise.repsLabel')}
              largeText={largeText}
            />
            {!isGuided ? (
              <StatChip
                testID="angle-chip"
                label={t('exercise.angleLabel')}
                value={angleDeg != null ? `${Math.round(angleDeg)}°` : '—'}
              />
            ) : null}
            {totalSets > 1 && !isGuided ? (
              <StatChip
                testID="sets-chip"
                label={t('plan.sets')}
                value={`${currentSet}/${totalSets}`}
              />
            ) : null}
          </View>
        ) : null}
      </View>

      {/* positioning-phase silhouette + directional hint chip */}
      {phase === 'positioning' ? (
        <PositioningGuide
          source={source}
          monitorHintKey={assessment?.instructionKey ?? null}
          isActive={!paused}
        />
      ) : null}

      {/* floating toasts below the top bar */}
      <View
        style={{
          position: 'absolute',
          top: insets.top + 108,
          left: 16,
          right: 16,
          alignItems: 'center',
          gap: 8,
        }}
        pointerEvents="box-none"
      >
        {pluginError ? (
          <GlassCard
            testID="plugin-error"
            backgroundColor="rgba(153,27,27,0.72)"
            style={{ paddingHorizontal: 16, paddingVertical: 10 }}
          >
            <Text
              style={{ color: '#ffffff', fontSize: 13, fontWeight: '600', textAlign: 'center' }}
            >
              {t('exercise.modelMissing')}
            </Text>
          </GlassCard>
        ) : null}
        {phase === 'coaching' && isResting ? (
          <RestBanner
            testID="rest-banner"
            restSet={restSet}
            totalSets={totalSets}
            remainingMs={restRemainingMs}
            totalMs={SET_REST_MS}
          />
        ) : null}
        {/* grace-period chip — feedback keeps running underneath */}
        {phase === 'coaching' && !isGuided && tracking === 'grace' ? (
          <TrackingOverlay state="grace" testID="tracking-grace" />
        ) : null}
        {/* arbiter cue banner (constraint path) — persistent while active */}
        {phase === 'coaching' && !isGuided ? (
          <CueBanner
            cue={cue}
            nonce={cueNonce}
            tracking={tracking}
            largeText={largeText}
            testID="cue-banner"
          />
        ) : null}
        {latestBanner && !paused && !trackingSuspended(tracking) ? (
          <CueToast
            key={latestBanner.key}
            testID="cue-toast"
            text={latestBanner.text}
            tone={bannerTone}
            largeText={largeText}
          />
        ) : null}
        {mirrorHint ? (
          <CueToast
            testID="mirror-hint"
            text={t('camera.mirrored')}
            tone="info"
            largeText={largeText}
          />
        ) : null}
      </View>

      {/* hold countdown ring while the rep machine is in `holding` — visibly
          freezes (amber "fix form" state) while a blocksHold fault is live */}
      {phase === 'coaching' && holdRemainingMs !== null && holdMs > 0 ? (
        <View style={{ position: 'absolute', right: 18, top: '36%' }} pointerEvents="none">
          <HoldRing
            testID="hold-countdown"
            remainingMs={holdRemainingMs}
            totalMs={holdMs}
            blocked={holdBlocked}
            largeText={largeText}
          />
        </View>
      ) : null}

      {/* guided interval timer (isometrics — no camera scoring) */}
      {phase === 'coaching' && isGuided ? (
        <View
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: 0,
            right: 0,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: 24,
          }}
          pointerEvents="none"
        >
          <GuidedPanel
            workSec={guidedWorkSec}
            restSec={guidedRestSec}
            totalIntervals={Math.max(1, repTarget)}
            paused={paused}
            instruction={guidedInstruction}
            restInstruction={guidedRestInstruction}
            onTransition={onGuidedTransition}
            onIntervalComplete={onGuidedInterval}
            onDone={finish}
          />
        </View>
      ) : null}

      {/* landmarker / device warm-up state */}
      {preparing ? (
        <View
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: 0,
            right: 0,
            alignItems: 'center',
            justifyContent: 'center',
          }}
          pointerEvents="none"
        >
          <PreparingCamera />
        </View>
      ) : null}

      {/* paused dim — visual only; the control row stays tappable */}
      {inSession && paused ? (
        <FadeInOverlay
          testID="paused-overlay"
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: 0,
            right: 0,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: 'rgba(2,6,23,0.78)',
            paddingHorizontal: 24,
          }}
        >
          <Text style={{ color: '#ffffff', fontSize: 24, fontWeight: '800' }}>
            {t('exercise.pausedTitle')}
          </Text>
          <Text
            style={{
              color: 'rgba(226,232,240,0.85)',
              fontSize: 14,
              textAlign: 'center',
              marginTop: 8,
            }}
          >
            {t('exercise.pausedBody')}
          </Text>
        </FadeInOverlay>
      ) : null}

      {/* tracking suspension — full overlay while the gate freezes scoring */}
      {inSession && !isGuided && !paused && trackingSuspended(tracking) ? (
        <TrackingOverlay state={tracking} cameraView={definition.cameraView} />
      ) : null}

      {/* arbiter escalation — suggest a break after repeated corrections */}
      {phase === 'coaching' && !isGuided && escalation !== null && !paused ? (
        <EscalationCard
          onPause={() => {
            setEscalation(null);
            if (!pausedRef.current) togglePause();
          }}
          onContinue={() => setEscalation(null)}
          largeText={largeText}
        />
      ) : null}

      {/* bottom cluster: stat chips + control row */}
      {inSession ? (
        <View
          style={{
            position: 'absolute',
            left: 14,
            right: 14,
            bottom: insets.bottom + 14,
            alignItems: 'center',
          }}
          pointerEvents="box-none"
        >
          <CameraControls
            torchOn={torchMode === 'on'}
            torchSupported={!!device?.hasTorch}
            onToggleTorch={toggleTorch}
            onFlip={flipCamera}
            paused={paused}
            onTogglePause={togglePause}
            onEnd={finish}
            largeText={largeText}
          />
          {__DEV__ ? (
            <Text
              testID="fps-indicator"
              style={{
                color: 'rgba(226,232,240,0.55)',
                fontSize: 10,
                marginTop: 6,
              }}
            >
              {`${Math.round(fps)} fps`}
            </Text>
          ) : null}
          <Text
            style={{
              color: 'rgba(226,232,240,0.55)',
              fontSize: 10,
              textAlign: 'center',
              marginTop: 10,
            }}
          >
            {t('app.disclaimer')}
          </Text>
        </View>
      ) : null}

      {/* done summary — glass card over the darkened stage */}
      {phase === 'done' && summary ? (
        <View
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: 0,
            right: 0,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: 20,
          }}
        >
          <GlassCard testID="session-summary" style={{ width: '100%', maxWidth: 380, padding: 18 }}>
            <Text style={{ color: '#ffffff', fontSize: 19, fontWeight: '800' }}>
              {t('exercise.doneTitle')}
            </Text>
            <Text style={{ color: '#e2e8f0', fontSize: 15, marginTop: 6 }}>
              {isGuided
                ? // Guided sessions never claim reps — the interval count
                  // lives on the timer, not the engine's rep counter.
                  t('exercise.doneIntervals', {
                    completed: guidedDone,
                    target: summary.targetReps,
                  })
                : t('exercise.doneReps', {
                    completed: summary.completedReps,
                    target: summary.targetReps,
                  })}
            </Text>
            {summary.peakAngleDeg != null ? (
              <Text style={{ color: '#e2e8f0', fontSize: 15, marginTop: 4 }}>
                {t('exercise.donePeak', {
                  angle: Math.round(summary.peakAngleDeg),
                })}
              </Text>
            ) : null}
            <Text style={{ color: '#e2e8f0', fontSize: 15, marginTop: 4 }}>
              {t('exercise.doneTimeInRange', {
                seconds: Math.round(summary.timeInValidRangeMs / 1000),
              })}
            </Text>
            <Text style={{ color: '#e2e8f0', fontSize: 15, marginTop: 4 }}>
              {t('exercise.doneViolations', {
                count: Object.values(summary.formViolationCounts).reduce(
                  (total, n) => total + n,
                  0,
                ),
              })}
            </Text>
            {/* Constraint-path fault episodes (P1-T6) — modest count only. */}
            {summary.faults !== undefined && summary.faults.length > 0 ? (
              <Text
                testID="form-notes"
                style={{ color: 'rgba(226,232,240,0.8)', fontSize: 13, marginTop: 4 }}
              >
                {t('exercise.doneFormNotes', { count: summary.faults.length })}
              </Text>
            ) : null}
            {summary.aborted ? (
              <Text style={{ color: '#fbbf24', fontSize: 13, marginTop: 4 }}>
                {t('exercise.doneAborted')}
              </Text>
            ) : null}
            {painBefore !== null || painAfter !== null ? (
              <Text style={{ color: 'rgba(226,232,240,0.75)', fontSize: 13, marginTop: 4 }}>
                {t('exercise.painSummary', {
                  before: painBefore ?? '–',
                  after: painAfter ?? '–',
                })}
              </Text>
            ) : null}
            {/* AI recap — renders only when the session synced server-side */}
            <View testID="ai-summary-slot">
              <AiSessionSummary sessionId={syncedSessionId} exerciseName={displayName} />
            </View>
            {mode === 'live' ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 10 }}>
                <View
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: 5,
                    marginRight: 8,
                    backgroundColor:
                      uploadState === 'synced'
                        ? '#10b981'
                        : uploadState === 'pending'
                          ? '#f59e0b'
                          : '#64748b',
                  }}
                />
                <Text style={{ color: 'rgba(226,232,240,0.75)', fontSize: 13 }}>
                  {uploadState === 'syncing'
                    ? t('exercise.uploading')
                    : uploadState === 'synced'
                      ? t('exercise.uploaded')
                      : t('exercise.uploadPending')}
                </Text>
              </View>
            ) : null}
            <View style={{ marginTop: 14 }}>
              <PrimaryButton
                testID="end-session"
                label={t('common.back')}
                variant="primary"
                onPress={() => router.back()}
              />
            </View>
          </GlassCard>
          <DisclaimerBanner />
        </View>
      ) : null}
    </View>
  );
}
