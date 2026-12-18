package com.margelo.nitro.rehab.poselandmarker

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageFormat
import android.graphics.Matrix
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.YuvImage
import android.util.Log
import androidx.annotation.Keep
import androidx.camera.core.ImageProxy
import androidx.core.graphics.createBitmap
import com.facebook.proguard.annotations.DoNotStrip
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.core.Delegate
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.poselandmarker.PoseLandmarker
import com.margelo.nitro.NitroModules
import com.margelo.nitro.camera.HybridFrameSpec
import com.margelo.nitro.camera.public.NativeFrame
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer

/**
 * Kotlin implementation of the `PoseLandmarker` HybridObject.
 *
 * Wraps MediaPipe `tasks-vision` [PoseLandmarker] in VIDEO running mode.
 * Instances are created by [HybridPoseLandmarkerFactory]; the no-arg
 * constructor exists only so Nitro's generated JNI glue can instantiate
 * the class reflectively — it falls back to the `lite` model.
 *
 * The `.task` model file must be bundled in `src/main/assets` (gitignored;
 * see README). Inference runs synchronously on the VisionCamera frame
 * processor thread.
 */
@DoNotStrip
@Keep
class HybridPoseLandmarker(
  private val modelVariant: String = DEFAULT_VARIANT,
) : HybridPoseLandmarkerSpec() {

  override val variant: String
    get() = modelVariant

  private var landmarker: PoseLandmarker? = null
  private var useGpu = true
  /** Last timestamp handed to MediaPipe — VIDEO mode rejects non-increasing values. */
  private var lastTimestampMs = Long.MIN_VALUE
  /** One diagnostic log line per landmarker (orientation + visibility check on device). */
  private var loggedFirstPose = false

  private fun getOrCreateLandmarker(): PoseLandmarker {
    landmarker?.let { return it }
    val context = NitroModules.applicationContext
      ?: throw Error("RehabPoseLandmarker: no application context — is the app initialized?")
    val assetPath = "pose_landmarker_${modelVariant}.task"
    val created = try {
      createWithDelegate(context, assetPath, if (useGpu) Delegate.GPU else Delegate.CPU)
    } catch (e: Exception) {
      if (!useGpu) throw e
      Log.w(TAG, "GPU landmarker creation failed (${e.message}) — retrying on CPU", e)
      useGpu = false
      createWithDelegate(context, assetPath, Delegate.CPU)
    }
    landmarker = created
    return created
  }

  private fun createWithDelegate(
    context: android.content.Context,
    assetPath: String,
    delegate: Delegate,
  ): PoseLandmarker {
    val baseOptions = BaseOptions.builder()
      .setModelAssetPath(assetPath)
      .setDelegate(delegate)
      .build()
    val options = PoseLandmarker.PoseLandmarkerOptions.builder()
      .setBaseOptions(baseOptions)
      .setRunningMode(RunningMode.VIDEO)
      .setNumPoses(1)
      .setMinPoseDetectionConfidence(MIN_CONFIDENCE)
      .setMinPosePresenceConfidence(MIN_CONFIDENCE)
      .setMinTrackingConfidence(MIN_CONFIDENCE)
      .build()
    Log.i(TAG, "Creating PoseLandmarker ($assetPath, $delegate delegate)")
    return PoseLandmarker.createFromOptions(context, options)
  }

  @DoNotStrip
  @Keep
  override fun detectPose(frame: HybridFrameSpec, timestampMs: Double): Array<PoseLandmark> {
    val imageProxy = (frame as? NativeFrame)?.image
      ?: throw Error("RehabPoseLandmarker: frame is not a VisionCamera NativeFrame")
    // Rotate the pixels upright BEFORE inference instead of passing
    // ImageProcessingOptions.rotationDegrees: MediaPipe returns landmarks in
    // "the unrotated and uncropped input image coordinates system"
    // (https://github.com/google-ai-edge/mediapipe/blob/master/mediapipe/tasks/cc/vision/pose_landmarker/pose_landmarker_graph.cc),
    // i.e. the landscape sensor buffer — not the upright frame the app draws
    // and measures in. An upright input makes the two coordinate spaces equal.
    val rotation = imageProxy.imageInfo.rotationDegrees
    val upright = rotateUpright(imageProxyToBitmap(imageProxy), rotation)
    val mpImage = BitmapImageBuilder(upright).build()
    // Strictly increasing timestamps: a wall-clock step backwards would make
    // detectForVideo throw and (below) wrongly demote GPU → CPU for good.
    val ts = maxOf(timestampMs.toLong(), lastTimestampMs + 1)
    lastTimestampMs = ts
    val result = try {
      getOrCreateLandmarker().detectForVideo(mpImage, ts)
    } catch (e: Exception) {
      // GPU inference can fail at runtime where creation succeeded
      // (broken/partial GL on some emulators and devices). Drop to the
      // CPU delegate once and retry this frame.
      if (!useGpu) throw e
      Log.w(TAG, "GPU inference failed (${e.message}) — switching to CPU delegate", e)
      useGpu = false
      runCatching { landmarker?.close() }
      landmarker = null
      lastTimestampMs = Long.MIN_VALUE
      getOrCreateLandmarker().detectForVideo(mpImage, ts)
    }
    val pose = result.landmarks().firstOrNull() ?: return emptyArray()
    if (!loggedFirstPose && pose.size > 28) {
      loggedFirstPose = true
      val vis = intArrayOf(0, 23, 24, 25, 26, 27, 28).joinToString { i ->
        "$i:(%.2f,%.2f v=%s)".format(pose[i].x(), pose[i].y(), pose[i].visibility().orElse(-1f))
      }
      Log.i(TAG, "first pose: rotation=$rotation buffer=${imageProxy.width}x${imageProxy.height} " +
        "upright=${upright.width}x${upright.height} gpu=$useGpu landmarks $vis")
    }
    return Array(pose.size) { i ->
      val lm = pose[i]
      PoseLandmark(
        lm.x().toDouble(),
        lm.y().toDouble(),
        lm.z().toDouble(),
        lm.visibility().orElse(0f).toDouble(),
      )
    }
  }

  /** Release the MediaPipe graph (and its GL context) eagerly on JS `dispose()`. */
  override fun dispose() {
    runCatching { landmarker?.close() }
    landmarker = null
    super.dispose()
  }

  companion object {
    private const val TAG = "HybridPoseLandmarker"
    private const val DEFAULT_VARIANT = "lite"
    private const val MIN_CONFIDENCE = 0.5f

    /** Rotate [src] clockwise by [degrees] (CameraX `rotationDegrees`) to upright. */
    private fun rotateUpright(src: Bitmap, degrees: Int): Bitmap {
      if (degrees % 360 == 0) return src
      val matrix = Matrix().apply { postRotate(degrees.toFloat()) }
      val rotated = Bitmap.createBitmap(src, 0, 0, src.width, src.height, matrix, false)
      if (rotated !== src) src.recycle()
      return rotated
    }

    /**
     * Convert a CameraX [ImageProxy] to a [Bitmap].
     * Fast path: single-plane RGBA buffers. VisionCamera's
     * `pixelFormat: 'rgb'` frame output sets CameraX's
     * OUTPUT_IMAGE_FORMAT_RGBA_8888, which delivers ImageProxies that
     * report either ImageFormat.FLEX_RGBA_8888 or PixelFormat.RGBA_8888
     * depending on the CameraX version — both are 4-bytes-per-pixel
     * single-plane RGBA.
     * Fallback: YUV_420_888 via NV21 → JPEG — slow but correct.
     */
    private fun imageProxyToBitmap(image: ImageProxy): Bitmap {
      val isRgba = image.format == ImageFormat.FLEX_RGBA_8888 ||
        image.format == PixelFormat.RGBA_8888
      if (isRgba && image.planes.size == 1) {
        val plane = image.planes[0]
        val bitmap = createBitmap(image.width, image.height, Bitmap.Config.ARGB_8888)
        val rowStride = plane.rowStride
        val pixelStride = plane.pixelStride
        if (rowStride == image.width * 4 && pixelStride == 4) {
          bitmap.copyPixelsFromBuffer(plane.buffer)
        } else {
          // Row padding — copy row by row into a packed buffer.
          val packed = ByteArray(image.width * image.height * 4)
          val src = plane.buffer
          var dst = 0
          for (row in 0 until image.height) {
            val rowStart = row * rowStride
            src.position(rowStart)
            src.get(packed, dst, image.width * 4)
            dst += image.width * 4
          }
          bitmap.copyPixelsFromBuffer(ByteBuffer.wrap(packed))
        }
        return bitmap
      }
      if (image.format == ImageFormat.YUV_420_888) {
        return yuvToBitmap(image)
      }
      throw Error("RehabPoseLandmarker: unsupported frame format ${image.format}; " +
        "configure the frame output with pixelFormat 'rgb'")
    }

    private fun yuvToBitmap(image: ImageProxy): Bitmap {
      val nv21 = yuv420ToNv21(image)
      val yuv = YuvImage(nv21, ImageFormat.NV21, image.width, image.height, null)
      val out = ByteArrayOutputStream()
      yuv.compressToJpeg(Rect(0, 0, image.width, image.height), 90, out)
      val bytes = out.toByteArray()
      return BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        ?: throw Error("RehabPoseLandmarker: YUV→JPEG decode failed")
    }

    private fun yuv420ToNv21(image: ImageProxy): ByteArray {
      val width = image.width
      val height = image.height
      val ySize = width * height
      val uvSize = width * height / 4
      val nv21 = ByteArray(ySize + uvSize * 2)

      val yPlane = image.planes[0]
      val uPlane = image.planes[1]
      val vPlane = image.planes[2]

      // Y plane
      var offset = 0
      val yBuffer = yPlane.buffer
      for (row in 0 until height) {
        yBuffer.position(row * yPlane.rowStride)
        yBuffer.get(nv21, offset, width)
        offset += width
      }

      // Interleaved VU for NV21
      val uvHeight = height / 2
      val uvWidth = width / 2
      val uBuffer = uPlane.buffer
      val vBuffer = vPlane.buffer
      val uPixelStride = uPlane.pixelStride
      val vPixelStride = vPlane.pixelStride
      for (row in 0 until uvHeight) {
        for (col in 0 until uvWidth) {
          nv21[offset++] = vBuffer.get(row * vPlane.rowStride + col * vPixelStride)
          nv21[offset++] = uBuffer.get(row * uPlane.rowStride + col * uPixelStride)
        }
      }
      return nv21
    }
  }
}
