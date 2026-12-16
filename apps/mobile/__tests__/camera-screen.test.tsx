import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { act, screen, userEvent, waitFor } from '@testing-library/react-native';
import type { PoseFrame } from '@physiomirror/exercise-engine';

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

// --- controllable native-module mocks -------------------------------------
// jest.setup.js mocks these globally; this file needs richer behaviour
// (a torch-capable device, granted permission, captured Camera props).

const mockRouteParams: {
  itemId?: string;
  mode?: string;
  exerciseId?: string;
  scenario?: string;
  speed?: string;
} = { itemId: PLAN_ITEM_ID };

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn() };

jest.mock('expo-router', () => ({
  // `router` must be a lazy getter: the factory runs while the screen
  // module imports (before the consts below initialise), so a direct
  // `router: mockRouter` would capture `undefined`.
  get router() {
    return mockRouter;
  },
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockRouteParams,
  Redirect: () => null,
}));

const mockDevice = { id: 'back-0', position: 'back', name: 'Back Camera', hasTorch: true };
const mockCameraProps: { current: Record<string, unknown> | null } = { current: null };

jest.mock('react-native-vision-camera', () => ({
  __esModule: true,
  // NOTE: no JSX/React.createElement here — the nativewind babel transform
  // rewrites them into jsx-runtime calls, which jest.mock factories may not
  // reference. A plain function returning null is enough for these tests.
  Camera: (props: Record<string, unknown>) => {
    mockCameraProps.current = props;
    return null;
  },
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

// Reanimated's own mock pulls in modules that call worklets APIs the
// global jest mock doesn't provide — a minimal hand-rolled mock is more
// reliable. Shared values are plain `{ value }` cells; animated helpers
// evaluate their factories immediately.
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

// react-native-reanimated uses the global jest.setup.js mock (the
// package's own mock.js pulls in worklets internals that don't load
// under jest). Components avoid entering/exiting presets so that mock's
// API surface is sufficient.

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

// --- frame injection -------------------------------------------------------

/** Callbacks the screen (and overlays) registered on the pose source. */
const frameCallbacks = new Set<(frame: PoseFrame) => void>();

jest.spyOn(MediaPipeLiveSource.prototype, 'onFrame').mockImplementation(function onFrame(
  this: MediaPipeLiveSource,
  cb,
) {
  frameCallbacks.add(cb);
  return () => frameCallbacks.delete(cb);
});

async function feedFrames(frames: PoseFrame[]) {
  // Async act is required here: under React 19, state updates scheduled
  // inside a *synchronous* act callback are queued on the microtask queue
  // and never flush, so phase transitions driven by fed frames would
  // silently no-op.
  await act(async () => {
    for (const frame of frames) {
      for (const cb of [...frameCallbacks]) cb(frame);
    }
  });
}

const fixture = getFixture('seated_knee_extension', 'correct_reps');
const still = fixture.frames[0];

/** 25 identical frames ~100 ms apart — enough for the 1 s stability gate. */
function positioningFrames(): PoseFrame[] {
  return Array.from({ length: 25 }, (_, i) => ({
    landmarks: still.landmarks,
    timestampMs: i * 100,
  }));
}

/** The recorded rep frames, offset so timestamps stay monotonic. */
function coachingFrames(): PoseFrame[] {
  return fixture.frames.map((f) => ({
    landmarks: f.landmarks,
    timestampMs: f.timestampMs + 10_000,
  }));
}

/** Render the screen, submit the pain-before step → positioning phase. */
async function reachPositioning() {
  renderWithProviders(<ExerciseScreen />);
  const user = userEvent.setup();
  await waitFor(() => expect(screen.getByTestId('pain-before')).toBeTruthy());
  await user.press(screen.getByTestId('pain-skip'));
  // Pain check → "How to do it" walkthrough → camera.
  await waitFor(() => expect(screen.getByTestId('exercise-walkthrough')).toBeTruthy());
  await user.press(screen.getByTestId('walkthrough-start'));
  await waitFor(() => expect(screen.getByTestId('positioning-hint')).toBeTruthy());
  return user;
}

beforeEach(() => {
  resetMockStores();
  mockRouter.back.mockReset();
  frameCallbacks.clear();
  mockCameraProps.current = null;
  mockDevice.hasTorch = true;
  mockRouteParams.itemId = PLAN_ITEM_ID;
  delete mockRouteParams.mode;
  jest.spyOn(client, 'getActivePlan').mockResolvedValue(ACTIVE_PLAN);
  jest.spyOn(client, 'listTemplates').mockResolvedValue(TEMPLATES);
  jest.spyOn(client, 'createSession').mockResolvedValue(SESSION);
});

describe('exercise camera screen', () => {
  test('positioning phase shows silhouette, hint and camera controls', async () => {
    await reachPositioning();

    expect(screen.getByTestId('exercise-camera-screen')).toBeTruthy();
    expect(screen.getByTestId('positioning-silhouette')).toBeTruthy();
    expect(screen.getByTestId('positioning-hint')).toBeTruthy();
    // Control row: all four buttons with their preserved testIDs.
    expect(screen.getByTestId('torch-toggle')).toBeTruthy();
    expect(screen.getByTestId('camera-flip')).toBeTruthy();
    expect(screen.getByTestId('pause-toggle')).toBeTruthy();
    expect(screen.getByTestId('end-session')).toBeTruthy();
    // Stat chips.
    expect(screen.getByTestId('rep-counter')).toBeTruthy();
    expect(screen.getByTestId('angle-chip')).toBeTruthy();
    expect(screen.getByTestId('sets-chip')).toBeTruthy();
    // Plugin isn't available under jest → the fallback error chip shows.
    expect(screen.getByTestId('plugin-error')).toBeTruthy();
  });

  test('positioning speaks its guidance (nobody in view yet → step into view)', async () => {
    const Speech = jest.requireMock<{ speak: jest.Mock }>('expo-speech');
    Speech.speak.mockClear();
    await reachPositioning();

    await waitFor(
      () =>
        expect(Speech.speak).toHaveBeenCalledWith(
          'Step in front of the camera so it can see you',
          expect.anything(),
        ),
      { timeout: 3000 },
    );
  });

  test('torch toggle drives the Camera torchMode prop', async () => {
    const user = await reachPositioning();

    await user.press(screen.getByTestId('torch-toggle'));
    await waitFor(() => expect(mockCameraProps.current?.torchMode).toBe('on'));

    await user.press(screen.getByTestId('torch-toggle'));
    await waitFor(() => expect(mockCameraProps.current?.torchMode).toBe('off'));
  });

  test('torch button is hidden when the device lacks a torch', async () => {
    mockDevice.hasTorch = false;
    await reachPositioning();
    expect(screen.queryByTestId('torch-toggle')).toBeNull();
    expect(screen.getByTestId('camera-flip')).toBeTruthy();
  });

  test('session starts on the front camera; flipping back to front shows the mirrored hint once', async () => {
    const user = await reachPositioning();
    expect(screen.queryByTestId('mirror-hint')).toBeNull();

    // front → back: not mirrored, no hint.
    await user.press(screen.getByTestId('camera-flip'));
    expect(screen.queryByTestId('mirror-hint')).toBeNull();

    // back → front: the hint appears once…
    await user.press(screen.getByTestId('camera-flip'));
    await waitFor(() => expect(screen.getByTestId('mirror-hint')).toBeTruthy());

    // …and front → back clears it.
    await user.press(screen.getByTestId('camera-flip'));
    await waitFor(() => expect(screen.queryByTestId('mirror-hint')).toBeNull());
  });

  test('pause gates frame processing; resume continues counting', async () => {
    const user = await reachPositioning();

    // Drive the stability gate → coaching phase. The rep ring is hidden
    // from the a11y tree, so the counter text needs includeHiddenElements.
    await feedFrames(positioningFrames());
    await waitFor(() =>
      expect(screen.getByText('0/30', { includeHiddenElements: true })).toBeTruthy(),
    );

    // Pause, then feed the whole rep fixture — nothing may be counted.
    await user.press(screen.getByTestId('pause-toggle'));
    await waitFor(() => expect(screen.getByTestId('paused-overlay')).toBeTruthy());
    await feedFrames(coachingFrames());
    expect(screen.getByText('0/30', { includeHiddenElements: true })).toBeTruthy();

    // Resume — the same frames now produce reps (fixture expects 3).
    await user.press(screen.getByTestId('pause-toggle'));
    await waitFor(() => expect(screen.queryByTestId('paused-overlay')).toBeNull());
    await feedFrames(coachingFrames());
    await waitFor(() =>
      expect(screen.getByText('3/30', { includeHiddenElements: true })).toBeTruthy(),
    );
  });

  test('pain-before carries the picked body location into the outbox payload', async () => {
    const createPain = jest.spyOn(client, 'createPainEntry').mockResolvedValue({} as never);
    createPain.mockClear();
    renderWithProviders(<ExerciseScreen />);
    const user = userEvent.setup();
    await waitFor(() => expect(screen.getByTestId('pain-before')).toBeTruthy());

    await user.press(screen.getByTestId('pain-score-3'));
    await user.press(screen.getByTestId('pain-location-right_knee'));
    await user.press(screen.getByTestId('pain-submit'));

    await waitFor(() => expect(createPain).toHaveBeenCalled());
    const payload = createPain.mock.calls[0][0] as { location?: string | null };
    expect(payload.location).toBe('right_knee');
  });

  test('end session → difficulty → pain-after → done summary with ai-summary slot', async () => {
    const user = await reachPositioning();
    await feedFrames(positioningFrames());
    await waitFor(() =>
      expect(screen.getByText('0/30', { includeHiddenElements: true })).toBeTruthy(),
    );

    await user.press(screen.getByTestId('end-session'));
    // The optional "How did that feel?" prompt runs before the after-pain step.
    await waitFor(() => expect(screen.getByTestId('difficulty-prompt')).toBeTruthy());

    await user.press(screen.getByTestId('difficulty-skip'));
    await waitFor(() => expect(screen.getByTestId('pain-after')).toBeTruthy());

    await user.press(screen.getByTestId('pain-skip'));
    await waitFor(() => expect(screen.getByTestId('session-summary')).toBeTruthy());
    expect(screen.getByTestId('ai-summary-slot')).toBeTruthy();

    await user.press(screen.getByTestId('end-session'));
    expect(mockRouter.back).toHaveBeenCalled();
  });

  test('picking a difficulty folds perceived_difficulty into the session upload', async () => {
    // spyOn reuses the beforeEach mock — clear stale calls from prior tests.
    const createSession = jest.spyOn(client, 'createSession').mockResolvedValue(SESSION);
    createSession.mockClear();
    const user = await reachPositioning();
    await feedFrames(positioningFrames());
    await waitFor(() =>
      expect(screen.getByText('0/30', { includeHiddenElements: true })).toBeTruthy(),
    );

    await user.press(screen.getByTestId('end-session'));
    await waitFor(() => expect(screen.getByTestId('difficulty-prompt')).toBeTruthy());

    await user.press(screen.getByTestId('difficulty-too_hard'));
    await waitFor(() => expect(createSession).toHaveBeenCalled());
    const body = createSession.mock.calls[0][0] as { summary?: Record<string, unknown> };
    expect(body.summary?.perceived_difficulty).toBe('too_hard');
  });

  test('skipping the difficulty prompt uploads without perceived_difficulty', async () => {
    const createSession = jest.spyOn(client, 'createSession').mockResolvedValue(SESSION);
    createSession.mockClear();
    const user = await reachPositioning();
    await feedFrames(positioningFrames());
    await waitFor(() =>
      expect(screen.getByText('0/30', { includeHiddenElements: true })).toBeTruthy(),
    );

    await user.press(screen.getByTestId('end-session'));
    await waitFor(() => expect(screen.getByTestId('difficulty-prompt')).toBeTruthy());

    await user.press(screen.getByTestId('difficulty-skip'));
    await waitFor(() => expect(createSession).toHaveBeenCalled());
    const body = createSession.mock.calls[0][0] as { summary?: Record<string, unknown> };
    expect(body.summary?.perceived_difficulty).toBeUndefined();
  });
});
