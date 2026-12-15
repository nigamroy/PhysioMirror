import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Pressable, RefreshControl, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { MessageView } from '../../components/MessageView';
import { Screen } from '../../components/Screen';
import { useRoleGuard } from '../../hooks/useRoleGuard';
import { listNudges, markNudgeRead, type NudgeKind, type NudgeOut } from '../../lib/client';

/** Kind → accent colour + glyph. Text glyphs, not emoji — safe on every font. */
const KIND_STYLE: Record<NudgeKind, { bg: string; glyph: string }> = {
  encouragement: { bg: '#0d9488', glyph: '♥' },
  check_in: { bg: '#0284c7', glyph: '✓' },
  form_tip: { bg: '#d97706', glyph: '✎' },
};

/** One nudge card: kind badge, body, author + timestamp, unread state. */
function NudgeRow({ nudge, onOpen }: { nudge: NudgeOut; onOpen: (nudge: NudgeOut) => void }) {
  const { t } = useTranslation();
  const unread = nudge.read_at === null;
  const kind = KIND_STYLE[nudge.kind] ?? KIND_STYLE.check_in;
  const created = new Date(nudge.created_at);
  return (
    <Pressable
      testID={`nudge-${nudge.id}`}
      accessibilityRole="button"
      onPress={() => onOpen(nudge)}
      className={`mb-3 flex-row rounded-xl border p-4 ${
        unread ? 'border-sky-300 bg-sky-50' : 'border-slate-200 bg-white'
      }`}
    >
      <View
        style={{ backgroundColor: kind.bg }}
        className="h-10 w-10 items-center justify-center rounded-full"
      >
        <Text style={{ color: '#ffffff', fontSize: 16, fontWeight: '700' }}>{kind.glyph}</Text>
      </View>
      <View className="ml-3 flex-1">
        <View className="flex-row items-center justify-between">
          <Text className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            {t(`nudges.kinds.${nudge.kind}`, { defaultValue: nudge.kind })}
          </Text>
          {unread ? (
            <View
              testID={`nudge-unread-${nudge.id}`}
              className="h-2.5 w-2.5 rounded-full bg-sky-600"
            />
          ) : null}
        </View>
        <Text
          className={`mt-1 text-base ${unread ? 'font-semibold text-slate-900' : 'text-slate-700'}`}
        >
          {nudge.body}
        </Text>
        <Text className="mt-1 text-xs text-slate-500">
          {t('nudges.from', { name: nudge.author_name })} ·{' '}
          {Number.isNaN(created.getTime()) ? '' : created.toLocaleString()}
        </Text>
      </View>
    </Pressable>
  );
}

/**
 * Nudge inbox — the patient's care-team messages (encouragements, check-ins,
 * form tips). Newest first; tapping a card marks it read (idempotent POST).
 * Polls every 15 s while mounted (the route only exists while focused) and
 * supports pull-to-refresh.
 */
export default function NotificationsScreen() {
  const { t } = useTranslation();
  const allowed = useRoleGuard(['patient', 'self_user']);
  const queryClient = useQueryClient();

  const nudges = useQuery({
    queryKey: ['nudges'],
    queryFn: () => listNudges(),
    enabled: allowed,
    refetchInterval: 15_000,
  });

  const markRead = useMutation({
    mutationFn: (id: string) => markNudgeRead(id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['nudges'] }),
  });

  if (!allowed) return null;

  const open = (nudge: NudgeOut) => {
    if (nudge.read_at === null) markRead.mutate(nudge.id);
  };

  return (
    <Screen
      refreshControl={
        <RefreshControl
          refreshing={nudges.isRefetching}
          onRefresh={() => {
            void nudges.refetch();
          }}
        />
      }
    >
      <View className="mt-2 flex-row items-center justify-between">
        <Text className="text-2xl font-bold text-slate-900">{t('nudges.title')}</Text>
        <Pressable
          testID="nudges-back"
          accessibilityRole="button"
          onPress={() => router.back()}
          className="rounded-lg px-3 py-2"
        >
          <Text className="text-base font-medium text-sky-700">{t('common.back')}</Text>
        </Pressable>
      </View>

      <View className="mt-4">
        {nudges.isLoading ? (
          <MessageView loading title={t('common.loading')} />
        ) : nudges.isError ? (
          <MessageView
            title={t('common.error')}
            retryLabel={t('common.retry')}
            onRetry={() => {
              void nudges.refetch();
            }}
          />
        ) : (nudges.data ?? []).length === 0 ? (
          <MessageView body={t('nudges.empty')} />
        ) : (
          (nudges.data ?? []).map((nudge) => (
            <NudgeRow key={nudge.id} nudge={nudge} onOpen={open} />
          ))
        )}
      </View>
    </Screen>
  );
}
