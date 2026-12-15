//
//  HybridPoseLandmarker.swift
//  RehabPoseLandmarker
//
//  Swift implementation of the `PoseLandmarker` HybridObject: wraps
//  MediaPipeTasksVision `PoseLandmarker` in .video running mode. Frames
//  arrive as VisionCamera `HybridFrameSpec`s and are unwrapped to
//  `CMSampleBuffer` — pixel data never crosses the bridge.
//

import Foundation
import NitroModules
import VisionCamera
import MediaPipeTasksVision

class HybridPoseLandmarker: HybridPoseLandmarkerSpec {
  /// 'lite' | 'full' | 'heavy' — resolved to `pose_landmarker_<variant>.task`.
  let variant: String
  private var landmarker: PoseLandmarker?

  /// The no-argument initializer is required by Nitro's generated
  /// autolinking code (`RehabPoseLandmarkerAutolinking.swift`); it falls
  /// back to the `lite` model.
  init(variant: String = "lite") {
    self.variant = variant
    super.init()
  }

  private func makeLandmarker() throws -> PoseLandmarker {
    if let landmarker { return landmarker }
    let modelName = "pose_landmarker_\(variant)"
    // The .task file must be added to the app target (or this pod's
    // resource bundle) — see modules/pose-landmarker/README.md.
    let path =
      Bundle.main.path(forResource: modelName, ofType: "task")
      ?? Bundle(for: Self.self).path(forResource: modelName, ofType: "task")
    guard let modelPath = path else {
      throw RuntimeError.error(
        withMessage:
          "RehabPoseLandmarker: \(modelName).task not found in bundle — " +
          "download it per modules/pose-landmarker/README.md and add it to the app target."
      )
    }
    let options = PoseLandmarkerOptions()
    options.baseOptions.modelAssetPath = modelPath
    options.baseOptions.delegate = .GPU
    options.runningMode = .video
    options.numPoses = 1
    options.minPoseDetectionConfidence = 0.5
    options.minPosePresenceConfidence = 0.5
    options.minTrackingConfidence = 0.5
    let created = try PoseLandmarker(options: options)
    self.landmarker = created
    return created
  }

  func detectPose(frame: any HybridFrameSpec, timestampMs: Double) throws -> [PoseLandmark] {
    guard let nativeFrame = frame as? any NativeFrame,
          let sampleBuffer = nativeFrame.sampleBuffer else {
      throw RuntimeError.error(
        withMessage: "RehabPoseLandmarker: frame is not a VisionCamera NativeFrame")
    }
    let mpImage = try MPImage(sampleBuffer: sampleBuffer)
    let result = try makeLandmarker().detect(
      videoFrame: mpImage,
      timestampInMilliseconds: Int(timestampMs))
    guard let pose = result.landmarks.first else { return [] }
    return pose.map { lm in
      PoseLandmark(
        x: Double(lm.x),
        y: Double(lm.y),
        z: Double(lm.z),
        visibility: Double(lm.visibility ?? 0))
    }
  }
}
