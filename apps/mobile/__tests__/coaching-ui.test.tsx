import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import type { TestInstance } from 'test-renderer';
import type { ActiveFault, CueDecision, PoseLandmarks } from '@physiomirror/exercise-engine';

import '../src/i18n';
import { CameraControls } from '../src/components/camera/CameraControls';
import { CueBanner } from '../src/components/camera/CueBanner';
import { CueToast } from '../src/components/camera/CueToast';
import { EscalationCard } from '../src/components/camera/EscalationCard';
import { GuidedPanel } from '../src/components/camera/GuidedPanel';
import { HoldRing } from '../src/components/camera/HoldRing';
import { RepCounter } from '../src/components/camera/RepCounter';
import { TrackingOverlay } from '../src/components/camera/TrackingOverlay';
import { PoseOverlay } from '../src/components/PoseOverlay';
import { JOINT_STATUS_OK } from '../src/pose/jointStatus';
import { renderWithProviders } from '../testing/helpers';

const CUE: CueDecision = {
  cueKey: 'feedback.form.keep_straight',
  highlightLandmarks: [25, 27],
  severity: 'warning',
  constraintId: 'slr_knee_bend',
};

describe('CueBanner', () => {
  test('renders the localized cue text', async () => {
    await render(<CueBanner cue={CUE} testID="cue-banner" />);
    expect(screen.getByTestId('cue-banner')).toBeTruthy();
    // en.json: feedback.form.keep_straight
    expect(screen.getByText(/supporting joint/i)).toBeTruthy();
  });

  test('renders nothing when the cue is null', async () => {
    await render(<CueBanner cue={null} testID="cue-banner" />);
    expect(screen.queryByTestId('cue-banner')).toBeNull();
  });

  test('is suppressed while tracking is lost or the view is wrong', async () => {
    const { rerender } = await render(<CueBanner cue={CUE} tracking="lost" testID="cue-banner" />);
    expect(screen.queryByTestId('cue-banner')).toBeNull();
    await rerender(<CueBanner cue={CUE} tracking="view_mismatch" testID="cue-banner" />);
    expect(screen.queryByTestId('cue-banner')).toBeNull();
    // Grace still shows — scoring is live inside the dropout grace window.
    await rerender(<CueBanner cue={CUE} tracking="grace" testID="cue-banner" />);
    expect(screen.getByTestId('cue-banner')).toBeTruthy();
  });
});

describe('TrackingOverlay', () => {
  test('tracking state renders nothing', async () => {
    await render(<TrackingOverlay state="tracking" />);
    expect(screen.queryByTestId('tracking-lost')).toBeNull();
    expect(screen.queryByTestId('tracking-grace')).toBeNull();
  });

  test('lost shows the recovery overlay', async () => {
    await render(<TrackingOverlay state="lost" />);
    expect(screen.getByTestId('tracking-lost')).toBeTruthy();
    expect(screen.getByText(/Can't see you clearly/i)).toBeTruthy();
  });

  test('view_mismatch shows the camera-angle hint', async () => {
    await render(<TrackingOverlay state="view_mismatch" cameraView="side" />);
    expect(screen.getByTestId('tracking-lost')).toBeTruthy();
    // positioning.turn_sideways for a side-view exercise.
    expect(screen.getByText(/sideways/i)).toBeTruthy();
  });

  test('grace shows only a small chip', async () => {
    await render(<TrackingOverlay state="grace" />);
    expect(screen.getByTestId('tracking-grace')).toBeTruthy();
    expect(screen.queryByTestId('tracking-lost')).toBeNull();
  });
});

describe('HoldRing', () => {
  test('normal state shows the Hold label', async () => {
    await render(<HoldRing remainingMs={2000} totalMs={3000} />);
    expect(screen.getByText('Hold')).toBeTruthy();
    expect(screen.queryByTestId('hold-blocked-label')).toBeNull();
  });

  test('blocked state shows the fix-form badge and keeps the frozen seconds', async () => {
    await render(<HoldRing remainingMs={2000} totalMs={3000} blocked />);
    expect(screen.getByTestId('hold-blocked-label')).toBeTruthy();
    // The countdown text is still shown — frozen, not hidden.
    expect(screen.getByText('2')).toBeTruthy();
  });
});

describe('EscalationCard', () => {
  test('renders pause + continue actions and calls the handlers', async () => {
    const onPause = jest.fn();
    const onContinue = jest.fn();
    await render(<EscalationCard onPause={onPause} onContinue={onContinue} />);
    const user = userEvent.setup();
    expect(screen.getByTestId('escalation-card')).toBeTruthy();
    await user.press(screen.getByTestId('escalation-pause'));
    expect(onPause).toHaveBeenCalledTimes(1);
    await user.press(screen.getByTestId('escalation-continue'));
    expect(onContinue).toHaveBeenCalledTimes(1);
  });
});

// P8 — screen-reader contracts on the live-session overlays.
describe('screen-reader accessibility', () => {
  test('cue banner announces politely with the cue text as its label', async () => {
    await render(<CueBanner cue={CUE} testID="cue-banner" />);
    const banner = screen.getByTestId('cue-banner');
    expect(banner.props.accessibilityRole).toBe('alert');
    expect(banner.props.accessibilityLiveRegion).toBe('polite');
    expect(banner.props.accessibilityLabel).toMatch(/supporting joint/i);
  });

  test('tracking-lost overlay is an assertive alert with a combined label', async () => {
    await render(<TrackingOverlay state="lost" />);
    const overlay = screen.getByTestId('tracking-lost');
    expect(overlay.props.accessibilityRole).toBe('alert');
    expect(overlay.props.accessibilityLiveRegion).toBe('assertive');
    expect(overlay.props.accessibilityLabel).toMatch(/Can't see you clearly/i);
  });

  test('tracking-grace chip announces politely with a label', async () => {
    await render(<TrackingOverlay state="grace" />);
    const chip = screen.getByTestId('tracking-grace');
    expect(chip.props.accessibilityRole).toBe('alert');
    expect(chip.props.accessibilityLiveRegion).toBe('polite');
    expect(chip.props.accessibilityLabel).toBeTruthy();
  });

  test('escalation card announces politely and groups title + body', async () => {
    await render(<EscalationCard onPause={jest.fn()} onContinue={jest.fn()} />);
    // The alert role / live region sit on the outer animated container.
    const shell = screen.getByTestId('escalation-card').parent;
    expect(shell?.props.accessibilityRole).toBe('alert');
    expect(shell?.props.accessibilityLiveRegion).toBe('polite');
    // Title + body are one accessible element with a combined label.
    const group = screen.getByLabelText(/Let's take a breath/i);
    expect(group.props.accessible).toBe(true);
    expect(group.props.accessibilityLabel).toMatch(/corrections in a row/i);
  });

  test('hold ring exposes a static timer label without a live region', async () => {
    await render(<HoldRing remainingMs={2000} totalMs={3000} />);
    const timer = screen.getByLabelText('Hold 2 s');
    expect(timer.props.accessible).toBe(true);
    expect(timer.props.accessibilityRole).toBe('timer');
    // No live region — per-second ticks must not spam announcements.
    expect(timer.props.accessibilityLiveRegion).toBeUndefined();
  });

  test('rep count reads from a static label; the pop ring is decorative', async () => {
    await render(<RepCounter count={3} target={10} label="Reps" />);
    expect(screen.getByLabelText('Reps: 3 / 10')).toBeTruthy();
    // The animated ring/value subtree is hidden from screen readers.
    const ring = screen.getByTestId('rep-counter-value', { includeHiddenElements: true }).parent
      ?.parent;
    expect(ring?.props.accessibilityElementsHidden).toBe(true);
    expect(ring?.props.importantForAccessibility).toBe('no-hide-descendants');
  });
});

describe('PoseOverlay fault highlights', () => {
  const landmarks = Array.from({ length: 33 }, () => ({
    x: 0.5,
    y: 0.5,
    z: 0,
    visibility: 1,
  })) as unknown as PoseLandmarks;

  const fault: ActiveFault = {
    constraintId: 'slr_knee_bend',
    severity: 'warning',
    category: 'form',
    cueKey: 'feedback.form.keep_straight',
    highlightLandmarks: [25, 27],
    onsetTs: 0,
    deviation: 10,
    peakDeviation: 10,
    improving: false,
    blocksHold: true,
    invalidatesRep: false,
  };

  /** react-native-svg packs colour props into {type, payload} ints (0xAARRGGBB). */
  const packed = (hex: string) => (0xff000000 | parseInt(hex, 16)) >>> 0;
  const jointFill = (i: number) =>
    (screen.getByTestId(`pose-joint-${i}`).props.fill as { payload: number }).payload;

  test('faulted landmarks render in the warning colour', async () => {
    await render(
      <PoseOverlay
        landmarks={landmarks}
        width={300}
        height={300}
        jointStatus={JOINT_STATUS_OK}
        faults={[fault]}
      />,
    );
    expect(jointFill(25)).toBe(packed('f59e0b'));
    expect(jointFill(27)).toBe(packed('f59e0b'));
    expect(jointFill(0)).toBe(packed('cbd5e1'));
  });

  test('critical faults render red', async () => {
    await render(
      <PoseOverlay
        landmarks={landmarks}
        width={300}
        height={300}
        jointStatus={JOINT_STATUS_OK}
        faults={[{ ...fault, severity: 'critical' }]}
      />,
    );
    expect(jointFill(25)).toBe(packed('ef4444'));
  });
});

// The "Larger text" preset scales the session-critical surfaces ~1.25× and
// keeps pause/end targets comfortably above the 48px minimum.
describe('large-text preset', () => {
  test('cue toast text scales from 15 to 19', async () => {
    await render(<CueToast text="Keep it up" testID="toast" />);
    expect(screen.getByText('Keep it up').props.style.fontSize).toBe(15);
  });

  test('largeText bumps the cue toast text to 19', async () => {
    await render(<CueToast text="Keep it up" largeText testID="toast" />);
    expect(screen.getByText('Keep it up').props.style.fontSize).toBe(19);
  });

  test('cue banner forwards largeText to its toast', async () => {
    await render(<CueBanner cue={CUE} largeText testID="cue-banner" />);
    expect(screen.getByText(/supporting joint/i).props.style.fontSize).toBe(19);
  });

  test('hold ring digits scale 26 → 33', async () => {
    const { rerender } = await render(<HoldRing remainingMs={2000} totalMs={3000} />);
    expect(screen.getByText('2').props.style.fontSize).toBe(26);
    await rerender(<HoldRing remainingMs={2000} totalMs={3000} largeText />);
    expect(screen.getByText('2').props.style.fontSize).toBe(33);
  });

  test('rep counter value scales 18 → 23', async () => {
    const { rerender } = await render(<RepCounter count={3} target={10} label="Reps" />);
    const value = () => screen.getByTestId('rep-counter-value', { includeHiddenElements: true });
    expect(value().props.style.fontSize).toBe(18);
    await rerender(<RepCounter count={3} target={10} label="Reps" largeText />);
    expect(value().props.style.fontSize).toBe(23);
  });

  test('escalation card scales copy and grows buttons to ≥48px', async () => {
    await render(<EscalationCard onPause={jest.fn()} onContinue={jest.fn()} largeText />);
    expect(screen.getByText(/Let's take a breath/i).props.style.fontSize).toBe(21);
    expect(screen.getByTestId('escalation-pause').props.style.minHeight).toBe(52);
    expect(screen.getByTestId('escalation-continue').props.style.minHeight).toBe(52);
  });

  test('camera controls grow to 64px targets under largeText', async () => {
    await render(
      <CameraControls
        torchOn={false}
        torchSupported={false}
        onToggleTorch={jest.fn()}
        onFlip={jest.fn()}
        paused={false}
        onTogglePause={jest.fn()}
        onEnd={jest.fn()}
        largeText
      />,
    );
    // The Pressable's first child is the glass card carrying the size
    // (style may arrive as an array — flatten before reading).
    const pause = screen.getByTestId('pause-toggle').children[0] as TestInstance;
    expect(StyleSheet.flatten(pause.props.style)?.width).toBe(64);
    const end = screen.getByTestId('end-session').children[0] as TestInstance;
    expect(StyleSheet.flatten(end.props.style)?.width).toBe(64);
  });
});

describe('GuidedPanel', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  test('runs work → rest → work transitions and finishes after the dose', async () => {
    const transitions: string[] = [];
    const completed: number[] = [];
    const onDone = jest.fn();
    await renderWithProviders(
      <GuidedPanel
        workSec={2}
        restSec={1}
        totalIntervals={2}
        paused={false}
        instruction="Squeeze — hold"
        onTransition={(mode, interval) => transitions.push(`${mode}:${interval}`)}
        onIntervalComplete={(n) => completed.push(n)}
        onDone={onDone}
      />,
    );

    expect(screen.getByTestId('guided-panel')).toBeTruthy();
    expect(screen.getByText('Squeeze — hold')).toBeTruthy();
    expect(transitions).toEqual(['work:1']);

    // Finish work interval 1 → rest.
    await act(async () => {
      jest.advanceTimersByTime(2100);
    });
    expect(transitions).toEqual(['work:1', 'rest:1']);
    expect(completed).toEqual([1]);
    expect(screen.getByTestId('guided-instruction').props.children).toBe('Rest');

    // Rest ends → work interval 2.
    await act(async () => {
      jest.advanceTimersByTime(1100);
    });
    expect(transitions).toEqual(['work:1', 'rest:1', 'work:2']);

    // Work interval 2 completes the dose — no trailing rest.
    await act(async () => {
      jest.advanceTimersByTime(2100);
    });
    expect(completed).toEqual([1, 2]);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(transitions).toEqual(['work:1', 'rest:1', 'work:2']);
  });

  test('pause freezes the countdown', async () => {
    const transitions: string[] = [];
    await renderWithProviders(
      <GuidedPanel
        workSec={2}
        restSec={1}
        totalIntervals={1}
        paused
        instruction="Squeeze — hold"
        onTransition={(mode, interval) => transitions.push(`${mode}:${interval}`)}
      />,
    );
    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    // Only the mount announcement — the countdown never advanced.
    expect(transitions).toEqual(['work:1']);
  });
});
