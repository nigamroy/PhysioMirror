import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedProps, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Circle, Line, Polyline } from 'react-native-svg';

const AnimatedPolyline = Animated.createAnimatedComponent(Polyline);

interface LineChartProps {
  /** Y values in chronological order. */
  points: number[];
  /** Chart box — the parent controls layout width; pass explicit width. */
  width: number;
  height?: number;
  stroke?: string;
  /** Explicit Y range; defaults to data min/max (padded). */
  minY?: number;
  maxY?: number;
  /** Draw-on animation for the polyline (default true). */
  animated?: boolean;
  testID?: string;
}

const PAD_X = 8;
const PAD_Y = 10;

/**
 * Minimal dependency-free line chart on react-native-svg — a polyline
 * that draws itself on mount plus dots. Expects a non-empty `points`
 * array; callers render the empty state themselves.
 */
export function LineChart({
  points,
  width,
  height = 140,
  stroke = '#0369a1',
  minY,
  maxY,
  animated = true,
  testID,
}: LineChartProps) {
  const innerW = Math.max(width - PAD_X * 2, 1);
  const innerH = Math.max(height - PAD_Y * 2, 1);

  let lo = minY ?? Math.min(...points);
  let hi = maxY ?? Math.max(...points);
  if (lo === hi) {
    lo -= 1;
    hi += 1;
  }

  const xFor = (index: number) =>
    PAD_X + (points.length === 1 ? innerW / 2 : (innerW * index) / (points.length - 1));
  const yFor = (value: number) => PAD_Y + innerH - (innerH * (value - lo)) / (hi - lo);

  const coords = points.map((value, i) => `${xFor(i)},${yFor(value)}`).join(' ');

  // Approximate polyline length — drives the dash-offset draw-on.
  let pathLength = 0;
  for (let i = 1; i < points.length; i += 1) {
    pathLength += Math.hypot(xFor(i) - xFor(i - 1), yFor(points[i]) - yFor(points[i - 1]));
  }
  pathLength = Math.max(pathLength, 1);

  const draw = useSharedValue(animated ? 0 : 1);
  useEffect(() => {
    draw.value = withTiming(1, { duration: 600 });
  }, [draw]);

  const polylineProps = useAnimatedProps(() => ({
    strokeDashoffset: pathLength * (1 - draw.value),
  }));

  return (
    <View testID={testID}>
      <Svg width={width} height={height}>
        {/* frame baseline */}
        <Line
          x1={PAD_X}
          y1={height - PAD_Y}
          x2={width - PAD_X}
          y2={height - PAD_Y}
          stroke="#e2e8f0"
          strokeWidth={1}
        />
        {points.length > 1 ? (
          <AnimatedPolyline
            points={coords}
            fill="none"
            stroke={stroke}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            strokeDasharray={`${pathLength} ${pathLength}`}
            animatedProps={polylineProps}
          />
        ) : null}
        {points.map((value, i) => (
          <Circle key={i} cx={xFor(i)} cy={yFor(value)} r={3.5} fill={stroke} />
        ))}
      </Svg>
    </View>
  );
}
