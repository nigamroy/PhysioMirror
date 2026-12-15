import { NitroModules } from 'react-native-nitro-modules';

import type { PoseLandmark, PoseLandmarker, PoseLandmarkerFactory } from './PoseLandmarker.nitro';

export type { PoseLandmark, PoseLandmarker, PoseLandmarkerFactory };

export type PoseModelVariant = 'lite' | 'full' | 'heavy';

/**
 * Create a BlazePose landmarker for the given model variant.
 *
 * The returned hybrid object is callable synchronously from any worklet
 * runtime — that is the whole point of the Nitro bridge: the frame
 * processor calls `detectPose(frame, ts)` without hopping to the RN
 * thread.
 *
 * Throws when the native module is not linked (Expo Go, jest) or the
 * model `.task` file is missing from app assets — callers should treat
 * this as "live pose unavailable" and fall back to `ReplaySource`.
 */
export function createPoseLandmarker(variant: PoseModelVariant = 'lite'): PoseLandmarker {
  const factory = NitroModules.createHybridObject<PoseLandmarkerFactory>('PoseLandmarkerFactory');
  return factory.createPoseLandmarker(variant);
}
