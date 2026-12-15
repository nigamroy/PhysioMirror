"""Pose-estimation backends.

Two interchangeable implementations behind the :class:`PoseAnalyzer`
protocol:

- :class:`RtmlibAnalyzer` — real RTMPose inference via ``rtmlib``
  (Apache-2.0). ONNX weights are downloaded by rtmlib on first use and
  cached under ``~/.cache/rtmlib``. Requires the ``pose`` extra.
- :class:`MockAnalyzer` — deterministic, weight-free analyzer that
  synthesizes a plausible COCO-17 skeleton per frame. Used by tests and by
  local dev where model downloads are unavailable.

Both emit the same :class:`FramePose` contract, so the downstream
angle/report pipeline is identical regardless of backend.
"""

from __future__ import annotations

import hashlib
import math
from dataclasses import dataclass
from typing import Protocol, runtime_checkable

import numpy as np
import numpy.typing as npt

# COCO-17 keypoint layout (mmpose/rtmpose ordering, ``to_openpose=False``).
KEYPOINT_NAMES: tuple[str, ...] = (
    "nose",  # 0
    "left_eye",  # 1
    "right_eye",  # 2
    "left_ear",  # 3
    "right_ear",  # 4
    "left_shoulder",  # 5
    "right_shoulder",  # 6
    "left_elbow",  # 7
    "right_elbow",  # 8
    "left_wrist",  # 9
    "right_wrist",  # 10
    "left_hip",  # 11
    "right_hip",  # 12
    "left_knee",  # 13
    "right_knee",  # 14
    "left_ankle",  # 15
    "right_ankle",  # 16
)
NUM_KEYPOINTS = len(KEYPOINT_NAMES)
KPT = {name: idx for idx, name in enumerate(KEYPOINT_NAMES)}


@dataclass
class FramePose:
    """Pose estimate for a single video frame.

    Attributes:
        detected: Whether a person was found in the frame.
        keypoints: ``(NUM_KEYPOINTS, 2)`` float array of ``(x, y)`` pixel
            coordinates. Meaningless when ``detected`` is False.
        scores: ``(NUM_KEYPOINTS,)`` float array of per-keypoint
            confidences in ``[0, 1]``.
    """

    detected: bool
    keypoints: npt.NDArray[np.float64]
    scores: npt.NDArray[np.float64]

    @classmethod
    def empty(cls) -> FramePose:
        """A frame with no detected person."""
        return cls(
            detected=False,
            keypoints=np.zeros((NUM_KEYPOINTS, 2), dtype=np.float64),
            scores=np.zeros(NUM_KEYPOINTS, dtype=np.float64),
        )

    @property
    def confidence(self) -> float:
        """Mean keypoint confidence for the frame (0 when undetected)."""
        if not self.detected:
            return 0.0
        return float(np.mean(self.scores))


@runtime_checkable
class PoseAnalyzer(Protocol):
    """Per-frame pose estimator.

    Implementations must be stateless with respect to video content: they
    receive one decoded BGR frame at a time and return a
    :class:`FramePose`. ``frame_index`` is provided so deterministic
    implementations can vary the pose over time.
    """

    @property
    def name(self) -> str:
        """Backend identifier recorded in reports."""
        ...

    def predict(self, frame: npt.NDArray[np.uint8], frame_index: int) -> FramePose:
        """Estimate the primary person's pose in ``frame``."""
        ...


class RtmlibAnalyzer:
    """RTMPose-backed analyzer using rtmlib's ``Body`` solution.

    The underlying YOLOX detector + RTMPose ONNX models are downloaded by
    rtmlib on first use (cached under ``~/.cache/rtmlib``), so construction
    is deferred until :meth:`_model` is first invoked.
    """

    def __init__(self, mode: str = "balanced") -> None:
        self._mode = mode
        self._body: object | None = None

    @property
    def name(self) -> str:
        return f"rtmlib-{self._mode}"

    def _model(self) -> object:
        if self._body is None:
            try:
                from rtmlib import Body
            except ImportError as exc:  # pragma: no cover - env dependent
                raise RuntimeError(
                    "rtmlib is not installed. Install the 'pose' extra "
                    "(`uv sync --extra pose`) or use the 'mock' backend."
                ) from exc
            self._body = Body(
                mode=self._mode,
                backend="onnxruntime",
                device="cpu",
                to_openpose=False,
            )
        return self._body

    def predict(self, frame: npt.NDArray[np.uint8], frame_index: int) -> FramePose:
        """Run RTMPose on one BGR frame; keep the highest-confidence person."""
        del frame_index
        keypoints, scores = self._model()(frame)  # type: ignore[operator]
        kpts = np.asarray(keypoints, dtype=np.float64)
        scrs = np.asarray(scores, dtype=np.float64)
        if kpts.ndim != 3 or kpts.shape[0] == 0:
            return FramePose.empty()
        # Pick the detected person with the highest mean keypoint score.
        best = int(np.argmax(scrs.reshape(scrs.shape[0], -1).mean(axis=1)))
        person_kpts = kpts[best]
        person_scores = scrs[best].reshape(-1)
        if person_kpts.shape[0] < NUM_KEYPOINTS:
            return FramePose.empty()
        return FramePose(
            detected=True,
            keypoints=person_kpts[:NUM_KEYPOINTS, :2],
            scores=np.clip(person_scores[:NUM_KEYPOINTS], 0.0, 1.0),
        )


class MockAnalyzer:
    """Deterministic analyzer that synthesizes a COCO-17 stick figure.

    The figure performs a squat-like cycle: both knees (and, with a smaller
    amplitude, the elbows) flex and extend sinusoidally with
    ``period_frames``. A small deterministic jitter derived from the frame
    content hash keeps repeated clips distinct while remaining fully
    reproducible — no model weights, no randomness, no I/O.
    """

    def __init__(self, period_frames: int = 20) -> None:
        if period_frames < 4:
            raise ValueError("period_frames must be >= 4")
        self._period = period_frames

    @property
    def name(self) -> str:
        return "mock"

    def predict(self, frame: npt.NDArray[np.uint8], frame_index: int) -> FramePose:
        digest = hashlib.sha256(frame.tobytes()[:4096] + frame_index.to_bytes(8, "big")).digest()
        rng = np.random.default_rng(int.from_bytes(digest[:8], "big"))
        jitter = rng.uniform(-1.5, 1.5, size=(NUM_KEYPOINTS, 2))

        h, w = (int(frame.shape[0]), int(frame.shape[1])) if frame.ndim >= 2 else (480, 640)
        phase = 2.0 * math.pi * (frame_index % self._period) / self._period

        # Knee angle cycles between ~170deg (extended) and ~95deg (flexed).
        knee_angle = math.radians(132.5 - 37.5 * math.cos(phase))
        # Elbows follow a smaller counter-phase oscillation.
        elbow_angle = math.radians(150.0 - 20.0 * math.cos(phase + math.pi / 3))

        kpts = _stick_figure(w, h, knee_angle, elbow_angle) + jitter
        scores = np.full(NUM_KEYPOINTS, 0.9, dtype=np.float64) + rng.uniform(
            -0.05, 0.05, size=NUM_KEYPOINTS
        )
        return FramePose(
            detected=True,
            keypoints=kpts.astype(np.float64),
            scores=np.clip(scores, 0.0, 1.0),
        )


def _limb_endpoint(
    origin: tuple[float, float],
    length: float,
    angle_from_up: float,
) -> tuple[float, float]:
    """Endpoint of a limb segment rotated ``angle_from_up`` rad from straight-up.

    ``angle_from_up`` = 0 points the segment straight up, pi points it
    straight down. Positive angles rotate toward +x (image right).
    """
    return (
        origin[0] + length * math.sin(angle_from_up),
        origin[1] - length * math.cos(angle_from_up),
    )


def _stick_figure(
    width: int, height: int, knee_angle: float, elbow_angle: float
) -> npt.NDArray[np.float64]:
    """Build a front-facing COCO-17 stick figure with the given joint angles.

    ``knee_angle`` is the interior hip-knee-ankle angle; ``elbow_angle`` the
    interior shoulder-elbow-wrist angle.
    """
    cx, cy = width * 0.5, height * 0.45
    torso, thigh, shin, upper_arm, forearm = 90.0, 90.0, 90.0, 60.0, 60.0

    kpts = np.zeros((NUM_KEYPOINTS, 2), dtype=np.float64)

    # Head / torso anchors.
    kpts[KPT["nose"]] = (cx, cy - torso - 30.0)
    for side, dx in (("left", -18.0), ("right", 18.0)):
        kpts[KPT[f"{side}_eye"]] = (cx + dx * 0.5, cy - torso - 38.0)
        kpts[KPT[f"{side}_ear"]] = (cx + dx, cy - torso - 34.0)
        kpts[KPT[f"{side}_shoulder"]] = (cx + dx * 2.0, cy - torso)
        kpts[KPT[f"{side}_hip"]] = (cx + dx * 1.2, cy)

    # Legs: hip -> knee points straight down; knee -> ankle is placed so the
    # interior knee angle equals ``knee_angle``. Interior angle alpha means
    # the shin deviates from straight-down by (pi - alpha).
    shin_dir = math.pi - knee_angle  # measured from straight-down toward +x
    for side in ("left", "right"):
        hip = tuple(kpts[KPT[f"{side}_hip"]])
        knee = (hip[0], hip[1] + thigh)
        kpts[KPT[f"{side}_knee"]] = knee
        sign = -1.0 if side == "left" else 1.0
        ankle = (
            knee[0] + sign * shin * math.sin(shin_dir),
            knee[1] + shin * math.cos(shin_dir),
        )
        kpts[KPT[f"{side}_ankle"]] = ankle

    # Arms: shoulder -> elbow points down-ish; elbow -> wrist placed so the
    # interior elbow angle equals ``elbow_angle``.
    fore_dir = math.pi - elbow_angle  # from straight-down toward -x (outward)
    for side in ("left", "right"):
        shoulder = tuple(kpts[KPT[f"{side}_shoulder"]])
        sign = -1.0 if side == "left" else 1.0
        elbow = (shoulder[0] + sign * 8.0, shoulder[1] + upper_arm)
        kpts[KPT[f"{side}_elbow"]] = elbow
        wrist = (
            elbow[0] + sign * forearm * math.sin(fore_dir),
            elbow[1] + forearm * math.cos(fore_dir),
        )
        kpts[KPT[f"{side}_wrist"]] = wrist

    return kpts


def build_analyzer(backend: str, rtmlib_mode: str = "balanced") -> PoseAnalyzer:
    """Construct the analyzer named by ``backend`` ("rtmlib" or "mock")."""
    if backend == "mock":
        return MockAnalyzer()
    if backend == "rtmlib":
        return RtmlibAnalyzer(mode=rtmlib_mode)
    raise ValueError(f"unknown analyzer backend: {backend!r}")
