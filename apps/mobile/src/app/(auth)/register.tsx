import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { DisclaimerBanner } from '../../components/DisclaimerBanner';
import { FormField } from '../../components/FormField';
import { PrimaryButton } from '../../components/PrimaryButton';
import { Screen } from '../../components/Screen';
import { useAuth } from '../../context/AuthContext';
import { homeRouteForRole } from '../../hooks/useRoleGuard';
import { ApiError } from '../../lib/client';

type SelfRegisterRole = 'patient' | 'caregiver' | 'self_user';

/** Self-registration — the API only allows patient/caregiver/self_user roles here. */
export default function RegisterScreen() {
  const { t, i18n } = useTranslation();
  const { registerAccount } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<SelfRegisterRole>('patient');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const profile = await registerAccount({
        email: email.trim(),
        password,
        role,
        preferred_language: i18n.language as 'en' | 'hi' | 'mr',
      });
      router.replace(homeRouteForRole(profile.user.role));
    } catch (cause) {
      setError(
        cause instanceof ApiError && cause.message ? cause.message : t('auth.registerFailed'),
      );
    } finally {
      setBusy(false);
    }
  };

  const roles: { value: SelfRegisterRole; label: string }[] = [
    { value: 'patient', label: t('auth.rolePatient') },
    { value: 'caregiver', label: t('auth.roleCaregiver') },
    { value: 'self_user', label: t('auth.roleSelfUser') },
  ];

  return (
    <Screen>
      <Text className="mt-8 text-3xl font-bold text-slate-900">{t('auth.registerTitle')}</Text>

      <View className="mt-8">
        <FormField
          testID="register-email"
          label={t('auth.email')}
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
        />
        <FormField
          testID="register-password"
          label={t('auth.password')}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          hint={t('auth.passwordHint')}
        />

        <Text className="mb-1.5 text-sm font-medium text-slate-700">{t('auth.roleLabel')}</Text>
        <View className="mb-4 flex-row gap-3">
          {roles.map(({ value, label }) => (
            <Pressable
              key={value}
              testID={`register-role-${value}`}
              accessibilityRole="button"
              accessibilityState={{ selected: role === value }}
              onPress={() => setRole(value)}
              className={`flex-1 items-center rounded-xl border px-4 py-3 ${
                role === value ? 'border-sky-700 bg-sky-700' : 'border-slate-300 bg-white'
              }`}
            >
              <Text
                className={`text-base font-semibold ${
                  role === value ? 'text-white' : 'text-slate-800'
                }`}
              >
                {label}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      {error ? (
        <Text className="mb-4 text-sm text-red-700" accessibilityRole="alert">
          {error}
        </Text>
      ) : null}

      <PrimaryButton
        testID="register-submit"
        label={t('auth.registerSubmit')}
        loading={busy}
        disabled={!email.trim() || password.length < 8}
        onPress={() => {
          void submit();
        }}
      />

      <View className="mt-4">
        <PrimaryButton
          label={t('auth.haveAccount')}
          variant="ghost"
          onPress={() => router.back()}
        />
      </View>

      <DisclaimerBanner />
    </Screen>
  );
}
