import { beforeEach, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';
import { Text } from 'react-native';

import { resetMockStores } from '../jest-setup';
import { AnimatedNumber } from '../src/components/motion/AnimatedNumber';
import { AnimatedRing } from '../src/components/motion/AnimatedRing';
import { ConfettiBurst } from '../src/components/motion/ConfettiBurst';
import { FadeInView, StaggeredList } from '../src/components/motion/FadeInView';
import { PressableScale } from '../src/components/motion/PressableScale';
import { Shimmer, ShimmerCard, ShimmerRow } from '../src/components/motion/Shimmer';
import { selectionChanged, success, tapLight, warning } from '../src/lib/haptics';

// Reanimated and expo-haptics are mocked globally in jest.setup.js — the
// kit renders statically here; these tests cover props, events and haptics.

beforeEach(() => {
  jest.clearAllMocks();
  resetMockStores();
});

test('PressableScale forwards onPress, testID and accessibility props', async () => {
  const onPress = jest.fn();
  const user = userEvent.setup();
  await render(
    <PressableScale testID="ps" accessibilityRole="button" onPress={onPress}>
      <Text>tap me</Text>
    </PressableScale>,
  );

  const el = await screen.findByTestId('ps');
  expect(el.props.accessibilityRole).toBe('button');
  await user.press(el);
  expect(onPress).toHaveBeenCalledTimes(1);
});

test('PressableScale fires the light haptic when haptic=true', async () => {
  const user = userEvent.setup();
  await render(
    <PressableScale testID="ps" onPress={jest.fn()} haptic>
      <Text>x</Text>
    </PressableScale>,
  );
  await user.press(await screen.findByTestId('ps'));
  expect(Haptics.impactAsync).toHaveBeenCalled();
});

test('PressableScale haptic="selection" fires selectionAsync, not impact', async () => {
  const user = userEvent.setup();
  await render(
    <PressableScale testID="ps" onPress={jest.fn()} haptic="selection">
      <Text>x</Text>
    </PressableScale>,
  );
  await user.press(await screen.findByTestId('ps'));
  expect(Haptics.selectionAsync).toHaveBeenCalled();
  expect(Haptics.impactAsync).not.toHaveBeenCalled();
});

test('PressableScale is silent by default', async () => {
  const user = userEvent.setup();
  await render(
    <PressableScale testID="ps" onPress={jest.fn()}>
      <Text>x</Text>
    </PressableScale>,
  );
  await user.press(await screen.findByTestId('ps'));
  expect(Haptics.impactAsync).not.toHaveBeenCalled();
  expect(Haptics.selectionAsync).not.toHaveBeenCalled();
});

test('PressableScale respects disabled', async () => {
  const onPress = jest.fn();
  await render(
    <PressableScale testID="ps" disabled onPress={onPress}>
      <Text>x</Text>
    </PressableScale>,
  );
  const el = await screen.findByTestId('ps');
  expect(el.props.accessibilityState?.disabled).toBe(true);
  fireEvent.press(el);
  expect(onPress).not.toHaveBeenCalled();
});

test('FadeInView and StaggeredList render their children', async () => {
  await render(
    <>
      <FadeInView testID="fade" index={2}>
        <Text>inside fade</Text>
      </FadeInView>
      <StaggeredList testID="stagger" stagger={40}>
        <Text>first</Text>
        <Text>second</Text>
      </StaggeredList>
    </>,
  );
  expect(await screen.findByText('inside fade')).toBeTruthy();
  expect(await screen.findByText('first')).toBeTruthy();
  expect(await screen.findByText('second')).toBeTruthy();
});

test('AnimatedRing renders at the requested size', async () => {
  await render(<AnimatedRing pct={60} size={80} testID="ring" />);
  const ring = await screen.findByTestId('ring');
  expect(ring.props.style).toEqual(expect.objectContaining({ width: 80, height: 80 }));
});

test('AnimatedNumber renders the target value under the jest mock', async () => {
  await render(<AnimatedNumber value={42} testID="num" />);
  expect(await screen.findByText('42')).toBeTruthy();
});

test('AnimatedNumber uses the custom formatter', async () => {
  await render(<AnimatedNumber value={80} format={(n) => `${Math.round(n)}%`} />);
  expect(await screen.findByText('80%')).toBeTruthy();
});

test('Shimmer presets render', async () => {
  await render(
    <>
      <Shimmer testID="shimmer" height={20} width="50%" />
      <ShimmerCard testID="shimmer-card" />
      <ShimmerRow testID="shimmer-row" />
    </>,
  );
  expect(await screen.findByTestId('shimmer')).toBeTruthy();
  expect(await screen.findByTestId('shimmer-card')).toBeTruthy();
  expect(await screen.findByTestId('shimmer-row')).toBeTruthy();
});

test('ConfettiBurst renders and unmounts itself after the burst', async () => {
  await render(<ConfettiBurst duration={50} />);
  expect(await screen.findByTestId('confetti-burst')).toBeTruthy();
  await waitFor(() => expect(screen.queryByTestId('confetti-burst')).toBeNull(), {
    timeout: 1000,
  });
});

test('ConfettiBurst calls onDone when finished', async () => {
  const onDone = jest.fn();
  await render(<ConfettiBurst duration={50} onDone={onDone} />);
  await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1), { timeout: 1000 });
});

// --- lib/haptics -------------------------------------------------------------

test('haptics helpers map to the right expo-haptics calls', () => {
  tapLight();
  expect(Haptics.impactAsync).toHaveBeenCalledWith('light');

  selectionChanged();
  expect(Haptics.selectionAsync).toHaveBeenCalled();

  success();
  expect(Haptics.notificationAsync).toHaveBeenCalledWith('success');

  warning();
  expect(Haptics.notificationAsync).toHaveBeenCalledWith('warning');
});

test('haptics swallow native failures', async () => {
  jest.mocked(Haptics.impactAsync).mockRejectedValueOnce(new Error('no haptics') as never);
  expect(() => tapLight()).not.toThrow();
  // Rejection is swallowed asynchronously too — flush microtasks.
  await Promise.resolve();
});
