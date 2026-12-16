import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import * as Speech from 'expo-speech';
import { act, render, screen, userEvent } from '@testing-library/react-native';

import '../src/i18n';
import { ExerciseWalkthrough } from '../src/components/ExerciseWalkthrough';

type SpeakOpts = { onDone?: () => void; language?: string };
const speak = jest.mocked(Speech.speak);
const spoken = () => speak.mock.calls.map((c) => c[0]);
/** Simulate the TTS engine finishing the most recent utterance. */
const finishUtterance = () =>
  act(() => {
    (speak.mock.calls.at(-1)?.[1] as SpeakOpts | undefined)?.onDone?.();
  });

beforeEach(() => {
  speak.mockClear();
  jest.mocked(Speech.stop).mockClear();
});

describe('ExerciseWalkthrough', () => {
  test('reads every step in order, then the get-ready line, then hands over', async () => {
    const onDone = jest.fn();
    await render(
      <ExerciseWalkthrough
        exerciseId="calf_raise"
        languageTag="en-IN"
        rate={1}
        voiceEnabled
        onDone={onDone}
      />,
    );
    expect(screen.getByTestId('walkthrough-step-5')).toBeTruthy();
    expect(spoken()[0]).toMatch(/stand tall/i);
    expect((speak.mock.calls[0]?.[1] as SpeakOpts).language).toBe('en-IN');

    for (let i = 0; i < 5; i++) await finishUtterance();
    expect(spoken()).toHaveLength(6);
    expect(spoken()[5]).toMatch(/get into position|in front of the camera/i);
    expect(onDone).not.toHaveBeenCalled();

    await finishUtterance();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  test('the start button skips the narration and stops speech', async () => {
    const onDone = jest.fn();
    await render(
      <ExerciseWalkthrough
        exerciseId="calf_raise"
        languageTag="en-IN"
        rate={1}
        voiceEnabled
        onDone={onDone}
      />,
    );
    await userEvent.setup().press(screen.getByTestId('walkthrough-start'));
    expect(Speech.stop).toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  test('parent re-renders with a new inline onDone do not restart the narration', async () => {
    const view = await render(
      <ExerciseWalkthrough
        exerciseId="calf_raise"
        languageTag="en-IN"
        rate={1}
        voiceEnabled
        onDone={() => undefined}
      />,
    );
    await view.rerender(
      <ExerciseWalkthrough
        exerciseId="calf_raise"
        languageTag="en-IN"
        rate={1}
        voiceEnabled
        onDone={() => undefined}
      />,
    );
    expect(speak).toHaveBeenCalledTimes(1);
  });

  test('step pictures advance every ~1 s', async () => {
    jest.useFakeTimers();
    try {
      await render(
        <ExerciseWalkthrough
          exerciseId="calf_raise"
          languageTag="en-IN"
          rate={1}
          voiceEnabled={false}
          onDone={() => undefined}
        />,
      );
      const label = () => screen.getByTestId('walkthrough-image').props.accessibilityLabel;
      const first = label();
      await act(() => jest.advanceTimersByTime(1000));
      expect(label()).not.toBe(first);
      expect(speak).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });
});
