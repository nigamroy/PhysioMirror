import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { PainEntryOut, SessionOut } from '../lib/client';
import { formatDurationMs } from '../lib/format';
import { shareSessionSummary } from '../lib/shareSession';
import { FadeInView } from './motion/FadeInView';
import { PressableScale } from './motion/PressableScale';

/** client.ts doesn't re-export RepResultOut — derive it from SessionOut. */
type RepResultOut = SessionOut['rep_results'][number];

/** Engine violation/feedback codes → the i18n keys the app already ships. */
const VIOLATION_MESSAGE_KEYS: Record<string, string> = {
  ANGLE_BELOW_MIN: 'feedback.safety.angle_below_min',
  ANGLE_ABOVE_MAX: 'feedback.safety.angle_above_max',
  SPEED_EXCEEDED: 'feedback.safety.speed_exceeded',
  SECONDARY_JOINT_OFF: 'feedback.form.keep_straight',
  TRACKING_LOST: 'feedback.form.tracking_lost',
  REP_INCOMPLETE: 'feedback.form.rep_incomplete',
};

function numberField(summary: Record<string, unknown>, key: string): number | null {
  const value = summary[key];
  return typeof value === 'number' ? value : null;
}

function humanizeCode(code: string): string {
  return code
    .replace(/[_-]+/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** One rep-result row: index, peak-angle bar, violation badge. */
function RepRow({ rep, maxPeak }: { rep: RepResultOut; maxPeak: number }) {
  const { t } = useTranslation();
  const peak = rep.peak_angle;
  const widthPct =
    peak !== null && maxPeak > 0 ? Math.max(4, Math.round((100 * peak) / maxPeak)) : 0;
  const hasViolations = !rep.valid || rep.violations.length > 0;

  return (
    <View className="mb-2">
      <View className="flex-row items-center justify-between">
        <Text className="text-sm font-medium text-slate-700">
          {t('engagement.repRow', { index: rep.rep_index })}
        </Text>
        <Text className="text-sm text-slate-600">
          {peak !== null ? `${Math.round(peak)}°` : '—'}
        </Text>
      </View>
      <View className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100">
        <View
          className={`h-full rounded-full ${hasViolations ? 'bg-amber-400' : 'bg-sky-600'}`}
          style={{ width: `${Math.min(100, widthPct)}%` }}
        />
      </View>
    </View>
  );
}

interface SessionDetailPanelProps {
  session: SessionOut;
  /** Pain entries linked to this session (before/after scores + notes). */
  painEntries?: PainEntryOut[];
  /** Resolved exercise display name (falls back to a generic label). */
  exerciseName?: string;
}

/**
 * Full read-only breakdown of one recorded session: meta (time, duration,
 * completion), rep count, ROM range, per-rep peak-angle bars, form
 * corrections and linked pain scores.
 */
export function SessionDetailPanel({
  session,
  painEntries,
  exerciseName,
}: SessionDetailPanelProps) {
  const { t } = useTranslation();
  const started = new Date(session.started_at);
  const ended = session.ended_at !== null ? new Date(session.ended_at) : null;
  const durationMs =
    ended !== null && !Number.isNaN(started.getTime()) && !Number.isNaN(ended.getTime())
      ? ended.getTime() - started.getTime()
      : null;

  const completedReps = numberField(session.summary, 'completedReps');
  const targetReps = numberField(session.summary, 'targetReps');

  const reps = [...session.rep_results].sort((a, b) => a.rep_index - b.rep_index);
  const peaks = reps.map((r) => r.peak_angle).filter((v): v is number => v !== null);
  const summaryPeak = numberField(session.summary, 'peakAngleDeg');
  const romMax = peaks.length > 0 ? Math.max(...peaks) : summaryPeak;
  const romMin = peaks.length > 0 ? Math.min(...peaks) : summaryPeak;

  // Form corrections: prefer the server-stored per-code counts, else derive
  // them from the per-rep violation lists.
  const rawCounts = session.summary['formViolationCounts'];
  const violationCounts: Record<string, number> = {};
  if (rawCounts !== null && typeof rawCounts === 'object' && !Array.isArray(rawCounts)) {
    for (const [code, count] of Object.entries(rawCounts)) {
      if (typeof count === 'number' && count > 0) violationCounts[code] = count;
    }
  }
  if (Object.keys(violationCounts).length === 0) {
    for (const rep of reps) {
      for (const code of rep.violations) {
        if (typeof code === 'string') {
          violationCounts[code] = (violationCounts[code] ?? 0) + 1;
        }
      }
    }
  }

  const painBefore = painEntries?.find((e) => e.timing === 'before');
  const painAfter = painEntries?.find((e) => e.timing === 'after');
  // The card renders when any linked entry carries a note OR a location.
  const notedEntries = (painEntries ?? []).filter(
    (e) => (e.note !== null && e.note !== '') || e.location != null,
  );

  return (
    <View>
      {/* meta card */}
      <FadeInView index={0} className="rounded-xl border border-slate-200 bg-white p-4">
        <View className="flex-row items-center justify-between">
          <Text className="flex-1 text-lg font-semibold text-slate-900">
            {exerciseName ?? t('engagement.sessionFallback')}
          </Text>
          <Text
            className={`ml-3 text-xs font-semibold ${
              session.completed ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            {session.completed ? t('sessions.completed') : t('sessions.incomplete')}
          </Text>
        </View>
        {/* OS share sheet — formatted plain-text summary of this session. */}
        <PressableScale
          testID="share-summary"
          accessibilityRole="button"
          onPress={() => {
            void shareSessionSummary(t, session, {
              exerciseName: exerciseName ?? t('engagement.sessionFallback'),
              painEntries,
            });
          }}
          haptic="light"
          scaleTo={0.96}
          className="mt-3 min-h-[44px] items-center justify-center rounded-lg border border-sky-700 bg-sky-50 px-3"
        >
          <Text className="text-sm font-semibold text-sky-800">{t('share.button')}</Text>
        </PressableScale>
        <Text className="mt-1 text-sm text-slate-500">
          {Number.isNaN(started.getTime()) ? '—' : started.toLocaleString()}
        </Text>
        {durationMs !== null ? (
          <Text className="mt-1 text-sm text-slate-600">
            {t('engagement.durationLabel')}: {formatDurationMs(durationMs)}
          </Text>
        ) : null}
        {completedReps !== null && targetReps !== null ? (
          <Text className="mt-1 text-sm text-slate-600">
            {t('sessions.reps', { completed: completedReps, target: targetReps })}
          </Text>
        ) : null}
        {romMin !== null && romMax !== null ? (
          <Text className="mt-1 text-sm text-slate-600">
            {t('engagement.romRange', {
              min: Math.round(romMin),
              max: Math.round(romMax),
            })}
          </Text>
        ) : null}
        {painBefore || painAfter ? (
          <Text className="mt-1 text-sm text-slate-600">
            {t('engagement.painChange', {
              before: painBefore?.score ?? '–',
              after: painAfter?.score ?? '–',
            })}
          </Text>
        ) : null}
      </FadeInView>

      {/* per-rep bars */}
      <Text className="mt-5 text-base font-semibold text-slate-800">
        {t('engagement.repsTitle')}
      </Text>
      <FadeInView index={1} className="mt-2 rounded-xl border border-slate-200 bg-white p-4">
        {reps.length === 0 ? (
          <Text className="py-2 text-center text-sm text-slate-500">
            {t('engagement.noRepData')}
          </Text>
        ) : (
          reps.map((rep) => (
            <RepRow
              key={rep.id}
              rep={rep}
              maxPeak={romMax !== null && romMax > 0 ? romMax : Math.max(...peaks, 1)}
            />
          ))
        )}
      </FadeInView>

      {/* form corrections */}
      <Text className="mt-5 text-base font-semibold text-slate-800">
        {t('engagement.violationsTitle')}
      </Text>
      <FadeInView index={2} className="mt-2 rounded-xl border border-slate-200 bg-white p-4">
        {Object.keys(violationCounts).length === 0 ? (
          <Text className="py-2 text-center text-sm text-slate-500">
            {t('engagement.noViolations')}
          </Text>
        ) : (
          Object.entries(violationCounts).map(([code, count]) => {
            const key = VIOLATION_MESSAGE_KEYS[code];
            return (
              <View key={code} className="mb-2 flex-row items-start justify-between">
                <Text className="flex-1 pr-3 text-sm text-slate-700">
                  {key ? t(key) : humanizeCode(code)}
                </Text>
                <Text className="text-sm font-semibold text-amber-700">×{count}</Text>
              </View>
            );
          })
        )}
      </FadeInView>

      {/* pain notes + body locations, when the patient left any */}
      {notedEntries.length > 0 ? (
        <FadeInView index={3} className="mt-5 rounded-xl border border-slate-200 bg-white p-4">
          {notedEntries.map((entry) => (
            <View key={entry.id} className="mb-1">
              <Text className="text-sm font-medium text-slate-700">
                {t(`pain.${entry.timing === 'adhoc' ? 'adhocTitle' : `${entry.timing}Title`}`, {
                  defaultValue: entry.timing,
                })}
              </Text>
              {entry.location != null ? (
                <Text className="text-xs text-slate-500">
                  {t('pain.locationLabel')}:{' '}
                  {t(`pain.locations.${entry.location}`, { defaultValue: entry.location })}
                </Text>
              ) : null}
              {entry.note !== null && entry.note !== '' ? (
                <Text className="text-sm text-slate-600">{entry.note}</Text>
              ) : null}
            </View>
          ))}
        </FadeInView>
      ) : null}
    </View>
  );
}
