"""Workers AI REST client — model fallback chain for the /api/v1/ai/* endpoints.

Port of ``services/worker-api/src/ai.ts``. The worker calls the ``env.AI``
binding; this service calls the same models over the REST API —
``POST https://api.cloudflare.com/client/v4/accounts/{CF_ACCOUNT_ID}/ai/run/{model}``
(https://developers.cloudflare.com/workers-ai/get-started/rest-api/).

REST response shapes (per the docs above): non-streaming calls return an
envelope ``{"result": <model output>, "success": bool, "errors": [...]}`` —
``result`` is the same shape the binding returns, so extraction below is
unchanged. Streaming calls (``stream: true``) return a ``text/event-stream``
body of ``data: {json}`` chunks terminated by ``data: [DONE]`` — the chunks
carry the same per-model shapes the binding streams.

Chain: glm-5.3-flash (reasoning model) → kimi-k2.7-code → llama-3.3-70b.
Each call is wrapped in a ~20s timeout so a hanging call falls through to
the next; exception / non-usable response / empty text all count as failure.

Two entry points:
 - ``run_llm``        — buffered, one-shot generation (insights / motivation).
 - ``run_llm_stream`` — SSE streaming (chat / session-summary /
   clinician-brief): relays reasoning deltas as 'thinking' events, content
   deltas as 'token' events, accumulates OpenAI-style delta.tool_calls into
   ToolCalls, and loops tool execution (≤3 iterations) against a
   caller-supplied executor.
"""

import asyncio
import contextlib
import json
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any, Literal, TypedDict

import httpx

from app.config import get_settings

AI_MODEL_CHAIN = (
    "@cf/zai-org/glm-5.3-flash",
    "@cf/moonshotai/kimi-k2.7-code",
    "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
)

AI_TIMEOUT_S = 20.0


class ChatMessage(TypedDict, total=False):
    """OpenAI-style chat message.

    ``tool_calls`` on assistant messages are the calls the model requested;
    ``tool_call_id``/``name`` mark tool messages answering one call.
    """

    role: Literal["system", "user", "assistant", "tool"]
    content: str | None
    tool_calls: list["ToolCall"]
    tool_call_id: str
    name: str


class ToolDef(TypedDict):
    """OpenAI-style function tool definition sent to models that support tools."""

    type: Literal["function"]
    function: "ToolDefFunction"


class ToolDefFunction(TypedDict):
    name: str
    description: str
    parameters: dict[str, Any]


class ToolCall(TypedDict):
    """A complete tool call — assembled from streamed ``delta.tool_calls``
    fragments (id / name / arguments can each arrive split across chunks)."""

    id: str
    type: Literal["function"]
    function: "ToolCallFunction"


class ToolCallFunction(TypedDict):
    name: str
    arguments: str


class ToolExecResult(TypedDict):
    """``result`` is fed back to the model as the tool message; ``preview``
    is a short human string relayed in the 'tool' done event only."""

    result: Any
    preview: str


ToolExecutor = Callable[[str, dict[str, Any]], Awaitable[ToolExecResult]]

# Downstream SSE contract — the only event names emitted to clients.
SseEventName = Literal["meta", "thinking", "tool", "token", "done", "error"]
SseEmit = Callable[[SseEventName, Any], None]


@dataclass
class LlmResult:
    """Buffered generation result — the winning model's text + id."""

    text: str
    model: str


@dataclass
class LlmStreamResult:
    """Streaming result — final assistant text, winning model, and the
    upstream finish_reason of the last call."""

    text: str
    model: str
    finish_reason: str


class AiUnavailable(Exception):
    """Raised when every model in the fallback chain failed."""


def _client() -> httpx.AsyncClient:
    """HTTP client for the Workers AI REST API. Raises :class:`AiUnavailable`
    when CF_ACCOUNT_ID / CF_AI_API_TOKEN are unset — mirrors the worker's
    missing-binding check."""
    settings = get_settings()
    if not settings.cf_account_id or not settings.cf_ai_api_token:
        raise AiUnavailable("Workers AI REST credentials not configured")
    return httpx.AsyncClient(
        headers={"Authorization": f"Bearer {settings.cf_ai_api_token}"},
        timeout=httpx.Timeout(AI_TIMEOUT_S),
    )


def _model_url(model: str) -> str:
    # https://developers.cloudflare.com/workers-ai/get-started/rest-api/
    # In the container deployment, cf_ai_base_url points at the routing
    # Worker's internal proxy (same path shape) so AI calls ride the
    # Worker's `AI` binding instead of needing an API token.
    settings = get_settings()
    return f"{settings.cf_ai_base_url}/accounts/{settings.cf_account_id}/ai/run/{model}"


def _unwrap_envelope(body: Any) -> Any:
    """Unwrap the REST envelope ``{result, success, errors, messages}`` to
    the raw model output the binding would have returned."""
    if not isinstance(body, dict):
        raise RuntimeError("unexpected Workers AI response")
    if body.get("success") is False:
        raise RuntimeError(f"Workers AI error: {body.get('errors')}")
    return body.get("result")


def _extract_text(result: Any) -> str:
    """Extract assistant text from the heterogeneous Workers AI chat shapes:
     - ``{"response": "..."}``                 (llama-style text models)
     - ``{"choices": [{"message": {"content"}}]}``  (OpenAI-style chat)

    ``reasoning_content`` is deliberately ignored: it is the model's draft
    chain-of-thought, not a user-facing answer. An empty ``content`` is
    treated as a failure so the call falls through to the next model in the
    chain rather than leaking reasoning text to users."""
    if not isinstance(result, dict):
        return ""
    response = result.get("response")
    if isinstance(response, str) and response.strip() != "":
        return response.strip()
    choices = result.get("choices")
    if not isinstance(choices, list) or not choices:
        return ""
    first = choices[0]
    if not isinstance(first, dict):
        return ""
    message = first.get("message")
    if not isinstance(message, dict):
        return ""
    content = message.get("content")
    if isinstance(content, str) and content.strip() != "":
        return content.strip()
    return ""


async def _run_model(model: str, messages: list[ChatMessage], max_tokens: int) -> str:
    payload: dict[str, Any] = {
        "messages": messages,
        # glm-5.3-flash is a reasoning model — request generous headroom so the
        # answer is not entirely consumed by reasoning_content.
        "max_tokens": max(max_tokens, 768),
    }
    if model.startswith("@cf/zai-org/"):
        # GLM reasoning burns the token budget before emitting `content` —
        # disabling thinking makes responses direct, faster, and cheaper while
        # keeping reasoning_content as the extraction fallback.
        payload["thinking"] = {"type": "disabled"}
    async with _client() as client:
        resp = await asyncio.wait_for(client.post(_model_url(model), json=payload), AI_TIMEOUT_S)
    if resp.status_code != 200:
        raise RuntimeError(f"{model} HTTP {resp.status_code}")
    text = _extract_text(_unwrap_envelope(resp.json()))
    if text == "":
        raise RuntimeError(f"empty response from {model}")
    return text


async def run_llm(
    *,
    messages: list[ChatMessage],
    system: str | None = None,
    max_tokens: int = 512,
) -> LlmResult:
    """Run a chat call through the fallback chain. Raises
    :class:`AiUnavailable` when every model failed (handler → 503)."""
    full: list[ChatMessage] = (
        list(messages)
        if system is None
        else [ChatMessage(role="system", content=system), *messages]
    )

    failures: list[str] = []
    for model in AI_MODEL_CHAIN:
        try:
            return LlmResult(text=await _run_model(model, full, max_tokens), model=model)
        except Exception as err:
            failures.append(f"{model}: {err}")
    raise AiUnavailable(f"all AI models failed ({'; '.join(failures)})")


async def safety_classify(text: str) -> Literal["safe", "unsafe", "unknown"]:
    """Best-effort safety classify with llama-guard — 'unsafe' when the model
    flags the text, 'safe' otherwise, 'unknown' when the guard model is
    unavailable/fails (callers proceed on unknown)."""
    if not get_settings().cf_ai_api_token:
        return "unknown"
    try:
        async with _client() as client:
            resp = await asyncio.wait_for(
                client.post(
                    _model_url("@cf/meta/llama-guard-3-8b"),
                    json={
                        "messages": [{"role": "user", "content": text}],
                        "max_tokens": 64,
                    },
                ),
                AI_TIMEOUT_S,
            )
        if resp.status_code != 200:
            return "unknown"
        out = _extract_text(_unwrap_envelope(resp.json())).lower()
        if "unsafe" in out:
            return "unsafe"
        if "safe" in out:
            return "safe"
        return "unknown"
    except Exception:
        return "unknown"


# ---------------------------------------------------------------------------
# SSE streaming + tool calling
# ---------------------------------------------------------------------------


@dataclass
class _StreamOutcome:
    content: str = ""
    finish_reason: str = "stop"
    tool_calls: list[ToolCall] = field(default_factory=list)


class _Delta(TypedDict, total=False):
    thinking: str
    content: str


_DeltaSink = Callable[[_Delta], None]


def _model_supports_tools(model: str) -> bool:
    """glm-5.3-flash and llama-3.3-70b accept OpenAI-style `tools`;
    kimi-k2.7-code does not — it is sent no `tools` key (and neither model
    gets a thinking param; only GLM takes `reasoning_effort`)."""
    return model.startswith("@cf/zai-org/") or "llama-3.3" in model


def _accumulate_tool_call_delta(acc: dict[int, ToolCall], raw: Any) -> None:
    """Merge one delta.tool_calls fragment into the accumulator. Fragments
    are keyed by `index`; id/name/arguments arrive as string pieces to
    concatenate."""
    if not isinstance(raw, dict):
        return
    index = raw.get("index")
    idx = index if isinstance(index, int) and not isinstance(index, bool) else 0
    cur = acc.get(idx)
    if cur is None:
        cur = ToolCall(id="", type="function", function=ToolCallFunction(name="", arguments=""))
        acc[idx] = cur
    tc_id = raw.get("id")
    if isinstance(tc_id, str):
        cur["id"] += tc_id
    fn = raw.get("function")
    if isinstance(fn, dict):
        name = fn.get("name")
        arguments = fn.get("arguments")
        if isinstance(name, str):
            cur["function"]["name"] += name
        if isinstance(arguments, str):
            cur["function"]["arguments"] += arguments


def _handle_upstream_chunk(
    parsed: Any,
    state: _StreamOutcome,
    tool_acc: dict[int, ToolCall],
    on_delta: _DeltaSink,
) -> None:
    """Fold one upstream JSON chunk into the stream state. Handles
    OpenAI-style ``choices[].delta`` (content / reasoning_content /
    tool_calls), a ``message`` fallback, and llama-style ``{"response":
    "..."}`` chunks."""
    if not isinstance(parsed, dict):
        return

    response = parsed.get("response")
    if isinstance(response, str) and response != "":
        state.content += response
        on_delta({"content": response})
        return

    choices = parsed.get("choices")
    if not isinstance(choices, list):
        return
    for raw in choices:
        if not isinstance(raw, dict):
            continue
        delta = raw.get("delta") or raw.get("message")
        if isinstance(delta, dict):
            reasoning = delta.get("reasoning_content")
            if isinstance(reasoning, str) and reasoning != "":
                # Reasoning is relayed on a separate channel — it must never
                # land in 'token' events or the assembled answer text.
                on_delta({"thinking": reasoning})
            content = delta.get("content")
            if isinstance(content, str) and content != "":
                state.content += content
                on_delta({"content": content})
            tool_calls = delta.get("tool_calls")
            if isinstance(tool_calls, list):
                for tc in tool_calls:
                    _accumulate_tool_call_delta(tool_acc, tc)
        finish = raw.get("finish_reason")
        if isinstance(finish, str) and finish != "":
            state.finish_reason = finish


async def _consume_upstream_stream(resp: httpx.Response, on_delta: _DeltaSink) -> _StreamOutcome:
    """Read a Workers AI SSE stream. Lines can be split arbitrarily across
    network reads — ``aiter_lines`` buffers them — events end on a blank
    line, ``data: [DONE]`` terminates, and any trailing partial event is
    flushed after the stream closes."""
    data_lines: list[str] = []
    state = _StreamOutcome()
    tool_acc: dict[int, ToolCall] = {}

    def dispatch_event() -> None:
        if not data_lines:
            return
        payload = "\n".join(data_lines).strip()
        data_lines.clear()
        if payload == "" or payload == "[DONE]":
            return
        with contextlib.suppress(json.JSONDecodeError, TypeError):
            _handle_upstream_chunk(json.loads(payload), state, tool_acc, on_delta)
        # Unparseable data payloads are skipped — keep consuming the stream.

    async for line in resp.aiter_lines():
        if line == "":
            dispatch_event()
        elif line.startswith("data:"):
            data_lines.append(line[5:].lstrip())
        # event:/id:/retry: fields and ':' comments carry nothing we need.
    dispatch_event()

    state.tool_calls = [
        ToolCall(
            id=call["id"] if call["id"] != "" else f"call_{idx}",
            type="function",
            function=call["function"],
        )
        for idx, call in sorted(tool_acc.items())
    ]
    return state


def _extract_tool_calls(result: Any) -> list[ToolCall]:
    """Non-stream fallback — pull complete tool_calls out of an OpenAI-style
    ``{choices: [{message: {tool_calls}}]}`` result (arguments arrive whole)."""
    if not isinstance(result, dict):
        return []
    choices = result.get("choices")
    if not isinstance(choices, list) or not choices:
        return []
    first = choices[0]
    if not isinstance(first, dict):
        return []
    message = first.get("message")
    if not isinstance(message, dict):
        return []
    calls = message.get("tool_calls")
    if not isinstance(calls, list):
        return []
    out: list[ToolCall] = []
    for i, raw in enumerate(calls):
        if not isinstance(raw, dict):
            continue
        fn = raw.get("function")
        tc_id = raw.get("id")
        name = fn.get("name") if isinstance(fn, dict) else None
        arguments = fn.get("arguments") if isinstance(fn, dict) else None
        out.append(
            ToolCall(
                id=tc_id if isinstance(tc_id, str) and tc_id != "" else f"call_{i}",
                type="function",
                function=ToolCallFunction(
                    name=name if isinstance(name, str) else "",
                    arguments=arguments if isinstance(arguments, str) else "",
                ),
            )
        )
    return out


async def _run_model_stream(
    model: str,
    messages: list[ChatMessage],
    max_tokens: int,
    tools: list[ToolDef] | None,
    on_delta: _DeltaSink,
) -> _StreamOutcome:
    """One streaming model call. Returns the assembled outcome; deltas are
    pushed to ``on_delta`` as they arrive so the caller can relay them
    downstream."""
    payload: dict[str, Any] = {
        "messages": messages,
        "stream": True,
        "max_tokens": max(max_tokens, 768),
    }
    if model.startswith("@cf/zai-org/"):
        # GLM streams reasoning as delta.reasoning_content — keep it enabled
        # (it feeds 'thinking' events). Medium effort reliably emits a visible
        # reasoning preamble; low effort often returns nothing. thinking:
        # {disabled} is deliberately NOT sent here, and no other model gets
        # either param.
        payload["reasoning_effort"] = "medium"
    if tools and _model_supports_tools(model):
        payload["tools"] = tools

    async with _client() as client:
        request = client.build_request("POST", _model_url(model), json=payload)
        resp = await asyncio.wait_for(client.send(request, stream=True), AI_TIMEOUT_S)
        try:
            content_type = resp.headers.get("content-type", "")
            if resp.status_code == 200 and "text/event-stream" in content_type:
                return await asyncio.wait_for(
                    _consume_upstream_stream(resp, on_delta), AI_TIMEOUT_S
                )
            body = await resp.aread()
        finally:
            await resp.aclose()

    if resp.status_code != 200:
        raise RuntimeError(f"{model} HTTP {resp.status_code}")

    # The model ignored stream:true and answered with a JSON object — treat
    # it as a one-shot result so the endpoint still produces a coherent
    # stream.
    result = _unwrap_envelope(json.loads(body))
    calls = _extract_tool_calls(result)
    text = _extract_text(result)
    if text != "":
        on_delta({"content": text})
    return _StreamOutcome(
        content=text,
        finish_reason="tool_calls" if calls else "stop",
        tool_calls=calls,
    )


async def run_llm_stream(
    emit: SseEmit,
    *,
    messages: list[ChatMessage],
    system: str | None = None,
    max_tokens: int = 512,
    tools: list[ToolDef] | None = None,
    execute_tool: ToolExecutor | None = None,
    max_tool_iterations: int = 3,
) -> LlmStreamResult:
    """Streaming counterpart of :func:`run_llm`: tries each model in
    ``AI_MODEL_CHAIN``, relaying deltas to ``emit`` as SSE events ('meta'
    once the model produces its first output, 'thinking' for reasoning,
    'token' for content, 'tool' around each execution). Tool calls are
    executed through ``execute_tool`` and fed back into the conversation —
    at most ``max_tool_iterations`` rounds. A model that errors or finishes
    with nothing usable falls through to the next in the chain. Raises
    :class:`AiUnavailable` when every model fails."""
    base: list[ChatMessage] = (
        list(messages)
        if system is None
        else [ChatMessage(role="system", content=system), *messages]
    )
    tool_defs = tools or []

    failures: list[str] = []
    for model in AI_MODEL_CHAIN:
        messages_iter = list(base)
        meta_sent = False
        produced = False
        iterations = 0

        def emit_meta(model: str = model) -> None:
            nonlocal meta_sent
            if not meta_sent:
                meta_sent = True
                emit("meta", {"model": model})

        try:
            while True:

                def on_delta(d: _Delta) -> None:
                    nonlocal produced
                    thinking = d.get("thinking")
                    if thinking:
                        emit_meta()
                        emit("thinking", {"delta": thinking})
                    content = d.get("content")
                    if content:
                        emit_meta()
                        produced = True
                        emit("token", {"delta": content})

                outcome = await _run_model_stream(
                    model, messages_iter, max_tokens, tool_defs, on_delta
                )

                if not outcome.tool_calls:
                    if not produced:
                        raise RuntimeError(f"empty response from {model}")
                    return LlmStreamResult(
                        text=outcome.content.strip(),
                        model=model,
                        finish_reason=outcome.finish_reason,
                    )
                if execute_tool is None or iterations >= max_tool_iterations:
                    # No executor wired up, or the iteration budget is spent —
                    # stop looping and end on the upstream finish_reason.
                    if not produced:
                        raise RuntimeError(f"unexecuted tool calls from {model}")
                    return LlmStreamResult(
                        text=outcome.content.strip(),
                        model=model,
                        finish_reason=outcome.finish_reason,
                    )

                iterations += 1
                produced = True
                emit_meta()
                messages_iter.append(
                    ChatMessage(
                        role="assistant",
                        content=outcome.content if outcome.content != "" else None,
                        tool_calls=outcome.tool_calls,
                    )
                )
                for call in outcome.tool_calls:
                    name = call["function"]["name"]
                    try:
                        args = json.loads(call["function"]["arguments"])
                    except json.JSONDecodeError:
                        args = {}
                    if not isinstance(args, dict):
                        args = {}
                    emit(
                        "tool",
                        {"id": call["id"], "name": name, "status": "started", "args": args},
                    )
                    try:
                        executed = await execute_tool(name, args)
                    except Exception as err:
                        executed = ToolExecResult(result={"error": str(err)}, preview="tool failed")
                    emit(
                        "tool",
                        {
                            "id": call["id"],
                            "name": name,
                            "status": "done",
                            "preview": executed["preview"],
                        },
                    )
                    messages_iter.append(
                        ChatMessage(
                            role="tool",
                            tool_call_id=call["id"],
                            name=name,
                            content=json.dumps(executed["result"]),
                        )
                    )
        except Exception as err:
            failures.append(f"{model}: {err}")
    raise AiUnavailable(f"all AI models failed ({'; '.join(failures)})")
