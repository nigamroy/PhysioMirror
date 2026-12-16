import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { act, screen, userEvent, waitFor } from '@testing-library/react-native';
import * as Speech from 'expo-speech';
import {
  ExerciseSession,
  PositioningMonitor,
  type PoseFrame,
  type SessionTick,
} from '@physiomirror/exercise-engine';

import { resetMockStores } from '../jest-setup';
import '../src/i18n';
import ExerciseScreen from '../src/app/(app)/exercise/[itemId]';
import * as client from '../src/lib/client';
import { MediaPipeLiveSource } from '../src/pose/MediaPipeLiveSource';
import { getFixture } from '../src/pose/fixtures';
import {
  ACTIVE_PLAN,
  PLAN_ITEM_ID,
  SESSION,
  TEMPLATES,
  renderWithProviders,
} from '../testing/helpers';

// --- controllable native-module mocks (same pattern as camera-screen.test) ---

const mockRouteParams: {
  itemId?: string;
  mode?: string;
  exerciseId?: string;
  scenario?: string;
  speed?: string;
} = { itemId: PLAN_ITEM_ID };

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn() };

jest.mock('expo-router', () => ({
  get router() {
    return mockRouter;
  },
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockRouteParams,
  Redirect: () => null,
}));

const mockDevice = { id: 'back-0', position: 'back', name: 'Back Camera', hasTorch: true };

jest.mock('react-native-vision-camera', () => ({
  __esModule: true,
  Camera: () => null,
  useCameraDevice: () => mockDevice,
  useCameraDevices: () => [mockDevice],
  useFrameOutput: () => ({ __frameOutput: true }),
  usePreviewOutput: () => ({}),
  useCameraPermission: () => ({
    status: 'granted',
    hasPermission: true,
    canRequestPermission: false,
    requestPermission: jest.fn(() => Promise.resolve(true)),
  }),
  CommonResolutions: {
    VGA_16_9: { width: 480, height: 854 },
    VGA_4_3: { width: 480, height: 640 },
  },
  VisionCamera: {},
}));

jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) => fn(...args),
  runOnJS: (fn: (...args: unknown[]) => void) => fn,
  createSerializable: (value: unknown) => value,
  createSynchronizable: (initial: boolean) => {
    let value = initial;
    return {
      getDirty: () => value,
      getBlocking: () => value,
      setBlocking: (next: boolean | ((prev: boolean) => boolean)) => {
        value = typeof next === 'function' ? next(value) : next;
      },
      lock: () => undefined,
      unlock: () => undefined,
    };
  },
}));

jest.mock('expo-blur', () => ({
  BlurView: (props: { children?: unknown }) => props.children ?? null,
}));

jest.mock('expo-linear-gradient', () => ({
  LinearGradient: (props: { children?: unknown }) => props.children ?? null,
}));

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(() => Promise.resolve()),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
}));

// --- frame injection ---------------------------------------------------------

const frameCallbacks = new Set<(frame: PoseFrame) => void>();

jest.spyOn(MediaPipeLiveSource.prototype, 'onFrame').mockImplementation(function onFrame(cb) {
  frameCallbacks.add(cb);
  return () => frameCallbacks.delete(cb);
});

async function feedFrames(frames: PoseFrame[]) {
  await act(async () => {
    for (const frame of frames) {
      for (const cb of [...frameCallbacks]) cb(frame);
    }
  });
}

const fixture = getFixture('seated_knee_extension', 'correct_reps');
const still = fixture.frames[0];

function frameAt(timestampMs: number): PoseFrame {
  return { landmarks: still.landmarks, timestampMs };
}

// --- engine spies --------------------------------------------------------------
// The positioning gate is not under test — jump straight to coaching.
const monitorSpy = jest.spyOn(PositioningMonitor.prototype, 'update');
const handleFrameSpy = jest.spyOn(ExerciseSession.prototype, 'handleFrame');

/** A benign constraint-path tick; individual tests override fields. */
function tick(overrides: Partial<SessionTick> = {}): SessionTick {
  return {
    state: 'idle',
    repCount: 0,
    events: [],
    feedback: [],
    goalReached: false,
    currentAngles: { primaryDeg: null, secondaryDeg: null },
    tracking: 'tracking',
    cue: null,
    cueChanged: false,
    escalation: null,
    faults: [],
    activeFaults: [],
    ...overrides,
  };
}

const KNEE_CUE = {
  cueKey: 'feedback.form.keep_straight',
  highlightLandmarks: [25, 27],
  severity: 'warning' as const,
  constraintId: 'slr_knee_bend',
};

const BLOCKING_FAULT = {
  constraintId: 'ske_trunk_lean',
  severity: 'warning' as const,
  category: 'compensation' as const,
  cueKey: 'feedback.form.keep_straight',
  highlightLandmarks: [11, 23],
  onsetTs: 0,
  deviation: 5,
  peakDeviation: 5,
  improving: false,
  blocksHold: true,
  invalidatesRep: false,
};

async function reachCoaching() {
  const user = userEvent.setup();
  await renderWithProviders(<ExerciseScreen />);
  await waitFor(() => expect(screen.getByTestId('pain-before')).toBeTruthy());
  await user.press(screen.getByTestId('pain-skip'));
  // Pain check → "How to do it" walkthrough → camera.
  await waitFor(() => expect(screen.getByTestId('exercise-walkthrough')).toBeTruthy());
  await user.press(screen.getByTestId('walkthrough-start'));
  // First frame: positioning gate flips ready → coaching.
  await feedFrames([frameAt(0)]);
  await waitFor(() => expect(screen.getByTestId('rep-counter')).toBeTruthy());
  // The gate flipping ready is announced aloud; clear it so each test
  // counts only the coaching-phase speech it is about.
  expect(Speech.speak).toHaveBeenCalledWith(
    "Good, you're in position. Start the exercise now.",
    expect.anything(),
  );
  jest.mocked(Speech.speak).mockClear();
  jest.mocked(Speech.stop).mockClear();
  return user;
}

beforeEach(() => {
  resetMockStores();
  mockRouter.back.mockReset();
  frameCallbacks.clear();
  mockRouteParams.itemId = PLAN_ITEM_ID;
  delete mockRouteParams.mode;
  jest.mocked(Speech.speak).mockClear();
  jest.mocked(Speech.stop).mockClear();
  monitorSpy.mockReturnValue({ ready: true, issues: [] });
  handleFrameSpy.mockReset().mockImplementation(() => tick());
  jest.spyOn(client, 'getActivePlan').mockResolvedValue(ACTIVE_PLAN);
  jest.spyOn(client, 'listTemplates').mockResolvedValue(TEMPLATES);
  jest.spyOn(client, 'createSession').mockResolvedValue(SESSION);
});

describe('coaching screen — constraint engine surfaces', () => {
  test('cue banner renders the arbiter cue and voice speaks only on cueChanged', async () => {
    let calls = 0;
    handleFrameSpy.mockImplementation(() => {
      calls += 1;
      // First tick: new cue decision. Repeat ticks: same cue, no edge.
      return tick({ cue: KNEE_CUE, cueChanged: calls === 1 });
    });
    await reachCoaching();
    await feedFrames([frameAt(100), frameAt(200), frameAt(300)]);

    await waitFor(() => expect(screen.getByTestId('cue-banner')).toBeTruthy());
    expect(screen.getByText(/supporting joint/i)).toBeTruthy();
    // Voice fired exactly once — on the cueChanged edge, not per tick.
    expect(Speech.speak).toHaveBeenCalledTimes(1);
    expect(jest.mocked(Speech.speak).mock.calls[0]?.[0]).toMatch(/supporting joint/i);
  });

  test('tracking lost suppresses the banner, shows the overlay, and mutes voice', async () => {
    let lost = false;
    handleFrameSpy.mockImplementation(() =>
      lost ? tick({ tracking: 'lost' }) : tick({ cue: KNEE_CUE, cueChanged: !lost }),
    );
    await reachCoaching();
    await feedFrames([frameAt(100)]);
    await waitFor(() => expect(screen.getByTestId('cue-banner')).toBeTruthy());
    expect(Speech.speak).toHaveBeenCalledTimes(1);

    lost = true;
    await feedFrames([frameAt(200)]);
    await waitFor(() => expect(screen.getByTestId('tracking-lost')).toBeTruthy());
    expect(screen.queryByTestId('cue-banner')).toBeNull();
    expect(screen.queryByTestId('cue-toast')).toBeNull();
    // The in-flight utterance was stopped; nothing new was spoken.
    expect(Speech.stop).toHaveBeenCalled();
    expect(Speech.speak).toHaveBeenCalledTimes(1);
  });

  test('view_mismatch shows the camera-angle overlay', async () => {
    handleFrameSpy.mockImplementation(() => tick({ tracking: 'view_mismatch' }));
    await reachCoaching();
    await feedFrames([frameAt(100)]);
    await waitFor(() => expect(screen.getByTestId('tracking-lost')).toBeTruthy());
  });

  test('grace shows the weak-signal chip while feedback continues', async () => {
    handleFrameSpy.mockImplementation(() =>
      tick({ tracking: 'grace', cue: KNEE_CUE, cueChanged: true }),
    );
    await reachCoaching();
    await feedFrames([frameAt(100)]);
    await waitFor(() => expect(screen.getByTestId('tracking-grace')).toBeTruthy());
    expect(screen.getByTestId('cue-banner')).toBeTruthy();
    expect(Speech.speak).toHaveBeenCalledTimes(1);
  });

  test('a blocksHold fault freezes the hold ring into its fix-form state', async () => {
    handleFrameSpy.mockImplementation(() =>
      tick({ state: 'holding', activeFaults: [BLOCKING_FAULT] }),
    );
    await reachCoaching();
    // Plan item prescribes a 3 s hold (hold_seconds: 3 → holdMs 3000).
    await feedFrames([frameAt(1000), frameAt(1500), frameAt(2000)]);
    await waitFor(() => expect(screen.getByTestId('hold-countdown')).toBeTruthy());
    expect(screen.getByTestId('hold-blocked-label')).toBeTruthy();
    // Frozen at the full 3 s — blocked frames never count down.
    expect(screen.getByText('3')).toBeTruthy();
  });

  test('an unblocked hold counts down normally', async () => {
    handleFrameSpy.mockImplementation(() => tick({ state: 'holding' }));
    await reachCoaching();
    await feedFrames([frameAt(1000), frameAt(1500), frameAt(1800)]);
    await waitFor(() => expect(screen.getByTestId('hold-countdown')).toBeTruthy());
    expect(screen.queryByTestId('hold-blocked-label')).toBeNull();
  });

  test('the how-far meter fills with the engine progress toward the plan target', async () => {
    handleFrameSpy.mockImplementation(() => tick({ targetProgress: 0.5 }));
    await reachCoaching();
    await feedFrames([frameAt(100)]);
    await waitFor(() => expect(screen.getByTestId('target-meter')).toBeTruthy());
    expect(screen.getByTestId('target-meter-fill')).toHaveStyle({ width: '50%' });

    handleFrameSpy.mockImplementation(() => tick({ targetProgress: 1 }));
    await feedFrames([frameAt(200)]);
    await waitFor(() =>
      expect(screen.getByTestId('target-meter-fill')).toHaveStyle({ width: '100%' }),
    );
  });

  test('escalation shows a dismissible pause suggestion', async () => {
    const user = userEvent.setup();
    handleFrameSpy.mockImplementation(() =>
      tick({
        escalation: {
          kind: 'pause_session',
          reason: 'max_corrections_per_rep',
          showDemo: true,
        },
      }),
    );
    await reachCoaching();
    await feedFrames([frameAt(100)]);
    await waitFor(() => expect(screen.getByTestId('escalation-card')).toBeTruthy());

    await user.press(screen.getByTestId('escalation-pause'));
    await waitFor(() => expect(screen.getByTestId('paused-overlay')).toBeTruthy());
    expect(screen.queryByTestId('escalation-card')).toBeNull();
  });
});

describe('coaching screen — spoken movement prompts', () => {
  test('after the ready announcement, each rep starts with the exercise-specific go prompt', async () => {
    const user = userEvent.setup();
    const view = await renderWithProviders(<ExerciseScreen />);
    await waitFor(() => expect(screen.getByTestId('pain-before')).toBeTruthy());
    await user.press(screen.getByTestId('pain-skip'));
    await waitFor(() => expect(screen.getByTestId('exercise-walkthrough')).toBeTruthy());
    await user.press(screen.getByTestId('walkthrough-start'));
    jest.mocked(Speech.speak).mockClear();
    await feedFrames([frameAt(0)]); // positioning ready → coaching
    await waitFor(() => expect(screen.getByTestId('rep-counter')).toBeTruthy());

    const ready = jest.mocked(Speech.speak).mock.calls[0];
    expect(ready?.[0]).toMatch(/in position/i);

    // Wait out the voice engine's 1.5 s gap between utterances, then the
    // first coaching tick (state idle) speaks its prompt immediately.
    await act(() => new Promise((r) => setTimeout(r, 1600)));
    await feedFrames([frameAt(100)]);
    expect(Speech.speak).toHaveBeenCalledWith(
      'Straighten your knee and lift your foot',
      expect.anything(),
    );
    // Real-time waits above: unmount explicitly so this screen's intervals
    // can't keep running into the next test.
    await view.unmount();
  });
});

describe('coaching screen — guided mode', () => {
  const GUIDED_PLAN = {
    ...ACTIVE_PLAN,
    items: [
      {
        id: PLAN_ITEM_ID,
        plan_id: ACTIVE_PLAN.id,
        exercise_template_id: 'guided-template',
        side: 'both' as const,
        sets: 1,
        reps: 3,
        hold_seconds: 5,
        frequency_per_day: 2,
        parameter_overrides: {},
      },
    ],
  };
  const GUIDED_TEMPLATES = [
    ...TEMPLATES,
    {
      id: 'guided-template',
      key: 'quad_sets',
      version: 1,
      clinical_only: false,
      definition: { displayNameKey: 'exercise.quad_sets' },
    },
  ];

  beforeEach(() => {
    // The real QUAD_SETS catalogue entry is `guided` (P4) — no stub needed.
    jest.spyOn(client, 'listTemplates').mockResolvedValue(GUIDED_TEMPLATES);
    jest.spyOn(client, 'getActivePlan').mockResolvedValue(GUIDED_PLAN);
  });

  test('guided exercise runs the interval timer instead of rep scoring', async () => {
    const user = userEvent.setup();
    await renderWithProviders(<ExerciseScreen />);
    await waitFor(() => expect(screen.getByTestId('pain-before')).toBeTruthy());
    await user.press(screen.getByTestId('pain-skip'));
    // Pain check → "How to do it" walkthrough → camera.
    await waitFor(() => expect(screen.getByTestId('exercise-walkthrough')).toBeTruthy());
    // The walkthrough read its first step aloud; count only the timer's speech.
    jest.mocked(Speech.speak).mockClear();
    await user.press(screen.getByTestId('walkthrough-start'));

    // Guided skips positioning → coaching shows the interval panel.
    await waitFor(() => expect(screen.getByTestId('guided-panel')).toBeTruthy());
    // The definition's own work cue (exercise.quad_sets.cue.work) is shown.
    expect(screen.getByTestId('guided-instruction').props.children).toMatch(/thigh/i);
    // Interval chip replaces the rep chip; no angle readout.
    expect(screen.getByText('Intervals')).toBeTruthy();
    expect(screen.queryByTestId('angle-chip')).toBeNull();
    // No scoring feedback surfaces.
    expect(screen.queryByTestId('cue-banner')).toBeNull();
    expect(screen.queryByTestId('tracking-lost')).toBeNull();
    // The mount transition announces the first work interval.
    await waitFor(() => expect(Speech.speak).toHaveBeenCalled());
    expect(jest.mocked(Speech.speak).mock.calls[0]?.[0]).toMatch(/thigh/i);
    // Frames are ignored for scoring — feeding them changes nothing.
    await feedFrames([frameAt(100), frameAt(200)]);
    expect(screen.queryByTestId('cue-banner')).toBeNull();
  });
});
