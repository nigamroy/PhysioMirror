import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { DisclaimerBanner } from '../components/DisclaimerBanner';
import { PrimaryButton } from '../components/PrimaryButton';
import { Screen } from '../components/Screen';
import { useAuth } from '../context/AuthContext';
import { homeRouteForRole } from '../hooks/useRoleGuard';
import { hasAcceptedConsent } from '../lib/consent';

/**
 * Entry gate — decides where the user lands:
 *   no consent recorded        → /consent
 *   signed out                 → /login
 *   patient / self_user        → /home
 *   caregiver                  → /caregiver
 *   clinician/admin            → stays here with a "use the web dashboard" note
 * While deciding it shows a splash with the persistent disclaimer.
 */
export default function IndexGate() {
  const { t } = useTranslation();
  const { status, user, signOut } = useAuth();
  const [consentAccepted, setConsentAccepted] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    void hasAcceptedConsent().then((accepted) => {
      if (!cancelled) setConsentAccepted(accepted);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (consentAccepted === null || status === 'restoring') return;
    if (!consentAccepted) {
      router.replace('/consent');
      return;
    }
    if (status === 'signedOut') {
      router.replace('/login');
      return;
    }
    const role = user?.user.role;
    if (role === 'patient' || role === 'caregiver' || role === 'self_user') {
      router.replace(homeRouteForRole(role));
    }
    // clinician/admin fall through — the notice below stays on screen.
  }, [consentAccepted, status, user]);

  const deciding = consentAccepted === null || status === 'restoring';
  const isStaff = user && (user.user.role === 'clinician' || user.user.role === 'admin');

  if (!deciding && isStaff) {
    return (
      <Screen>
        <View className="flex-1 justify-center">
          <Text className="text-center text-2xl font-bold text-slate-900">
            {t('auth.clinicianNoticeTitle')}
          </Text>
          <Text className="mt-3 text-center text-base text-slate-600">
            {t('auth.clinicianNoticeBody')}
          </Text>
          <View className="mt-6">
            <PrimaryButton
              label={t('auth.signOut')}
              variant="ghost"
              onPress={() => {
                void signOut().then(() => router.replace('/login'));
              }}
            />
          </View>
          <DisclaimerBanner />
        </View>
      </Screen>
    );
  }

  return (
    <View className="flex-1 items-center justify-center bg-white px-6">
      <Text className="text-3xl font-bold text-slate-900">{t('app.name')}</Text>
      <Text className="mt-2 text-center text-base text-slate-600">{t('app.tagline')}</Text>
      <DisclaimerBanner />
    </View>
  );
}
