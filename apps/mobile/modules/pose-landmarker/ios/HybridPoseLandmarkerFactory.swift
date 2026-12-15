//
//  HybridPoseLandmarkerFactory.swift
//  RehabPoseLandmarker
//
//  Factory HybridObject — Nitro hybrid objects cannot take constructor
//  arguments from JS, so model-variant selection goes through here.
//

import Foundation
import NitroModules

class HybridPoseLandmarkerFactory: HybridPoseLandmarkerFactorySpec {
  func createPoseLandmarker(variant: String) throws -> any HybridPoseLandmarkerSpec {
    return HybridPoseLandmarker(variant: variant)
  }
}
