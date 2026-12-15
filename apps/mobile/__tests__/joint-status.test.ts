import { describe, expect, test } from '@jest/globals';
import type { FeedbackEvent } from '@physiomirror/exercise-engine';

import {
  JOINT_STATUS_OK,
  jointStatusColor,
  reduceJointStatus,
  VIOLATION_HOLD_MS,
} from '../src/pose/jointStatus';

const safety = (code: string): FeedbackEvent => ({
  type: 'safety',
  code,
  severity: 'critical',
  messageKey: 'feedback.safety.x',
});
const form = (code: string): FeedbackEvent => ({
  type: 'form',
  code,
  severity: 'warning',
  messageKey: 'feedback.form.x',
});
const progress = (code: string): FeedbackEvent => ({
  type: 'progress',
  code,
  severity: 'info',
  messageKey: 'feedback.progress.x',
});

describe('reduceJointStatus', () => {
  test('a safety event turns the primary joint red', () => {
    const s = reduceJointStatus(JOINT_STATUS_OK, [safety('ANGLE_ABOVE_MAX')], 1000);
    expect(s.primary).toBe('safety');
    expect(s.secondary).toBe('ok');
    expect(jointStatusColor(s.primary)).toBe('#ef4444');
  });

  test('SECONDARY_JOINT_OFF colours the secondary joint amber', () => {
    const s = reduceJointStatus(JOINT_STATUS_OK, [form('SECONDARY_JOINT_OFF')], 1000);
    expect(s.secondary).toBe('form');
    expect(s.primary).toBe('ok');
    expect(jointStatusColor(s.secondary)).toBe('#f59e0b');
  });

  test('other form events colour the primary joint', () => {
    const s = reduceJointStatus(JOINT_STATUS_OK, [form('TRACKING_LOST')], 0);
    expect(s.primary).toBe('form');
  });

  test('progress/encouragement events never colour joints', () => {
    const s = reduceJointStatus(
      JOINT_STATUS_OK,
      [progress('REP_COUNT'), { ...progress('GOAL_REACHED'), type: 'encouragement' }],
      0,
    );
    expect(s).toEqual(JOINT_STATUS_OK);
  });

  test('violation colour is held then released', () => {
    let s = reduceJointStatus(JOINT_STATUS_OK, [safety('ANGLE_ABOVE_MAX')], 1000);
    // Still held inside the window.
    s = reduceJointStatus(s, [], 1000 + VIOLATION_HOLD_MS - 1);
    expect(s.primary).toBe('safety');
    // Released after it.
    s = reduceJointStatus(s, [], 1000 + VIOLATION_HOLD_MS + 1);
    expect(s.primary).toBe('ok');
  });

  test('safety outranks form on the same joint', () => {
    let s = reduceJointStatus(JOINT_STATUS_OK, [form('TRACKING_LOST')], 0);
    s = reduceJointStatus(s, [safety('ANGLE_BELOW_MIN')], 10);
    expect(s.primary).toBe('safety');
  });
});
