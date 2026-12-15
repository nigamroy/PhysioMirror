import type { ReactNode } from 'react';
import { Text, View } from 'react-native';

import { FadeInView } from './motion/FadeInView';

interface SettingSectionProps {
  title: string;
  children: ReactNode;
  /** Stagger index for entrance animation ordering (default 0). */
  index?: number;
}

/** Titled white card grouping a set of related settings rows. */
export function SettingSection({ title, children, index = 0 }: SettingSectionProps) {
  return (
    <FadeInView index={index} className="mt-6">
      <Text className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">
        {title}
      </Text>
      <View className="rounded-2xl border border-slate-200 bg-white px-4 py-2">{children}</View>
    </FadeInView>
  );
}
