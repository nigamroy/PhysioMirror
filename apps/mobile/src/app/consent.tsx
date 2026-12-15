import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { DisclaimerBanner } from '../components/DisclaimerBanner';
import { PrimaryButton } from '../components/PrimaryButton';
import { Screen } from '../components/Screen';
import { useAuth } from '../context/AuthContext';
import { homeRouteForRole } from '../hooks/useRoleGuard';
import { recordConsentLocally, syncPendingConsent } from '../lib/consent';
import { selectionChanged } from '../lib/haptics';

const CONSENT_POINTS = [
  'consent.pointMetrics',
  'consent.pointNoVideo',
  'consent.pointSharing',
] as const;

/**
 * First-launch disclaimer + consent. Acceptance is recorded locally
 * immediately; the server record (POST /api/v1/consents) is sent when a
 * session exists — `syncPendingConsent` retries on each sign-in/launch if
 * the device was offline.
 */
export default function ConsentScreen() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showHint, setShowHint] = useState(false);
  // router.replace unmounts this screen — the finally-block's setBusy must
  // not run on an unmounted component (dev-mode warning).
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  const accept = async () => {
    if (!agreed) {
      setShowHint(true);
      return;
    }
    setBusy(true);
    try {
      await recordConsentLocally();
      if (user) await syncPendingConsent();
      router.replace(user ? homeRouteForRole(user.user.role) : '/login');
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  return (
    <Screen>
      <Image
        testID="consent-hero"
        source={require('../../assets/illustrations/consent-hero.png')}
        className="mt-2 h-44 w-full self-center"
        resizeMode="contain"
        accessibilityLabel={t('consent.title')}
      />
      <Text className="mt-4 text-2xl font-bold text-slate-900">{t('consent.title')}</Text>
      <Text className="mt-3 text-base leading-6 text-slate-700">{t('consent.intro')}</Text>

      <Text className="mt-5 text-base font-semibold text-slate-800">
        {t('consent.collectTitle')}
      </Text>
      {CONSENT_POINTS.map((key) => (
        <View key={key} className="mt-2 flex-row">
          <Text className="mr-2 text-base text-slate-500">•</Text>
          <Text className="flex-1 text-base text-slate-700">{t(key)}</Text>
        </View>
      ))}

      <Pressable
        testID="consent-checkbox"
        accessibilityRole="checkbox"
        accessibilityState={{ checked: agreed }}
        onPress={() => {
          selectionChanged();
          setAgreed((prev) => !prev);
          setShowHint(false);
        }}
        className="mt-6 flex-row items-center"
      >
        <View
          className={`mr-3 h-6 w-6 items-center justify-center rounded-md border-2 ${
            agreed ? 'border-sky-700 bg-sky-700' : 'border-slate-400 bg-white'
          }`}
        >
          {agreed ? <Text className="text-sm font-bold text-white">✓</Text> : null}
        </View>
        <Text className="flex-1 text-base font-medium text-slate-800">{t('consent.agree')}</Text>
      </Pressable>

      {showHint ? <Text className="mt-2 text-sm text-red-700">{t('consent.required')}</Text> : null}

      <View className="mt-6">
        <PrimaryButton
          testID="consent-accept"
          label={t('consent.accept')}
          loading={busy}
          onPress={() => {
            void accept();
          }}
        />
      </View>

      <DisclaimerBanner />
    </Screen>
  );
}
