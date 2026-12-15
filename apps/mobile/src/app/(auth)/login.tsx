import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { DisclaimerBanner } from '../../components/DisclaimerBanner';
import { FormField } from '../../components/FormField';
import { PrimaryButton } from '../../components/PrimaryButton';
import { Screen } from '../../components/Screen';
import { useAuth } from '../../context/AuthContext';
import { homeRouteForRole } from '../../hooks/useRoleGuard';
import { ApiError } from '../../lib/client';

/** Email + password sign-in. Routes by role after a successful login. */
export default function LoginScreen() {
  const { t } = useTranslation();
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const profile = await signIn(email.trim(), password);
      // Clinician/admin land on the index gate, which shows the
      // "use the web dashboard" notice.
      router.replace(homeRouteForRole(profile.user.role));
    } catch (cause) {
      setError(cause instanceof ApiError && cause.message ? cause.message : t('auth.loginFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <View className="mt-8">
        <Text className="text-3xl font-bold text-slate-900">{t('app.name')}</Text>
        <Text className="mt-1 text-base text-slate-600">{t('auth.loginTitle')}</Text>
      </View>

      <View className="mt-8">
        <FormField
          testID="login-email"
          label={t('auth.email')}
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
        />
        <FormField
          testID="login-password"
          label={t('auth.password')}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
        />
      </View>

      {error ? (
        <Text className="mb-4 text-sm text-red-700" accessibilityRole="alert">
          {error}
        </Text>
      ) : null}

      <PrimaryButton
        testID="login-submit"
        label={busy ? t('auth.signingIn') : t('auth.loginSubmit')}
        loading={busy}
        disabled={!email.trim() || !password}
        onPress={() => {
          void submit();
        }}
      />

      <View className="mt-4">
        <PrimaryButton
          testID="login-register-link"
          label={t('auth.noAccount')}
          variant="ghost"
          onPress={() => router.push('/register')}
        />
      </View>

      <DisclaimerBanner />
    </Screen>
  );
}
