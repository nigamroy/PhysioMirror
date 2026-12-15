import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

interface ParticleSpec {
  /** Horizontal/vertical launch velocity direction (unit-ish vector). */
  dx: number;
  dy: number;
  /** Peak travel distance in px. */
  spread: number;
  /** Total rotation over the burst, in degrees. */
  spin: number;
  /** Particle edge size in px. */
  size: number;
  color: string;
  delay: number;
  /** Particle shape — square confetti vs round dot. */
  round: boolean;
}

interface ConfettiParticleProps {
  spec: ParticleSpec;
  duration: number;
}

/**
 * Deterministic pseudo-random in [0, 1) from integer seeds — keeps the
 * render phase pure (no Math.random) while still looking irregular.
 */
function pseudoRandom(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

const DEFAULT_COLORS = [
  '#0369a1', // sky-700
  '#0ea5e9', // sky-500
  '#059669', // emerald-600
  '#f59e0b', // amber-500
  '#f43f5e', // rose-500
  '#8b5cf6', // violet-500
];

function ConfettiParticle({ spec, duration }: ConfettiParticleProps) {
  const progress = useSharedValue(0);

  useEffect(() => {
    const timeout = setTimeout(() => {
      progress.value = withTiming(1, { duration });
    }, spec.delay);
    return () => clearTimeout(timeout);
  }, [progress, duration, spec.delay]);

  const style = useAnimatedStyle(() => {
    const p = progress.value;
    // Ease-out horizontal drift + accelerating fall for a gravity feel.
    const x = spec.dx * spec.spread * p;
    const y = spec.dy * spec.spread * p + 60 * p * p;
    return {
      opacity: 1 - p,
      transform: [
        { translateX: x },
        { translateY: y },
        { rotate: `${spec.spin * p}deg` },
        { scale: 1 - 0.35 * p },
      ],
    };
  });

  return (
    <Animated.View
      style={[
        {
          position: 'absolute',
          width: spec.size,
          height: spec.size,
          borderRadius: spec.round ? spec.size / 2 : 2,
          backgroundColor: spec.color,
        },
        style,
      ]}
    />
  );
}

interface ConfettiBurstProps {
  /** Particle count (default 16). */
  count?: number;
  /** Per-particle animation duration in ms (default 1100). */
  duration?: number;
  /** Palette; cycles when count > colors.length. */
  colors?: string[];
  /** Max horizontal/vertical travel in px (default 120). */
  spread?: number;
  /** Called once the burst has finished and unmounted itself. */
  onDone?: () => void;
  testID?: string;
}

/**
 * One-shot celebratory particle burst — pure RN + Reanimated, no lottie.
 * Renders `count` particles that fan out, spin, fall and fade, then the
 * whole burst unmounts itself (auto-cleanup). Render it conditionally for
 * session-complete / badge moments.
 */
export function ConfettiBurst({
  count = 16,
  duration = 1100,
  colors = DEFAULT_COLORS,
  spread = 120,
  onDone,
  testID = 'confetti-burst',
}: ConfettiBurstProps) {
  const [done, setDone] = useState(false);

  // Deterministic per-burst particle layout (stable across re-renders).
  const particles = useMemo<ParticleSpec[]>(
    () =>
      Array.from({ length: count }, (_, i) => {
        const angle = (2 * Math.PI * i) / count + pseudoRandom(i + 1) * 0.5;
        return {
          dx: Math.cos(angle),
          dy: Math.sin(angle) * 0.7 - 0.45, // bias upward
          spread: spread * (0.55 + pseudoRandom(i * 7 + 2) * 0.45),
          spin: (pseudoRandom(i * 13 + 3) - 0.5) * 540,
          size: 6 + pseudoRandom(i * 17 + 5) * 6,
          color: colors[i % colors.length],
          delay: pseudoRandom(i * 23 + 7) * 120,
          round: i % 3 === 0,
        };
      }),
    [count, colors, spread],
  );

  useEffect(() => {
    // Auto-cleanup after the slowest particle finishes.
    const timeout = setTimeout(() => {
      setDone(true);
      onDone?.();
    }, duration + 200);
    return () => clearTimeout(timeout);
  }, [duration, onDone]);

  if (done) return null;

  return (
    <View testID={testID} pointerEvents="none" className="items-center">
      {particles.map((spec, i) => (
        <ConfettiParticle key={i} spec={spec} duration={duration} />
      ))}
    </View>
  );
}
