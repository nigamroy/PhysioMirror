import * as Haptics from 'expo-haptics';
import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { GlassCard } from './GlassCard';

/** Best-effort haptic tick — native module may be unavailable (jest, web). */
function tick() {
  try {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  } catch {
    // haptics unavailable — ignore
  }
}

function TorchIcon({ on }: { on: boolean }) {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
      <Path
        d="M13 2 4.5 13.5h5L10.5 22 19 10.5h-5L13 2Z"
        stroke={on ? '#fde047' : '#e2e8f0'}
        strokeWidth={1.8}
        strokeLinejoin="round"
        fill={on ? '#fde047' : 'none'}
      />
    </Svg>
  );
}

function FlipIcon() {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
      <Path
        d="M4 8h10M14 8 11 5M14 8l-3 3"
        stroke="#e2e8f0"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M20 16H10M10 16l3-3M10 16l3 3"
        stroke="#e2e8f0"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Rect x={8.5} y={9.5} width={7} height={5} rx={1.5} stroke="#e2e8f0" strokeWidth={1.6} />
      <Circle cx={12} cy={12} r={1} fill="#e2e8f0" />
    </Svg>
  );
}

function PauseIcon() {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
      <Rect x={7} y={5} width={3.4} height={14} rx={1.2} fill="#e2e8f0" />
      <Rect x={13.6} y={5} width={3.4} height={14} rx={1.2} fill="#e2e8f0" />
    </Svg>
  );
}

function PlayIcon() {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
      <Path d="M8 5.5v13l11-6.5-11-6.5Z" fill="#34d399" stroke="#34d399" strokeLinejoin="round" />
    </Svg>
  );
}

function EndIcon() {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
      <Rect x={6.5} y={6.5} width={11} height={11} rx={2.2} fill="#f87171" />
    </Svg>
  );
}

interface ControlButtonProps {
  testID: string;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  /** "Larger text" preset — grows the touch target a notch. */
  largeText?: boolean;
  children: ReactNode;
}

function ControlButton({
  testID,
  label,
  onPress,
  disabled,
  largeText = false,
  children,
}: ControlButtonProps) {
  const size = largeText ? 64 : 58;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={() => {
        tick();
        onPress();
      }}
      style={{ opacity: disabled ? 0.35 : 1 }}
    >
      <GlassCard
        borderRadius={999}
        style={{
          width: size,
          height: size,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {children}
      </GlassCard>
    </Pressable>
  );
}

export interface CameraControlsProps {
  /** Whether the torch is currently on. */
  torchOn: boolean;
  /** Whether the active device has a torch at all (false hides the button). */
  torchSupported: boolean;
  onToggleTorch: () => void;
  onFlip: () => void;
  paused: boolean;
  onTogglePause: () => void;
  onEnd: () => void;
  /** "Larger text" preset — all control targets stay ≥48px (64px here). */
  largeText?: boolean;
}

/**
 * Glass control row for the camera screen: torch, camera flip,
 * pause/resume and end-session circular buttons. All buttons keep the
 * testIDs the previous layout used.
 */
export function CameraControls({
  torchOn,
  torchSupported,
  onToggleTorch,
  onFlip,
  paused,
  onTogglePause,
  onEnd,
  largeText = false,
}: CameraControlsProps) {
  const { t } = useTranslation();
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 22 }}>
      {torchSupported ? (
        <ControlButton
          testID="torch-toggle"
          label={t('camera.torch')}
          onPress={onToggleTorch}
          largeText={largeText}
        >
          <TorchIcon on={torchOn} />
        </ControlButton>
      ) : null}
      <ControlButton
        testID="camera-flip"
        label={t('camera.flipCamera')}
        onPress={onFlip}
        largeText={largeText}
      >
        <FlipIcon />
      </ControlButton>
      <ControlButton
        testID="pause-toggle"
        label={paused ? t('exercise.resume') : t('exercise.pause')}
        onPress={onTogglePause}
        largeText={largeText}
      >
        {paused ? <PlayIcon /> : <PauseIcon />}
      </ControlButton>
      <ControlButton
        testID="end-session"
        label={t('exercise.endSession')}
        onPress={onEnd}
        largeText={largeText}
      >
        <EndIcon />
      </ControlButton>
    </View>
  );
}
