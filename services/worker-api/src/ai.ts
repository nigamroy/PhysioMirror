/** Workers AI client — model fallback chain for the /api/v1/ai/* endpoints.
 *
 * Clinician-supervised rehab research prototype: every prompt built by the
 * routes carries an "informational only, never medical advice" instruction.
 *
 * Chain: glm-5.3-flash (reasoning model) → kimi-k2.7-code → llama-3.3-70b.
 * Each model is wrapped in a ~20s timeout so a hanging call falls through to
 * the next; exception / non-usable response / empty text all count as failure.
 *
 * Two entry points:
 *  - runLLM       — buffered, one-shot generation (insights / motivation).
 *  - runLLMStream — SSE streaming (chat / session-summary / clinician-brief):
 *    relays reasoning deltas as 'thinking' events, content deltas as 'token'
 *    events, accumulates OpenAI-style delta.tool_calls into ToolCalls, and
 *    loops tool execution (≤3 iterations) against a caller-supplied executor.
 */

import type { Env } from './env';
import { parseJson } from './db';

export const AI_MODEL_CHAIN = [
  '@cf/zai-org/glm-5.3-flash',
  '@cf/moonshotai/kimi-k2.7-code',
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
] as const;

const AI_TIMEOUT_MS = 20_000;

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  /** Assistant messages only — tool calls requested by the model. */
  tool_calls?: ToolCall[];
  /** Tool messages only — id of the call this message answers. */
  tool_call_id?: string;
  /** Tool messages only — function name (echoed for the next model call). */
  name?: string;
}

/** OpenAI-style function tool definition sent to models that support tools. */
export interface ToolDef {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

/** A complete tool call — assembled from streamed delta.tool_calls fragments
 * (id / name / arguments can each arrive split across several chunks). */
export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

/** Executes one model-requested tool. Returns a JSON-serializable `result`
 * (fed back to the model as the `tool` message) plus a short human `preview`
 * (relayed to the client in the 'tool' done event — never sent upstream). */
export type ToolExecutor = (
  name: string,
  args: Record<string, unknown>,
) => Promise<{ result: unknown; preview: string }>;

/** Downstream SSE contract — the only event names emitted to clients. */
export type SseEventName = 'meta' | 'thinking' | 'tool' | 'token' | 'done' | 'error';
export type SseEmit = (event: SseEventName, data: unknown) => void;

export interface LlmStreamResult {
  /** Final assistant text of the winning model (may be '' after tool calls). */
  text: string;
  /** Model id that produced the answer (records which fallback answered). */
  model: string;
  /** Upstream finish_reason of the final call ('stop', 'tool_calls', ...). */
  finishReason: string;
}

export interface LlmResult {
  /** Assistant text actually returned by the winning model. */
  text: string;
  /** Model id that produced `text` (records which fallback answered). */
  model: string;
}

export class AiUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiUnavailable';
  }
}

function timeout(): Promise<never> {
  return new Promise((_, reject) => {
    setTimeout(
      () => reject(new Error(`AI call timed out after ${AI_TIMEOUT_MS}ms`)),
      AI_TIMEOUT_MS,
    );
  });
}

/** Extract assistant text from the heterogenous Workers AI chat shapes:
 *  - `{response: "..."}`                  (llama-style text models)
 *  - `{choices:[{message:{content}}]}`    (OpenAI-style chat)
 * `reasoning_content` is deliberately ignored: it is the model's draft
 * chain-of-thought, not a user-facing answer. An empty `content` is
 * treated as a failure so the call falls through to the next model in
 * the chain rather than leaking reasoning text to users. */
function extractText(result: unknown): string {
  if (typeof result !== 'object' || result === null) return '';
  const r = result as Record<string, unknown>;

  if (typeof r.response === 'string' && r.response.trim() !== '') {
    return r.response.trim();
  }

  const choices = r.choices;
  if (!Array.isArray(choices) || choices.length === 0) return '';
  const first = choices[0] as Record<string, unknown> | undefined;
  const message = first?.message as Record<string, unknown> | undefined;
  if (message === undefined) return '';

  if (typeof message.content === 'string' && message.content.trim() !== '') {
    return message.content.trim();
  }
  return '';
}

async function runModel(
  env: Env,
  model: string,
  messages: ChatMessage[],
  maxTokens: number,
): Promise<string> {
  const ai = env.AI;
  if (ai === undefined || ai === null) throw new AiUnavailable('AI binding not configured');
  const payload: Record<string, unknown> = {
    messages,
    // glm-5.3-flash is a reasoning model — request generous headroom so the
    // answer is not entirely consumed by reasoning_content.
    max_tokens: Math.max(maxTokens, 768),
  };
  if (model.startsWith('@cf/zai-org/')) {
    // GLM reasoning burns the token budget before emitting `content` —
    // disabling thinking makes responses direct, faster, and cheaper while
    // keeping reasoning_content as the extraction fallback.
    payload.thinking = { type: 'disabled' };
  }
  const result = await Promise.race([ai.run(model, payload), timeout()]);
  const text = extractText(result);
  if (text === '') throw new Error(`empty response from ${model}`);
  return text;
}

/** Run a chat call through the fallback chain. Throws `AiUnavailable` when
 * every model failed (handler → 503). */
export async function runLLM(
  env: Env,
  opts: { system?: string; messages: ChatMessage[]; maxTokens?: number },
): Promise<LlmResult> {
  const messages: ChatMessage[] =
    opts.system === undefined
      ? opts.messages
      : [{ role: 'system', content: opts.system }, ...opts.messages];
  const maxTokens = opts.maxTokens ?? 512;

  const failures: string[] = [];
  for (const model of AI_MODEL_CHAIN) {
    try {
      const text = await runModel(env, model, messages, maxTokens);
      return { text, model };
    } catch (err) {
      failures.push(`${model}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  throw new AiUnavailable(`all AI models failed (${failures.join('; ')})`);
}

/** Best-effort safety classify with llama-guard — returns 'unsafe' when the
 * model flags the text, 'safe' otherwise, 'unknown' when the guard model is
 * unavailable/fails (callers proceed on unknown). */
export async function safetyClassify(
  env: Env,
  text: string,
): Promise<'safe' | 'unsafe' | 'unknown'> {
  const ai = env.AI;
  if (ai === undefined || ai === null) return 'unknown';
  try {
    const result = await Promise.race([
      ai.run('@cf/meta/llama-guard-3-8b', {
        messages: [{ role: 'user', content: text }],
        max_tokens: 64,
      }),
      timeout(),
    ]);
    const out = extractText(result).toLowerCase();
    if (out.includes('unsafe')) return 'unsafe';
    if (out.includes('safe')) return 'safe';
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

// ---------------------------------------------------------------------------
// SSE streaming + tool calling
// ---------------------------------------------------------------------------

interface StreamOutcome {
  content: string;
  toolCalls: ToolCall[];
  finishReason: string;
}

type DeltaSink = (d: { thinking?: string; content?: string }) => void;

/** True for the Workers AI streaming return type (a byte ReadableStream). */
function isByteStream(v: unknown): v is ReadableStream<Uint8Array> {
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof (v as { getReader?: unknown }).getReader === 'function'
  );
}

/** glm-5.3-flash and llama-3.3-70b accept OpenAI-style `tools`; kimi-k2.7-code
 * does not — it is sent no `tools` key (and neither model gets a thinking
 * param; only GLM takes `reasoning_effort`). */
function modelSupportsTools(model: string): boolean {
  return model.startsWith('@cf/zai-org/') || model.includes('llama-3.3');
}

/** Merge one delta.tool_calls fragment into the accumulator. Fragments are
 * keyed by `index`; id/name/arguments arrive as string pieces to concatenate. */
function accumulateToolCallDelta(acc: Map<number, ToolCall>, raw: unknown): void {
  if (typeof raw !== 'object' || raw === null) return;
  const d = raw as {
    index?: unknown;
    id?: unknown;
    function?: { name?: unknown; arguments?: unknown };
  };
  const idx = typeof d.index === 'number' ? d.index : 0;
  const cur = acc.get(idx) ?? {
    id: '',
    type: 'function' as const,
    function: { name: '', arguments: '' },
  };
  if (typeof d.id === 'string') cur.id += d.id;
  const fn = d.function;
  if (fn !== undefined && fn !== null) {
    if (typeof fn.name === 'string') cur.function.name += fn.name;
    if (typeof fn.arguments === 'string') cur.function.arguments += fn.arguments;
  }
  acc.set(idx, cur);
}

/** Fold one upstream JSON chunk into the stream state. Handles OpenAI-style
 * `choices[].delta` (content / reasoning_content / tool_calls), a `message`
 * fallback, and llama-style `{response: "..."}` chunks. */
function handleUpstreamChunk(
  parsed: unknown,
  state: { content: string; finishReason: string },
  toolAcc: Map<number, ToolCall>,
  onDelta: DeltaSink,
): void {
  if (typeof parsed !== 'object' || parsed === null) return;
  const obj = parsed as Record<string, unknown>;

  if (typeof obj.response === 'string' && obj.response !== '') {
    state.content += obj.response;
    onDelta({ content: obj.response });
    return;
  }

  const choices = obj.choices;
  if (!Array.isArray(choices)) return;
  for (const raw of choices) {
    if (typeof raw !== 'object' || raw === null) continue;
    const ch = raw as Record<string, unknown>;
    const delta = (ch.delta ?? ch.message) as Record<string, unknown> | null | undefined;
    if (delta !== undefined && delta !== null) {
      if (typeof delta.reasoning_content === 'string' && delta.reasoning_content !== '') {
        // Reasoning is relayed on a separate channel — it must never land in
        // 'token' events or the assembled answer text.
        onDelta({ thinking: delta.reasoning_content });
      }
      if (typeof delta.content === 'string' && delta.content !== '') {
        state.content += delta.content;
        onDelta({ content: delta.content });
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) accumulateToolCallDelta(toolAcc, tc);
      }
    }
    if (typeof ch.finish_reason === 'string' && ch.finish_reason !== '') {
      state.finishReason = ch.finish_reason;
    }
  }
}

/** Read a Workers AI SSE stream. Lines can be split arbitrarily across
 * reader.read() boundaries, so bytes are buffered and only complete lines are
 * processed; events end on a blank line, `data: [DONE]` terminates, and any
 * trailing partial event is flushed after the stream closes. */
async function consumeUpstreamStream(
  stream: ReadableStream<Uint8Array>,
  onDelta: DeltaSink,
): Promise<StreamOutcome> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let dataLines: string[] = [];
  const state = { content: '', finishReason: 'stop' };
  const toolAcc = new Map<number, ToolCall>();

  const dispatchEvent = (): void => {
    if (dataLines.length === 0) return;
    const payload = dataLines.join('\n').trim();
    dataLines = [];
    if (payload === '' || payload === '[DONE]') return;
    try {
      handleUpstreamChunk(JSON.parse(payload), state, toolAcc, onDelta);
    } catch {
      // Unparseable data payload — skip it, keep consuming the stream.
    }
  };

  const handleLine = (rawLine: string): void => {
    let line = rawLine;
    if (line.endsWith('\r')) line = line.slice(0, -1);
    if (line === '') {
      dispatchEvent();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart());
    }
    // event:/id:/retry: fields and ':' comments carry nothing we need.
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl = buffer.indexOf('\n');
      while (nl !== -1) {
        handleLine(buffer.slice(0, nl));
        buffer = buffer.slice(nl + 1);
        nl = buffer.indexOf('\n');
      }
    }
    buffer += decoder.decode();
    if (buffer !== '') handleLine(buffer);
    dispatchEvent();
  } finally {
    reader.releaseLock();
  }

  const toolCalls = [...toolAcc.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([idx, call]) => ({ ...call, id: call.id === '' ? `call_${idx}` : call.id }));
  return { content: state.content, toolCalls, finishReason: state.finishReason };
}

/** Non-stream fallback — pull complete tool_calls out of an OpenAI-style
 * `{choices:[{message:{tool_calls}}]}` result (arguments arrive whole). */
function extractToolCalls(result: unknown): ToolCall[] {
  if (typeof result !== 'object' || result === null) return [];
  const choices = (result as Record<string, unknown>).choices;
  if (!Array.isArray(choices) || choices.length === 0) return [];
  const first = choices[0] as Record<string, unknown> | undefined;
  const message = first?.message as Record<string, unknown> | undefined;
  const calls = message?.tool_calls;
  if (!Array.isArray(calls)) return [];
  const out: ToolCall[] = [];
  for (const [i, raw] of calls.entries()) {
    if (typeof raw !== 'object' || raw === null) continue;
    const c = raw as Record<string, unknown>;
    const fn = c.function as Record<string, unknown> | undefined;
    out.push({
      id: typeof c.id === 'string' && c.id !== '' ? c.id : `call_${i}`,
      type: 'function',
      function: {
        name: typeof fn?.name === 'string' ? fn.name : '',
        arguments: typeof fn?.arguments === 'string' ? fn.arguments : '',
      },
    });
  }
  return out;
}

/** One streaming model call. Returns the assembled outcome; deltas are pushed
 * to `onDelta` as they arrive so the caller can relay them downstream. */
async function runModelStream(
  env: Env,
  model: string,
  messages: ChatMessage[],
  maxTokens: number,
  tools: ToolDef[] | undefined,
  onDelta: DeltaSink,
): Promise<StreamOutcome> {
  const ai = env.AI;
  if (ai === undefined || ai === null) throw new AiUnavailable('AI binding not configured');
  const payload: Record<string, unknown> = {
    messages,
    stream: true,
    max_tokens: Math.max(maxTokens, 768),
  };
  if (model.startsWith('@cf/zai-org/')) {
    // GLM streams reasoning as delta.reasoning_content — keep it enabled (it
    // feeds 'thinking' events). Medium effort reliably emits a visible
    // reasoning preamble; low effort often returns nothing. thinking:
    // {disabled} is deliberately NOT sent here, and no other model gets
    // either param.
    payload.reasoning_effort = 'medium';
  }
  if (tools !== undefined && tools.length > 0 && modelSupportsTools(model)) {
    payload.tools = tools;
  }

  const result = await Promise.race([ai.run(model, payload), timeout()]);

  if (isByteStream(result)) {
    return Promise.race([consumeUpstreamStream(result, onDelta), timeout()]);
  }

  // The model ignored stream:true and answered with a JSON object — treat it
  // as a one-shot result so the endpoint still produces a coherent stream.
  const calls = extractToolCalls(result);
  const text = extractText(result);
  if (text !== '') onDelta({ content: text });
  return {
    content: text,
    toolCalls: calls,
    finishReason: calls.length > 0 ? 'tool_calls' : 'stop',
  };
}

/** Streaming counterpart of runLLM: tries each model in AI_MODEL_CHAIN,
 * relaying deltas to `emit` as SSE events ('meta' once the model produces its
 * first output, 'thinking' for reasoning, 'token' for content, 'tool' around
 * each execution). Tool calls are executed through `opts.executeTool` and fed
 * back into the conversation — at most `maxToolIterations` rounds. A model
 * that errors or finishes with nothing usable falls through to the next in
 * the chain. Throws AiUnavailable when every model fails. */
export async function runLLMStream(
  env: Env,
  opts: {
    system?: string;
    messages: ChatMessage[];
    maxTokens?: number;
    tools?: ToolDef[];
    executeTool?: ToolExecutor;
    maxToolIterations?: number;
  },
  emit: SseEmit,
): Promise<LlmStreamResult> {
  const base: ChatMessage[] =
    opts.system === undefined
      ? [...opts.messages]
      : [{ role: 'system', content: opts.system }, ...opts.messages];
  const maxTokens = opts.maxTokens ?? 512;
  const maxToolIterations = opts.maxToolIterations ?? 3;
  const tools = opts.tools ?? [];

  const failures: string[] = [];
  for (const model of AI_MODEL_CHAIN) {
    const messages = [...base];
    let metaSent = false;
    let produced = false;
    let iterations = 0;
    const emitMeta = (): void => {
      if (!metaSent) {
        metaSent = true;
        emit('meta', { model });
      }
    };
    try {
      for (;;) {
        const outcome = await runModelStream(env, model, messages, maxTokens, tools, (d) => {
          if (d.thinking !== undefined && d.thinking !== '') {
            emitMeta();
            emit('thinking', { delta: d.thinking });
          }
          if (d.content !== undefined && d.content !== '') {
            emitMeta();
            produced = true;
            emit('token', { delta: d.content });
          }
        });

        if (outcome.toolCalls.length === 0) {
          if (!produced) throw new Error(`empty response from ${model}`);
          return { text: outcome.content.trim(), model, finishReason: outcome.finishReason };
        }
        if (opts.executeTool === undefined || iterations >= maxToolIterations) {
          // No executor wired up, or the iteration budget is spent — stop
          // looping and end on the upstream finish_reason.
          if (!produced) throw new Error(`unexecuted tool calls from ${model}`);
          return { text: outcome.content.trim(), model, finishReason: outcome.finishReason };
        }

        iterations += 1;
        produced = true;
        emitMeta();
        messages.push({
          role: 'assistant',
          content: outcome.content === '' ? null : outcome.content,
          tool_calls: outcome.toolCalls,
        });
        for (const call of outcome.toolCalls) {
          const name = call.function.name;
          const args = parseJson<Record<string, unknown>>(call.function.arguments, {});
          emit('tool', { id: call.id, name, status: 'started', args });
          let executed: { result: unknown; preview: string };
          try {
            executed = await opts.executeTool(name, args);
          } catch (err) {
            executed = {
              result: { error: err instanceof Error ? err.message : String(err) },
              preview: 'tool failed',
            };
          }
          emit('tool', { id: call.id, name, status: 'done', preview: executed.preview });
          messages.push({
            role: 'tool',
            tool_call_id: call.id,
            name,
            content: JSON.stringify(executed.result),
          });
        }
      }
    } catch (err) {
      failures.push(`${model}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  throw new AiUnavailable(`all AI models failed (${failures.join('; ')})`);
}
