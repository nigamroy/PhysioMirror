"""Patient-scoped chat tools — the only functions the coaching model may call.

Port of ``services/worker-api/src/aiTools.ts``. Every tool executes with
``patient_id`` bound to the authenticated user, so the model can never reach
another patient's data. Results are JSON-serializable and paired with a
short human ``preview`` for the SSE 'tool' done event.
"""

import math
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import ExerciseTemplate, PainEntry, Plan, PlanItem, PlanStatus, RepResult, Session
from app.services.ai import ToolDef, ToolExecResult

# OpenAI-style tool schemas — sent only to models that accept `tools`
# (glm-5.3-flash + llama-3.3-70b; kimi-k2.7-code gets none).
CHAT_TOOLS: list[ToolDef] = [
    {
        "type": "function",
        "function": {
            "name": "get_todays_plan",
            "description": (
                "Get the patient's current active rehab plan: each exercise with side, sets, reps, "
                "hold time, and daily frequency. Use when the user asks what to do today or about "
                "their prescribed exercises."
            ),
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_recent_sessions",
            "description": (
                "List the patient's exercise sessions from the last N days: count, dates, "
                'completion, and rep counts. Use for adherence or "did I train" questions.'
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "days": {
                        "type": "integer",
                        "description": "Look-back window in days (1-90).",
                        "default": 7,
                    },
                },
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_pain_history",
            "description": (
                "Get the patient's logged pain scores from the last N days: latest score per "
                "timing (before/after/adhoc) plus recent entries. Use when the user mentions "
                "pain. Never interpret scores medically — suggest contacting the care team for "
                "concerns."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "days": {
                        "type": "integer",
                        "description": "Look-back window in days (1-90).",
                        "default": 14,
                    },
                },
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_progress_summary",
            "description": (
                "Summarize the patient's last 30 days: session count and mean peak angle per "
                "exercise. Use for progress or range-of-motion questions."
            ),
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
]


def _round1(value: float) -> float:
    """JS ``Math.round(v * 10) / 10`` — round-half-up to one decimal."""
    return math.floor(value * 10 + 0.5) / 10


def _days_arg(args: dict[str, Any], fallback: int) -> int:
    """Clamp the model-supplied ``days`` argument to a sane look-back window."""
    raw = args.get("days")
    d = (
        raw
        if isinstance(raw, int | float) and not isinstance(raw, bool) and math.isfinite(raw)
        else fallback
    )
    return min(max(math.floor(d), 1), 90)


def _days_ago(days: int) -> datetime:
    return datetime.now(UTC) - timedelta(days=days)


def _iso(dt: datetime) -> str:
    """Normalize a stored datetime to a UTC ISO-8601 string."""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC).isoformat()


async def _todays_plan(db: AsyncSession, patient_id: Any) -> ToolExecResult:
    rows = (
        await db.execute(
            select(
                ExerciseTemplate.key.label("exercise"),
                PlanItem.side,
                PlanItem.sets,
                PlanItem.reps,
                PlanItem.hold_seconds,
                PlanItem.frequency_per_day,
            )
            .join(Plan, Plan.id == PlanItem.plan_id)
            .join(ExerciseTemplate, ExerciseTemplate.id == PlanItem.exercise_template_id)
            .where(Plan.patient_id == patient_id, Plan.status == PlanStatus.ACTIVE)
            .order_by(PlanItem.created_at)
        )
    ).all()
    items = [
        {
            "exercise": row.exercise,
            "side": row.side.value,
            "sets": row.sets,
            "reps": row.reps,
            "hold_seconds": row.hold_seconds,
            "frequency_per_day": row.frequency_per_day,
        }
        for row in rows
    ]
    return {
        "result": {"status": "active" if items else "none", "items": items},
        "preview": (
            f"{len(items)} exercise(s) in today's plan" if items else "No active plan found"
        ),
    }


async def _recent_sessions(db: AsyncSession, patient_id: Any, days: int) -> ToolExecResult:
    reps_subq = (
        select(func.count(RepResult.id)).where(RepResult.session_id == Session.id).scalar_subquery()
    )
    rows = (
        await db.execute(
            select(Session.started_at, Session.completed, reps_subq.label("reps"))
            .where(Session.patient_id == patient_id, Session.started_at >= _days_ago(days))
            .order_by(Session.started_at.desc())
            .limit(25)
        )
    ).all()
    return {
        "result": {
            "days": days,
            "count": len(rows),
            "sessions": [
                {
                    "date": row.started_at.date().isoformat(),
                    "completed": bool(row.completed),
                    "reps": row.reps,
                }
                for row in rows
            ],
        },
        "preview": f"{len(rows)} session(s) in the last {days} day(s)",
    }


async def _pain_history(db: AsyncSession, patient_id: Any, days: int) -> ToolExecResult:
    # pain_entries has no joint/body-area column — the meaningful grouping is
    # `timing` (before/after/adhoc): report the latest score per timing.
    rows = (
        await db.execute(
            select(PainEntry.timing, PainEntry.score, PainEntry.note, PainEntry.created_at)
            .where(PainEntry.patient_id == patient_id, PainEntry.created_at >= _days_ago(days))
            .order_by(PainEntry.created_at.desc())
            .limit(50)
        )
    ).all()
    latest_by_timing: dict[str, dict[str, Any]] = {}
    for row in rows:
        # Rows are newest-first — first occurrence per timing is the latest.
        latest_by_timing.setdefault(
            row.timing.value, {"score": row.score, "created_at": _iso(row.created_at)}
        )
    latest_scores = [v["score"] for v in latest_by_timing.values()]
    return {
        "result": {
            "days": days,
            "latest_by_timing": latest_by_timing,
            "recent": [
                {
                    "timing": row.timing.value,
                    "score": row.score,
                    "note": row.note,
                    "created_at": _iso(row.created_at),
                }
                for row in rows[:10]
            ],
        },
        "preview": (
            f"Latest pain score {max(latest_scores)}/10"
            if latest_scores
            else "No pain entries logged"
        ),
    }


async def _progress_summary(db: AsyncSession, patient_id: Any) -> ToolExecResult:
    from_dt = _days_ago(30)
    exercise_col = func.coalesce(ExerciseTemplate.key, "exercise")
    per_exercise = (
        await db.execute(
            select(
                exercise_col.label("exercise"),
                func.count(func.distinct(Session.id)).label("sessions"),
                func.avg(RepResult.peak_angle).label("avg_peak_angle"),
            )
            .join(RepResult, RepResult.session_id == Session.id)
            .join(PlanItem, PlanItem.id == Session.plan_item_id, isouter=True)
            .join(
                ExerciseTemplate,
                ExerciseTemplate.id == PlanItem.exercise_template_id,
                isouter=True,
            )
            .where(Session.patient_id == patient_id, Session.started_at >= from_dt)
            .group_by(exercise_col)
        )
    ).all()
    total = await db.scalar(
        select(func.count(Session.id)).where(
            Session.patient_id == patient_id, Session.started_at >= from_dt
        )
    )
    total_sessions = total or 0
    return {
        "result": {
            "window_days": 30,
            "total_sessions": total_sessions,
            "per_exercise": [
                {
                    "exercise": row.exercise,
                    "sessions": row.sessions,
                    "avg_peak_angle": (
                        None if row.avg_peak_angle is None else _round1(row.avg_peak_angle)
                    ),
                }
                for row in per_exercise
            ],
        },
        "preview": f"{total_sessions} session(s) in the last 30 days",
    }


async def execute_chat_tool(
    db: AsyncSession, patient_id: Any, name: str, args: dict[str, Any]
) -> ToolExecResult:
    """Execute one model-requested tool, scoped to ``patient_id``.
    Unknown names return an error object the model can read — never throw."""
    match name:
        case "get_todays_plan":
            return await _todays_plan(db, patient_id)
        case "get_recent_sessions":
            return await _recent_sessions(db, patient_id, _days_arg(args, 7))
        case "get_pain_history":
            return await _pain_history(db, patient_id, _days_arg(args, 14))
        case "get_progress_summary":
            return await _progress_summary(db, patient_id)
        case _:
            return {"result": {"error": f"unknown tool: {name}"}, "preview": "Unknown tool"}
