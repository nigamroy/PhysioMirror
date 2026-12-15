import { Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useOutboxPending } from '../hooks/useOutboxPending';
import { getSyncEngine } from '../lib/outbox';

/**
 * Small "waiting to sync" badge — hidden when the outbox is empty.
 * Tapping it forces a retry pass (resets dead-lettered rows).
 */
export function SyncBadge() {
  const { t } = useTranslation();
  const pending = useOutboxPending();

  if (pending === 0) return null;

  return (
    <Pressable
      testID="sync-badge"
      accessibilityRole="button"
      onPress={() => {
        void getSyncEngine().retryAll();
      }}
      className="mt-3"
    >
      <View className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2">
        <Text className="text-sm font-medium text-amber-900">
          {t('sync.pendingBadge', { count: pending })}
        </Text>
      </View>
    </Pressable>
  );
}
