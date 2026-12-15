import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { SessionOut } from '../lib/client';
import { FadeInView } from './motion/FadeInView';

function numberField(summary: Record<string, unknown>, key: string): number | null {
  const value = summary[key];
  return typeof value === 'number' ? value : null;
}

/** One row of the read-only session history (caregiver view). */
export function SessionRow({ session, index = 0 }: { session: SessionOut; index?: number }) {
  const { t } = useTranslation();
  const started = new Date(session.started_at);
  const completedReps = numberField(session.summary, 'completedReps');
  const targetReps = numberField(session.summary, 'targetReps');
  const peakAngle = numberField(session.summary, 'peakAngleDeg');

  return (
    <FadeInView
      index={index}
      className="mb-2 rounded-xl border border-slate-200 bg-white px-4 py-3"
    >
      <View className="flex-row items-center justify-between">
        <Text className="text-base font-medium text-slate-900">
          {Number.isNaN(started.getTime()) ? '—' : started.toLocaleString()}
        </Text>
        <Text
          className={`text-xs font-semibold ${
            session.completed ? 'text-emerald-700' : 'text-amber-700'
          }`}
        >
          {session.completed ? t('sessions.completed') : t('sessions.incomplete')}
        </Text>
      </View>
      {completedReps !== null && targetReps !== null ? (
        <Text className="mt-1 text-sm text-slate-600">
          {t('sessions.reps', { completed: completedReps, target: targetReps })}
        </Text>
      ) : null}
      {peakAngle !== null ? (
        <Text className="text-sm text-slate-600">
          {t('sessions.peakAngle', { angle: peakAngle })}
        </Text>
      ) : null}
    </FadeInView>
  );
}
