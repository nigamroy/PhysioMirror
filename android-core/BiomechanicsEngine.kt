package com.physiomirror.core.biomechanics

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * PhysioMirror — On-Device 3D Biomechanical Kinematics & Clinical Form Engine.
 *
 * Combines:
 *  1. 6-Axis IMU (Gyroscope + Accelerometer) 3D rotation compensation to eliminate
 *     perspective angle distortion when the smartphone is propped on the floor at a tilt.
 *  2. Adaptive 1-Euro low-pass filtering for jitter-free joint tracking without latency lag.
 *  3. Deterministic Clinical Finite-State Machine (FSM) with multilingual voice cue throttling.
 */
data class Vec3(
    val x: Float,
    val y: Float,
    val z: Float,
    val visibility: Float = 1.0f
) {
    operator fun minus(other: Vec3) = Vec3(x - other.x, y - other.y, z - other.z, min(visibility, other.visibility))
    fun dot(other: Vec3): Float = x * other.x + y * other.y + z * other.z
    fun norm(): Float = sqrt(x * x + y * y + z * z)
}

enum class RehabPhase {
    CALIBRATING,
    READY,
    ECCENTRIC_DESCENT,
    ISOMETRIC_HOLD,
    CONCENTRIC_ASCENT
}

enum class FormFault(
    val priority: Int,
    val cueEn: String,
    val cueHi: String,
    val cueTa: String,
    val cueTe: String
) {
    LOW_VISIBILITY(
        priority = 1,
        cueEn = "Step back slightly so your ankles and knees are clearly visible",
        cueHi = "थोड़ा पीछे हटें ताकि घुटने और टखने साफ दिखें",
        cueTa = "முழங்கால் மற்றும் கணுக்கால் தெரியும்படி சற்று பின்னால் நகரவும்",
        cueTe = "మోకాళ్ళు మరియు చీలమండలు కనిపించేలా కొంచెం వెనక్కి జరగండి"
    ),
    PAIN_ROM_CEILING(
        priority = 2,
        cueEn = "Safe depth reached. Hold gently and rise up",
        cueHi = "सुरक्षित गहराई पूरी हुई, अब धीरे ऊपर आएँ",
        cueTa = "பாதுகாப்பான அளவு போதும், மெதுவாக மேலே வரவும்",
        cueTe = "సురక్షితమైన లోతు చేరుకున్నారు, నెమ్మదిగా పైకి లేవండి"
    ),
    KNEE_VALGUS_CAVE_IN(
        priority = 3,
        cueEn = "Push your knees outward in line with your toes",
        cueHi = "घुटनों को अंदर मत मोड़िए, पंजों की सीध में बाहर रखें",
        cueTa = "முழங்காலை உள்நோக்கி வளைக்க வேண்டாம், கால் விரல் நேராக வைக்கவும்",
        cueTe = "మోకాళ్ళను లోపలికి వంచకండి, కాలి వేళ్ళకు తిన్నగా ఉంచండి"
    ),
    TRUNK_FORWARD_COLLAPSE(
        priority = 4,
        cueEn = "Keep your chest proud and back neutral",
        cueHi = "सीना सीधा रखें, कमर आगे मत झुकाइए",
        cueTa = "மார்பை நேராக வைத்திருங்கள், முதுகை வளைக்க வேண்டாம்",
        cueTe = "ఛాతీని నిటారుగా ఉంచండి, ముందుకు వంగకండి"
    ),
    ECCENTRIC_TOO_FAST(
        priority = 5,
        cueEn = "Slow down the descent, control the movement",
        cueHi = "थोड़ा धीरे नीचे जाएँ, झटका मत दें",
        cueTa = "மெதுவாக கீழே இறங்கவும்",
        cueTe = "నెమ్మదిగా కిందికి వెళ్ళండి"
    )
}

data class FrameTelemetry(
    val phase: RehabPhase,
    val cleanReps: Int,
    val compensatedReps: Int,
    val leftKneeFlexionDeg: Float,
    val rightKneeFlexionDeg: Float,
    val bilateralAsymmetryDeg: Float,
    val valgusDeviationDeg: Float,
    val trunkLeanDeg: Float,
    val activeFault: FormFault?,
    val spokenCue: String?
)

/**
 * Adaptive 1-Euro Low-Pass Filter (Casiez et al., CHI 2012)
 * Eliminates high-frequency keypoint jitter during isometric holds while preserving fast motion.
 */
class OneEuroFilter(
    private val minCutoff: Float = 1.1f,
    private val beta: Float = 0.04f,
    private val dCutoff: Float = 1.0f
) {
    private var prevValue: Float? = null
    private var prevDeriv: Float = 0f
    private var prevTimestampMs: Long? = null

    fun filter(value: Float, timestampMs: Long): Float {
        val lastTime = prevTimestampMs
        val lastVal = prevValue
        if (lastTime == null || lastVal == null || timestampMs <= lastTime) {
            prevValue = value
            prevTimestampMs = timestampMs
            return value
        }
        val dt = (timestampMs - lastTime) / 1000f
        val rawDeriv = (value - lastVal) / dt
        val edValue = lowPass(rawDeriv, prevDeriv, alpha(dt, dCutoff))
        prevDeriv = edValue

        val cutoff = minCutoff + beta * abs(edValue)
        val filtered = lowPass(value, lastVal, alpha(dt, cutoff))
        prevValue = filtered
        prevTimestampMs = timestampMs
        return filtered
    }

    private fun alpha(dt: Float, cutoff: Float): Float {
        val tau = 1.0f / (2.0f * PI.toFloat() * cutoff)
        return 1.0f / (1.0f + tau / dt)
    }

    private fun lowPass(current: Float, previous: Float, alpha: Float): Float =
        alpha * current + (1.0f - alpha) * previous
}

/**
 * Rotates MediaPipe 3D camera-space world landmarks into a true gravity-aligned anatomical frame
 * using the smartphone's real-time 6-axis IMU pitch and roll angles.
 */
object ImuTiltCompensator {
    fun deskewToGravityFrame(point: Vec3, devicePitchRad: Float, deviceRollRad: Float): Vec3 {
        // Undo roll around Z axis
        val cosR = cos(-deviceRollRad)
        val sinR = sin(-deviceRollRad)
        val x1 = point.x * cosR - point.y * sinR
        val y1 = point.x * sinR + point.y * cosR

        // Undo floor-lean pitch around X axis
        val cosP = cos(-devicePitchRad)
        val sinP = sin(-devicePitchRad)
        val y2 = y1 * cosP - point.z * sinP
        val z2 = y1 * sinP + point.z * cosP

        return Vec3(x1, y2, z2, point.visibility)
    }

    fun jointAngleDeg(proximal: Vec3, joint: Vec3, distal: Vec3): Float {
        val v1 = proximal - joint
        val v2 = distal - joint
        val denom = max(1e-6f, v1.norm() * v2.norm())
        val cosTheta = (v1.dot(v2) / denom).coerceIn(-1.0f, 1.0f)
        return Math.toDegrees(acos(cosTheta).toDouble()).toFloat()
    }
}

/**
 * Deterministic Knee/ACL Rehab Squat State Machine.
 */
class KneeRehabEngine(
    private val targetFlexionDeg: Float = 95f,      // Clinical knee interior angle target (180 = straight)
    private val safeMinAngleCeilingDeg: Float = 75f, // Clinician-configured pain-guard ROM limit
    private val requiredHoldMs: Long = 1500L,
    private val languageCode: String = "HI"
) {
    private var phase = RehabPhase.READY
    private var cleanReps = 0
    private var compensatedReps = 0
    private var faultInCurrentRep = false
    private var holdStartMs: Long = 0L
    private var lastVoiceCueMs: Long = 0L
    private var prevMeanKneeAngle: Float = 175f
    private var prevFrameMs: Long = 0L

    private val leftKneeFilter = OneEuroFilter()
    private val rightKneeFilter = OneEuroFilter()

    fun processFrame(
        landmarks33: List<Vec3>,
        devicePitchRad: Float,
        deviceRollRad: Float,
        timestampMs: Long
    ): FrameTelemetry {
        // MediaPipe Pose indices: 11/12 Shoulders, 23/24 Hips, 25/26 Knees, 27/28 Ankles
        val world = landmarks33.map { ImuTiltCompensator.deskewToGravityFrame(it, devicePitchRad, deviceRollRad) }

        val lHip = world[23]; val rHip = world[24]
        val lKnee = world[25]; val rKnee = world[26]
        val lAnkle = world[27]; val rAnkle = world[28]
        val lShoulder = world[11]; val rShoulder = world[12]

        val minLowerVisibility = listOf(lHip, rHip, lKnee, rKnee, lAnkle, rAnkle).minOf { it.visibility }
        if (minLowerVisibility < 0.65f) {
            return emitTelemetry(
                leftAngle = prevMeanKneeAngle,
                rightAngle = prevMeanKneeAngle,
                valgusDeg = 0f,
                trunkLeanDeg = 0f,
                fault = FormFault.LOW_VISIBILITY,
                timestampMs = timestampMs
            )
        }

        val lKneeDeg = leftKneeFilter.filter(ImuTiltCompensator.jointAngleDeg(lHip, lKnee, lAnkle), timestampMs)
        val rKneeDeg = rightKneeFilter.filter(ImuTiltCompensator.jointAngleDeg(rHip, rKnee, rAnkle), timestampMs)
        val meanKneeDeg = (lKneeDeg + rKneeDeg) * 0.5f

        // Frontal-plane medial knee valgus deviation (inward cave relative to hip-ankle frontal line)
        val leftMidFrontalX = (lHip.x + lAnkle.x) * 0.5f
        val rightMidFrontalX = (rHip.x + rAnkle.x) * 0.5f
        val medialValgusMeters = max(0f, (leftMidFrontalX - lKnee.x)) + max(0f, (rKnee.x - rightMidFrontalX))
        val valgusDeg = (medialValgusMeters * 140f).coerceAtMost(35f)

        // Sagittal trunk forward lean relative to gravity vertical (Y-axis)
        val midShoulder = Vec3((lShoulder.x + rShoulder.x) * 0.5f, (lShoulder.y + rShoulder.y) * 0.5f, (lShoulder.z + rShoulder.z) * 0.5f)
        val midHip = Vec3((lHip.x + rHip.x) * 0.5f, (lHip.y + rHip.y) * 0.5f, (lHip.z + rHip.z) * 0.5f)
        val verticalRef = Vec3(midHip.x, midHip.y - 1.0f, midHip.z)
        val trunkLeanDeg = ImuTiltCompensator.jointAngleDeg(midShoulder, midHip, verticalRef)

        // Angular velocity check (deg/sec)
        val dtSec = if (prevFrameMs > 0L) max(0.008f, (timestampMs - prevFrameMs) / 1000f) else 0.033f
        val angularVelocity = (meanKneeDeg - prevMeanKneeAngle) / dtSec
        prevMeanKneeAngle = meanKneeDeg
        prevFrameMs = timestampMs

        // Evaluate clinical safety & form rules by priority
        var detectedFault: FormFault? = null
        if (meanKneeDeg < safeMinAngleCeilingDeg) {
            detectedFault = FormFault.PAIN_ROM_CEILING
        } else if (meanKneeDeg < 145f && valgusDeg > 10.5f) {
            detectedFault = FormFault.KNEE_VALGUS_CAVE_IN
            faultInCurrentRep = true
        } else if (meanKneeDeg < 145f && trunkLeanDeg > 30f) {
            detectedFault = FormFault.TRUNK_FORWARD_COLLAPSE
            faultInCurrentRep = true
        } else if (phase == RehabPhase.ECCENTRIC_DESCENT && angularVelocity < -115f) {
            detectedFault = FormFault.ECCENTRIC_TOO_FAST
            faultInCurrentRep = true
        }

        // State transitions
        when (phase) {
            RehabPhase.CALIBRATING, RehabPhase.READY -> {
                if (meanKneeDeg < 155f && angularVelocity < -12f) {
                    phase = RehabPhase.ECCENTRIC_DESCENT
                    faultInCurrentRep = false
                }
            }
            RehabPhase.ECCENTRIC_DESCENT -> {
                if (meanKneeDeg <= targetFlexionDeg) {
                    phase = RehabPhase.ISOMETRIC_HOLD
                    holdStartMs = timestampMs
                } else if (meanKneeDeg > 165f) {
                    // Aborted shallow rep
                    phase = RehabPhase.READY
                }
            }
            RehabPhase.ISOMETRIC_HOLD -> {
                if (timestampMs - holdStartMs >= requiredHoldMs && meanKneeDeg > targetFlexionDeg + 8f) {
                    phase = RehabPhase.CONCENTRIC_ASCENT
                }
            }
            RehabPhase.CONCENTRIC_ASCENT -> {
                if (meanKneeDeg >= 166f) {
                    if (faultInCurrentRep) compensatedReps++ else cleanReps++
                    faultInCurrentRep = false
                    phase = RehabPhase.READY
                }
            }
        }

        return emitTelemetry(lKneeDeg, rKneeDeg, valgusDeg, trunkLeanDeg, detectedFault, timestampMs)
    }

    private fun emitTelemetry(
        leftAngle: Float,
        rightAngle: Float,
        valgusDeg: Float,
        trunkLeanDeg: Float,
        fault: FormFault?,
        timestampMs: Long
    ): FrameTelemetry {
        // Throttle voice coaching to 1 spoken phrase every 2.8 seconds so we never spam the patient
        var cueToSpeak: String? = null
        if (fault != null && timestampMs - lastVoiceCueMs >= 2800L) {
            lastVoiceCueMs = timestampMs
            cueToSpeak = when (languageCode.uppercase()) {
                "HI" -> fault.cueHi
                "TA" -> fault.cueTa
                "TE" -> fault.cueTe
                else -> fault.cueEn
            }
        }
        return FrameTelemetry(
            phase = phase,
            cleanReps = cleanReps,
            compensatedReps = compensatedReps,
            leftKneeFlexionDeg = leftAngle,
            rightKneeFlexionDeg = rightAngle,
            bilateralAsymmetryDeg = abs(leftAngle - rightAngle),
            valgusDeviationDeg = valgusDeg,
            trunkLeanDeg = trunkLeanDeg,
            activeFault = fault,
            spokenCue = cueToSpeak
        )
    }
}
