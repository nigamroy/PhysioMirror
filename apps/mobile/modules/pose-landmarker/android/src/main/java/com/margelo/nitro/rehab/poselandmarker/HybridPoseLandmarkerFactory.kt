package com.margelo.nitro.rehab.poselandmarker

import androidx.annotation.Keep
import com.facebook.proguard.annotations.DoNotStrip

/**
 * Factory HybridObject: creates [HybridPoseLandmarker] instances with a
 * chosen model variant ('lite' | 'full' | 'heavy'). Nitro hybrid objects
 * cannot take constructor arguments from JS, so creation goes through
 * this factory.
 */
@DoNotStrip
@Keep
class HybridPoseLandmarkerFactory : HybridPoseLandmarkerFactorySpec() {
  @DoNotStrip
  @Keep
  override fun createPoseLandmarker(variant: String): HybridPoseLandmarkerSpec {
    return HybridPoseLandmarker(variant)
  }
}
