import type { ReactNode } from 'react';
import { Text, View } from 'react-native';

import { PressableScale } from './motion/PressableScale';

interface SettingRowProps {
  label: string;
  /** Secondary line under the label. */
  description?: string;
  /** Right-side control — a Switch, a value, a spinner, … */
  control?: ReactNode;
  /** When set, the whole row is a tappable action. */
  onPress?: () => void;
  /** Red label for destructive actions (delete account, …). */
  destructive?: boolean;
  /** Show a › affordance — use for rows that navigate somewhere. */
  chevron?: boolean;
  /** Divider under the row (pass on every row but the last). */
  showDivider?: boolean;
  disabled?: boolean;
  testID?: string;
}

/** One row inside a SettingSection card: label (+ description) and an
 * optional trailing control. Pressable when `onPress` is provided. */
export function SettingRow({
  label,
  description,
  control,
  onPress,
  destructive = false,
  chevron = false,
  showDivider = false,
  disabled = false,
  testID,
}: SettingRowProps) {
  const body = (
    <>
      <View className="flex-1 pr-3">
        <Text
          className={`text-base ${destructive ? 'font-semibold text-red-700' : 'text-slate-800'}`}
        >
          {label}
        </Text>
        {description ? <Text className="mt-0.5 text-sm text-slate-500">{description}</Text> : null}
      </View>
      {control}
      {chevron ? <Text className="pl-1 text-xl text-slate-400">›</Text> : null}
    </>
  );

  const className = `flex-row items-center justify-between py-3 ${
    showDivider ? 'border-b border-slate-100' : ''
  } ${disabled ? 'opacity-50' : ''}`;

  if (onPress) {
    return (
      <PressableScale
        testID={testID}
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onPress}
        haptic="light"
        scaleTo={0.98}
        className={className}
      >
        {body}
      </PressableScale>
    );
  }
  return (
    <View testID={testID} className={className}>
      {body}
    </View>
  );
}
