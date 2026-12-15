import { ActivityIndicator, Text, View } from 'react-native';

import { PrimaryButton } from './PrimaryButton';

interface MessageViewProps {
  title?: string;
  body?: string;
  loading?: boolean;
  retryLabel?: string;
  onRetry?: () => void;
}

/** Centered status block for loading / empty / error states. */
export function MessageView({
  title,
  body,
  loading = false,
  retryLabel,
  onRetry,
}: MessageViewProps) {
  return (
    <View className="items-center px-4 py-10">
      {loading ? <ActivityIndicator size="large" color="#0369a1" /> : null}
      {title ? (
        <Text className="mt-3 text-center text-lg font-semibold text-slate-800">{title}</Text>
      ) : null}
      {body ? <Text className="mt-2 text-center text-base text-slate-600">{body}</Text> : null}
      {onRetry && retryLabel ? (
        <View className="mt-4 self-stretch">
          <PrimaryButton label={retryLabel} onPress={onRetry} variant="ghost" />
        </View>
      ) : null}
    </View>
  );
}
