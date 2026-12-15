import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { PlanItemOut } from '../lib/client';
import { PressableScale } from './motion/PressableScale';

interface PlanItemCardProps {
  item: PlanItemOut;
  name: string;
  /** When omitted the card is read-only (caregiver view). */
  onPress?: () => void;
}

/** One plan item: translated name, dose (sets × reps), side, frequency. */
export function PlanItemCard({ item, name, onPress }: PlanItemCardProps) {
  const { t } = useTranslation();

  const body = (
    <>
      <View className="flex-row items-center justify-between">
        <Text className="flex-1 text-lg font-semibold text-slate-900" numberOfLines={2}>
          {name}
        </Text>
        <View className="ml-3 rounded-full bg-sky-100 px-3 py-1">
          <Text className="text-xs font-medium text-sky-800">{t(`side.${item.side}`)}</Text>
        </View>
      </View>
      <Text className="mt-1.5 text-base text-slate-700">
        {t('plan.setsReps', { sets: item.sets, reps: item.reps })}
        {item.hold_seconds > 0 ? ` · ${t('plan.hold', { seconds: item.hold_seconds })}` : ''}
      </Text>
      <Text className="mt-0.5 text-sm text-slate-500">
        {t('plan.perDay', { count: item.frequency_per_day })}
      </Text>
    </>
  );

  const cardClass = 'mb-3 rounded-xl border border-slate-200 bg-white px-4 py-4 shadow-sm';

  if (!onPress) {
    return <View className={cardClass}>{body}</View>;
  }
  return (
    <PressableScale
      accessibilityRole="button"
      onPress={onPress}
      haptic="light"
      scaleTo={0.98}
      className={cardClass}
    >
      {body}
    </PressableScale>
  );
}
