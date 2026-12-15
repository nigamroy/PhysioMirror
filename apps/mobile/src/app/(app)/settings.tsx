import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Switch, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { PressableScale } from '../../components/motion/PressableScale';
import { PrimaryButton } from '../../components/PrimaryButton';
import { Screen } from '../../components/Screen';
import { SettingRow } from '../../components/SettingRow';
import { SettingSection } from '../../components/SettingSection';
import { useAuth } from '../../context/AuthContext';
import { isSelfDataRole } from '../../hooks/useRoleGuard';
import { LANGUAGE_LABELS, SUPPORTED_LANGUAGES, setLanguage, type AppLanguage } from '../../i18n';
import { confirmAndDeleteAccount, shareAccountExport } from '../../lib/account';
import { getActivePlan, type PlanOut } from '../../lib/client';
import { hasAcceptedConsent, hasRecordingUploadConsent } from '../../lib/consent';
import { updateRecordingUploadConsent } from '../../lib/outbox';
import {
  getPoseModelVariant,
  getVoiceRate,
  isLargeTextEnabled,
  isVoiceCoachEnabled,
  setLargeTextEnabled,
  setPoseModelVariant,
  setVoiceCoachEnabled,
  setVoiceRate,
  type PoseModelChoice,
  type VoiceRate,
} from '../../lib/exercisePrefs';
import { selectionChanged, success } from '../../lib/haptics';
import { areRemindersEnabled, syncReminders } from '../../lib/reminders';
import {
  applyReminderSchedule,
  getReminderTimePref,
  presetIdForTime,
  REMINDER_TIME_PRESETS,
  setReminderTimePref,
} from '../../lib/reminderPrefs';
import { getPref, PREF_SPEAK_REPS, setPref } from '../../lib/storage';

const POSE_MODEL_CHOICES: PoseModelChoice[] = ['lite', 'full'];
const VOICE_RATE_CHOICES: VoiceRate[] = ['normal', 'slow'];

/**
 * Settings hub: language, account (export / sign-out / delete), reminder
 * scheduling, exercise coaching prefs, and the privacy explainer. Device
 * prefs persist via AsyncStorage; account actions hit /api/v1/me.
 */
export default function SettingsScreen() {
  const { t, i18n } = useTranslation();
  const { user, signOut } = useAuth();
  const [speakReps, setSpeakReps] = useState(false);
  const [voiceCoach, setVoiceCoach] = useState(true);
  const [voiceRate, setVoiceRateState] = useState<VoiceRate>('normal');
  const [largeText, setLargeText] = useState(false);
  const [poseModel, setPoseModel] = useState<PoseModelChoice>('lite');
  const [reminders, setReminders] = useState(false);
  const [reminderTimeId, setReminderTimeId] = useState('auto');
  const [consentAccepted, setConsentAccepted] = useState<boolean | null>(null);
  const [recordingConsent, setRecordingConsent] = useState(false);
  const [exporting, setExporting] = useState(false);
  const isPatient = user?.user.role === 'patient';
  // Reminders apply to self-serve users too; recording consent stays
  // patient-only (it's for clinician replay — self_users have none).
  const hasReminders = isSelfDataRole(user?.user.role);
  // Async toggles (reminders/export) can resolve after the user backs out.
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  // Load all stored preferences once.
  useEffect(() => {
    let cancelled = false;
    void getPref(PREF_SPEAK_REPS).then((value) => {
      if (!cancelled) setSpeakReps(value === 'yes');
    });
    void isVoiceCoachEnabled().then((value) => {
      if (!cancelled) setVoiceCoach(value);
    });
    void getVoiceRate().then((value) => {
      if (!cancelled) setVoiceRateState(value);
    });
    void isLargeTextEnabled().then((value) => {
      if (!cancelled) setLargeText(value);
    });
    void getPoseModelVariant().then((value) => {
      if (!cancelled) setPoseModel(value);
    });
    void areRemindersEnabled().then((value) => {
      if (!cancelled) setReminders(value);
    });
    void getReminderTimePref().then((value) => {
      if (!cancelled) setReminderTimeId(presetIdForTime(value));
    });
    void hasAcceptedConsent().then((value) => {
      if (!cancelled) setConsentAccepted(value);
    });
    void hasRecordingUploadConsent().then((value) => {
      if (!cancelled) setRecordingConsent(value);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const toggleSpeakReps = (next: boolean) => {
    selectionChanged();
    setSpeakReps(next);
    void setPref(PREF_SPEAK_REPS, next ? 'yes' : 'no');
  };

  const toggleVoiceCoach = (next: boolean) => {
    selectionChanged();
    setVoiceCoach(next);
    void setVoiceCoachEnabled(next);
  };

  const chooseVoiceRate = (next: VoiceRate) => {
    selectionChanged();
    setVoiceRateState(next);
    void setVoiceRate(next);
  };

  const toggleLargeText = (next: boolean) => {
    selectionChanged();
    setLargeText(next);
    void setLargeTextEnabled(next);
  };

  const choosePoseModel = (next: PoseModelChoice) => {
    selectionChanged();
    setPoseModel(next);
    void setPoseModelVariant(next);
  };

  const toggleReminders = (next: boolean) => {
    selectionChanged();
    void (async () => {
      // Reschedules daily reminders from the plan's frequency_per_day.
      const plan: PlanOut | null = next ? await getActivePlan().catch(() => null) : null;
      const active = await syncReminders(next, plan);
      if (!mounted.current) return;
      setReminders(active);
      if (next && !active) {
        Alert.alert(t('reminders.permissionDenied'));
        return;
      }
      // Re-anchor at the stored time-of-day preference, if one is set.
      if (active) await applyReminderSchedule(plan);
    })();
  };

  const chooseReminderTime = (id: string) => {
    selectionChanged();
    setReminderTimeId(id);
    const preset = REMINDER_TIME_PRESETS.find((entry) => entry.id === id);
    void (async () => {
      await setReminderTimePref(preset?.time ?? null);
      if (await areRemindersEnabled()) {
        const plan = await getActivePlan().catch(() => null);
        await applyReminderSchedule(plan);
      }
    })();
  };

  const toggleRecordingConsent = (next: boolean) => {
    selectionChanged();
    setRecordingConsent(next);
    // Local flag flips immediately; the server record is best-effort and
    // the upload path re-checks the flag before every send.
    void updateRecordingUploadConsent(next);
  };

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

  const doLogout = async () => {
    await signOut();
    router.replace('/login');
  };

  return (
    <Screen>
      <Text className="mt-4 text-2xl font-bold text-slate-900">{t('settings.title')}</Text>

      <SettingSection title={t('settings.language')} index={0}>
        <View className="flex-row gap-2 py-2">
          {SUPPORTED_LANGUAGES.map((lng: AppLanguage) => (
            <PressableScale
              key={lng}
              testID={`lang-${lng}`}
              accessibilityRole="button"
              accessibilityState={{ selected: i18n.language === lng }}
              onPress={() => {
                void setLanguage(lng);
              }}
              haptic="selection"
              scaleTo={0.94}
              className={`flex-1 items-center rounded-lg border px-2 py-2.5 ${
                i18n.language === lng ? 'border-sky-700 bg-sky-700' : 'border-slate-300 bg-white'
              }`}
            >
              <Text
                className={`text-sm font-semibold ${
                  i18n.language === lng ? 'text-white' : 'text-slate-800'
                }`}
              >
                {LANGUAGE_LABELS[lng]}
              </Text>
            </PressableScale>
          ))}
        </View>
      </SettingSection>

      <SettingSection title={t('settings.account')} index={1}>
        {user ? (
          <SettingRow label={t('settings.signedInAs', { email: user.user.email })} showDivider />
        ) : null}
        <SettingRow
          testID="export-button"
          label={t('settings.export')}
          description={t('account.exportHint')}
          control={exporting ? <ActivityIndicator color="#0369a1" /> : undefined}
          disabled={exporting}
          onPress={() => {
            void doExport();
          }}
          showDivider
        />
        <SettingRow
          testID="logout-button"
          label={t('settings.logout')}
          onPress={() => {
            void doLogout();
          }}
          showDivider
        />
        <SettingRow
          testID="delete-account-button"
          label={t('settings.delete')}
          description={t('account.deleteHint')}
          destructive
          onPress={() => confirmAndDeleteAccount(signOut)}
        />
      </SettingSection>

      {hasReminders ? (
        <SettingSection title={t('account.notificationsSection')} index={2}>
          <SettingRow
            label={t('settings.reminders')}
            control={
              <Switch testID="reminders-switch" value={reminders} onValueChange={toggleReminders} />
            }
            showDivider
          />
          <SettingRow
            label={t('account.reminderTime')}
            description={t('account.reminderTimeHint')}
          />
          <View className="flex-row flex-wrap gap-2 py-2">
            {REMINDER_TIME_PRESETS.map((preset) => (
              <PressableScale
                key={preset.id}
                testID={`reminder-time-${preset.id}`}
                accessibilityRole="button"
                accessibilityState={{ selected: reminderTimeId === preset.id }}
                onPress={() => chooseReminderTime(preset.id)}
                scaleTo={0.94}
                className={`items-center rounded-lg border px-3 py-2 ${
                  reminderTimeId === preset.id
                    ? 'border-sky-700 bg-sky-700'
                    : 'border-slate-300 bg-white'
                }`}
              >
                <Text
                  className={`text-sm font-semibold ${
                    reminderTimeId === preset.id ? 'text-white' : 'text-slate-800'
                  }`}
                >
                  {t(`account.reminderPreset.${preset.id}`)}
                </Text>
              </PressableScale>
            ))}
          </View>
        </SettingSection>
      ) : null}

      <SettingSection title={t('account.exerciseSection')} index={3}>
        <SettingRow
          label={t('account.voiceCoach')}
          description={t('account.voiceCoachHint')}
          control={
            <Switch
              testID="voice-coach-switch"
              value={voiceCoach}
              onValueChange={toggleVoiceCoach}
            />
          }
          showDivider
        />
        <SettingRow
          label={t('settings.speakReps')}
          control={
            <Switch testID="speak-reps-switch" value={speakReps} onValueChange={toggleSpeakReps} />
          }
          showDivider
        />
        <SettingRow label={t('account.voiceRate')} description={t('account.voiceRateHint')} />
        <View className="flex-row gap-2 py-2">
          {VOICE_RATE_CHOICES.map((choice) => (
            <PressableScale
              key={choice}
              testID={`voice-rate-${choice}`}
              accessibilityRole="button"
              accessibilityState={{ selected: voiceRate === choice }}
              onPress={() => chooseVoiceRate(choice)}
              scaleTo={0.94}
              className={`flex-1 items-center rounded-lg border px-2 py-2.5 ${
                voiceRate === choice ? 'border-sky-700 bg-sky-700' : 'border-slate-300 bg-white'
              }`}
            >
              <Text
                className={`text-sm font-semibold ${
                  voiceRate === choice ? 'text-white' : 'text-slate-800'
                }`}
              >
                {t(`account.voiceRateChoices.${choice}`)}
              </Text>
            </PressableScale>
          ))}
        </View>
        <SettingRow
          label={t('account.largeText')}
          description={t('account.largeTextHint')}
          control={
            <Switch testID="large-text-switch" value={largeText} onValueChange={toggleLargeText} />
          }
          showDivider
        />
        <SettingRow label={t('account.poseModel')} description={t('account.poseModelHint')} />
        <View className="flex-row gap-2 py-2">
          {POSE_MODEL_CHOICES.map((choice) => (
            <PressableScale
              key={choice}
              testID={`pose-model-${choice}`}
              accessibilityRole="button"
              accessibilityState={{ selected: poseModel === choice }}
              onPress={() => choosePoseModel(choice)}
              scaleTo={0.94}
              className={`flex-1 items-center rounded-lg border px-2 py-2.5 ${
                poseModel === choice ? 'border-sky-700 bg-sky-700' : 'border-slate-300 bg-white'
              }`}
            >
              <Text
                className={`text-sm font-semibold ${
                  poseModel === choice ? 'text-white' : 'text-slate-800'
                }`}
              >
                {t(`account.poseModelChoices.${choice}`)}
              </Text>
            </PressableScale>
          ))}
        </View>
      </SettingSection>

      <SettingSection title={t('account.privacySection')} index={4}>
        <SettingRow label={t('account.privacyNoVideo')} showDivider />
        <SettingRow label={t('account.privacyMetrics')} showDivider />
        {isPatient ? (
          <SettingRow
            testID="recording-consent-row"
            label={t('settings.recordingConsent')}
            description={t('settings.recordingConsentHint')}
            control={
              <Switch
                testID="recording-consent-switch"
                value={recordingConsent}
                onValueChange={toggleRecordingConsent}
              />
            }
            showDivider
          />
        ) : null}
        <SettingRow label={t('account.privacyResearch')} showDivider />
        <SettingRow
          testID="privacy-link"
          label={t('account.consentRecord')}
          description={
            consentAccepted ? t('account.consentRecorded') : t('account.consentNotRecorded')
          }
          chevron
          onPress={() => router.push('/account')}
        />
      </SettingSection>

      {__DEV__ ? (
        <View className="mt-6">
          <PrimaryButton
            testID="dev-menu-button"
            label={t('dev.title')}
            variant="ghost"
            onPress={() => router.push('/dev')}
          />
        </View>
      ) : null}
    </Screen>
  );
}
