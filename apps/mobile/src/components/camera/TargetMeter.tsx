import { Text, View } from 'react-native';

/** Fill at/above which the bar reads as "target reached". */
const REACHED = 0.95;

export interface TargetMeterProps {
  /** 0 = plan rest position, 1 = plan target (SessionTick.targetProgress). */
  progress: number;
  label: string;
  targetLabel: string;
  testID?: string;
}

/**
 * "How far" bar: fills as the movement approaches the clinician-set target
 * and turns green on reaching it. Display only — the numbers come from the
 * plan via the engine, nothing is hardcoded here.
 */
export function TargetMeter({ progress, label, targetLabel, testID }: TargetMeterProps) {
  const pct = Math.round(Math.min(1, Math.max(0, progress)) * 100);
  const reached = progress >= REACHED;
  return (
    <View testID={testID} style={{ marginTop: 8 }} accessibilityLabel={`${label} ${pct}%`}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 }}>
        <Text style={{ color: 'rgba(226,232,240,0.75)', fontSize: 11, fontWeight: '700' }}>
          {label}
        </Text>
        <Text style={{ color: 'rgba(226,232,240,0.75)', fontSize: 11, fontWeight: '700' }}>
          {targetLabel}
        </Text>
      </View>
      <View
        style={{
          height: 12,
          borderRadius: 6,
          backgroundColor: 'rgba(148,163,184,0.3)',
          overflow: 'hidden',
        }}
      >
        <View
          testID={testID ? `${testID}-fill` : undefined}
          style={{
            width: `${pct}%`,
            height: '100%',
            borderRadius: 6,
            backgroundColor: reached ? '#22c55e' : '#38bdf8',
          }}
        />
      </View>
    </View>
  );
}
