import { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import {
  BLAZEPOSE,
  type ActiveFault,
  type AngleSpec,
  type PoseFrame,
  type PoseLandmarks,
  type TrackingState,
} from '@physiomirror/exercise-engine';

import { jointStatusColor, type JointStatus } from '../pose/jointStatus';
import type { PoseSource } from '../pose/PoseSource';

/** BlazePose skeleton connections (indices per BLAZEPOSE). */
const BONES: readonly [number, number][] = [
  // face
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 7],
  [0, 4],
  [4, 5],
  [5, 6],
  [6, 8],
  [9, 10],
  // shoulders + arms
  [11, 12],
  [11, 13],
  [13, 15],
  [15, 17],
  [15, 19],
  [15, 21],
  [17, 19],
  [12, 14],
  [14, 16],
  [16, 18],
  [16, 20],
  [16, 22],
  [18, 20],
  // torso
  [11, 23],
  [12, 24],
  [23, 24],
  // legs
  [23, 25],
  [25, 27],
  [27, 29],
  [29, 31],
  [27, 31],
  [24, 26],
  [26, 28],
  [28, 30],
  [30, 32],
  [28, 32],
];

const MIN_VISIBILITY = 0.5;
const NEUTRAL_BONE = '#94a3b8';
const NEUTRAL_JOINT = '#cbd5e1';
const ARC_OK = '#22c55e';
const ARC_WARN = '#f59e0b';
const ARC_VIOLATION = '#ef4444';
/** Landmark highlight colours for live constraint faults, by severity. */
const FAULT_INFO = '#7dd3fc';
const FAULT_WARNING = '#f59e0b';
const FAULT_CRITICAL = '#ef4444';
/** Distance to a safety limit (deg) at which the arc turns amber. */
const ARC_WARN_BAND_DEG = 10;

/** Whole-skeleton opacity per gate state — grace dims, suspension dims hard. */
const TRACKING_OPACITY: Record<TrackingState, number> = {
  tracking: 1,
  grace: 0.65,
  lost: 0.3,
  view_mismatch: 0.3,
};

export interface AngleLimits {
  /** Safety floor for the tracked angle (`angle_min`), if prescribed. */
  minDeg?: number;
  /** Safety ceiling for the tracked angle (`angle_max`), if prescribed. */
  maxDeg?: number;
}

export interface PoseOverlayProps {
  /**
   * Controlled landmarks. When omitted, the overlay subscribes to
   * {@linkcode source} itself — that keeps per-frame updates out of the
   * parent screen's render cycle.
   */
  landmarks?: PoseLandmarks | null;
  /** Frame source tapped for per-frame landmarks (uncontrolled mode). */
  source?: PoseSource | null;
  /** When false, subscription-driven updates are frozen (e.g. paused). */
  isActive?: boolean;
  /** Pixel size of the box landmarks are drawn into (0–1 coords). */
  width: number;
  height: number;
  /** Joints to colour by coaching status (others stay neutral). */
  primaryAngle?: AngleSpec;
  secondaryAngle?: AngleSpec;
  jointStatus: { primary: JointStatus; secondary: JointStatus };
  /** Safety limits colouring the live angle arc at the primary joint. */
  angleLimits?: AngleLimits;
  /**
   * Live constraint faults (P1): landmarks in each fault's
   * `highlightLandmarks` are tinted by fault severity (info → sky,
   * warning → amber, critical → red).
   */
  faults?: readonly ActiveFault[];
  /** Gate state — dims the whole skeleton on grace/tracking loss. */
  tracking?: TrackingState;
  /** Mirror horizontally (front camera). */
  mirrored?: boolean;
}

/** Indices involved in an angle spec (vertex + both endpoints). */
function angleIndices(spec: AngleSpec | undefined): Set<number> {
  return spec ? new Set([spec.a, spec.vertex, spec.b]) : new Set();
}

/** Degrees at `vertex` between rays vertex→a and vertex→b, in [0,180]. */
function angleDegAt(
  a: { x: number; y: number },
  v: { x: number; y: number },
  b: { x: number; y: number },
): number {
  const vax = a.x - v.x;
  const vay = a.y - v.y;
  const vbx = b.x - v.x;
  const vby = b.y - v.y;
  const dot = vax * vbx + vay * vby;
  const cross = vax * vby - vay * vbx;
  return Math.abs((Math.atan2(cross, dot) * 180) / Math.PI);
}

/**
 * Colour of the live angle arc: red on a limit violation (or a safety
 * joint status), amber within {@linkcode ARC_WARN_BAND_DEG} of a limit
 * (or a form status), green otherwise.
 */
export function angleArcTone(
  angleDeg: number,
  limits: AngleLimits | undefined,
  status: JointStatus,
): 'ok' | 'warn' | 'violation' {
  if (status === 'safety') return 'violation';
  if (limits?.minDeg != null && angleDeg < limits.minDeg) return 'violation';
  if (limits?.maxDeg != null && angleDeg > limits.maxDeg) return 'violation';
  if (status === 'form') return 'warn';
  const margin = Math.min(
    limits?.minDeg != null ? angleDeg - limits.minDeg : Infinity,
    limits?.maxDeg != null ? limits.maxDeg - angleDeg : Infinity,
  );
  if (margin <= ARC_WARN_BAND_DEG) return 'warn';
  return 'ok';
}

const ARC_TONE_COLOR = { ok: ARC_OK, warn: ARC_WARN, violation: ARC_VIOLATION } as const;

/**
 * Normalized-landmark → view-pixel mapping for an image shown with
 * "cover" scaling (VisionCamera's default preview `resizeMode`, CameraX
 * `FILL_CENTER`): the image is scaled to fill the view and the overflow
 * is cropped equally on both sides. Pixel = norm × image × scale − offset.
 * With an image the same aspect as the view this is the identity fill.
 */
export function coverTransform(
  imageWidth: number,
  imageHeight: number,
  viewWidth: number,
  viewHeight: number,
): { scale: number; offsetX: number; offsetY: number } {
  const scale = Math.max(viewWidth / imageWidth, viewHeight / imageHeight);
  return {
    scale,
    offsetX: (imageWidth * scale - viewWidth) / 2,
    offsetY: (imageHeight * scale - viewHeight) / 2,
  };
}

/**
 * Skeleton overlay: 33 landmarks + bone connections drawn over the
 * camera preview (or the dark replay backdrop). The primary/secondary
 * joints are coloured green=in-range, amber=form issue, red=safety, and
 * a live arc at the primary joint shows the tracked angle against its
 * safety limits with the same colour scale.
 *
 * In uncontrolled mode (`source` prop) the overlay subscribes to the
 * frame source itself, so only this small subtree re-renders per frame —
 * the rest of the screen updates on discrete events only.
 */
export function PoseOverlay({
  landmarks,
  source,
  isActive = true,
  width,
  height,
  primaryAngle,
  secondaryAngle,
  jointStatus,
  angleLimits,
  faults,
  tracking = 'tracking',
  mirrored = false,
}: PoseOverlayProps) {
  const [liveFrame, setLiveFrame] = useState<PoseFrame | null>(null);

  // `isActive` through a ref so pausing doesn't re-subscribe — frames are
  // simply dropped while frozen (the skeleton holds its last pose).
  const isActiveRef = useRef(isActive);
  useEffect(() => {
    isActiveRef.current = isActive;
  }, [isActive]);

  // Uncontrolled mode: pull frames straight off the source. Updates land
  // in this component's own state — the parent screen never re-renders.
  useEffect(() => {
    if (!source) return;
    const unsubscribe = source.onFrame((frame) => {
      if (isActiveRef.current) setLiveFrame(frame);
    });
    return unsubscribe;
  }, [source]);

  const effective = landmarks !== undefined ? landmarks : liveFrame?.landmarks;
  // Aspect of the image MediaPipe normalized the landmarks against —
  // needed to measure the arc angle in aspect-corrected space (raw x is
  // compressed by width/height on non-square frames). Controlled-mode
  // landmarks carry no geometry → assume square (fixture space).
  const aspect =
    landmarks === undefined && liveFrame?.imageSize != null
      ? liveFrame.imageSize.width / liveFrame.imageSize.height
      : 1;

  const primaryIndices = useMemo(() => angleIndices(primaryAngle), [primaryAngle]);
  const secondaryIndices = useMemo(() => angleIndices(secondaryAngle), [secondaryAngle]);

  // Landmark → fault colour. Worst severity wins when faults overlap.
  const faultColors = useMemo(() => {
    const map = new Map<number, string>();
    const rank = (c: string) => (c === FAULT_CRITICAL ? 2 : c === FAULT_WARNING ? 1 : 0);
    for (const fault of faults ?? []) {
      const color =
        fault.severity === 'critical'
          ? FAULT_CRITICAL
          : fault.severity === 'warning'
            ? FAULT_WARNING
            : FAULT_INFO;
      for (const i of fault.highlightLandmarks) {
        if (rank(color) >= rank(map.get(i) ?? '')) map.set(i, color);
      }
    }
    return map;
  }, [faults]);

  if (!effective || width <= 0 || height <= 0) return null;

  // Live frames are drawn under the camera preview, which cover-crops the
  // frame to the view — map through the same crop or the skeleton drifts
  // off the body. Replay/controlled landmarks carry no image size and
  // fill the box directly (identity transform).
  const image =
    landmarks === undefined && liveFrame?.imageSize != null
      ? liveFrame.imageSize
      : { width, height };
  const cover = coverTransform(image.width, image.height, width, height);
  const px = (i: number) => {
    const l = effective[i];
    return {
      x: (mirrored ? 1 - l.x : l.x) * image.width * cover.scale - cover.offsetX,
      y: l.y * image.height * cover.scale - cover.offsetY,
    };
  };
  const shown = (i: number) => effective[i].visibility >= MIN_VISIBILITY;

  const colorFor = (i: number): string => {
    // A live constraint fault outranks the neutral/joint colours — the
    // highlight points at the exact landmarks the cue is about.
    const faultColor = faultColors.get(i);
    if (faultColor !== undefined) return faultColor;
    if (primaryIndices.has(i)) return jointStatusColor(jointStatus.primary);
    if (secondaryIndices.has(i)) return jointStatusColor(jointStatus.secondary);
    return NEUTRAL_JOINT;
  };
  const boneColorFor = (a: number, b: number): string => {
    // A bone takes the joint colour only when BOTH endpoints are tracked.
    const fa = faultColors.get(a);
    const fb = faultColors.get(b);
    if (fa !== undefined && fa === fb) return fa;
    if (primaryIndices.has(a) && primaryIndices.has(b)) {
      return jointStatusColor(jointStatus.primary);
    }
    if (secondaryIndices.has(a) && secondaryIndices.has(b)) {
      return jointStatusColor(jointStatus.secondary);
    }
    return NEUTRAL_BONE;
  };

  // Live angle arc at the tracked (primary) joint.
  let arc: { path: string; cx: number; cy: number; color: string } | null = null;
  if (
    primaryAngle &&
    shown(primaryAngle.a) &&
    shown(primaryAngle.vertex) &&
    shown(primaryAngle.b)
  ) {
    const va = px(primaryAngle.a);
    const vv = px(primaryAngle.vertex);
    const vb = px(primaryAngle.b);
    // The tone is decided by the TRUE joint angle (aspect-corrected),
    // not the arc's on-screen shape — a distorted measure would colour
    // the joint wrong against the prescribed safety limits.
    const corrected = (i: number) => {
      const l = effective[i];
      return { x: l.x * aspect, y: l.y };
    };
    const deg = angleDegAt(
      corrected(primaryAngle.a),
      corrected(primaryAngle.vertex),
      corrected(primaryAngle.b),
    );
    const r = Math.max(18, Math.min(width, height) * 0.075);
    const lenA = Math.hypot(va.x - vv.x, va.y - vv.y) || 1;
    const lenB = Math.hypot(vb.x - vv.x, vb.y - vv.y) || 1;
    const sx = vv.x + ((va.x - vv.x) / lenA) * r;
    const sy = vv.y + ((va.y - vv.y) / lenA) * r;
    const ex = vv.x + ((vb.x - vv.x) / lenB) * r;
    const ey = vv.y + ((vb.y - vv.y) / lenB) * r;
    // Sweep flag follows the signed angle in screen (y-down) coordinates
    // so the arc always takes the smaller path between the two rays.
    const cross = (va.x - vv.x) * (vb.y - vv.y) - (va.y - vv.y) * (vb.x - vv.x);
    const sweep = cross >= 0 ? 1 : 0;
    const tone = angleArcTone(deg, angleLimits, jointStatus.primary);
    arc = {
      path: `M ${sx} ${sy} A ${r} ${r} 0 0 ${sweep} ${ex} ${ey}`,
      cx: vv.x,
      cy: vv.y,
      color: ARC_TONE_COLOR[tone],
    };
  }

  return (
    <View
      style={{ position: 'absolute', width, height, opacity: TRACKING_OPACITY[tracking] }}
      pointerEvents="none"
    >
      <Svg width={width} height={height}>
        {BONES.map(([a, b], i) =>
          shown(a) && shown(b) ? (
            <Line
              key={`b${i}`}
              x1={px(a).x}
              y1={px(a).y}
              x2={px(b).x}
              y2={px(b).y}
              stroke={boneColorFor(a, b)}
              strokeWidth={3}
              strokeLinecap="round"
            />
          ) : null,
        )}
        {arc ? (
          <>
            <Path
              d={arc.path}
              stroke={arc.color}
              strokeWidth={5}
              fill="none"
              strokeLinecap="round"
            />
            <Circle cx={arc.cx} cy={arc.cy} r={5} fill={arc.color} />
          </>
        ) : null}
        {effective.map((_, i) =>
          shown(i) ? (
            <Circle
              key={`j${i}`}
              testID={`pose-joint-${i}`}
              cx={px(i).x}
              cy={px(i).y}
              r={primaryIndices.has(i) || secondaryIndices.has(i) ? 6 : 3.5}
              fill={colorFor(i)}
            />
          ) : null,
        )}
      </Svg>
    </View>
  );
}

export { BLAZEPOSE };
