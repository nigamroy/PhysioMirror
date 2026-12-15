import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Shimmer } from '../../components/motion/Shimmer';
import { PrimaryButton } from '../../components/PrimaryButton';
import { Screen } from '../../components/Screen';
import { SettingRow } from '../../components/SettingRow';
import { SettingSection } from '../../components/SettingSection';
import { useAuth } from '../../context/AuthContext';
import {
  confirmAndDeleteAccount,
  latestConsent,
  listConsents,
  shareAccountExport,
} from '../../lib/account';
import { hasAcceptedConsent } from '../../lib/consent';
import { success } from '../../lib/haptics';

/** Localized timestamp for a consent record; '—' when it can't be parsed. */
function formatTimestamp(iso: string, locale: string): string {
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? '—' : parsed.toLocaleString(locale);
}

/**
 * Account & privacy detail: who is signed in, what the app collects, the
 * recorded research-consent entry, and the data actions (export / delete).
 * Reached from Settings → Privacy.
 */
export default function AccountScreen() {
  const { t, i18n } = useTranslation();
  const { user, signOut } = useAuth();
  const [exporting, setExporting] = useState(false);
  const [localConsent, setLocalConsent] = useState<boolean | null>(null);

  const consents = useQuery({ queryKey: ['consents'], queryFn: listConsents, retry: false });
  // Async actions can resolve after the user backs out — no setState then.
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  // Local fallback for offline / API failure — the consent flag is stored
  // on-device before sign-in (see lib/consent.ts).
  useEffect(() => {
    let cancelled = false;
    void hasAcceptedConsent().then((value) => {
      if (!cancelled) setLocalConsent(value);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const record = consents.data ? latestConsent(consents.data) : null;

  const doExport = async () => {
    setExporting(true);
    try {
      await shareAccountExport();
      success();
    } catch {
      Alert.alert(t('common.error'));
    } finally {
      if (mounted.current) setExporting(false);
    }
  };

  return (
    <Screen>
      <View className="mt-4 flex-row items-center">
        <Text
          className="text-base font-semibold text-sky-700"
          onPress={() => router.back()}
          accessibilityRole="button"
          testID="account-back"
        >
          {`‹ ${t('common.back')}`}
        </Text>
      </View>
      <Text className="mt-2 text-2xl font-bold text-slate-900">{t('account.title')}</Text>

      <SettingSection title={t('settings.account')} index={0}>
        {user ? (
          <>
            <SettingRow label={t('account.email')} description={user.user.email} showDivider />
            <SettingRow
              label={t('account.role')}
              description={t(`account.roles.${user.user.role}`)}
            />
          </>
        ) : null}
      </SettingSection>

      <SettingSection title={t('account.privacySection')} index={1}>
        <SettingRow label={t('account.privacyNoVideo')} showDivider />
        <SettingRow label={t('account.privacyMetrics')} showDivider />
        <SettingRow label={t('account.privacyResearch')} />
      </SettingSection>

      <SettingSection title={t('account.consentSection')} index={2}>
        {consents.isLoading ? (
          <View className="py-3">
            <Shimmer height={15} width="50%" />
            <Shimmer height={13} width="75%" style={{ marginTop: 8 }} />
          </View>
        ) : record ? (
          <>
            <SettingRow
              label={t('account.consentStatus')}
              description={
                record.granted ? t('account.consentGranted') : t('account.consentDenied')
              }
              showDivider
            />
            <SettingRow
              label={t('account.consentVersion')}
              description={record.version}
              showDivider
            />
            <SettingRow
              label={t('account.consentDate')}
              description={formatTimestamp(record.timestamp, i18n.language)}
            />
          </>
        ) : (
          <SettingRow
            label={t('account.consentStatus')}
            description={
              localConsent ? t('account.consentLocalOnly') : t('account.consentUnavailable')
            }
          />
        )}
      </SettingSection>

      <SettingSection title={t('account.dataSection')} index={3}>
        <SettingRow
          testID="account-export-button"
          label={t('settings.export')}
          description={t('account.exportHint')}
          control={exporting ? <ActivityIndicator color="#0369a1" /> : undefined}
          onPress={() => {
            void doExport();
          }}
          disabled={exporting}
          showDivider
        />
        <SettingRow
          testID="account-delete-button"
          label={t('settings.delete')}
          description={t('account.deleteHint')}
          destructive
          onPress={() => confirmAndDeleteAccount(signOut)}
        />
      </SettingSection>

      <View className="mt-6">
        <PrimaryButton label={t('common.back')} variant="ghost" onPress={() => router.back()} />
      </View>
    </Screen>
  );
}
