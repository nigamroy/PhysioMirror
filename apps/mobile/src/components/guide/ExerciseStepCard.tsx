import { Image, Text, View } from 'react-native';
import type { ImageSourcePropType } from 'react-native';

interface ExerciseStepCardProps {
  /** 1-based step number shown in the badge. */
  index: number;
  text: string;
  /** Optional illustration (first three steps carry one). */
  image?: ImageSourcePropType;
  testID?: string;
}

/**
 * One step of an exercise's "how to" sequence: numbered badge, optional
 * illustration and the step's guidance text. Copy is generic movement
 * guidance — the clinician's plan always takes precedence.
 */
export function ExerciseStepCard({ index, text, image, testID }: ExerciseStepCardProps) {
  return (
    <View
      testID={testID}
      className="mb-3 rounded-xl border border-slate-200 bg-white px-4 py-4 shadow-sm"
    >
      <View className="flex-row items-center">
        <View className="h-8 w-8 items-center justify-center rounded-full bg-sky-100">
          <Text className="text-sm font-bold text-sky-800">{index}</Text>
        </View>
      </View>
      {image ? (
        <Image
          source={image}
          className="mt-3 h-36 w-full"
          resizeMode="contain"
          accessibilityIgnoresInvertColors
        />
      ) : null}
      <Text className="mt-3 text-base leading-6 text-slate-700">{text}</Text>
    </View>
  );
}
