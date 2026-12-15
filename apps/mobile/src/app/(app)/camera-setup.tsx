import { router } from 'expo-router';
import { useState } from 'react';
import { Image, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { ChecklistRow } from '../../components/guide/ChecklistRow';
import { PrimaryButton } from '../../components/PrimaryButton';
import { Screen } from '../../components/Screen';
import { useRoleGuard } from '../../hooks/useRoleGuard';

const CHECKLIST_ITEMS = ['distance', 'body', 'lighting', 'surface', 'battery'] as const;
type ChecklistItem = (typeof CHECKLIST_ITEMS)[number];

/**
 * Pre-flight camera checklist: illustrated, tap-to-check rows covering
 * distance, framing, lighting, phone placement and battery. Checks are
 * session-only — the list is a reminder, not a persisted form.
 */
export default function CameraSetupScreen() {
  const { t } = useTranslation();
  const allowed = useRoleGuard(['patient', 'self_user']);
  const [checked, setChecked] = useState<ReadonlySet<ChecklistItem>>(new Set());

  if (!allowed) return null;

  const toggle = (item: ChecklistItem) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(item)) next.delete(item);
      else next.add(item);
      return next;
    });

  const allChecked = CHECKLIST_ITEMS.every((item) => checked.has(item));

  return (
    <Screen>
      <View className="mt-4 flex-row items-center">
        <Text
          className="text-base font-semibold text-sky-700"
          onPress={() => router.back()}
          accessibilityRole="button"
          testID="camera-setup-back"
        >
          {`‹ ${t('common.back')}`}
        </Text>
      </View>
      <Text className="mt-2 text-2xl font-bold text-slate-900">{t('guide.cameraSetup.title')}</Text>
      <Text className="mt-1 text-sm text-slate-500">{t('guide.cameraSetup.subtitle')}</Text>

      <Image
        source={require('../../../assets/illustrations/onboarding-1.png')}
        className="mt-4 h-44 w-full self-center"
        resizeMode="contain"
        accessibilityIgnoresInvertColors
      />

      <View className="mt-4">
        {CHECKLIST_ITEMS.map((item) => (
          <ChecklistRow
            key={item}
            testID={`setup-check-${item}`}
            checked={checked.has(item)}
            onToggle={() => toggle(item)}
            title={t(`guide.cameraSetup.items.${item}.title`)}
            body={t(`guide.cameraSetup.items.${item}.body`)}
          />
        ))}
      </View>

      {allChecked ? (
        <View
          testID="setup-ready"
          className="mt-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3"
        >
          <Text className="text-center text-sm font-medium text-emerald-800">
            {t('guide.cameraSetup.readyHint')}
          </Text>
        </View>
      ) : (
        <View className="mt-2 rounded-xl bg-slate-100 px-4 py-3">
          <Text className="text-center text-sm text-slate-600">
            {t('guide.cameraSetup.startHint')}
          </Text>
        </View>
      )}

      <View className="mt-4">
        <PrimaryButton
          testID="camera-setup-done"
          label={t('guide.cameraSetup.done')}
          variant="ghost"
          onPress={() => router.back()}
        />
      </View>
    </Screen>
  );
}
