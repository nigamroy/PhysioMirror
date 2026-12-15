import { ActivityIndicator, Text } from 'react-native';

import { PressableScale } from './motion/PressableScale';

interface PrimaryButtonProps {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  variant?: 'primary' | 'danger' | 'ghost';
  testID?: string;
}

const VARIANT_CLASSES = {
  primary: 'bg-sky-700',
  danger: 'bg-red-700',
  ghost: 'bg-transparent border border-slate-300',
} as const;

const TEXT_CLASSES = {
  primary: 'text-white',
  danger: 'text-white',
  ghost: 'text-slate-800',
} as const;

/** Large tap-target button used for all primary actions. */
export function PrimaryButton({
  label,
  onPress,
  disabled = false,
  loading = false,
  variant = 'primary',
  testID,
}: PrimaryButtonProps) {
  const inactive = disabled || loading;
  return (
    <PressableScale
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: inactive, busy: loading }}
      disabled={inactive}
      onPress={onPress}
      haptic="light"
      className={`min-h-[52px] items-center justify-center rounded-xl px-5 py-3 ${VARIANT_CLASSES[variant]} ${
        inactive ? 'opacity-50' : ''
      }`}
    >
      {loading ? (
        <ActivityIndicator color={variant === 'ghost' ? '#0f172a' : '#ffffff'} />
      ) : (
        <Text className={`text-base font-semibold ${TEXT_CLASSES[variant]}`}>{label}</Text>
      )}
    </PressableScale>
  );
}
