import { useEffect, useRef, useState } from 'react';
import { Image, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { PoseLandmarks } from '@physiomirror/exercise-engine';

import type { PoseSource } from '../../pose/PoseSource';
import { GlassCard } from './GlassCard';

// The silhouette artwork ships with the app bundle (see assets/illustrations).
const SILHOUETTE = require('../../../assets/illustrations/positioning-silhouette.png');

/** Minimum landmark visibility for the framing heuristics. */
const VISIBILITY = 0.5;
/** A visible landmark within this of a frame edge → step back. */
const EDGE = 0.06;
/** Horizontal deadband around frame centre before nudging left/right. */
const CENTER_DEADBAND = 0.12;
/** Body height below this → the patient is too far away. */
const MIN_BODY_SPAN = 0.4;

/**
 * Derive a directional positioning hint (i18n key) from the raw landmarks.
 *
 * Deliberately simple and defensive: it only fires when enough of the
 * body is actually visible, and returns `null` when the framing looks
 * fine — the PositioningMonitor's own `instructionKey` always wins when
 * present (the caller merges them).
 *
 * - no / too few visible landmarks → `positioning.show_full_body`
 * - any visible landmark hugging a frame edge → `camera.step_back`
 * - body bounding box too small → `camera.step_closer`
 * - body centre shifted left/right → `camera.move_right`/`camera.move_left`
 */
export function derivePositioningHint(landmarks: PoseLandmarks | null): string | null {
  if (!landmarks) {
    return 'positioning.show_full_body';
  }
  const visible = landmarks.filter((l) => l.visibility >= VISIBILITY);
  // Too little of the body tracked → generic "show full body" guidance.
  if (visible.length < 10) {
    return 'positioning.show_full_body';
  }
  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;
  for (const l of visible) {
    if (l.x < minX) minX = l.x;
    if (l.x > maxX) maxX = l.x;
    if (l.y < minY) minY = l.y;
    if (l.y > maxY) maxY = l.y;
  }
  // Body bounds spill out of the frame → move away from the camera.
  if (minX < EDGE || maxX > 1 - EDGE || minY < EDGE * 0.5 || maxY > 1 - EDGE * 0.5) {
    return 'camera.step_back';
  }
  // Whole body fits but is tiny → too far away.
  if (maxY - minY < MIN_BODY_SPAN) {
    return 'camera.step_closer';
  }
  // Off-centre horizontally → nudge toward centre.
  const centerX = (minX + maxX) / 2;
  if (centerX < 0.5 - CENTER_DEADBAND) return 'camera.move_right';
  if (centerX > 0.5 + CENTER_DEADBAND) return 'camera.move_left';
  return null;
}

export interface PositioningGuideProps {
  /** Frame source the guide taps for landmark-derived hints. */
  source: PoseSource | null;
  /** Authoritative hint from the PositioningMonitor (wins when present). */
  monitorHintKey?: string | null;
  /** Whether the guide updates (frozen while paused). */
  isActive?: boolean;
}

const HINT_REFRESH_MS = 400;

/**
 * Positioning-phase overlay: a semi-transparent full-body silhouette at
 * ~70% of the stage height plus a glass hint chip. The chip shows the
 * PositioningMonitor's instruction when it has one, else a directional
 * hint derived from the current landmarks (recomputed at a low cadence —
 * never per frame — so the screen doesn't re-render at frame rate).
 */
export function PositioningGuide({
  source,
  monitorHintKey,
  isActive = true,
}: PositioningGuideProps) {
  const { t } = useTranslation();
  const landmarksRef = useRef<PoseLandmarks | null>(null);
  const [derivedHint, setDerivedHint] = useState<string | null>(null);

  // Keep the latest landmarks in a ref — no re-render per frame.
  useEffect(() => {
    if (!source) return;
    const unsubscribe = source.onFrame((frame) => {
      landmarksRef.current = frame.landmarks;
    });
    return () => {
      unsubscribe();
      landmarksRef.current = null;
    };
  }, [source]);

  // Recompute the derived hint on a slow timer; setState only on change.
  useEffect(() => {
    const id = setInterval(() => {
      if (!isActive) return;
      const next = derivePositioningHint(landmarksRef.current);
      setDerivedHint((prev) => (prev === next ? prev : next));
    }, HINT_REFRESH_MS);
    return () => clearInterval(id);
  }, [isActive]);

  const hintKey = monitorHintKey ?? derivedHint ?? 'positioning.show_full_body';

  return (
    <View
      pointerEvents="none"
      style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center' }}
    >
      <Image
        source={SILHOUETTE}
        testID="positioning-silhouette"
        resizeMode="contain"
        style={{ position: 'absolute', top: '15%', height: '70%', width: '80%', opacity: 0.28 }}
      />
      <View style={{ position: 'absolute', bottom: '26%', alignItems: 'center' }}>
        <GlassCard testID="positioning-hint" style={{ paddingHorizontal: 16, paddingVertical: 10 }}>
          <Text style={{ color: '#ffffff', fontSize: 15, fontWeight: '600', textAlign: 'center' }}>
            {t(hintKey)}
          </Text>
        </GlassCard>
      </View>
    </View>
  );
}
