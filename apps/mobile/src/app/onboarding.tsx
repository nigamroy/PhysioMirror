import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { OnboardingPager, type OnboardingPage } from '../components/guide/OnboardingPager';
import { PrimaryButton } from '../components/PrimaryButton';
import { markOnboardingSeen } from '../lib/onboarding';

const PAGE_IMAGES = [
  require('../../assets/illustrations/onboarding-1.png'),
  require('../../assets/illustrations/onboarding-2.png'),
  require('../../assets/illustrations/onboarding-3.png'),
  require('../../assets/illustrations/onboarding-4.png'),
];

const ZERO_INSETS = { top: 0, bottom: 0, left: 0, right: 0 };

/**
 * First-launch onboarding: four swipeable slides covering camera setup,
 * on-device tracking, the clinician link and privacy. 'Skip' and the
 * final 'Get started' both write the seen flag and leave the pager —
 * home's one-shot redirect never fires again afterwards.
 */
export default function OnboardingScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets() ?? ZERO_INSETS;
  const [index, setIndex] = useState(0);
  const listRef = useRef<FlatList<OnboardingPage>>(null);

  const pages: OnboardingPage[] = PAGE_IMAGES.map((image, i) => ({
    image,
    title: t(`guide.onboarding.page${i + 1}Title`),
    body: t(`guide.onboarding.page${i + 1}Body`),
  }));
  const isLast = index >= pages.length - 1;

  const leave = () => {
    void markOnboardingSeen().then(() => {
      // `canGoBack` is optional on the mocked router — fall back to /home.
      if (typeof router.canGoBack === 'function' && router.canGoBack()) router.back();
      else router.replace('/home');
    });
  };

  const next = () => {
    if (isLast) {
      leave();
      return;
    }
    const target = index + 1;
    setIndex(target);
    listRef.current?.scrollToIndex({ index: target, animated: true });
  };

  return (
    <View
      className="flex-1 bg-slate-50"
      style={{ paddingTop: insets.top + 8, paddingBottom: insets.bottom + 16 }}
    >
      <View className="flex-row justify-end px-5">
        <Pressable
          testID="onboarding-skip"
          accessibilityRole="button"
          onPress={leave}
          className="rounded-lg px-3 py-2"
        >
          <Text className="text-base font-medium text-slate-500">{t('guide.onboarding.skip')}</Text>
        </Pressable>
      </View>

      <OnboardingPager
        testID="onboarding-pager"
        pages={pages}
        listRef={listRef}
        onPageChange={setIndex}
      />

      <View className="mt-6 px-5">
        <PrimaryButton
          testID="onboarding-next"
          label={isLast ? t('guide.onboarding.getStarted') : t('guide.onboarding.next')}
          onPress={next}
        />
      </View>
    </View>
  );
}
