/**
 * "Ask the AI coach" entry row — a compact card that navigates to /coach.
 * Mounted on the progress screen; carries the AI informational subtitle so
 * the feature is labeled before the user even opens the chat.
 */
import { Image, Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

export interface AskCoachCardProps {
  onPress: () => void;
  testID?: string;
}

export function AskCoachCard({ onPress, testID = 'ask-coach' }: AskCoachCardProps) {
  const { t } = useTranslation();

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      className="flex-row items-center rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 active:bg-sky-100"
    >
      <Image
        source={require('../../assets/illustrations/ai-coach.png')}
        className="h-11 w-11 rounded-full"
        resizeMode="cover"
        accessibilityIgnoresInvertColors
      />
      <View className="ml-3 flex-1">
        <Text className="text-base font-semibold text-sky-900">{t('ai.askCoach')}</Text>
        <Text className="mt-0.5 text-xs text-sky-800">{t('ai.askCoachSubtitle')}</Text>
      </View>
      <Text className="text-xl text-sky-700">›</Text>
    </Pressable>
  );
}
