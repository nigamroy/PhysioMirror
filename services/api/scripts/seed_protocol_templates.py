"""Upsert protocol templates into the database — production-safe.

Seeds the ``protocol_template`` table (Phase 8) with sample multi-week
protocols referencing ``exercise_templates.key`` values from the engine
catalog.

IMPORTANT: every seeded protocol carries ``clinician_reviewed: false``.
The sets/reps/hold values below are placeholders shaped like common rehab
protocol progressions — they are NOT clinical guidance and must be
reviewed by a clinician before the flag flips (per the
no-hardcoded-clinical-values rule).

Usage (from ``services/api``)::

    DATABASE_URL=postgresql+psycopg://… uv run python \
        scripts/seed_protocol_templates.py
"""

import asyncio
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import select  # noqa: E402

from app.db import get_session_factory  # noqa: E402
from app.models import ProtocolTemplate  # noqa: E402

# Week shape: {"week": n, "items": [{exercise_template_key, sets, reps,
# hold_seconds, frequency_per_day}]} — see schemas.ProtocolWeek.
PROTOCOLS: list[dict[str, Any]] = [
    {
        "key": "tka_standard",
        "indication": "Total knee arthroplasty (post-op weeks 1-4)",
        "name": "Standard TKA early rehab",
        "clinician_reviewed": False,
        "weeks": [
            {
                "week": 1,
                "items": [
                    {
                        "exercise_template_key": "ankle_pumps",
                        "sets": 3,
                        "reps": 10,
                        "hold_seconds": 0,
                        "frequency_per_day": 3,
                    },
                    {
                        "exercise_template_key": "quad_sets",
                        "sets": 3,
                        "reps": 10,
                        "hold_seconds": 5,
                        "frequency_per_day": 3,
                    },
                    {
                        "exercise_template_key": "glute_sets",
                        "sets": 3,
                        "reps": 10,
                        "hold_seconds": 5,
                        "frequency_per_day": 3,
                    },
                    {
                        "exercise_template_key": "heel_slide",
                        "sets": 2,
                        "reps": 10,
                        "hold_seconds": 0,
                        "frequency_per_day": 2,
                    },
                ],
            },
            {
                "week": 2,
                "items": [
                    {
                        "exercise_template_key": "ankle_pumps",
                        "sets": 3,
                        "reps": 10,
                        "hold_seconds": 0,
                        "frequency_per_day": 3,
                    },
                    {
                        "exercise_template_key": "quad_sets",
                        "sets": 3,
                        "reps": 10,
                        "hold_seconds": 5,
                        "frequency_per_day": 3,
                    },
                    {
                        "exercise_template_key": "heel_slide",
                        "sets": 3,
                        "reps": 10,
                        "hold_seconds": 0,
                        "frequency_per_day": 2,
                    },
                    {
                        "exercise_template_key": "seated_knee_extension",
                        "sets": 2,
                        "reps": 10,
                        "hold_seconds": 3,
                        "frequency_per_day": 2,
                    },
                ],
            },
            {
                "week": 3,
                "items": [
                    {
                        "exercise_template_key": "quad_sets",
                        "sets": 3,
                        "reps": 10,
                        "hold_seconds": 5,
                        "frequency_per_day": 2,
                    },
                    {
                        "exercise_template_key": "heel_slide",
                        "sets": 3,
                        "reps": 12,
                        "hold_seconds": 0,
                        "frequency_per_day": 2,
                    },
                    {
                        "exercise_template_key": "seated_knee_extension",
                        "sets": 3,
                        "reps": 10,
                        "hold_seconds": 3,
                        "frequency_per_day": 2,
                    },
                    {
                        "exercise_template_key": "straight_leg_raise",
                        "sets": 2,
                        "reps": 10,
                        "hold_seconds": 2,
                        "frequency_per_day": 2,
                    },
                    {
                        "exercise_template_key": "calf_raise",
                        "sets": 2,
                        "reps": 10,
                        "hold_seconds": 0,
                        "frequency_per_day": 2,
                    },
                ],
            },
            {
                "week": 4,
                "items": [
                    {
                        "exercise_template_key": "heel_slide",
                        "sets": 3,
                        "reps": 12,
                        "hold_seconds": 0,
                        "frequency_per_day": 2,
                    },
                    {
                        "exercise_template_key": "seated_knee_extension",
                        "sets": 3,
                        "reps": 12,
                        "hold_seconds": 3,
                        "frequency_per_day": 2,
                    },
                    {
                        "exercise_template_key": "straight_leg_raise",
                        "sets": 3,
                        "reps": 10,
                        "hold_seconds": 2,
                        "frequency_per_day": 2,
                    },
                    {
                        "exercise_template_key": "mini_squat",
                        "sets": 2,
                        "reps": 10,
                        "hold_seconds": 0,
                        "frequency_per_day": 2,
                    },
                    {
                        "exercise_template_key": "calf_raise",
                        "sets": 3,
                        "reps": 10,
                        "hold_seconds": 0,
                        "frequency_per_day": 2,
                    },
                ],
            },
        ],
    },
    {
        "key": "acl_early",
        "indication": "ACL reconstruction / injury (early phase, weeks 1-4)",
        "name": "ACL early-phase rehab",
        "clinician_reviewed": False,
        "weeks": [
            {
                "week": 1,
                "items": [
                    {
                        "exercise_template_key": "ankle_pumps",
                        "sets": 3,
                        "reps": 10,
                        "hold_seconds": 0,
                        "frequency_per_day": 3,
                    },
                    {
                        "exercise_template_key": "quad_sets",
                        "sets": 3,
                        "reps": 10,
                        "hold_seconds": 5,
                        "frequency_per_day": 3,
                    },
                    {
                        "exercise_template_key": "heel_slide",
                        "sets": 2,
                        "reps": 10,
                        "hold_seconds": 0,
                        "frequency_per_day": 2,
                    },
                ],
            },
            {
                "week": 2,
                "items": [
                    {
                        "exercise_template_key": "quad_sets",
                        "sets": 3,
                        "reps": 10,
                        "hold_seconds": 5,
                        "frequency_per_day": 3,
                    },
                    {
                        "exercise_template_key": "glute_sets",
                        "sets": 3,
                        "reps": 10,
                        "hold_seconds": 5,
                        "frequency_per_day": 2,
                    },
                    {
                        "exercise_template_key": "heel_slide",
                        "sets": 3,
                        "reps": 10,
                        "hold_seconds": 0,
                        "frequency_per_day": 2,
                    },
                    {
                        "exercise_template_key": "side_lying_hip_abduction",
                        "sets": 2,
                        "reps": 10,
                        "hold_seconds": 0,
                        "frequency_per_day": 2,
                    },
                ],
            },
            {
                "week": 3,
                "items": [
                    {
                        "exercise_template_key": "quad_sets",
                        "sets": 3,
                        "reps": 10,
                        "hold_seconds": 5,
                        "frequency_per_day": 2,
                    },
                    {
                        "exercise_template_key": "heel_slide",
                        "sets": 3,
                        "reps": 12,
                        "hold_seconds": 0,
                        "frequency_per_day": 2,
                    },
                    {
                        "exercise_template_key": "side_lying_hip_abduction",
                        "sets": 3,
                        "reps": 10,
                        "hold_seconds": 0,
                        "frequency_per_day": 2,
                    },
                    {
                        "exercise_template_key": "standing_hip_flexion",
                        "sets": 2,
                        "reps": 10,
                        "hold_seconds": 0,
                        "frequency_per_day": 2,
                    },
                ],
            },
            {
                "week": 4,
                "items": [
                    {
                        "exercise_template_key": "straight_leg_raise",
                        "sets": 3,
                        "reps": 10,
                        "hold_seconds": 2,
                        "frequency_per_day": 2,
                    },
                    {
                        "exercise_template_key": "side_lying_hip_abduction",
                        "sets": 3,
                        "reps": 12,
                        "hold_seconds": 0,
                        "frequency_per_day": 2,
                    },
                    {
                        "exercise_template_key": "standing_hip_flexion",
                        "sets": 3,
                        "reps": 10,
                        "hold_seconds": 0,
                        "frequency_per_day": 2,
                    },
                    {
                        "exercise_template_key": "mini_squat",
                        "sets": 2,
                        "reps": 10,
                        "hold_seconds": 0,
                        "frequency_per_day": 2,
                    },
                ],
            },
        ],
    },
]


async def upsert_protocols(protocols: list[dict[str, Any]]) -> tuple[int, int]:
    factory = get_session_factory()
    created = updated = 0
    async with factory() as db:
        for p in protocols:
            key = str(p["key"])
            result = await db.execute(select(ProtocolTemplate).where(ProtocolTemplate.key == key))
            template = result.scalar_one_or_none()
            fields = {
                "indication": p["indication"],
                "name": p["name"],
                "weeks": p["weeks"],
                "clinician_reviewed": p.get("clinician_reviewed", False),
            }
            if template is None:
                db.add(ProtocolTemplate(key=key, **fields))
                created += 1
            elif any(getattr(template, f) != v for f, v in fields.items()):
                for f, v in fields.items():
                    setattr(template, f, v)
                updated += 1
        await db.commit()
    return created, updated


def main() -> None:
    created, updated = asyncio.run(upsert_protocols(PROTOCOLS))
    print(f"protocol templates: {created} created, {updated} updated, {len(PROTOCOLS)} total")


if __name__ == "__main__":
    main()
