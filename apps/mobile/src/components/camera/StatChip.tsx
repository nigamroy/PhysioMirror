import { Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { GlassCard } from './GlassCard';

export interface StatChipProps {
  /** Small uppercase label, e.g. REPS. */
  label: string;
  /** Large value text, e.g. 4/10 or 142°. */
  value: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * Floating glass stat chip used in the bottom cluster of the camera
 * screen (reps / angle / sets readouts).
 */
export function StatChip({ label, value, style, testID }: StatChipProps) {
  return (
    <GlassCard
      testID={testID}
      style={[{ minWidth: 84, paddingHorizontal: 14, paddingVertical: 8 }, style]}
    >
      <Text
        style={{
          color: 'rgba(226,232,240,0.75)',
          fontSize: 10,
          fontWeight: '700',
          letterSpacing: 1,
          textTransform: 'uppercase',
          textAlign: 'center',
        }}
      >
        {label}
      </Text>
      <View style={{ marginTop: 2, alignItems: 'center' }}>
        <Text style={{ color: '#ffffff', fontSize: 20, fontWeight: '800' }}>{value}</Text>
      </View>
    </GlassCard>
  );
}
