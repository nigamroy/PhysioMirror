# physiomirror-analysis

Optional **Phase 7** service for the rehab-coaching monorepo. It analyzes
patient-uploaded exercise video clips with
[rtmlib](https://github.com/Tau-J/rtmlib) (RTMPose pose estimation,
**Apache-2.0** — verified on PyPI; no ultralytics/AGPL dependencies) and
produces per-frame joint-angle reports for rehab coaching.

## What it does

`POST /clips` accepts a short consented exercise clip (.mp4/.mov), runs
pose estimation on every frame, derives joint angles (knee/hip/elbow
flexion, left + right), detects rep-like cycles, stores a JSON report, and
then **deletes the video** per the privacy contract below.

## Privacy contract

- **Opt-in consent required.** `POST /clips` requires a non-empty
  `consent_token` form field. Every accepted upload appends one line to
  `consents.jsonl` containing the clip id and the **SHA-256 hash** of the
  token — never the raw token.
- **Automatic deletion.** The video is deleted after processing —
  unconditionally, on success _and_ on failure. With the default
  `VIDEO_RETENTION_SECONDS=0` deletion is immediate. With retention > 0 the
  clip is kept with a `<clip_id>.delete_after` sidecar and removed by the
  reaper (`analysis.cleanup.reap_expired_clips`, exposed as
  `POST /admin/cleanup`; production should run it on a schedule —
  cron/Celery beat — rather than on demand).
- **Reports only.** Only JSON angle reports are persisted. Frames never
  touch disk; no thumbnails or derived imagery are stored. Nothing
  containing clip contents is logged.

### Consent validation (standalone vs. integrated)

This service is self-contained: **any non-empty `consent_token` string is
accepted** as proof of consent and audited by hash. Real validation —
checking the token against the main API's `consents` table — is a Phase-7
integration task (see below).

## API

| Endpoint                      | Description                                                                                                                                                               |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`                 | Liveness; reports `enabled` flag and analyzer backend.                                                                                                                    |
| `POST /clips`                 | Multipart upload: `file` (.mp4/.mov, ≤ `MAX_UPLOAD_BYTES`) + `consent_token` (non-empty). Synchronous; returns `201` with `clip_id`, `report_url`, and the summary block. |
| `GET /clips/{clip_id}/report` | The persisted JSON report (`404` if unknown).                                                                                                                             |
| `POST /admin/cleanup`         | Run the retention reaper; returns deleted clip ids.                                                                                                                       |

### Report shape

```jsonc
{
  "clip_id": "…", "schema_version": 1, "analyzer": "rtmlib-balanced|mock",
  "keypoint_format": "coco17",
  "frame_count": 60, "fps": 30.0, "duration_s": 2.0,
  "created_at": "…", "consent_token_sha256": "…",
  "frames": [
    { "index": 0, "timestamp_ms": 0.0, "confidence": 0.91,
      "angles": { "knee_left": 171.2, "knee_right": 170.4,
                  "hip_left": 165.0, "hip_right": 164.1,
                  "elbow_left": 155.3, "elbow_right": 154.8 } }
  ],
  "summary": {
    "joints": { "knee_left": {"peak": 172.0, "min": 95.4, "rom": 76.6,
                              "coverage": 1.0}, … },
    "primary_joint": "knee_left",
    "rep_count": 3, "rep_peak_frames": [12, 32, 52]
  }
}
```

Angles are interior vertex angles in degrees (180 = straight joint);
`null` when the detection confidence is too low. Reps are counted as
prominent dips (flexion minima) in the primary joint's angle signal —
deliberately simple peak detection, not a validated clinical metric.

## Phase-7 integration plan (with `services/api`)

1. Main API records an explicit patient consent row (`consents` table) and
   issues a signed consent token scoped to clip analysis.
2. Patient's clip is uploaded to this service with that token
   (`POST /clips`). Integration task: verify the token server-side against
   the consents table before processing instead of the current
   non-empty-string check.
3. This service returns `clip_id` + report summary; the main API stores
   `clip_id` (or the report JSON) against the patient's exercise session.
4. Main API (or the patient client) fetches the full report via
   `GET /clips/{clip_id}/report`.

Open integration points: token verification against `consents`,
authentication between services, async job queue for long clips (this
service processes synchronously), scheduled cleanup runner.

## Backends

- `ANALYZER_BACKEND=rtmlib` — real inference. Requires the `pose` extra
  (`uv sync --extra pose`, included in `--all-extras` and the Docker
  image). rtmlib downloads YOLOX + RTMPose ONNX weights from OpenMMLab on
  first inference into `~/.cache/rtmlib`; mount that path or pre-bake it
  for offline deployments. `RTMLIB_MODE=lightweight|balanced|performance`.
- `ANALYZER_BACKEND=mock` — deterministic synthetic COCO-17 skeleton
  (squat-like cycle driven by frame index + content hash). No weights, no
  network. Used by the test suite via dependency injection; handy for dev.

## Development

Managed with [uv](https://docs.astral.sh/uv/). Python >= 3.12.

```sh
uv lock && uv sync --all-extras     # heavy: onnxruntime + opencv + rtmlib
uv run pytest                       # no model downloads needed (mock backend)
uv run ruff check . && uv run ruff format --check .
uv run mypy .
```

Run locally:

```sh
ENABLED=true ANALYZER_BACKEND=mock uv run uvicorn analysis.api:app --port 8000
curl -F file=@clip.mp4 -F consent_token=demo http://localhost:8000/clips
```

## Docker

```sh
docker build -t physiomirror-analysis .
docker run -p 8000:8000 -v analysis-data:/data physiomirror-analysis
```

Runtime deps worth noting: `libgl1`/`libglib2.0-0` are installed because
rtmlib's declared `opencv-python` dependency needs them (rtmlib does not
offer a headless-opencv requirement set).
