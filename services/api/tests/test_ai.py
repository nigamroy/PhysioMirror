"""AI endpoints — SSE contract, fallback chain, tool loop, caching.

Workers AI REST calls are faked with an ``httpx.MockTransport`` injected via
``app.services.ai._client`` — tests assert on the downstream SSE event
contract, not on real model output.
"""

import json
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest
import pytest_asyncio
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

import app.services.ai as ai_service
from app.api.routes.ai import CHAT_REFUSAL
from app.config import Settings
from app.models import PainEntry, PainTiming, Session
from tests.conftest import World, auth_headers

GLM = "@cf/zai-org/glm-5.3-flash"
KIMI = "@cf/moonshotai/kimi-k2.7-code"
LLAMA = "@cf/meta/llama-3.3-70b-instruct-fp8-fast"
GUARD = "@cf/meta/llama-guard-3-8b"


def _sse_bytes(chunks: list[dict[str, Any]]) -> bytes:
    """Build an upstream Workers AI SSE body: ``data: {json}\\n\\n`` per
    chunk, terminated by ``data: [DONE]``."""
    out = b""
    for chunk in chunks:
        out += b"data: " + json.dumps(chunk).encode() + b"\n\n"
    return out + b"data: [DONE]\n\n"


def _sse_response(chunks: list[dict[str, Any]]) -> httpx.Response:
    return httpx.Response(
        200,
        headers={"content-type": "text/event-stream"},
        content=_sse_bytes(chunks),
    )


def _json_response(result: Any) -> httpx.Response:
    """Non-stream Workers AI REST envelope: {result, success, errors, messages}."""
    return httpx.Response(
        200, json={"result": result, "success": True, "errors": [], "messages": []}
    )


def _error_response(status: int = 500) -> httpx.Response:
    return httpx.Response(
        status,
        json={"result": None, "success": False, "errors": [{"message": "boom"}], "messages": []},
    )


def _content_chunk(delta: str, finish: str | None = None) -> dict[str, Any]:
    ch: dict[str, Any] = {"delta": {"content": delta}}
    if finish is not None:
        ch["finish_reason"] = finish
    return {"choices": [ch]}


def _thinking_chunk(delta: str) -> dict[str, Any]:
    return {"choices": [{"delta": {"reasoning_content": delta}}]}


def _tool_calls_chunk(
    tool_calls: list[dict[str, Any]], finish: str | None = None
) -> dict[str, Any]:
    ch: dict[str, Any] = {"delta": {"tool_calls": tool_calls}}
    if finish is not None:
        ch["finish_reason"] = finish
    return {"choices": [ch]}


def parse_sse(body: str) -> list[tuple[str, Any]]:
    """Parse a downstream SSE body into (event, data) pairs."""
    events: list[tuple[str, Any]] = []
    for block in body.split("\n\n"):
        block = block.strip()
        if not block:
            continue
        event = None
        data = None
        for line in block.splitlines():
            if line.startswith("event:"):
                event = line[6:].strip()
            elif line.startswith("data:"):
                data = json.loads(line[5:].strip())
        events.append((event or "", data))
    return events


class FakeWorkersAI:
    """MockTransport handler dispatching per model id; records every call."""

    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []
        # model-id substring → fn(payload, call_number_for_that_model) → Response
        self.handlers: dict[str, Callable[[dict[str, Any], int], httpx.Response]] = {}
        self.guard_verdict = "safe"

    def on(self, model_substr: str, fn: Callable[[dict[str, Any], int], httpx.Response]) -> None:
        self.handlers[model_substr] = fn

    def calls_for(self, model_substr: str) -> list[dict[str, Any]]:
        return [c for c in self.calls if model_substr in c["model"]]

    def dispatch(self, request: httpx.Request) -> httpx.Response:
        model = request.url.path.rsplit("/ai/run/", 1)[-1]
        payload = json.loads(request.content)
        self.calls.append({"model": model, "payload": payload})
        if "llama-guard" in model:
            return _json_response({"response": self.guard_verdict})
        call_no = len([c for c in self.calls if c["model"] == model])
        for substr, fn in self.handlers.items():
            if substr in model:
                return fn(payload, call_no)
        return _error_response()


@pytest_asyncio.fixture
async def workers_ai(monkeypatch: pytest.MonkeyPatch) -> FakeWorkersAI:
    fake = FakeWorkersAI()
    transport = httpx.MockTransport(fake.dispatch)
    monkeypatch.setattr(ai_service, "_client", lambda: httpx.AsyncClient(transport=transport))
    # Point settings at fake credentials so safety_classify/run_llm proceed —
    # the MockTransport intercepts every request regardless of URL.
    settings = Settings(cf_account_id="test-account", cf_ai_api_token="test-token")
    monkeypatch.setattr(ai_service, "get_settings", lambda: settings)
    return fake


# ---------------------------------------------------------------------------
# POST /ai/chat
# ---------------------------------------------------------------------------


async def test_chat_sse_event_order(
    client: AsyncClient, world: World, workers_ai: FakeWorkersAI
) -> None:
    """meta → thinking → token* → done, in order, with reasoning kept out of
    the token channel."""
    workers_ai.on(
        "glm-5.3-flash",
        lambda payload, n: _sse_response(
            [
                _thinking_chunk("Let me think "),
                _thinking_chunk("about this."),
                _content_chunk("Keep up "),
                _content_chunk("the good work!", finish="stop"),
            ]
        ),
    )

    headers = await auth_headers(client, "patient1@test.dev")
    resp = await client.post(
        "/api/v1/ai/chat",
        json={"messages": [{"role": "user", "content": "How am I doing?"}]},
        headers=headers,
    )
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("text/event-stream")

    events = parse_sse(resp.text)
    names = [e for e, _ in events]
    assert names[0] == "meta"
    assert names[-1] == "done"
    assert "thinking" in names and "token" in names
    assert names.index("thinking") < names.index("token")

    by_name = dict(events)
    assert by_name["meta"] == {"model": GLM}
    thinking_text = "".join(d["delta"] for e, d in events if e == "thinking")
    token_text = "".join(d["delta"] for e, d in events if e == "token")
    assert thinking_text == "Let me think about this."
    assert token_text == "Keep up the good work!"
    # Reasoning must never leak into the answer channel.
    assert "think" not in token_text
    assert by_name["done"] == {"finish_reason": "stop"}

    # reasoning_effort only for the zai-org model; tools sent (GLM supports them).
    glm_payload = workers_ai.calls_for("glm-5.3-flash")[0]["payload"]
    assert glm_payload["reasoning_effort"] == "medium"
    assert "tools" in glm_payload
    # llama-guard screened the last user message before generation.
    assert workers_ai.calls[0]["model"].endswith("llama-guard-3-8b")


async def test_chat_tool_call_loop(
    client: AsyncClient, world: World, workers_ai: FakeWorkersAI
) -> None:
    """A tool_calls finish executes the patient-scoped tool, feeds the result
    back, and resumes the same model for the final answer."""
    calls_seen: list[dict[str, Any]] = []

    def glm(payload: dict[str, Any], n: int) -> httpx.Response:
        calls_seen.append(payload)
        if n == 1:
            return _sse_response(
                [
                    _tool_calls_chunk(
                        [
                            {
                                "index": 0,
                                "id": "call_abc",
                                "function": {"name": "get_todays_plan", "arguments": "{}"},
                            }
                        ],
                        finish="tool_calls",
                    )
                ]
            )
        return _sse_response([_content_chunk("You have 2 exercises today.", finish="stop")])

    workers_ai.on("glm-5.3-flash", glm)

    headers = await auth_headers(client, "patient1@test.dev")
    resp = await client.post(
        "/api/v1/ai/chat",
        json={"messages": [{"role": "user", "content": "What's my plan today?"}]},
        headers=headers,
    )
    events = parse_sse(resp.text)
    names = [e for e, _ in events]

    tool_events = [d for e, d in events if e == "tool"]
    assert [t["status"] for t in tool_events] == ["started", "done"]
    assert tool_events[0]["name"] == "get_todays_plan"
    assert "exercise" in tool_events[1]["preview"]

    # Second model call received the assistant tool_calls + tool result.
    second = calls_seen[1]
    roles = [m["role"] for m in second["messages"]]
    assert roles[-2:] == ["assistant", "tool"]
    tool_msg = second["messages"][-1]
    assert tool_msg["tool_call_id"] == "call_abc"
    tool_result = json.loads(tool_msg["content"])
    assert tool_result["status"] == "active"
    assert len(tool_result["items"]) == 2  # patient1's active plan

    assert names[-1] == "done"
    token_text = "".join(d["delta"] for e, d in events if e == "token")
    assert token_text == "You have 2 exercises today."


async def test_chat_fallback_to_next_model(
    client: AsyncClient, world: World, workers_ai: FakeWorkersAI
) -> None:
    """First model HTTP-fails → chain falls through to kimi (which must NOT
    be sent tools or reasoning_effort)."""
    workers_ai.on("glm-5.3-flash", lambda payload, n: _error_response())
    workers_ai.on(
        "kimi-k2.7-code",
        lambda payload, n: _sse_response([_content_chunk("Fallback answer.", finish="stop")]),
    )

    headers = await auth_headers(client, "patient1@test.dev")
    resp = await client.post(
        "/api/v1/ai/chat",
        json={"messages": [{"role": "user", "content": "Hi"}]},
        headers=headers,
    )
    events = parse_sse(resp.text)
    by_name = dict(events)
    assert by_name["meta"] == {"model": KIMI}
    assert by_name["done"] == {"finish_reason": "stop"}
    assert "".join(d["delta"] for e, d in events if e == "token") == "Fallback answer."

    kimi_payload = workers_ai.calls_for("kimi-k2.7-code")[0]["payload"]
    assert "tools" not in kimi_payload
    assert "reasoning_effort" not in kimi_payload
    assert "thinking" not in kimi_payload


async def test_chat_ai_unavailable(
    client: AsyncClient, world: World, workers_ai: FakeWorkersAI
) -> None:
    """Every model fails → in-band error event, HTTP stays 200."""
    # No handlers registered → all models get a 500 envelope.
    headers = await auth_headers(client, "patient1@test.dev")
    resp = await client.post(
        "/api/v1/ai/chat",
        json={"messages": [{"role": "user", "content": "Hi"}]},
        headers=headers,
    )
    assert resp.status_code == 200
    events = parse_sse(resp.text)
    assert events[-1] == (
        "error",
        {"code": "ai_unavailable", "message": "AI service unavailable"},
    )
    assert {c["model"] for c in workers_ai.calls if "llama-guard" not in c["model"]} == {
        GLM,
        KIMI,
        LLAMA,
    }


async def test_chat_content_blocked(
    client: AsyncClient, world: World, workers_ai: FakeWorkersAI
) -> None:
    """llama-guard 'unsafe' verdict → in-band content_blocked error; no model
    call after the guard."""
    workers_ai.guard_verdict = "unsafe"
    headers = await auth_headers(client, "patient1@test.dev")
    resp = await client.post(
        "/api/v1/ai/chat",
        json={"messages": [{"role": "user", "content": "something unsafe"}]},
        headers=headers,
    )
    events = parse_sse(resp.text)
    assert events == [("error", {"code": "content_blocked", "message": CHAT_REFUSAL})]
    assert len(workers_ai.calls) == 1  # only the guard call


async def test_chat_rbac_and_validation(
    client: AsyncClient, world: World, workers_ai: FakeWorkersAI
) -> None:
    clinician = await auth_headers(client, "clinician@test.dev")
    resp = await client.post(
        "/api/v1/ai/chat",
        json={"messages": [{"role": "user", "content": "Hi"}]},
        headers=clinician,
    )
    assert resp.status_code == 403

    patient = await auth_headers(client, "patient1@test.dev")
    resp = await client.post("/api/v1/ai/chat", json={"messages": []}, headers=patient)
    assert resp.status_code == 422
    resp = await client.post("/api/v1/ai/chat", json={}, headers=patient)
    assert resp.status_code == 422


# ---------------------------------------------------------------------------
# GET /ai/insights
# ---------------------------------------------------------------------------

INSIGHTS_TEXT = json.dumps({"insights": [{"title": "Strong week", "body": "You trained a lot."}]})


async def test_insights_cached(
    client: AsyncClient, world: World, workers_ai: FakeWorkersAI
) -> None:
    """First call hits the model; second serves the ai_cache row."""
    workers_ai.on("glm-5.3-flash", lambda payload, n: _json_response({"response": INSIGHTS_TEXT}))

    headers = await auth_headers(client, "patient1@test.dev")
    r1 = await client.get("/api/v1/ai/insights", headers=headers)
    assert r1.status_code == 200
    body1 = r1.json()
    assert body1["insights"] == [{"title": "Strong week", "body": "You trained a lot."}]
    assert body1["model"] == GLM

    r2 = await client.get("/api/v1/ai/insights", headers=headers)
    assert r2.status_code == 200
    assert r2.json() == body1
    assert len(workers_ai.calls_for("glm-5.3-flash")) == 1  # cached — no second call

    # Different locale → different cache key → new model call.
    r3 = await client.get("/api/v1/ai/insights?locale=hi", headers=headers)
    assert r3.status_code == 200
    assert len(workers_ai.calls_for("glm-5.3-flash")) == 2

    # Patients only.
    clinician = await auth_headers(client, "clinician@test.dev")
    assert (await client.get("/api/v1/ai/insights", headers=clinician)).status_code == 403


async def test_insights_unparseable_output_is_503(
    client: AsyncClient, world: World, workers_ai: FakeWorkersAI
) -> None:
    """Unparseable model text must never reach the patient — ai_unavailable."""
    workers_ai.on(
        "glm-5.3-flash", lambda payload, n: _json_response({"response": "not json at all"})
    )
    workers_ai.on(
        "kimi-k2.7-code", lambda payload, n: _json_response({"response": "still not json"})
    )
    workers_ai.on("llama-3.3-70b", lambda payload, n: _json_response({"response": "nope"}))
    headers = await auth_headers(client, "patient1@test.dev")
    resp = await client.get("/api/v1/ai/insights", headers=headers)
    assert resp.status_code == 503
    assert resp.json()["detail"]["code"] == "ai_unavailable"


async def test_insights_ai_unavailable_503(
    client: AsyncClient, world: World, workers_ai: FakeWorkersAI
) -> None:
    headers = await auth_headers(client, "patient1@test.dev")
    resp = await client.get("/api/v1/ai/insights", headers=headers)
    assert resp.status_code == 503
    assert resp.json()["detail"]["code"] == "ai_unavailable"


# ---------------------------------------------------------------------------
# POST /ai/session-summary
# ---------------------------------------------------------------------------


async def _make_session(db: AsyncSession, world: World) -> Session:
    session = Session(
        patient_id=world.patient1.id,
        plan_item_id=world.plan_items[0].id,
        started_at=datetime.now(UTC) - timedelta(minutes=20),
        ended_at=datetime.now(UTC) - timedelta(minutes=5),
        completed=True,
        summary={},
    )
    db.add(session)
    await db.commit()
    return session


async def test_session_summary_stream_then_cache(
    client: AsyncClient, db: AsyncSession, world: World, workers_ai: FakeWorkersAI
) -> None:
    session = await _make_session(db, world)
    workers_ai.on(
        "glm-5.3-flash",
        lambda payload, n: _sse_response(
            [_content_chunk("Great session — 10 solid reps.", finish="stop")]
        ),
    )

    headers = await auth_headers(client, "patient1@test.dev")
    r1 = await client.post(
        "/api/v1/ai/session-summary", json={"session_id": str(session.id)}, headers=headers
    )
    events1 = parse_sse(r1.text)
    assert events1[-1][0] == "done"
    assert events1[-1][1]["cached"] is False
    assert events1[-1][1]["model"] == GLM

    # Second call replays the stored summary — no model call.
    r2 = await client.post(
        "/api/v1/ai/session-summary", json={"session_id": str(session.id)}, headers=headers
    )
    events2 = parse_sse(r2.text)
    assert [e for e, _ in events2] == ["token", "done"]
    assert events2[-1][1]["cached"] is True
    assert events2[-1][1]["text"] == events1[-1][1]["text"]
    assert len(workers_ai.calls_for("glm-5.3-flash")) == 1


async def test_session_summary_access(
    client: AsyncClient, db: AsyncSession, world: World, workers_ai: FakeWorkersAI
) -> None:
    session = await _make_session(db, world)
    headers2 = await auth_headers(client, "patient2@test.dev")
    resp = await client.post(
        "/api/v1/ai/session-summary", json={"session_id": str(session.id)}, headers=headers2
    )
    assert resp.status_code == 403
    resp = await client.post(
        "/api/v1/ai/session-summary",
        json={"session_id": "00000000-0000-0000-0000-000000000000"},
        headers=await auth_headers(client, "patient1@test.dev"),
    )
    assert resp.status_code == 404


# ---------------------------------------------------------------------------
# POST /ai/motivation
# ---------------------------------------------------------------------------


async def test_motivation_cached(
    client: AsyncClient, world: World, workers_ai: FakeWorkersAI
) -> None:
    workers_ai.on(
        "glm-5.3-flash", lambda payload, n: _json_response({"response": "You can do this!"})
    )
    headers = await auth_headers(client, "patient1@test.dev")
    r1 = await client.post("/api/v1/ai/motivation", json={}, headers=headers)
    assert r1.status_code == 200
    assert r1.json() == {"message": "You can do this!", "model": GLM}

    r2 = await client.post("/api/v1/ai/motivation", json={"locale": "en"}, headers=headers)
    assert r2.json() == r1.json()
    assert len(workers_ai.calls_for("glm-5.3-flash")) == 1


# ---------------------------------------------------------------------------
# POST /ai/clinician-brief
# ---------------------------------------------------------------------------


async def test_clinician_brief(
    client: AsyncClient, db: AsyncSession, world: World, workers_ai: FakeWorkersAI
) -> None:
    session = await _make_session(db, world)
    db.add(
        PainEntry(
            patient_id=world.patient1.id,
            session_id=session.id,
            timing=PainTiming.AFTER,
            score=3,
        )
    )
    await db.commit()

    workers_ai.on(
        "glm-5.3-flash",
        lambda payload, n: _sse_response([_content_chunk("Adherence looks good.", finish="stop")]),
    )

    clinician = await auth_headers(client, "clinician@test.dev")
    r1 = await client.post(
        "/api/v1/ai/clinician-brief",
        json={"patient_id": str(world.patient1.id)},
        headers=clinician,
    )
    events = parse_sse(r1.text)
    assert events[0] == ("meta", {"model": GLM})
    assert events[-1][0] == "done"
    assert events[-1][1]["cached"] is False

    # Cached replay — no second model call.
    r2 = await client.post(
        "/api/v1/ai/clinician-brief",
        json={"patient_id": str(world.patient1.id)},
        headers=clinician,
    )
    events2 = parse_sse(r2.text)
    assert events2[-1][1]["cached"] is True
    assert len(workers_ai.calls_for("glm-5.3-flash")) == 1

    # Role guards: patient can't ask for a brief; unlinked clinician 403s.
    patient = await auth_headers(client, "patient1@test.dev")
    assert (
        await client.post(
            "/api/v1/ai/clinician-brief",
            json={"patient_id": str(world.patient1.id)},
            headers=patient,
        )
    ).status_code == 403
    clinician2 = await auth_headers(client, "clinician2@test.dev")
    assert (
        await client.post(
            "/api/v1/ai/clinician-brief",
            json={"patient_id": str(world.patient1.id)},
            headers=clinician2,
        )
    ).status_code == 403
