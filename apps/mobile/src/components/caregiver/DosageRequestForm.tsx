import { useState } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { DosageFieldChanges, PlanItemOut } from '../../lib/client';
import { getSyncEngine } from '../../lib/outbox';
import { FormField } from '../FormField';
import { PrimaryButton } from '../PrimaryButton';

/**
 * Bounds for the caregiver-editable dose fields (D4: logistics-only — a
 * request goes to the clinician queue, never edits the plan directly).
 */
const FIELD_BOUNDS = {
  sets: { min: 1, max: 20 },
  reps: { min: 1, max: 99 },
  frequency_per_day: { min: 1, max: 10 },
  hold_seconds: { min: 0, max: 120 },
} as const;

type DoseField = keyof typeof FIELD_BOUNDS;
type Outcome = 'editing' | 'sent' | 'queued';

export interface DosageRequestFormProps {
  /** The plan item the request targets — fields start at its current dose. */
  item: PlanItemOut;
  /** Linked patient the request is filed under (path param). */
  patientId: string;
  /** Called when the caregiver dismisses the form (cancel or after send). */
  onClose: () => void;
}

/** Server-side note cap (DosageRequestCreate.note max_length). */
const NOTE_MAX = 500;

function digitsOnly(text: string): string {
  return text.replace(/[^0-9]/g, '').slice(0, 3);
}

/**
 * "Request change" form: the caregiver proposes new values for a plan
 * item's dose; only fields that differ from the current item are sent in
 * `field_changes`. The request goes through the offline outbox — offline
 * submits queue locally and sync later (retry idempotent via the
 * outbox-stamped client_request_id).
 */
export function DosageRequestForm({ item, patientId, onClose }: DosageRequestFormProps) {
  const { t } = useTranslation();
  const [values, setValues] = useState<Record<DoseField, string>>({
    sets: String(item.sets),
    reps: String(item.reps),
    frequency_per_day: String(item.frequency_per_day),
    hold_seconds: String(item.hold_seconds),
  });
  const [note, setNote] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>('editing');

  const parsed = (field: DoseField): number | null => {
    if (values[field] === '') return null;
    const n = Number.parseInt(values[field], 10);
    const { min, max } = FIELD_BOUNDS[field];
    return Number.isInteger(n) && n >= min && n <= max ? n : null;
  };

  const changes = (): DosageFieldChanges | null => {
    const current: Record<DoseField, number> = {
      sets: item.sets,
      reps: item.reps,
      frequency_per_day: item.frequency_per_day,
      hold_seconds: item.hold_seconds,
    };
    const diff: DosageFieldChanges = {};
    for (const field of Object.keys(FIELD_BOUNDS) as DoseField[]) {
      const value = parsed(field);
      if (value === null) return null; // out of bounds / empty
      if (value !== current[field]) diff[field] = value;
    }
    return diff;
  };

  const diff = changes();
  const canSubmit = diff !== null && Object.keys(diff).length > 0 && !busy;

  const submit = async () => {
    if (diff === null) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setBusy(true);
    try {
      const result = await getSyncEngine().enqueueAndSync('dosage_request', {
        patient_id: patientId,
        plan_item_id: item.id,
        field_changes: diff,
        note: note.trim() || null,
      });
      // null → stayed queued (offline); the row syncs on the next trigger.
      setOutcome(result === null ? 'queued' : 'sent');
    } finally {
      setBusy(false);
    }
  };

  const setField = (field: DoseField) => (text: string) =>
    setValues((prev) => ({ ...prev, [field]: digitsOnly(text) }));

  return (
    <View
      testID="dosage-request-form"
      className="mb-3 rounded-xl border border-sky-200 bg-sky-50 px-4 py-4"
    >
      {outcome !== 'editing' ? (
        <View>
          <Text className="text-base font-semibold text-emerald-800" accessibilityRole="alert">
            {outcome === 'sent' ? t('dosage.sent') : t('dosage.queued')}
          </Text>
          <View className="mt-3">
            <PrimaryButton
              testID="dosage-close"
              label={t('common.back')}
              variant="ghost"
              onPress={onClose}
            />
          </View>
        </View>
      ) : (
        <>
          <Text className="text-base font-semibold text-slate-900">{t('dosage.formTitle')}</Text>
          <Text className="mt-1 text-sm text-slate-600">{t('dosage.formIntro')}</Text>

          <View className="mt-3 flex-row gap-3">
            <View className="flex-1">
              <FormField
                testID="dosage-sets"
                label={t('plan.sets')}
                value={values.sets}
                onChangeText={setField('sets')}
                keyboardType="number-pad"
              />
            </View>
            <View className="flex-1">
              <FormField
                testID="dosage-reps"
                label={t('plan.reps')}
                value={values.reps}
                onChangeText={setField('reps')}
                keyboardType="number-pad"
              />
            </View>
          </View>
          <View className="flex-row gap-3">
            <View className="flex-1">
              <FormField
                testID="dosage-frequency"
                label={t('dosage.frequency')}
                value={values.frequency_per_day}
                onChangeText={setField('frequency_per_day')}
                keyboardType="number-pad"
              />
            </View>
            <View className="flex-1">
              <FormField
                testID="dosage-hold"
                label={t('dosage.holdSeconds')}
                value={values.hold_seconds}
                onChangeText={setField('hold_seconds')}
                keyboardType="number-pad"
              />
            </View>
          </View>
          <FormField
            testID="dosage-note"
            label={t('dosage.note')}
            value={note}
            onChangeText={(text) => setNote(text.slice(0, NOTE_MAX))}
            autoCapitalize="sentences"
          />

          {invalid ? (
            <Text className="mb-3 text-sm text-red-700" accessibilityRole="alert">
              {t('dosage.invalid')}
            </Text>
          ) : null}
          {diff !== null && Object.keys(diff).length === 0 ? (
            <Text className="mb-3 text-sm text-slate-500">{t('dosage.noChanges')}</Text>
          ) : null}

          <PrimaryButton
            testID="dosage-submit"
            label={t('dosage.submit')}
            loading={busy}
            disabled={!canSubmit}
            onPress={() => {
              void submit();
            }}
          />
          <View className="mt-2">
            <PrimaryButton
              testID="dosage-cancel"
              label={t('common.cancel')}
              variant="ghost"
              onPress={onClose}
            />
          </View>
        </>
      )}
    </View>
  );
}
