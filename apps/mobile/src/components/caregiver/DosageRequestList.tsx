import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { DosageRequestOut, DosageRequestStatus } from '../../lib/client';

const STATUS_STYLE: Record<DosageRequestStatus, { badge: string; text: string; dot: string }> = {
  pending: { badge: 'bg-amber-100', text: 'text-amber-800', dot: 'bg-amber-500' },
  approved: { badge: 'bg-emerald-100', text: 'text-emerald-800', dot: 'bg-emerald-500' },
  rejected: { badge: 'bg-red-100', text: 'text-red-800', dot: 'bg-red-500' },
};

const FIELD_LABELS: Record<string, string> = {
  sets: 'plan.sets',
  reps: 'plan.reps',
  frequency_per_day: 'dosage.frequency',
  hold_seconds: 'dosage.holdSeconds',
};

export interface DosageRequestListProps {
  requests: DosageRequestOut[];
}

/**
 * Read-only list of the caregiver's dosage-change requests (D4): each row
 * shows the requested dose fields, an optional note, the request date and
 * a status badge — status is conveyed by text + colored dot, never color
 * alone. Ordering comes from the API (newest first).
 */
export function DosageRequestList({ requests }: DosageRequestListProps) {
  const { t } = useTranslation();

  return (
    <View>
      {requests.map((request) => {
        const style = STATUS_STYLE[request.status] ?? STATUS_STYLE.pending;
        const fields = Object.entries(request.field_changes);
        const created = new Date(request.created_at);
        return (
          <View
            key={request.id}
            testID={`dosage-request-${request.id}`}
            className="mb-2 rounded-xl border border-slate-200 bg-white px-4 py-3"
          >
            <View className="flex-row items-center justify-between">
              <Text className="text-sm text-slate-500">
                {Number.isNaN(created.getTime()) ? '—' : created.toLocaleString()}
              </Text>
              <View className={`flex-row items-center rounded-full px-2.5 py-1 ${style.badge}`}>
                <View className={`mr-1.5 h-1.5 w-1.5 rounded-full ${style.dot}`} />
                <Text className={`text-xs font-semibold ${style.text}`}>
                  {t(`dosage.status.${request.status}`)}
                </Text>
              </View>
            </View>
            <Text className="mt-1.5 text-base text-slate-800">
              {fields
                .map(([field, value]) => `${t(FIELD_LABELS[field] ?? field)} ${value}`)
                .join(' · ')}
            </Text>
            {request.note ? (
              <Text className="mt-1 text-sm italic text-slate-600">“{request.note}”</Text>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}
