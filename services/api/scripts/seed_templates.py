"""Upsert exercise templates into the database — production-safe.

Unlike ``seed.py`` (demo users with a shared dev password), this touches
ONLY the ``exercise_templates`` table. The catalog JSON is generated from
the engine's source of truth:

    pnpm --filter @physiomirror/exercise-engine build
    node --input-type=module -e \
      "import {EXERCISE_DEFINITIONS} from './packages/exercise-engine/dist/exercises/index.js'; \
       console.log(JSON.stringify(EXERCISE_DEFINITIONS))" > /tmp/exercise-defs.json

Usage (from ``services/api``):

    DATABASE_URL=postgresql+psycopg://… uv run python \
        scripts/seed_templates.py /tmp/exercise-defs.json
"""

import asyncio
import json
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import select  # noqa: E402

from app.db import get_session_factory  # noqa: E402
from app.models import ExerciseTemplate  # noqa: E402


async def upsert_templates(defs: list[dict[str, Any]]) -> tuple[int, int]:
    factory = get_session_factory()
    created = updated = 0
    async with factory() as db:
        for d in defs:
            key = str(d["id"])
            # clinicalOnly absent → clinical (fail closed). The column is the
            # authoritative query-time flag; the definition blob carries the
            # same value for the engine/clients.
            clinical_only = bool(d.get("clinicalOnly", True))
            result = await db.execute(
                select(ExerciseTemplate).where(ExerciseTemplate.key == key)
            )
            template = result.scalar_one_or_none()
            if template is None:
                db.add(
                    ExerciseTemplate(
                        key=key, version=1, definition=d, clinical_only=clinical_only
                    )
                )
                created += 1
            elif template.definition != d or template.clinical_only != clinical_only:
                template.definition = d
                template.clinical_only = clinical_only
                template.version += 1
                updated += 1
        await db.commit()
    return created, updated


def main() -> None:
    if len(sys.argv) != 2:
        print(__doc__)
        raise SystemExit(2)
    defs = json.loads(Path(sys.argv[1]).read_text())
    if not isinstance(defs, list) or not all("id" in d for d in defs):
        raise SystemExit("expected a JSON list of exercise definitions with an 'id'")
    created, updated = asyncio.run(upsert_templates(defs))
    print(f"templates: {created} created, {updated} updated, {len(defs)} total")


if __name__ == "__main__":
    main()
