"""Exercise templates — read-only catalogue of exercise definitions.

``self_user`` accounts (Phase 7 self-serve wellness) see only the
wellness-safe subset: ``clinical_only=false`` templates. Clinical templates
are invisible to them on both the list and the by-id/by-key fetch — a 404,
not a 403, so the clinical catalogue isn't enumerable.
"""

import uuid

from fastapi import APIRouter, HTTPException, Path, status
from sqlalchemy import select

from app.deps import CurrentUser, DbDep
from app.models import ExerciseTemplate, Role
from app.schemas import ExerciseTemplateOut

router = APIRouter(prefix="/exercise-templates", tags=["exercise-templates"])


@router.get("", response_model=list[ExerciseTemplateOut])
async def list_templates(user: CurrentUser, db: DbDep) -> list[ExerciseTemplateOut]:
    """List exercise templates (any authenticated role). ``self_user``
    callers get only wellness-safe (``clinical_only=false``) rows."""
    stmt = select(ExerciseTemplate).order_by(ExerciseTemplate.key)
    if user.role == Role.SELF_USER:
        stmt = stmt.where(ExerciseTemplate.clinical_only.is_(False))
    result = await db.execute(stmt)
    return [ExerciseTemplateOut.model_validate(t) for t in result.scalars().all()]


@router.get("/{template_id}", response_model=ExerciseTemplateOut)
async def get_template(
    user: CurrentUser,
    db: DbDep,
    template_id: str = Path(),
) -> ExerciseTemplateOut:
    """Fetch a template by UUID or by its stable ``key`` (e.g. ``heel_slide``).
    Clinical templates 404 for ``self_user`` callers."""
    try:
        ident: uuid.UUID | str = uuid.UUID(template_id)
    except ValueError:
        ident = template_id

    stmt = select(ExerciseTemplate)
    stmt = (
        stmt.where(ExerciseTemplate.id == ident)
        if isinstance(ident, uuid.UUID)
        else stmt.where(ExerciseTemplate.key == ident)
    )
    if user.role == Role.SELF_USER:
        stmt = stmt.where(ExerciseTemplate.clinical_only.is_(False))
    template = (await db.execute(stmt)).scalar_one_or_none()
    if template is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Exercise template not found")
    return ExerciseTemplateOut.model_validate(template)
