"""Root API router — mounted at ``/api/v1`` by ``app.main``."""

from fastapi import APIRouter

from app.api.routes import (
    admin,
    ai,
    alerts,
    analytics,
    auth,
    care_links,
    clinician,
    consents,
    dosage_requests,
    exercise_templates,
    internal,
    me,
    nudges,
    pain,
    patients,
    plans,
    protocol_templates,
    session_notes,
    sessions,
)

api_router = APIRouter()


@api_router.get("/health", tags=["health"])
def healthcheck() -> dict[str, str]:
    """Versioned healthcheck endpoint (no database dependency)."""
    return {"status": "ok"}


api_router.include_router(auth.router)
api_router.include_router(patients.router)
api_router.include_router(care_links.router)
api_router.include_router(exercise_templates.router)
api_router.include_router(plans.router)
api_router.include_router(protocol_templates.router)
api_router.include_router(sessions.router)
api_router.include_router(session_notes.router)
api_router.include_router(session_notes.notes_router)
api_router.include_router(nudges.patient_router)
api_router.include_router(nudges.router)
api_router.include_router(pain.router)
api_router.include_router(alerts.router)
api_router.include_router(analytics.router)
api_router.include_router(me.router)
api_router.include_router(dosage_requests.patient_router)
api_router.include_router(dosage_requests.router)
api_router.include_router(clinician.router)
api_router.include_router(consents.router)
api_router.include_router(admin.router)
api_router.include_router(internal.router)
api_router.include_router(ai.router)
