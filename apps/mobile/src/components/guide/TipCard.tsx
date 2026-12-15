import { Image, Text, View } from 'react-native';
import type { ImageSourcePropType } from 'react-native';
import { useTranslation } from 'react-i18next';

interface TipCardProps {
  image: ImageSourcePropType;
  title: string;
  body?: string;
  /** Short bullet tips — generic mobility guidance only. */
  bullets: string[];
  testID?: string;
}

/**
 * Warm-up / cool-down style card: illustration, title and a few bullet
 * tips. Every card carries a 'general guidance' chip so the copy is never
 * mistaken for the clinician's plan.
 */
export function TipCard({ image, title, body, bullets, testID }: TipCardProps) {
  const { t } = useTranslation();

  return (
    <View
      testID={testID}
      className="mb-3 rounded-xl border border-slate-200 bg-white px-4 py-4 shadow-sm"
    >
      <Image
        source={image}
        className="h-32 w-full"
        resizeMode="contain"
        accessibilityIgnoresInvertColors
      />
      <View className="mt-3 flex-row items-center justify-between">
        <Text className="flex-1 pr-2 text-base font-semibold text-slate-900" numberOfLines={2}>
          {title}
        </Text>
        <View className="rounded-full bg-slate-100 px-2 py-0.5">
          <Text className="text-[10px] font-medium uppercase text-slate-500">
            {t('guide.generalLabel')}
          </Text>
        </View>
      </View>
      {body ? <Text className="mt-1 text-sm leading-5 text-slate-600">{body}</Text> : null}
      <View className="mt-2">
        {bullets.map((tip) => (
          <View key={tip} className="mt-1 flex-row">
            <Text className="w-4 text-sky-700">•</Text>
            <Text className="flex-1 text-sm leading-5 text-slate-700">{tip}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}
