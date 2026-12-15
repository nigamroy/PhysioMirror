"""AI endpoints — Workers AI features for the rehab app (research prototype).

Port of ``services/worker-api/src/routes/ai.ts``. Clinician-supervised home
rehab: ALL AI output is informational only and every prompt instructs the
model never to give medical advice, diagnosis, prescriptions, or
exercise/medication changes.

Transport: /chat, /session-summary and /clinician-brief stream server-sent
events (meta / thinking / tool / token / done / error); /insights and
/motivation stay plain JSON (short cached outputs). Once a stream starts the
HTTP status is already 200, so failures surface in-band as 'error' events
rather than HTTP error codes.
"""

import asyncio
import json
import logging
import math
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from datetime import UTC, datetime, timedelta
from typing import Any, NoReturn

from fastapi import APIRouter, HTTPException, Query, status
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.deps import CurrentUser, DbDep, assert_patient_access
from app.models import (
    AiCache,
    AiSummary,
    Alert,
    ExerciseTemplate,
    Language,
    PainEntry,
    PainTiming,
    Plan,
    PlanItem,
    RepResult,
    Role,
    Session,
)
from app.schemas import (
    AiChatRequest,
    AiClinicianBriefRequest,
    AiMotivationRequest,
    AiSessionSummaryRequest,
)
from app.services.ai import (
    AiUnavailable,
    ChatMessage,
    LlmStreamResult,
    SseEmit,
    run_llm,
    run_llm_stream,
    safety_classify,
)
from app.services.ai_tools import CHAT_TOOLS, execute_chat_tool

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/ai", tags=["ai"])

HOUR = timedelta(hours=1)
DAY = timedelta(days=1)

# ---------------------------------------------------------------------------
# Shared helpers
# ---------------------------------------------------------------------------


def _ai_503(err: BaseException) -> NoReturn:
    """AI exhaustion after the full fallback chain → 503 with a
    machine-readable code inside the ``{detail}`` envelope (JSON endpoints
    only)."""
    if isinstance(err, AiUnavailable):
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "ai_unavailable", "message": "AI service unavailable"},
        ) from err
    raise err


def _sse(run: Callable[[SseEmit], Awaitable[None]]) -> StreamingResponse:
    """Wrap an async SSE producer in a ``text/event-stream`` StreamingResponse.

    Frames are ``event: <name>\\ndata: <json>\\n\\n``. Anything thrown inside
    ``run`` is converted to a terminal 'error' event — the HTTP status is
    already committed to 200 once streaming begins, so failures can only be
    reported in-band.
    """

    async def gen() -> AsyncIterator[bytes]:
        queue: asyncio.Queue[bytes | None] = asyncio.Queue()

        def emit(event: str, data: Any) -> None:
            payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
            queue.put_nowait(f"event: {event}\ndata: {payload}\n\n".encode())

        async def produce() -> None:
            try:
                await run(emit)
            except Exception:
                logger.exception("AI SSE pipeline error")
                emit("error", {"code": "internal_error", "message": "AI stream failed"})
            finally:
                queue.put_nowait(None)

        task = asyncio.create_task(produce())
        try:
            while True:
                item = await queue.get()
                if item is None:
                    break
                yield item
        finally:
            if not task.done():
                task.cancel()

    return StreamingResponse(
        gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache"},
    )


def _emit_ai_error(emit: SseEmit, err: BaseException) -> None:
    """Translate chain-exhaustion into an SSE 'error' event (in-band 503)."""
    if isinstance(err, AiUnavailable):
        emit("error", {"code": "ai_unavailable", "message": "AI service unavailable"})
        return
    raise err


def _as_utc(dt: datetime) -> datetime:
    """Normalize a stored datetime to tz-aware UTC (SQLite returns naive)."""
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def _iso(dt: datetime) -> str:
    """ISO-8601 UTC string matching the worker's ``new Date().toISOString()``."""
    return _as_utc(dt).isoformat().replace("+00:00", "Z")


def _now() -> datetime:
    return datetime.now(UTC)


async def _cache_get(db: AsyncSession, key: str, ttl: timedelta) -> AiCache | None:
    """Read a still-fresh ai_cache row (created within ``ttl``), else None."""
    row = await db.get(AiCache, key)
    if row is None:
        return None
    return row if _as_utc(row.created_at) >= _now() - ttl else None


async def _cache_put(db: AsyncSession, key: str, payload: str) -> None:
    """Upsert an ai_cache row (mirrors the worker's INSERT ... ON CONFLICT)."""
    row = await db.get(AiCache, key)
    if row is None:
        db.add(AiCache(key=key, payload=payload, created_at=_now()))
    else:
        row.payload = payload
        row.created_at = _now()
    await db.commit()


def _locale_name(locale: Language) -> str:
    return {Language.HI: "Hindi", Language.MR: "Marathi"}.get(locale, "English")


def _round1(value: float) -> float:
    """JS ``Math.round(v * 10) / 10`` — round-half-up to one decimal."""
    return math.floor(value * 10 + 0.5) / 10


# ---------------------------------------------------------------------------
# POST /session-summary — per-session LLM summary, cached in ai_summaries.
# ---------------------------------------------------------------------------


async def _session_metrics(db: AsyncSession, session: Session) -> dict[str, Any]:
    reps = (
        (
            await db.execute(
                select(RepResult)
                .where(RepResult.session_id == session.id)
                .order_by(RepResult.rep_index)
            )
        )
        .scalars()
        .all()
    )
    peaks = [r.peak_angle for r in reps if r.peak_angle is not None]
    violations = sum(len(r.violations) for r in reps)

    exercise = "exercise session"
    side = "both"
    reps_target: int | None = None
    if session.plan_item_id is not None:
        item = await db.get(PlanItem, session.plan_item_id)
        if item is not None:
            side = item.side.value
            reps_target = item.sets * item.reps
            tpl_key = await db.scalar(
                select(ExerciseTemplate.key).where(ExerciseTemplate.id == item.exercise_template_id)
            )
            if tpl_key is not None:
                exercise = tpl_key

    pain = (
        (await db.execute(select(PainEntry).where(PainEntry.session_id == session.id)))
        .scalars()
        .all()
    )
    pain_before = next((p.score for p in pain if p.timing == PainTiming.BEFORE), None)
    pain_after = next((p.score for p in pain if p.timing == PainTiming.AFTER), None)

    duration_minutes: int | None = None
    if session.ended_at is not None:
        delta = _as_utc(session.ended_at) - _as_utc(session.started_at)
        if delta.total_seconds() > 0:
            duration_minutes = round(delta.total_seconds() / 60)

    return {
        "exercise": exercise,
        "side": side,
        "reps_completed": len(reps),
        "reps_target": reps_target,
        "valid_reps": sum(1 for r in reps if r.valid),
        "violations": violations,
        "peak_angle": max(peaks) if peaks else None,
        "mean_peak_angle": _round1(sum(peaks) / len(peaks)) if peaks else None,
        "pain_before": pain_before,
        "pain_after": pain_after,
        "duration_minutes": duration_minutes,
    }


@router.post("/session-summary")
async def session_summary(
    body: AiSessionSummaryRequest, user: CurrentUser, db: DbDep
) -> StreamingResponse:
    session = await db.get(Session, body.session_id)
    if session is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Session not found")
    await assert_patient_access(db, user, session.patient_id)

    cached = await db.get(AiSummary, session.id)
    if cached is not None:
        # Cache hit → one full-text 'token' + 'done'; no model call.
        async def replay(emit: SseEmit) -> None:
            emit("token", {"delta": cached.summary})
            emit(
                "done",
                {
                    "text": cached.summary,
                    "cached": True,
                    "model": cached.model,
                    "generated_at": _iso(cached.created_at),
                },
            )

        return _sse(replay)

    metrics = await _session_metrics(db, session)

    async def run(emit: SseEmit) -> None:
        try:
            result = await run_llm_stream(
                emit,
                system=(
                    "You are a supportive rehab coaching assistant summarizing a completed "
                    "exercise session for a patient. This is a clinician-supervised research "
                    "prototype — output is informational only, never medical advice. 2-4 short "
                    "sentences, plain language, encouraging, factual to the numbers. Never give "
                    "medical advice, diagnosis, or tell the user to change medication or "
                    "exercises; suggest messaging their clinician for concerns. End with no "
                    "questions."
                ),
                messages=[
                    ChatMessage(
                        role="user",
                        content=f"Session metrics (JSON): {json.dumps(metrics)}",
                    )
                ],
                max_tokens=512,
            )

            created_at = _now()
            try:
                db.add(
                    AiSummary(
                        session_id=session.id,
                        summary=result.text,
                        model=result.model,
                        created_at=created_at,
                    )
                )
                await db.commit()
            except IntegrityError:
                # A concurrent request already stored a summary for this
                # session (worker's ON CONFLICT DO NOTHING) — the streamed
                # answer is still valid.
                await db.rollback()

            emit(
                "done",
                {
                    "text": result.text,
                    "cached": False,
                    "model": result.model,
                    "generated_at": _iso(created_at),
                },
            )
        except Exception as err:
            _emit_ai_error(emit, err)

    return _sse(run)


# ---------------------------------------------------------------------------
# GET /insights — patient 7d-vs-prior-7d coaching insights, cached 6h.
# ---------------------------------------------------------------------------


async def _window_stats(
    db: AsyncSession, patient_id: uuid.UUID, from_dt: datetime, to_dt: datetime
) -> dict[str, Any]:
    sessions = (
        (
            await db.execute(
                select(Session).where(
                    Session.patient_id == patient_id,
                    Session.started_at >= from_dt,
                    Session.started_at < to_dt,
                )
            )
        )
        .scalars()
        .all()
    )
    reps = 0
    per_exercise: dict[str, dict[str, Any]] = {}
    for s in sessions:
        rep_rows = (
            (await db.execute(select(RepResult).where(RepResult.session_id == s.id)))
            .scalars()
            .all()
        )
        reps += len(rep_rows)
        exercise = "exercise"
        if s.plan_item_id is not None:
            key = await db.scalar(
                select(ExerciseTemplate.key)
                .join(PlanItem, PlanItem.exercise_template_id == ExerciseTemplate.id)
                .where(PlanItem.id == s.plan_item_id)
            )
            if key is not None:
                exercise = key
        agg = per_exercise.setdefault(exercise, {"sessions": 0, "angles": []})
        agg["sessions"] += 1
        for r in rep_rows:
            if r.peak_angle is not None:
                agg["angles"].append(r.peak_angle)

    pain_scores = (
        (
            await db.execute(
                select(PainEntry.score).where(
                    PainEntry.patient_id == patient_id,
                    PainEntry.created_at >= from_dt,
                    PainEntry.created_at < to_dt,
                )
            )
        )
        .scalars()
        .all()
    )
    pain_avg = _round1(sum(pain_scores) / len(pain_scores)) if pain_scores else None

    return {
        "sessions": len(sessions),
        "reps": reps,
        "pain_avg": pain_avg,
        "per_exercise": [
            {
                "exercise": exercise,
                "sessions": agg["sessions"],
                "mean_peak_angle": (
                    _round1(sum(agg["angles"]) / len(agg["angles"])) if agg["angles"] else None
                ),
            }
            for exercise, agg in per_exercise.items()
        ],
    }


async def _streak_days(db: AsyncSession, patient_id: uuid.UUID) -> int:
    """Consecutive days (ending today) with at least one session."""
    rows = (
        (
            await db.execute(
                select(Session.started_at)
                .where(
                    Session.patient_id == patient_id,
                    Session.started_at >= _now() - 60 * DAY,
                )
                .order_by(Session.started_at.desc())
            )
        )
        .scalars()
        .all()
    )
    days = {_as_utc(r).date() for r in rows}
    streak = 0
    cursor = _now().date()
    # Today may not have a session yet — count back from yesterday if so.
    if cursor not in days:
        cursor -= DAY
    while cursor in days:
        streak += 1
        cursor -= DAY
    return streak


@router.get("/insights")
async def insights(
    user: CurrentUser,
    db: DbDep,
    locale: Language = Query(default=Language.EN),
) -> dict[str, Any]:
    if user.role != Role.PATIENT:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Requires role: patient")

    key = f"insights:{user.id}:{locale.value}"
    cached = await _cache_get(db, key, 6 * HOUR)
    if cached is not None:
        try:
            cached_payload = json.loads(cached.payload)
            if isinstance(cached_payload, dict):
                return cached_payload
        except json.JSONDecodeError:
            pass  # corrupt cache row — regenerate below
        return {}

    now = _now()
    recent = await _window_stats(db, user.id, now - 7 * DAY, now)
    prior = await _window_stats(db, user.id, now - 14 * DAY, now - 7 * DAY)
    streak = await _streak_days(db, user.id)

    try:
        result = await run_llm(
            system=(
                "You are a rehab coaching assistant giving a patient their weekly progress "
                "insights. This is a clinician-supervised research prototype — output is "
                "informational only, never medical advice. Reply in "
                + _locale_name(locale)
                + '. Return STRICT JSON: {"insights":[{"title":"...","body":"..."}]} with 2-3 '
                "insights. Each title ≤ 6 words, each body 1-2 short sentences, plain language, "
                "encouraging, factual to the numbers. Never give medical advice or tell the "
                "user to change medication or exercises; suggest messaging their clinician for "
                "concerns."
            ),
            messages=[
                ChatMessage(
                    role="user",
                    content=(
                        f"Last 7 days (JSON): {json.dumps(recent)}\n"
                        f"Prior 7 days (JSON): {json.dumps(prior)}\n"
                        f"Current streak (days with ≥1 session): {streak}"
                    ),
                )
            ],
            max_tokens=640,
        )
    except Exception as err:
        _ai_503(err)

    parsed_insights: list[dict[str, str]] = []
    try:
        parsed = json.loads(result.text)
        if isinstance(parsed, dict) and isinstance(parsed.get("insights"), list):
            parsed_insights = [
                {"title": i["title"], "body": i["body"]}
                for i in parsed["insights"]
                if isinstance(i, dict)
                and isinstance(i.get("title"), str)
                and isinstance(i.get("body"), str)
            ][:3]
    except json.JSONDecodeError:
        pass
    # Unparseable output must never reach the patient: surface as
    # ai_unavailable so the client hides the card rather than rendering
    # raw model text.
    if not parsed_insights:
        _ai_503(AiUnavailable("unparseable insights output"))

    payload: dict[str, Any] = {
        "insights": parsed_insights,
        "generated_at": _iso(_now()),
        "model": result.model,
    }
    await _cache_put(db, key, json.dumps(payload))
    return payload


# ---------------------------------------------------------------------------
# POST /chat — patient coaching chat, SSE-streamed, with llama-guard
# pre-check and patient-scoped tool calling (plan / sessions / pain / progress).
# ---------------------------------------------------------------------------

CHAT_REFUSAL = (
    "I can't help with that — this coach only covers exercise technique, positioning, and "
    "motivation inside the rehab app. For anything medical or about your symptoms, please "
    "contact your care team."
)


@router.post("/chat")
async def chat(body: AiChatRequest, user: CurrentUser, db: DbDep) -> StreamingResponse:
    if user.role != Role.PATIENT:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Requires role: patient")

    messages: list[ChatMessage] = [
        ChatMessage(role=m.role, content=m.content) for m in body.messages[-12:]
    ]

    async def run(emit: SseEmit) -> None:
        # llama-guard screens the last user turn before any generation — a
        # block is an in-band 'error' event, not an HTTP error (status is
        # already 200).
        last_user = next((m for m in reversed(messages) if m["role"] == "user"), None)
        last_content = last_user.get("content") if last_user is not None else None
        if isinstance(last_content, str):
            verdict = await safety_classify(last_content)
            if verdict == "unsafe":
                emit("error", {"code": "content_blocked", "message": CHAT_REFUSAL})
                return

        try:
            result = await run_llm_stream(
                emit,
                system=(
                    "You are PhysioMirror Coach inside a clinician-supervised home rehab app "
                    "(research prototype, not a medical device). Answer questions about the "
                    "app's exercise technique, positioning, and motivation. Output is "
                    "informational only. You may call the provided tools to look up the "
                    "patient's current exercise plan, recent sessions, pain log, and 30-day "
                    "progress — use them when the answer depends on their data, and summarize "
                    "the results in plain language. Never diagnose, prescribe, change exercise "
                    "parameters, or comment on medication. If the user mentions severe/new "
                    "pain, dizziness, wound issues, or asks for medical advice → tell them to "
                    "stop and contact their care team, briefly. Keep answers under 120 words, "
                    "friendly."
                ),
                messages=messages,
                max_tokens=512,
                tools=CHAT_TOOLS,
                execute_tool=lambda name, args: execute_chat_tool(db, user.id, name, args),
            )
            emit("done", {"finish_reason": result.finish_reason})
        except Exception as err:
            _emit_ai_error(emit, err)

    return _sse(run)


# ---------------------------------------------------------------------------
# POST /motivation — single localized motivational line, cached 1h.
# ---------------------------------------------------------------------------


@router.post("/motivation")
async def motivation(body: AiMotivationRequest, user: CurrentUser, db: DbDep) -> dict[str, Any]:
    if user.role != Role.PATIENT:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Requires role: patient")

    key = f"motivation:{user.id}:{body.locale.value}"
    cached = await _cache_get(db, key, HOUR)
    if cached is not None:
        try:
            cached_payload = json.loads(cached.payload)
            if isinstance(cached_payload, dict):
                return cached_payload
        except json.JSONDecodeError:
            pass
        return {}

    try:
        result = await run_llm(
            system=(
                "You are a rehab coaching assistant. Write ONE short motivational line for a "
                "patient doing clinician-supervised home rehab (research prototype — "
                "informational only, never medical advice). Reply in "
                + _locale_name(body.locale)
                + ". One sentence, ≤ 20 words, warm, no questions, no medical claims."
            ),
            messages=[ChatMessage(role="user", content="One motivational line please.")],
            max_tokens=512,
        )
    except Exception as err:
        _ai_503(err)

    payload = {"message": result.text, "model": result.model}
    await _cache_put(db, key, json.dumps(payload))
    return payload


# ---------------------------------------------------------------------------
# POST /clinician-brief — 14-day clinical handoff draft, cached 1h.
# ---------------------------------------------------------------------------


@router.post("/clinician-brief")
async def clinician_brief(
    body: AiClinicianBriefRequest, user: CurrentUser, db: DbDep
) -> StreamingResponse:
    if user.role != Role.CLINICIAN:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Requires role: clinician")
    await assert_patient_access(db, user, body.patient_id)

    key = f"brief:{user.id}:{body.patient_id}"
    cached = await _cache_get(db, key, HOUR)
    if cached is not None:
        # Cache hit → one full-text 'token' + 'done'; no model call.
        cached_payload: dict[str, Any] = {}
        try:
            parsed_payload = json.loads(cached.payload)
            if isinstance(parsed_payload, dict):
                cached_payload = parsed_payload
        except json.JSONDecodeError:
            pass

        async def replay(emit: SseEmit) -> None:
            emit("token", {"delta": cached_payload.get("brief") or ""})
            emit(
                "done",
                {
                    "text": cached_payload.get("brief") or "",
                    "cached": True,
                    "model": cached_payload.get("model"),
                    "generated_at": cached_payload.get("generated_at") or _iso(cached.created_at),
                },
            )

        return _sse(replay)

    from_dt = _now() - 14 * DAY
    today = _now().date()

    # Adherence: completed sessions vs planned (plan overlap × frequency).
    plans = (
        (
            await db.execute(
                select(Plan).where(
                    Plan.patient_id == body.patient_id,
                    Plan.start_date <= today,
                    (Plan.end_date.is_(None)) | (Plan.end_date >= from_dt.date()),
                )
            )
        )
        .scalars()
        .all()
    )
    planned = 0
    for plan in plans:
        start = max(plan.start_date, from_dt.date())
        end = plan.end_date or today
        days = max((end - start).days + 1, 0)
        items = (
            (await db.execute(select(PlanItem).where(PlanItem.plan_id == plan.id))).scalars().all()
        )
        for item in items:
            planned += item.frequency_per_day * days

    sessions = (
        (
            await db.execute(
                select(Session)
                .where(
                    Session.patient_id == body.patient_id,
                    Session.started_at >= from_dt,
                )
                .order_by(Session.started_at)
            )
        )
        .scalars()
        .all()
    )
    completed = sum(1 for s in sessions if s.completed)
    adherence_pct = round(100 * completed / planned) if planned > 0 else None

    # ROM per exercise: first-half vs second-half mean peak angle over 14d.
    rom_by_exercise: dict[str, dict[str, list[float]]] = {}
    mid_dt = _now() - 7 * DAY
    for s in sessions:
        exercise = "exercise"
        if s.plan_item_id is not None:
            key2 = await db.scalar(
                select(ExerciseTemplate.key)
                .join(PlanItem, PlanItem.exercise_template_id == ExerciseTemplate.id)
                .where(PlanItem.id == s.plan_item_id)
            )
            if key2 is not None:
                exercise = key2
        rep_rows = (
            (await db.execute(select(RepResult).where(RepResult.session_id == s.id)))
            .scalars()
            .all()
        )
        peaks = [r.peak_angle for r in rep_rows if r.peak_angle is not None]
        if not peaks:
            continue
        bucket = rom_by_exercise.setdefault(exercise, {"first": [], "second": []})
        mean = sum(peaks) / len(peaks)
        bucket["first" if _as_utc(s.started_at) < mid_dt else "second"].append(mean)
    rom_trend = []
    for exercise, b in rom_by_exercise.items():
        first = _round1(sum(b["first"]) / len(b["first"])) if b["first"] else None
        second = _round1(sum(b["second"]) / len(b["second"])) if b["second"] else None
        rom_trend.append(
            {
                "exercise": exercise,
                "week1_mean_peak_angle": first,
                "week2_mean_peak_angle": second,
                "delta": (
                    _round1(second - first) if first is not None and second is not None else None
                ),
            }
        )

    # Pain: recent 7d vs prior 7d (avg + max).
    pain_rows = (
        (
            await db.execute(
                select(PainEntry).where(
                    PainEntry.patient_id == body.patient_id,
                    PainEntry.created_at >= from_dt,
                )
            )
        )
        .scalars()
        .all()
    )

    def pain_stats(rows: list[PainEntry]) -> dict[str, Any]:
        if not rows:
            return {"avg": None, "max": None}
        return {
            "avg": _round1(sum(r.score for r in rows) / len(rows)),
            "max": max(r.score for r in rows),
        }

    pain_recent = pain_stats([r for r in pain_rows if _as_utc(r.created_at) >= mid_dt])
    pain_prior = pain_stats([r for r in pain_rows if _as_utc(r.created_at) < mid_dt])

    # Unacknowledged alerts.
    alerts = (
        (
            await db.execute(
                select(Alert).where(
                    Alert.patient_id == body.patient_id, Alert.acknowledged_by.is_(None)
                )
            )
        )
        .scalars()
        .all()
    )
    alert_severities: dict[str, int] = {}
    for a in alerts:
        alert_severities[a.severity.value] = alert_severities.get(a.severity.value, 0) + 1

    metrics = {
        "window_days": 14,
        "planned_sessions": planned,
        "completed_sessions": completed,
        "adherence_pct": adherence_pct,
        "rom_trend_per_exercise": rom_trend,
        "pain_recent_7d": pain_recent,
        "pain_prior_7d": pain_prior,
        "pain_avg_delta": (
            _round1(pain_recent["avg"] - pain_prior["avg"])
            if pain_recent["avg"] is not None and pain_prior["avg"] is not None
            else None
        ),
        "unacknowledged_alerts": len(alerts),
        "alert_severities": alert_severities,
    }

    async def run(emit: SseEmit) -> None:
        try:
            result: LlmStreamResult = await run_llm_stream(
                emit,
                system=(
                    "You are drafting a clinical handoff brief for a clinician reviewing a "
                    "patient's home rehab data. This is a clinician-supervised research "
                    "prototype — an AI-generated draft for clinician review, informational "
                    "only, never medical advice. Factual, bullet-style, flag what needs "
                    "attention (adherence drops, ROM regression, pain increase, unacknowledged "
                    "alerts). Do not diagnose or recommend treatment changes."
                ),
                messages=[
                    ChatMessage(
                        role="user", content=f"14-day metrics (JSON): {json.dumps(metrics)}"
                    )
                ],
                max_tokens=640,
            )

            generated_at = _now()
            await _cache_put(
                db,
                key,
                json.dumps(
                    {
                        "brief": result.text,
                        "generated_at": _iso(generated_at),
                        "model": result.model,
                    }
                ),
            )
            emit(
                "done",
                {
                    "text": result.text,
                    "cached": False,
                    "model": result.model,
                    "generated_at": _iso(generated_at),
                },
            )
        except Exception as err:
            _emit_ai_error(emit, err)

    return _sse(run)
