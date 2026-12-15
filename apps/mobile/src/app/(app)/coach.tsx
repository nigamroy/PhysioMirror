/**
 * AI coach chat screen (`/coach`) — streaming edition.
 *
 * Talks to the SSE endpoint (`POST /ai/chat`) via `streamChat` and renders
 * the wire events progressively, like a real assistant product:
 *
 * - `thinking` deltas fill a collapsible "Thinking…" card that auto-collapses
 *   the moment the first answer token lands (expandable any time).
 * - `tool` calls render inline status chips — spinner while running, a ✓
 *   with a done label once finished (labels localized per tool name).
 * - `token` deltas append into the answer bubble with a blinking block
 *   cursor that disappears on `done`.
 * - The send button morphs into a Stop square while streaming; pressing it
 *   aborts the request and keeps whatever partial reply already arrived.
 * - A stream `error` event or a network failure turns the pending bubble
 *   into an inline error row with a localized retry that re-sends the turn.
 *
 * Kept from the previous version: disclaimer strip, localized motivation
 * greeting (JSON endpoint), quick-prompt chips, 12-message context window,
 * and the stable testIDs (coach-input / coach-send / coach-messages /
 * coach-disclaimer / coach-quick-prompts / ai-typing).
 */
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useTranslation } from 'react-i18next';

import { getMotivation, toAiLocale, type AiChatMessage } from '../../ai/client';
import { isAbortError, streamChat, type AiStreamEvent } from '../../ai/stream';
import { MarkdownLite } from '../../components/MarkdownLite';
import { Screen } from '../../components/Screen';
import { useRoleGuard } from '../../hooks/useRoleGuard';
import { selectionChanged, success, tapLight, warning } from '../../lib/haptics';
import i18n from '../../i18n';

const QUICK_PROMPT_KEYS = [
  'ai.quickPrompts.setup',
  'ai.quickPrompts.knee',
  'ai.quickPrompts.progress',
] as const;

/** Scroll-to-bottom when the user is within this distance of the end. */
const NEAR_BOTTOM_PX = 96;
/** Minimum gap between auto-scrolls while tokens stream in. */
const AUTOSCROLL_MS = 100;

// --- message model -------------------------------------------------------------

interface ToolCallView {
  key: string;
  name: string;
  status: 'started' | 'done';
  preview?: string;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  /** Accumulated reasoning text (assistant only). */
  thinking: string;
  /** Thinking card expanded — starts open, auto-collapses on first token. */
  thinkingOpen: boolean;
  tools: ToolCallView[];
  streaming: boolean;
  failed: boolean;
}

function emptyAssistant(id: string): ChatMessage {
  return {
    id,
    role: 'assistant',
    content: '',
    thinking: '',
    thinkingOpen: true,
    tools: [],
    streaming: true,
    failed: false,
  };
}

// --- small pieces --------------------------------------------------------------

/** Three pulsing dots shown while the coach reply hasn't started yet. */
function TypingDots() {
  const [dots] = useState(() => [
    new Animated.Value(0.3),
    new Animated.Value(0.3),
    new Animated.Value(0.3),
  ]);

  useEffect(() => {
    const loops = dots.map((dot, index) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(index * 180),
          Animated.timing(dot, { toValue: 1, duration: 320, useNativeDriver: true }),
          Animated.timing(dot, { toValue: 0.3, duration: 320, useNativeDriver: true }),
        ]),
      ),
    );
    loops.forEach((loop) => loop.start());
    return () => loops.forEach((loop) => loop.stop());
  }, [dots]);

  return (
    <View testID="ai-typing" className="flex-row gap-1 py-1">
      {dots.map((dot, index) => (
        <Animated.View
          key={index}
          style={{ opacity: dot }}
          className="h-2 w-2 rounded-full bg-slate-400"
        />
      ))}
    </View>
  );
}

/** Blinking block cursor appended to the tail of a streaming reply. */
function StreamingCursor() {
  const [opacity] = useState(() => new Animated.Value(1));

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.15, duration: 420, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 1, duration: 420, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);

  return (
    <Animated.Text testID="coach-cursor" style={{ opacity }} className="text-sky-600">
      {' ▍'}
    </Animated.Text>
  );
}

/** Inline status chip for one `tool` stream event. */
function ToolChip({ tool }: { tool: ToolCallView }) {
  const { t } = useTranslation();
  const running = tool.status !== 'done';
  const specific = `ai.tools.${tool.name}.${running ? 'active' : 'done'}`;
  const label = i18n.exists(specific)
    ? t(specific)
    : t(`ai.tools.generic.${running ? 'active' : 'done'}`);

  return (
    <View
      testID={`coach-tool-${tool.name}`}
      className={`flex-row items-center gap-1.5 self-start rounded-full border px-2.5 py-1 ${
        running ? 'border-sky-200 bg-sky-50' : 'border-emerald-200 bg-emerald-50'
      }`}
    >
      {running ? (
        <ActivityIndicator size={10} color="#0369a1" />
      ) : (
        <Text className="text-[11px] font-bold text-emerald-600">✓</Text>
      )}
      <Text
        className={`text-[11px] font-medium ${running ? 'text-sky-800' : 'text-emerald-800'}`}
        numberOfLines={1}
      >
        {label}
      </Text>
      {tool.preview ? (
        <Text className="text-[11px] text-slate-500" numberOfLines={1}>
          · {tool.preview}
        </Text>
      ) : null}
    </View>
  );
}

interface AssistantMessageProps {
  message: ChatMessage;
  onToggleThinking: () => void;
  onRetry: () => void;
}

/** Left-aligned coach turn: thinking card + tool chips + answer bubble. */
function AssistantMessage({ message, onToggleThinking, onRetry }: AssistantMessageProps) {
  const { t } = useTranslation();
  // Show the thinking card while waiting for the model (even before the
  // first reasoning delta arrives) and whenever reasoning text exists.
  const showThinking =
    message.thinking.length > 0 || (message.streaming && message.content.length === 0);
  // While waiting, the thinking card already carries the pending state —
  // the answer bubble appears with the first revealed content (plus its
  // streaming cursor), not as a second empty "typing" indicator.
  const showBubble = message.content.length > 0 || (message.streaming && !showThinking);

  return (
    <View className="max-w-[88%] gap-2 self-start">
      {showThinking ? (
        <View
          testID="coach-thinking"
          className="overflow-hidden rounded-xl border border-slate-200 bg-slate-100"
        >
          <Pressable
            testID="coach-thinking-toggle"
            accessibilityRole="button"
            onPress={onToggleThinking}
            className="flex-row items-center gap-1.5 px-3 py-2"
          >
            <Text className="text-xs text-slate-400">✦</Text>
            <Text className="flex-1 text-xs font-medium italic text-slate-500">
              {message.streaming && message.content.length === 0
                ? t('ai.thinking')
                : t('ai.thought')}
            </Text>
            <Text className="text-xs text-slate-400">{message.thinkingOpen ? '▾' : '▸'}</Text>
          </Pressable>
          {message.thinkingOpen ? (
            message.thinking.length > 0 ? (
              <Text
                testID="coach-thinking-text"
                className="px-3 pb-2.5 text-xs italic leading-4 text-slate-500"
              >
                {message.thinking}
              </Text>
            ) : (
              <View className="px-3 pb-2.5">
                <TypingDots />
              </View>
            )
          ) : null}
        </View>
      ) : null}

      {message.tools.length > 0 ? (
        <View className="flex-row flex-wrap gap-1.5">
          {message.tools.map((tool) => (
            <ToolChip key={tool.key} tool={tool} />
          ))}
        </View>
      ) : null}

      {showBubble ? (
        <View
          testID="ai-chat-coach"
          className="rounded-2xl rounded-bl-sm border border-slate-200 bg-white px-4 py-3"
        >
          {message.content.length > 0 ? (
            <MarkdownLite
              text={message.content}
              className="text-base leading-6 text-slate-800"
              tail={message.streaming ? <StreamingCursor /> : null}
            />
          ) : (
            <TypingDots />
          )}
        </View>
      ) : null}

      {message.failed ? (
        <View
          testID="coach-error"
          className="flex-row items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2"
        >
          <Text className="flex-1 text-xs leading-4 text-red-800">{t('ai.streamFailed')}</Text>
          <Pressable
            testID="coach-retry"
            accessibilityRole="button"
            onPress={onRetry}
            className="rounded-full border border-red-200 bg-white px-3 py-1.5 active:bg-red-100"
          >
            <Text className="text-xs font-semibold text-red-700">{t('common.retry')}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

/** Right-aligned user bubble. */
function UserBubble({ message }: { message: ChatMessage }) {
  return (
    <View
      testID="ai-chat-user"
      className="max-w-[85%] self-end rounded-2xl rounded-br-sm bg-sky-700 px-4 py-3"
    >
      <Text className="text-base leading-6 text-white">{message.content}</Text>
    </View>
  );
}

// --- screen ----------------------------------------------------------------------

export default function CoachScreen() {
  const { t } = useTranslation();
  const allowed = useRoleGuard(['patient', 'caregiver', 'self_user']);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);

  const listRef = useRef<FlatList<ChatMessage>>(null);
  const abortRef = useRef<AbortController | null>(null);
  const idRef = useRef(0);
  const nearBottom = useRef(true);
  const lastAutoScroll = useRef(0);

  // Trickle reveal: the worker sends multi-word deltas in a few bursts, so
  // answer text is buffered and revealed a few characters at a time — the
  // reply visibly types instead of popping in. `pendingMsg` ties the buffer
  // to the streaming message; `doneSeen` switches to a fast drain.
  const pendingText = useRef('');
  const pendingMsg = useRef<string | null>(null);
  const doneSeen = useRef(false);

  const nextId = () => `msg-${(idRef.current += 1)}`;

  const patchMessage = useCallback(
    (id: string, patch: (m: ChatMessage) => Partial<ChatMessage>) => {
      setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch(m) } : m)));
    },
    [],
  );

  /** Fold one SSE event into the pending assistant message. */
  const applyEvent = useCallback(
    (id: string, event: AiStreamEvent) => {
      switch (event.type) {
        case 'thinking':
          patchMessage(id, (m) => ({ thinking: m.thinking + event.delta }));
          break;
        case 'tool': {
          const key = event.id ?? event.name;
          patchMessage(id, (m) => {
            const tools = [...m.tools];
            const index = tools.findIndex((tool) => tool.key === key);
            const view: ToolCallView = {
              key,
              name: event.name,
              status: event.status,
              preview: event.preview,
            };
            if (index >= 0) tools[index] = { ...tools[index], ...view };
            else tools.push(view);
            return { tools };
          });
          break;
        }
        case 'token':
          // Buffer, don't render directly — the drain interval reveals it.
          pendingText.current += event.delta;
          pendingMsg.current = id;
          break;
        case 'done':
          // Mark finished; the drain flushes the rest then clears streaming.
          // Bind the id even with zero tokens so the finalize still fires.
          pendingMsg.current = id;
          doneSeen.current = true;
          break;
        case 'error':
          pendingText.current = '';
          pendingMsg.current = null;
          doneSeen.current = false;
          patchMessage(id, () => ({ streaming: false, failed: true }));
          warning();
          break;
        case 'meta':
          break;
      }
    },
    [patchMessage],
  );

  // Drain interval: ~3 chars per 30 ms while streaming (~100 chars/s — a
  // readable typing pace); 30 chars once `done` arrives so the tail finishes
  // promptly. Runs only while there is buffered text or a pending finalize.
  useEffect(() => {
    const timer = setInterval(() => {
      const id = pendingMsg.current;
      if (id == null) return;
      if (pendingText.current.length > 0) {
        const take = pendingText.current.slice(0, doneSeen.current ? 30 : 3);
        pendingText.current = pendingText.current.slice(take.length);
        // The first revealed characters auto-collapse the thinking card;
        // a manual re-open afterwards is respected.
        patchMessage(id, (m) => ({
          content: m.content + take,
          thinkingOpen: m.content.length === 0 ? false : m.thinkingOpen,
        }));
      } else if (doneSeen.current) {
        doneSeen.current = false;
        pendingMsg.current = null;
        patchMessage(id, () => ({ streaming: false }));
        success();
      }
    }, 30);
    return () => clearInterval(timer);
  }, [patchMessage]);

  const runStream = useCallback(
    (history: AiChatMessage[], assistantId: string) => {
      const controller = new AbortController();
      abortRef.current = controller;
      setStreaming(true);

      void streamChat(history, (event) => applyEvent(assistantId, event), {
        signal: controller.signal,
      })
        .catch((error: unknown) => {
          pendingText.current = '';
          pendingMsg.current = null;
          doneSeen.current = false;
          if (isAbortError(error)) {
            // User pressed Stop — keep the partial reply; drop a fully empty turn.
            setMessages((prev) =>
              prev
                .map((m) => (m.id === assistantId ? { ...m, streaming: false } : m))
                .filter(
                  (m) =>
                    m.id !== assistantId ||
                    m.content.length > 0 ||
                    m.thinking.length > 0 ||
                    m.tools.length > 0,
                ),
            );
          } else {
            patchMessage(assistantId, () => ({ streaming: false, failed: true }));
            warning();
          }
        })
        .finally(() => {
          setStreaming(false);
          if (abortRef.current === controller) abortRef.current = null;
        });
    },
    [applyEvent, patchMessage],
  );

  // Abort any in-flight stream when leaving the screen.
  useEffect(() => () => abortRef.current?.abort(), []);

  // Android: KeyboardAvoidingView under-counts the IME height by the
  // keyboard's toolbar strip (and edge-to-edge makes adjustResize a no-op),
  // so the composer is lifted manually with the real reported frame height.
  const [androidKbHeight, setAndroidKbHeight] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const show = Keyboard.addListener('keyboardDidShow', (e) =>
      setAndroidKbHeight(e.endCoordinates.height),
    );
    const hide = Keyboard.addListener('keyboardDidHide', () => setAndroidKbHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  // Greeting on first open: try the motivation endpoint, fall back to a
  // static localized line so the screen never starts empty or crashes.
  useEffect(() => {
    if (!allowed) return;
    let cancelled = false;
    const locale = toAiLocale(i18n.language);
    void getMotivation(locale)
      .then((out) => out.message)
      .catch(() => t('ai.coachGreeting'))
      .then((greeting) => {
        if (!cancelled) {
          setMessages((prev) =>
            prev.length === 0
              ? [{ ...emptyAssistant('greeting'), streaming: false, content: greeting }]
              : prev,
          );
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed]);

  const conversationStarted = messages.some((m) => m.role === 'user');

  const send = () => {
    const text = input.trim();
    if (!text || streaming) return;
    tapLight();

    const userMessage: ChatMessage = {
      id: nextId(),
      role: 'user',
      content: text,
      thinking: '',
      thinkingOpen: false,
      tools: [],
      streaming: false,
      failed: false,
    };
    const assistant = emptyAssistant(nextId());

    const history: AiChatMessage[] = [...messages, userMessage]
      .filter((m) => m.content.length > 0)
      .map(({ role, content }) => ({ role, content }));

    setMessages((prev) => [...prev, userMessage, assistant]);
    setInput('');
    nearBottom.current = true;
    setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 60);
    runStream(history, assistant.id);
  };

  const stop = () => {
    selectionChanged();
    abortRef.current?.abort();
  };

  /** Re-send the turn that produced `failed` — same preceding history. */
  const retry = (failed: ChatMessage) => {
    if (streaming) return;
    const index = messages.findIndex((m) => m.id === failed.id);
    if (index < 0) return;
    tapLight();

    const history: AiChatMessage[] = messages
      .slice(0, index)
      .filter((m) => m.content.length > 0)
      .map(({ role, content }) => ({ role, content }));

    patchMessage(failed.id, () => ({
      content: '',
      thinking: '',
      thinkingOpen: true,
      tools: [],
      streaming: true,
      failed: false,
    }));
    runStream(history, failed.id);
  };

  // --- auto-scroll (only while parked near the bottom, throttled) -------------
  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    nearBottom.current =
      contentSize.height - contentOffset.y - layoutMeasurement.height < NEAR_BOTTOM_PX;
  };

  const handleContentSizeChange = () => {
    const now = Date.now();
    if (!nearBottom.current || now - lastAutoScroll.current < AUTOSCROLL_MS) return;
    lastAutoScroll.current = now;
    listRef.current?.scrollToEnd({ animated: false });
  };

  if (!allowed) return null;

  return (
    <Screen scroll={false}>
      <View testID="coach-screen" className="flex-1">
        {/* header */}
        <View className="mt-2 flex-row items-center">
          <Pressable
            testID="coach-back"
            accessibilityRole="button"
            accessibilityLabel={t('common.back')}
            onPress={() => router.back()}
            className="rounded-lg px-2 py-1"
          >
            <Text className="text-lg text-sky-700">‹</Text>
          </Pressable>
          <Text className="ml-1 text-2xl font-bold text-slate-900">{t('ai.coachTitle')}</Text>
        </View>

        {/* persistent disclaimer strip */}
        <View
          testID="coach-disclaimer"
          accessibilityRole="alert"
          className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2"
        >
          <Text className="text-center text-xs font-medium text-amber-900">
            {t('ai.coachDisclaimer')}
          </Text>
        </View>

        <KeyboardAvoidingView
          className="flex-1"
          // iOS lifts via KeyboardAvoidingView; Android lifts via the manual
          // padding below because KAV under-measures the IME frame there.
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          keyboardVerticalOffset={8}
          style={Platform.OS === 'android' ? { paddingBottom: androidKbHeight } : undefined}
        >
          {/* message list */}
          <FlatList
            ref={listRef}
            testID="coach-messages"
            className="mt-3 flex-1"
            contentContainerClassName="gap-3 pb-3"
            data={messages}
            keyExtractor={(item) => item.id}
            renderItem={({ item }) =>
              item.role === 'user' ? (
                <UserBubble message={item} />
              ) : (
                <AssistantMessage
                  message={item}
                  onToggleThinking={() =>
                    patchMessage(item.id, (m) => ({ thinkingOpen: !m.thinkingOpen }))
                  }
                  onRetry={() => retry(item)}
                />
              )
            }
            onScroll={handleScroll}
            scrollEventThrottle={32}
            onContentSizeChange={handleContentSizeChange}
            keyboardShouldPersistTaps="handled"
          />

          {/* quick prompts while the conversation is empty */}
          {!conversationStarted ? (
            <View testID="coach-quick-prompts" className="flex-row flex-wrap gap-2 pb-2">
              {QUICK_PROMPT_KEYS.map((key) => (
                <Pressable
                  key={key}
                  testID={`quick-${key.split('.').pop()}`}
                  accessibilityRole="button"
                  onPress={() => setInput(t(key))}
                  className="rounded-full border border-sky-300 bg-sky-50 px-3 py-2 active:bg-sky-100"
                >
                  <Text className="text-sm font-medium text-sky-800">{t(key)}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}

          {/* composer — send morphs into stop while streaming */}
          <View className="flex-row items-end gap-2 pb-1">
            <TextInput
              testID="coach-input"
              className="max-h-32 min-h-[48px] flex-1 rounded-xl border border-slate-300 bg-white px-4 py-3 text-base text-slate-900"
              value={input}
              onChangeText={setInput}
              placeholder={t('ai.inputPlaceholder')}
              placeholderTextColor="#94a3b8"
              multiline
              onSubmitEditing={send}
              returnKeyType="send"
              blurOnSubmit
            />
            {streaming ? (
              <Pressable
                testID="coach-stop"
                accessibilityRole="button"
                accessibilityLabel={t('ai.stop')}
                onPress={stop}
                className="h-12 w-12 items-center justify-center rounded-full bg-slate-800 active:opacity-80"
              >
                <View className="h-3.5 w-3.5 rounded-[3px] bg-white" />
              </Pressable>
            ) : (
              <Pressable
                testID="coach-send"
                accessibilityRole="button"
                accessibilityLabel={t('ai.send')}
                disabled={input.trim().length === 0}
                onPress={send}
                className={`h-12 w-12 items-center justify-center rounded-full bg-sky-700 ${
                  input.trim().length === 0 ? 'opacity-50' : 'active:opacity-80'
                }`}
              >
                <Text className="text-lg font-bold text-white">➤</Text>
              </Pressable>
            )}
          </View>
        </KeyboardAvoidingView>
      </View>
    </Screen>
  );
}
