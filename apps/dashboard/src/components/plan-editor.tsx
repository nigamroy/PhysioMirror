'use client';

/**
 * Plan editor — create or update a patient's exercise plan.
 *
 * Each item picks an exercise template; the template's `definition.rules`
 * keys drive the dynamic "parameter override" fields (e.g. minAngleDeg,
 * targetAngleDeg, holdMs). Blank override = template default applies.
 */
import { useState } from 'react';

import { useAuth } from '@/components/auth-provider';
import { ApiError, api } from '@/lib/client';
import { exerciseName, templateRules } from '@/lib/format';
import {
  buildItemsPayload,
  emptyItemForm,
  emptyPlanForm,
  isoDateToday,
  overrideHint,
  planToForm,
  type ItemFieldErrors,
  type PlanFormState,
  type PlanItemForm,
} from '@/lib/plan-form';
import type { ExerciseTemplateOut, PlanOut, PlanStatus, Side } from '@/lib/types';

const SIDES: Side[] = ['left', 'right', 'both'];
const STATUSES: PlanStatus[] = ['draft', 'active', 'completed', 'cancelled'];

const inputCls =
  'w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm focus:border-teal-500 focus:outline-none focus:ring-1 focus:ring-teal-500';
const inputErrorCls = inputCls.replace('border-slate-300', 'border-red-400');
const labelCls = 'block text-xs font-medium text-slate-600';
const errorTextCls = 'mt-1 text-xs text-red-600';

export function PlanEditor({
  patientId,
  templates,
  initialPlan,
  onSaved,
  onCancel,
}: {
  patientId: string;
  templates: ExerciseTemplateOut[];
  /** Existing plan to edit, or null to create a new one. */
  initialPlan: PlanOut | null;
  onSaved?: (plan: PlanOut) => void;
  onCancel?: () => void;
}) {
  const { accessToken } = useAuth();
  const [form, setForm] = useState<PlanFormState>(() =>
    initialPlan ? planToForm(initialPlan) : emptyPlanForm(isoDateToday()),
  );
  const [errors, setErrors] = useState<string[]>([]);
  /** Field-level messages from the last save attempt (inline display). */
  const [fieldErrors, setFieldErrors] = useState<ItemFieldErrors>({});
  const [saving, setSaving] = useState(false);

  const templateById = new Map(templates.map((t) => [t.id, t]));

  function clearFieldError(index: number, field: string) {
    setFieldErrors((prev) => {
      const item = prev[index];
      if (!item || item[field] === undefined) return prev;
      const nextItem = { ...item };
      delete nextItem[field];
      const next = { ...prev };
      if (Object.keys(nextItem).length === 0) delete next[index];
      else next[index] = nextItem;
      return next;
    });
  }

  function patchItem(index: number, patch: Partial<PlanItemForm>) {
    for (const field of Object.keys(patch)) clearFieldError(index, field);
    setForm((prev) => ({
      ...prev,
      items: prev.items.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    }));
  }

  function patchOverride(index: number, key: string, value: string) {
    clearFieldError(index, key);
    setForm((prev) => ({
      ...prev,
      items: prev.items.map((item, i) =>
        i === index ? { ...item, overrides: { ...item.overrides, [key]: value } } : item,
      ),
    }));
  }

  function addItem() {
    setForm((prev) => ({ ...prev, items: [...prev.items, emptyItemForm()] }));
  }

  function removeItem(index: number) {
    setForm((prev) => ({ ...prev, items: prev.items.filter((_, i) => i !== index) }));
  }

  async function handleSave() {
    if (!accessToken || saving) return;
    const {
      items,
      errors: itemErrors,
      fieldErrors: itemFieldErrors,
    } = buildItemsPayload(form.items);
    const metaErrors: string[] = [];
    if (!form.start_date) metaErrors.push('Start date is required');
    const allErrors = [...metaErrors, ...itemErrors];
    setFieldErrors(itemFieldErrors);
    if (allErrors.length > 0 || !items) {
      setErrors(allErrors.length > 0 ? allErrors : ['Plan is incomplete']);
      return;
    }

    setSaving(true);
    setErrors([]);
    try {
      const saved = initialPlan
        ? await api.updatePlan(accessToken, initialPlan.id, {
            start_date: form.start_date,
            end_date: form.end_date || null,
            status: form.status,
            items,
          })
        : await api.createPlan(accessToken, {
            patient_id: patientId,
            start_date: form.start_date,
            end_date: form.end_date || null,
            status: form.status,
            items,
          });
      onSaved?.(saved);
    } catch (err) {
      setErrors([err instanceof ApiError ? err.message : 'Failed to save the plan']);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {/* plan metadata -------------------------------------------------- */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <label htmlFor="plan-start" className={labelCls}>
            Start date
          </label>
          <input
            id="plan-start"
            type="date"
            className={inputCls}
            value={form.start_date}
            onChange={(e) => setForm((p) => ({ ...p, start_date: e.target.value }))}
          />
        </div>
        <div>
          <label htmlFor="plan-end" className={labelCls}>
            End date (optional)
          </label>
          <input
            id="plan-end"
            type="date"
            className={inputCls}
            value={form.end_date}
            onChange={(e) => setForm((p) => ({ ...p, end_date: e.target.value }))}
          />
        </div>
        <div>
          <label htmlFor="plan-status" className={labelCls}>
            Status
          </label>
          <select
            id="plan-status"
            className={inputCls}
            value={form.status}
            onChange={(e) => setForm((p) => ({ ...p, status: e.target.value as PlanStatus }))}
          >
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* items ------------------------------------------------------------ */}
      <div className="flex flex-col gap-4">
        {form.items.map((item, index) => {
          const template = templateById.get(item.exercise_template_id);
          const rules = templateRules(template);
          const itemErrors = fieldErrors[index] ?? {};
          const err = (field: string) =>
            itemErrors[field] !== undefined ? (
              <p role="alert" className={errorTextCls}>
                {itemErrors[field]}
              </p>
            ) : null;
          return (
            <fieldset
              key={index}
              className="rounded-md border border-slate-200 p-4"
              data-testid={`plan-item-${index}`}
            >
              <div className="mb-1 flex items-center justify-between">
                <legend className="sr-only">Exercise {index + 1}</legend>
                <span className="text-sm font-semibold text-slate-800">Exercise {index + 1}</span>
                <button
                  type="button"
                  onClick={() => removeItem(index)}
                  className="text-xs font-medium text-red-600 transition-colors hover:text-red-800"
                >
                  Remove
                </button>
              </div>
              <p className="mb-3 text-xs text-slate-500">
                Exercise parameters — set by the clinician, enforced by the on-device engine.
              </p>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                <div className="col-span-2 sm:col-span-3 lg:col-span-2">
                  <label htmlFor={`item-${index}-template`} className={labelCls}>
                    Exercise template
                  </label>
                  <select
                    id={`item-${index}-template`}
                    className={
                      itemErrors.exercise_template_id !== undefined ? inputErrorCls : inputCls
                    }
                    aria-invalid={itemErrors.exercise_template_id !== undefined || undefined}
                    value={item.exercise_template_id}
                    onChange={(e) =>
                      patchItem(index, { exercise_template_id: e.target.value, overrides: {} })
                    }
                  >
                    <option value="">Select…</option>
                    {templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {exerciseName(t)}
                      </option>
                    ))}
                  </select>
                  {err('exercise_template_id')}
                </div>
                <div>
                  <label htmlFor={`item-${index}-side`} className={labelCls}>
                    Side
                  </label>
                  <select
                    id={`item-${index}-side`}
                    className={inputCls}
                    value={item.side}
                    onChange={(e) => patchItem(index, { side: e.target.value as Side })}
                  >
                    {SIDES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor={`item-${index}-sets`} className={labelCls}>
                    Sets
                  </label>
                  <input
                    id={`item-${index}-sets`}
                    type="number"
                    min={1}
                    max={50}
                    className={itemErrors.sets !== undefined ? inputErrorCls : inputCls}
                    aria-invalid={itemErrors.sets !== undefined || undefined}
                    value={item.sets}
                    onChange={(e) => patchItem(index, { sets: e.target.value })}
                  />
                  {err('sets')}
                </div>
                <div>
                  <label htmlFor={`item-${index}-reps`} className={labelCls}>
                    Reps
                  </label>
                  <input
                    id={`item-${index}-reps`}
                    type="number"
                    min={1}
                    max={200}
                    className={itemErrors.reps !== undefined ? inputErrorCls : inputCls}
                    aria-invalid={itemErrors.reps !== undefined || undefined}
                    value={item.reps}
                    onChange={(e) => patchItem(index, { reps: e.target.value })}
                  />
                  {err('reps')}
                </div>
                <div>
                  <label htmlFor={`item-${index}-hold`} className={labelCls}>
                    Hold (s)
                  </label>
                  <input
                    id={`item-${index}-hold`}
                    type="number"
                    min={0}
                    max={600}
                    step="0.5"
                    className={itemErrors.hold_seconds !== undefined ? inputErrorCls : inputCls}
                    aria-invalid={itemErrors.hold_seconds !== undefined || undefined}
                    value={item.hold_seconds}
                    onChange={(e) => patchItem(index, { hold_seconds: e.target.value })}
                  />
                  {err('hold_seconds')}
                </div>
                <div>
                  <label htmlFor={`item-${index}-freq`} className={labelCls}>
                    Freq / day
                  </label>
                  <input
                    id={`item-${index}-freq`}
                    type="number"
                    min={1}
                    max={20}
                    className={
                      itemErrors.frequency_per_day !== undefined ? inputErrorCls : inputCls
                    }
                    aria-invalid={itemErrors.frequency_per_day !== undefined || undefined}
                    value={item.frequency_per_day}
                    onChange={(e) => patchItem(index, { frequency_per_day: e.target.value })}
                  />
                  {err('frequency_per_day')}
                </div>
              </div>

              {/* dynamic parameter overrides ----------------------------- */}
              {Object.keys(rules).length > 0 ? (
                <div className="mt-4 rounded-md border border-dashed border-slate-300 bg-slate-50 p-3">
                  <p className="mb-2 flex flex-wrap items-center gap-2 text-xs font-medium text-slate-600">
                    Parameter overrides
                    <span className="rounded-full bg-teal-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-teal-800">
                      clinician-set
                    </span>
                    <span className="font-normal text-slate-500">(blank = template default)</span>
                  </p>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                    {Object.entries(rules).map(([key, defaultValue]) => (
                      <div key={key}>
                        <label htmlFor={`item-${index}-ov-${key}`} className={labelCls}>
                          {key}
                        </label>
                        <input
                          id={`item-${index}-ov-${key}`}
                          type="number"
                          step="any"
                          className={itemErrors[key] !== undefined ? inputErrorCls : inputCls}
                          aria-invalid={itemErrors[key] !== undefined || undefined}
                          placeholder={String(defaultValue)}
                          value={item.overrides[key] ?? ''}
                          onChange={(e) => patchOverride(index, key, e.target.value)}
                        />
                        {overrideHint(key) !== null ? (
                          <p className="mt-0.5 text-[10px] text-slate-400">{overrideHint(key)}</p>
                        ) : null}
                        {err(key)}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </fieldset>
          );
        })}

        <button
          type="button"
          onClick={addItem}
          className="self-start rounded-md border border-dashed border-teal-400 px-4 py-2 text-sm font-medium text-teal-700 transition-colors hover:bg-teal-50"
        >
          + Add exercise
        </button>
      </div>

      <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
        The API stores override values as provided — choosing safe clinical limits (angles,
        tolerances, speeds) is the clinician&apos;s responsibility.
      </p>

      {errors.length > 0 ? (
        <ul
          role="alert"
          className="flex flex-col gap-1 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800"
        >
          {errors.map((err) => (
            <li key={err}>{err}</li>
          ))}
        </ul>
      ) : null}

      <div className="flex gap-3">
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="rounded-md bg-teal-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-teal-600 disabled:opacity-50"
        >
          {saving ? 'Saving…' : initialPlan ? 'Save plan' : 'Create plan'}
        </button>
        {onCancel ? (
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100"
          >
            Cancel
          </button>
        ) : null}
      </div>
    </div>
  );
}
