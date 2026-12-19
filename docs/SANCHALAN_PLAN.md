# Sanchalan — Consolidated Build Plan

> **Status: COMPLETE (Phases 0–7 + B-1/B-2/B-3).** Production is live —
> FastAPI container at `rehabcoach-api.rough-cell-383c.workers.dev` on Neon
> Postgres, dashboard at `rehabcoach-dashboard.rough-cell-383c.workers.dev`,
> Worker API frozen. The body below is the historical spec; current state
> lives in `README.md`, `AGENTS.md`, `CLAUDE.md`, and `docs/ARCHITECTURE.md`.
> Remaining: on-device verification pass — release APK installed on device
> (Android test device, bundle verified against the live API); walking the
> `docs/MANUAL_TESTING.md` checklist.

Adapted from `sanchalan-build-plan.md` to the current PhysioMirror codebase.
This is the working spec — every task lists what exists vs what gets built.

## Locked decisions

| #   | Decision         | Resolution                                                                                                                                                                                                                                         |
| --- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Backend          | **FastAPI is the sole backend.** Deployed as a Cloudflare Container + Neon Postgres. The Worker API keeps serving production until cutover, then freezes. AI layer ports to FastAPI calling Workers AI over REST (same models, same SSE contract). |
| D2  | Pose bundle      | `lite` default; P2 noise-floor results decide whether `full` is offered per-device                                                                                                                                                                 |
| D3  | World landmarks  | No. Normalized 2D + `visibility` only; anything needing metric 3D is a bug                                                                                                                                                                         |
| D4  | Caregiver scope  | Logistics only (defer/skip/reminders/notes). Dosage changes → doctor queue                                                                                                                                                                         |
| D5  | Voice            | **Included.** `CueDecision` drives both the banner and the existing `CoachVoice` (en/hi/mr)                                                                                                                                                        |
| D6  | Self-serve       | **Included.** `self_user` role + wellness catalog in scope                                                                                                                                                                                         |
| D7  | Exercise catalog | 10 camera-scored + 3 guided-mode isometrics (list below)                                                                                                                                                                                           |

## Exercise catalog (evidence: AAOS OrthoInfo, AAHKS, Mass General TKA, Delaware ACL, OrthoBethesda HEPs)

**Scored (camera):** straight_leg_raise*, seated_knee_extension*, heel_slide*,
mini_squat*, glute_bridge, side_lying_hip_abduction, standing_hip_flexion,
wall_squat (needs `increasing: false` phase machine), calf_raise
(noise-floor-gated), shoulder_external_rotation (needs `ratio` signal).
\*already built.

**Guided/timer only (isometric — a camera cannot score a motionless
contraction):** quad_sets, ankle_pumps, glute_sets. Catalog carries
`trackingConfidence`; guided exercises never emit reps or faults.

## Standing rules

Carried from the plan + AGENTS.md: no video off-device; engine stays pure TS;
`PoseSource` abstraction only; no world landmarks; no AGPL; clinical
thresholds are marked placeholders in one file; silence beats a wrong
correction.

---

## PHASE B — Backend migration (new; prerequisite for P5+)

1. **B-1 AI port to FastAPI.** New `app/services/ai.py`: Workers AI REST
   (`api.cloudflare.com/client/v4/accounts/{id}/ai/run/{model}`) with the same
   fallback chain, streaming parse, tool loop, and SSE output —
   `StreamingResponse` emitting the identical `meta/thinking/tool/token/
done/error` contract. `aiTools` reimplemented against SQLAlchemy with
   JWT-patient scoping. `ai_cache`/`ai_summaries` tables via Alembic.
2. **B-2 Deploy.** Dockerfile exists; deploy as a Cloudflare Container on
   account `337c66…`; Neon Postgres for prod `DATABASE_URL`; secrets via
   `wrangler secret` / env.
3. **B-3 Cutover.** Repoint mobile `.env.production` + dashboard
   `NEXT_PUBLIC_API_URL` → new container URL; smoke-test SSE + auth +
   sync end-to-end; then freeze the Worker (leave deployed, stop extending).

## PHASE 0 — Geometry foundations (mostly missing — real bug)

- **P0-T1 Aspect-ratio correction.** `jointAngle` currently runs on raw
  normalized coords — a true 90° reads ~104° at 16:9. Add
  `FrameGeometry` + `correctAspect()`; distinct TS types for raw vs
  corrected points. **Every existing threshold was tuned on distorted
  geometry — revalidate all after this lands.**
- **P0-T2 Torso-length normalization.** `torsoLength()` (mean of 11–23 /
  12–24, gated on visibility); all distance signals divide by it; null →
  tracking failure.
- **P0-T3 Signal primitives** in `src/signals/` returning
  `{ value } | { unavailable: reason }` — never NaN/silent zero.
- **P0-T4** OneEuroFilter exists — add per-exercise `minCutoff/beta/dCutoff`
  config + the hold-jitter-vs-rep-lag fixture test.

## PHASE 1 — Constraint & fault engine (new layer beside repMachine)

- **P1-T1** `packages/exercise-schema` (zod) shared by engine, API,
  dashboard authoring UI.
- **P1-T2** Visibility gate → `TRACKING_LOST` state with `dropoutGraceMs`,
  plus front/side view-mismatch detection (shoulder-width ÷ torso).
- **P1-T3** Phase machine `SETUP→LIFT→HOLD→LOWER→REST` incl.
  `increasing:false` (wall squat). Hold timer accumulates only while no
  `blocksHold` constraint is violated — the core behavior.
- **P1-T4** Constraint evaluator: `dwellMs` entry, `exitMargin` hysteresis,
  `unavailable` ⇒ skipped, `FaultEvent` emission.
- **P1-T5** Cue arbiter: severity-ranked, cooldowns, suppress-when-
  self-correcting, max-3-then-escalate. Emits `CueDecision` → rendered by
  banner **and** spoken by `CoachVoice`.
- **P1-T6** Rep scoring: quality 0–100, `invalidatesRep` ⇒ uncounted but
  logged.

## PHASE 2 — Noise floor (early; informs every threshold)

Dev screen recording 60s stationary → per-landmark visibility, std-dev in
torso-lengths, per-joint angle jitter; JSON export, lite vs full bundles.
Decides calf_raise viability (guided-mode fallback if heel jitter > ~0.03
torso-lengths) and per-device `trackingConfidence`.

## PHASE 3 — Mobile visual layer (partially built)

- Skeleton per-joint states (normal/warning/violated), violated joints
  emphasized from active `CueDecision` — **extend existing overlay**.
- Cue banner (arbiter-driven, animated swaps, en/hi/mr) + CoachVoice hookup.
- Hold ring visibly pauses on `blocksHold` violation.
- Positioning gate: exists — add view-mismatch hints from P1-T2.
- **Landmark session recording** — persist sequences locally; keep worst-N
  reps by quality for clinician replay; upload governed by `consents`.
- Acceptance: full SLR session in replay mode, no device.

## PHASE 4 — Definitions & fixtures

- Author 6 new scored definitions + 3 guided isometrics; placeholders
  marked; one file per exercise, shared cue catalog.
- Fixtures per exercise: clean rep / each fault / tracking loss.
- Validate SLR first (exercises hold-gating + compensation + ROM + tempo).
- Clinician sign-off sheet per exercise; returned values = one constants-
  only commit. **Never invent clinical values.**

## PHASE 5 — Roles, care, envelope (FastAPI + Postgres)

- `self_user` role; `exercise_catalog.clinical_only` enforced at query layer.
- `care_relationship` table supersedes `care_links` (permissions, grantor,
  expiry, revocation).
- `plan_item.envelope` JSON + append-only `plan_change` log + caregiver
  `pending_change` queue (logistics only — API test proves a caregiver
  token cannot alter `rom_target` by any route).
- `protocol_template` (indication → week-by-week progression).
- Telemetry: `session_rep` (quality/counted), `form_event`,
  `session.tracking_quality` + model bundle.

## PHASE 6 — Clinician dashboard

- Verdict-first daily summary (green/amber/red + dominant problem) —
  generated by the existing AI brief pipeline fed with fault telemetry.
- Ranked faults with 7-day trend; adherence vs capability as separate rows.
- **Stick-figure replay of worst rep** (SVG animation from stored landmark
  sequence — highest-value screen, privacy-preserving).
- Tracking-quality badge on every summary.
- One-tap actions → `plan_change`; batched digest; constraint authoring
  form (schema-validated, never raw JSON).

## PHASE 7 — Caregiver + self-serve

- Caregiver: read-only views + logistics actions + dosage-request flow.
- Self-serve: wellness catalog browse (non-clinical only), self-authored
  schedule, no escalation UI, explicit "general wellness, not rehab" copy.

## PHASE 8 — Hardening

FPS on min Android + overlay; DPDP retention on landmark sequences; cue
banner accessibility for elderly users (primary population); full replay
suite in CI.

## Build order

**P0 → P1 → P2 → P4-SLR-only → P3 → rest of P4 → B → P5 → P6 → P7 → P8**

Track B can run parallel to P0–P2 (AI port doesn't touch the engine).
One exercise correcting perfectly on fixtures before scaling to the rest.
