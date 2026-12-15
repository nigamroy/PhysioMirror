"""Protocol templates — multi-week exercise protocols (Phase 8).

Prescriber content: list/fetch are clinician + admin only. Applying a
protocol to a plan lives at ``POST /plans/{plan_id}/apply-protocol``.
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, status
from sqlalchemy import select

from app.deps import DbDep, require_role
from app.models import ProtocolTemplate, Role, User
from app.schemas import ProtocolTemplateOut

router = APIRouter(prefix="/protocol-templates", tags=["protocol-templates"])

PrescriberUser = Annotated[User, Depends(require_role(Role.CLINICIAN, Role.ADMIN))]


@router.get("", response_model=list[ProtocolTemplateOut])
async def list_protocol_templates(
    user: PrescriberUser, db: DbDep
) -> list[ProtocolTemplateOut]:
    """List all protocol templates (clinician/admin only)."""
    result = await db.execute(select(ProtocolTemplate).order_by(ProtocolTemplate.key))
    return [ProtocolTemplateOut.model_validate(t) for t in result.scalars().all()]


@router.get("/{template_id}", response_model=ProtocolTemplateOut)
async def get_protocol_template(
    user: PrescriberUser,
    db: DbDep,
    template_id: str = Path(),
) -> ProtocolTemplateOut:
    """Fetch a protocol template by UUID or by its stable ``key``
    (e.g. ``tka_standard``)."""
    try:
        ident: uuid.UUID | str = uuid.UUID(template_id)
    except ValueError:
        ident = template_id

    stmt = select(ProtocolTemplate)
    stmt = (
        stmt.where(ProtocolTemplate.id == ident)
        if isinstance(ident, uuid.UUID)
        else stmt.where(ProtocolTemplate.key == ident)
    )
    template = (await db.execute(stmt)).scalar_one_or_none()
    if template is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Protocol template not found")
    return ProtocolTemplateOut.model_validate(template)
