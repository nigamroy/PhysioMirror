import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

/**
 * Persistent research-use disclaimer. Rendered on the home screen (and later
 * on every exercise screen) because this app is a research prototype, not a
 * certified medical device.
 */
export function DisclaimerBanner() {
  const { t } = useTranslation();

  return (
    <View
      accessibilityRole="alert"
      className="mt-6 rounded-lg border border-amber-300 bg-amber-100 px-4 py-3"
    >
      <Text className="text-center text-sm font-medium text-amber-900">{t('app.disclaimer')}</Text>
    </View>
  );
}
