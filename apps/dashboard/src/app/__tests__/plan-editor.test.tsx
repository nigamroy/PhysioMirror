import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PlanEditor } from '@/components/plan-editor';
import { api } from '@/lib/client';
import { buildItemsPayload } from '@/lib/plan-form';
import type { PlanOut } from '@/lib/types';
import { renderWithAuth, TEMPLATE_A, TEMPLATE_B } from '@/test/helpers';

vi.mock('@/lib/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/client')>();
  return {
    ...actual,
    api: {
      createPlan: vi.fn(),
      updatePlan: vi.fn(),
    },
  };
});

const SAVED_PLAN: PlanOut = {
  id: 'plan-9',
  patient_id: 'p-1',
  clinician_id: 'c-1',
  start_date: '2025-03-05',
  end_date: null,
  status: 'active',
  created_at: '2025-03-05T00:00:00Z',
  items: [],
};

describe('buildItemsPayload', () => {
  it('converts form rows to PlanItemIn and drops blank overrides', () => {
    const { items, errors } = buildItemsPayload([
      {
        exercise_template_id: TEMPLATE_A.id,
        side: 'left',
        sets: '3',
        reps: '10',
        hold_seconds: '2.5',
        frequency_per_day: '2',
        overrides: { targetAngleDeg: '150', holdMs: '' },
      },
    ]);
    expect(errors).toEqual([]);
    expect(items).toEqual([
      {
        exercise_template_id: TEMPLATE_A.id,
        side: 'left',
        sets: 3,
        reps: 10,
        hold_seconds: 2.5,
        frequency_per_day: 2,
        parameter_overrides: { targetAngleDeg: 150 },
      },
    ]);
  });

  it('rejects missing template and out-of-range numbers', () => {
    const { errors } = buildItemsPayload([
      {
        exercise_template_id: '',
        side: 'both',
        sets: '0',
        reps: '10',
        hold_seconds: '0',
        frequency_per_day: '1',
        overrides: {},
      },
    ]);
    expect(errors.some((e) => /exercise template/i.test(e))).toBe(true);
  });

  it('enforces engine bounds on well-known override keys (fieldErrors)', () => {
    const { items, errors, fieldErrors } = buildItemsPayload([
      {
        exercise_template_id: TEMPLATE_A.id,
        side: 'both',
        sets: '3',
        reps: '10',
        hold_seconds: '0',
        frequency_per_day: '1',
        overrides: { targetAngleDeg: '200', repTargetCount: '2.5' },
      },
    ]);
    expect(items).toBeUndefined();
    expect(fieldErrors[0].targetAngleDeg).toMatch(/0–180/);
    expect(fieldErrors[0].repTargetCount).toMatch(/an integer 1–200/);
    expect(errors.some((e) => /targetAngleDeg/.test(e))).toBe(true);
    expect(errors.some((e) => /repTargetCount/.test(e))).toBe(true);
  });

  it('catches minAngleDeg above maxAngleDeg', () => {
    const { fieldErrors } = buildItemsPayload([
      {
        exercise_template_id: TEMPLATE_A.id,
        side: 'both',
        sets: '3',
        reps: '10',
        hold_seconds: '0',
        frequency_per_day: '1',
        overrides: { minAngleDeg: '170', maxAngleDeg: '120' },
      },
    ]);
    expect(fieldErrors[0].minAngleDeg).toMatch(/≤ maxAngleDeg/);
  });

  it('accepts in-range known keys and passes unknown keys through', () => {
    const { items, errors } = buildItemsPayload([
      {
        exercise_template_id: TEMPLATE_A.id,
        side: 'both',
        sets: '3',
        reps: '10',
        hold_seconds: '0',
        frequency_per_day: '1',
        overrides: { targetAngleDeg: '180', holdMs: '0', custom_key: '7' },
      },
    ]);
    expect(errors).toEqual([]);
    expect(items?.[0].parameter_overrides).toEqual({
      targetAngleDeg: 180,
      holdMs: 0,
      custom_key: 7,
    });
  });
});

describe('PlanEditor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('adds an item, fills overrides dynamically and POSTs the right payload', async () => {
    vi.mocked(api.createPlan).mockResolvedValue(SAVED_PLAN);
    const onSaved = vi.fn();

    renderWithAuth(
      <PlanEditor
        patientId="p-1"
        templates={[TEMPLATE_A, TEMPLATE_B]}
        initialPlan={null}
        onSaved={onSaved}
      />,
    );

    // add an exercise row
    fireEvent.click(screen.getByRole('button', { name: /add exercise/i }));
    const item = screen.getByTestId('plan-item-0');

    // select the template → rule fields appear dynamically
    fireEvent.change(within(item).getByLabelText(/exercise template/i), {
      target: { value: TEMPLATE_A.id },
    });
    fireEvent.change(within(item).getByLabelText(/^sets$/i), { target: { value: '4' } });
    fireEvent.change(within(item).getByLabelText(/^reps$/i), { target: { value: '12' } });
    fireEvent.change(within(item).getByLabelText(/freq/i), { target: { value: '2' } });
    fireEvent.change(within(item).getByLabelText(/^side$/i), { target: { value: 'right' } });

    // dynamic override field rendered from TEMPLATE_A's rules
    const overrideInput = within(item).getByLabelText('targetAngleDeg');
    expect(overrideInput).toBeInTheDocument();
    fireEvent.change(overrideInput, { target: { value: '150' } });

    // plan dates + status
    fireEvent.change(screen.getByLabelText(/start date/i), { target: { value: '2025-03-05' } });
    fireEvent.change(screen.getByLabelText(/status/i), { target: { value: 'active' } });

    fireEvent.click(screen.getByRole('button', { name: /create plan/i }));

    await waitFor(() => {
      expect(api.createPlan).toHaveBeenCalledWith('test-access-token', {
        patient_id: 'p-1',
        start_date: '2025-03-05',
        end_date: null,
        status: 'active',
        items: [
          {
            exercise_template_id: TEMPLATE_A.id,
            side: 'right',
            sets: 4,
            reps: 12,
            hold_seconds: 0,
            frequency_per_day: 2,
            parameter_overrides: { targetAngleDeg: 150 },
          },
        ],
      });
    });
    expect(onSaved).toHaveBeenCalledWith(SAVED_PLAN);
  });

  it('PUTs the payload when editing an existing plan', async () => {
    vi.mocked(api.updatePlan).mockResolvedValue(SAVED_PLAN);
    const existing: PlanOut = {
      ...SAVED_PLAN,
      id: 'plan-1',
      status: 'draft',
      items: [
        {
          id: 'item-1',
          plan_id: 'plan-1',
          exercise_template_id: TEMPLATE_B.id,
          side: 'both',
          sets: 2,
          reps: 8,
          hold_seconds: 0,
          frequency_per_day: 1,
          parameter_overrides: {},
        },
      ],
    };

    renderWithAuth(<PlanEditor patientId="p-1" templates={[TEMPLATE_B]} initialPlan={existing} />);

    fireEvent.click(screen.getByRole('button', { name: /save plan/i }));

    await waitFor(() => {
      expect(api.updatePlan).toHaveBeenCalledWith(
        'test-access-token',
        'plan-1',
        expect.objectContaining({
          status: 'draft',
          items: [expect.objectContaining({ exercise_template_id: TEMPLATE_B.id, sets: 2 })],
        }),
      );
    });
  });

  it('blocks save and shows an error when no exercises were added', async () => {
    renderWithAuth(<PlanEditor patientId="p-1" templates={[TEMPLATE_A]} initialPlan={null} />);

    fireEvent.click(screen.getByRole('button', { name: /create plan/i }));

    expect(await screen.findByText(/add at least one exercise/i)).toBeInTheDocument();
    expect(api.createPlan).not.toHaveBeenCalled();
  });

  it('shows a field-level error for an out-of-range override and blocks the save', async () => {
    renderWithAuth(<PlanEditor patientId="p-1" templates={[TEMPLATE_A]} initialPlan={null} />);

    fireEvent.click(screen.getByRole('button', { name: /add exercise/i }));
    const item = screen.getByTestId('plan-item-0');
    fireEvent.change(within(item).getByLabelText(/exercise template/i), {
      target: { value: TEMPLATE_A.id },
    });

    const overrideInput = within(item).getByLabelText('targetAngleDeg');
    fireEvent.change(overrideInput, { target: { value: '200' } });

    fireEvent.click(screen.getByRole('button', { name: /create plan/i }));

    // inline field error + summary entry; the API is never called
    expect(await within(item).findByText(/must be 0–180/)).toBeInTheDocument();
    expect(overrideInput).toHaveAttribute('aria-invalid', 'true');
    expect(api.createPlan).not.toHaveBeenCalled();

    // editing the field clears its inline error
    fireEvent.change(overrideInput, { target: { value: '160' } });
    expect(within(item).queryByText(/must be 0–180/)).not.toBeInTheDocument();
  });

  it('marks parameter overrides as clinician-set', async () => {
    renderWithAuth(<PlanEditor patientId="p-1" templates={[TEMPLATE_A]} initialPlan={null} />);
    fireEvent.click(screen.getByRole('button', { name: /add exercise/i }));
    const item = screen.getByTestId('plan-item-0');
    fireEvent.change(within(item).getByLabelText(/exercise template/i), {
      target: { value: TEMPLATE_A.id },
    });
    expect(within(item).getByText('clinician-set')).toBeInTheDocument();
    // bound hints for well-known engine keys (targetAngleDeg + minAngleDeg)
    expect(within(item).getAllByText('0–180°').length).toBeGreaterThanOrEqual(2);
  });
});
