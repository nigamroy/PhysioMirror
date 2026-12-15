import { beforeEach, expect, jest, test } from '@jest/globals';
import { render, userEvent } from '@testing-library/react-native';

import { PainEntry } from '../src/components/PainEntry';
import { PAIN_LOCATIONS } from '../src/lib/client';
import '../src/i18n';
import { resetMockStores } from '../jest-setup';

beforeEach(() => {
  resetMockStores();
});

test('submit stays disabled until a score is picked, then reports it', async () => {
  const onSubmit = jest.fn();
  const user = userEvent.setup();

  const { getByTestId } = await render(
    <PainEntry titleKey="pain.beforeTitle" onSubmit={onSubmit} />,
  );

  const submit = getByTestId('pain-submit');
  expect(submit.props.accessibilityState?.disabled).toBe(true);

  await user.press(getByTestId('pain-score-7'));
  await user.type(getByTestId('pain-note'), 'sharp on stairs');
  await user.press(submit);

  expect(onSubmit).toHaveBeenCalledWith(7, 'sharp on stairs', null);
});

test('empty note submits as null', async () => {
  const onSubmit = jest.fn();
  const user = userEvent.setup();

  const { getByTestId } = await render(
    <PainEntry titleKey="pain.afterTitle" onSubmit={onSubmit} />,
  );

  await user.press(getByTestId('pain-score-2'));
  await user.press(getByTestId('pain-submit'));

  expect(onSubmit).toHaveBeenCalledWith(2, null, null);
});

test('skip calls onSkip without a score', async () => {
  const onSubmit = jest.fn();
  const onSkip = jest.fn();
  const user = userEvent.setup();

  const { getByTestId } = await render(
    <PainEntry titleKey="pain.beforeTitle" onSubmit={onSubmit} onSkip={onSkip} />,
  );

  await user.press(getByTestId('pain-skip'));

  expect(onSkip).toHaveBeenCalledTimes(1);
  expect(onSubmit).not.toHaveBeenCalled();
});

test('renders one localized chip per body region', async () => {
  const onSubmit = jest.fn();
  const { getByTestId, getByText } = await render(
    <PainEntry titleKey="pain.beforeTitle" onSubmit={onSubmit} />,
  );

  for (const region of PAIN_LOCATIONS) {
    expect(getByTestId(`pain-location-${region}`)).toBeTruthy();
  }
  expect(getByText('Left knee')).toBeTruthy();
  expect(getByText('Lower back')).toBeTruthy();
});

test('location chips are single-select and optional', async () => {
  const onSubmit = jest.fn();
  const user = userEvent.setup();

  const { getByTestId } = await render(
    <PainEntry titleKey="pain.beforeTitle" onSubmit={onSubmit} />,
  );

  await user.press(getByTestId('pain-location-left_knee'));
  expect(getByTestId('pain-location-left_knee').props.accessibilityState?.selected).toBe(true);

  // A second tap on a different chip moves the selection (single-select).
  await user.press(getByTestId('pain-location-lower_back'));
  expect(getByTestId('pain-location-left_knee').props.accessibilityState?.selected).toBe(false);
  expect(getByTestId('pain-location-lower_back').props.accessibilityState?.selected).toBe(true);

  await user.press(getByTestId('pain-score-4'));
  await user.press(getByTestId('pain-submit'));
  expect(onSubmit).toHaveBeenCalledWith(4, null, 'lower_back');
});

test('re-tapping the selected chip clears the location', async () => {
  const onSubmit = jest.fn();
  const user = userEvent.setup();

  const { getByTestId } = await render(
    <PainEntry titleKey="pain.beforeTitle" onSubmit={onSubmit} />,
  );

  await user.press(getByTestId('pain-location-right_hip'));
  await user.press(getByTestId('pain-location-right_hip'));
  expect(getByTestId('pain-location-right_hip').props.accessibilityState?.selected).toBe(false);

  await user.press(getByTestId('pain-score-1'));
  await user.press(getByTestId('pain-submit'));
  expect(onSubmit).toHaveBeenCalledWith(1, null, null);
});
