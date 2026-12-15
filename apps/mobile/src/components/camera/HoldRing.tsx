import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Svg, { Circle } from 'react-native-svg';

import { GlassCard } from './GlassCard';

const RADIUS = 30;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export interface HoldRingProps {
  /** Milliseconds left in the current hold. */
  remainingMs: number;
  /** Total hold duration in ms. */
  totalMs: number;
  /** Center label override (default: localized "Hold"). */
  label?: string;
  /**
   * True while a `blocksHold` fault has paused hold accumulation — the ring
   * keeps its last fraction and switches to an amber "fix form" state
   * instead of silently freezing.
   */
  blocked?: boolean;
  /** "Larger text" preset — bumps the countdown digits ~1.25×. */
  largeText?: boolean;
  testID?: string;
}

/**
 * Circular hold-countdown ring shown while the rep state machine is in
 * `holding`: a draining progress ring around the seconds-remaining
 * readout. Replaces the old rectangular HoldCountdown on the camera
 * screen (keeps the same `hold-countdown` testID via prop). Also reused
 * by the guided-interval timer via the `label` prop.
 */
export function HoldRing({
  remainingMs,
  totalMs,
  label,
  blocked = false,
  largeText = false,
  testID,
}: HoldRingProps) {
  const { t } = useTranslation();
  const clamped = Math.max(0, remainingMs);
  const seconds = Math.ceil(clamped / 1000);
  const fraction = totalMs > 0 ? Math.min(1, Math.max(0, clamped / totalMs)) : 0;

  return (
    <GlassCard
      testID={testID}
      borderRadius={999}
      backgroundColor={blocked ? 'rgba(180,83,9,0.65)' : 'rgba(120,53,15,0.55)'}
      style={{ padding: 10, alignItems: 'center', justifyContent: 'center' }}
    >
      {/* One accessible element with a static label — a live region here
          would announce every animated second as it ticks. */}
      <View
        accessible
        accessibilityRole="timer"
        accessibilityLabel={`${label ?? t('engagement.hold')} ${seconds} ${t('plan.secondsUnit')}`}
        style={{
          width: RADIUS * 2 + 12,
          height: RADIUS * 2 + 12,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Svg width={RADIUS * 2 + 12} height={RADIUS * 2 + 12} style={{ position: 'absolute' }}>
          <Circle
            cx={RADIUS + 6}
            cy={RADIUS + 6}
            r={RADIUS}
            stroke="rgba(253,186,116,0.35)"
            strokeWidth={5}
            fill="none"
          />
          <Circle
            cx={RADIUS + 6}
            cy={RADIUS + 6}
            r={RADIUS}
            stroke={blocked ? '#f59e0b' : '#fbbf24'}
            strokeWidth={5}
            fill="none"
            strokeLinecap="round"
            strokeDasharray={`${CIRCUMFERENCE} ${CIRCUMFERENCE}`}
            strokeDashoffset={CIRCUMFERENCE * (1 - fraction)}
            rotation={-90}
            origin={`${RADIUS + 6}, ${RADIUS + 6}`}
          />
        </Svg>
        <Text
          style={{
            color: '#fde68a',
            fontSize: largeText ? 11 : 9,
            fontWeight: '700',
            letterSpacing: 1,
            textTransform: 'uppercase',
          }}
        >
          {label ?? t('engagement.hold')}
        </Text>
        <Text
          style={{
            color: '#ffffff',
            fontSize: largeText ? 33 : 26,
            fontWeight: '800',
            marginTop: -2,
            opacity: blocked ? 0.65 : 1,
          }}
        >
          {seconds}
        </Text>
        {blocked ? (
          <Text
            testID="hold-blocked-label"
            style={{
              color: '#fbbf24',
              fontSize: 8,
              fontWeight: '700',
              letterSpacing: 0.5,
              textTransform: 'uppercase',
              marginTop: -2,
            }}
          >
            {t('exercise.holdBlocked')}
          </Text>
        ) : null}
      </View>
    </GlassCard>
  );
}
