import { useQueryClient } from "@tanstack/react-query";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  deleteAiConversation,
  fetchAiStatus,
  getAiConversation,
  listAiConversations,
  streamAiChat,
  type AiActionConfirmation,
  type AiConversationSummary,
  type AiHistoryMessage,
  type AiMode,
  type AiPendingAction,
  type AiStarterPrompt,
  type AiStatusResponse,
  type AiStreamEvent,
  type AiToolTrace,
} from "../../shared/api/ai";

const MODE_STORAGE_KEY = "chronos-ai-mode";

const DEFAULT_MODES: readonly { id: AiMode; label: string; modelTag: string; hint: string }[] = [
  {
    id: "smart",
    label: "Smart",
    modelTag: "Hydrogen",
    hint: "Deep multi-step reasoning",
  },
  {
    id: "fast",
    label: "Fast",
    modelTag: "Flash Lite",
    hint: "Quick everyday answers",
  },
  {
    id: "instant",
    label: "Instant",
    modelTag: "Gemma 4",
    hint: "Lightweight & snappy",
  },
];

function readSavedMode(): AiMode {
  try {
    const saved = window.localStorage.getItem(MODE_STORAGE_KEY);
    if (saved === "smart" || saved === "fast" || saved === "instant") return saved;
  } catch {
    // Ignore storage access errors.
  }
  return "fast";
}
import { Icon } from "../../shared/ui/Icon";
import { badge, pulseDot } from "../../shared/ui/styles";
import { resolveSuggestedPages } from "./assistant";
import type { SearchEntry } from "./feature-index";
import { MarkdownContent } from "./MarkdownContent";

type ToolStep = {
  callId: string;
  toolName: string;
  label: string;
  state: "running" | "done" | "error";
  summary?: string | undefined;
  mutatesData?: boolean | undefined;
};

type Turn = {
  id: number;
  question: string;
  status: "streaming" | "done" | "error" | "stopped";
  liveStatus: string;
  tools: ToolStep[];
  text: string;
  sources: SearchEntry[];
  error?: string | undefined;
  mutated?: boolean | undefined;
};

function AiMark({ size = "md", active = false }: { size?: "sm" | "md"; active?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 place-items-center rounded-lg bg-secondary text-white transition-shadow duration-200 ${
        size === "sm" ? "size-7 [&_svg]:size-4" : "size-9 [&_svg]:size-5"
      } ${active ? "ring-3 ring-accent/25 motion-safe:animate-pulse" : ""}`}
    >
      <Icon name="sparkles" />
    </span>
  );
}

function WorkingIndicator({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 py-1 text-xs font-medium text-muted">
      <span className={`${pulseDot} text-accent`} aria-hidden="true" />
      <span>{label || "Thinking…"}</span>
    </div>
  );
}

function ToolTimeline({ tools }: { tools: ToolStep[] }) {
  if (tools.length === 0) return null;
  return (
    <ul className="mb-2.5 flex flex-col gap-1.5" aria-label="Assistant actions">
      {tools.map((tool) => {
        const tone =
          tool.state === "running"
            ? "border-accent/25 bg-wash text-secondary"
            : tool.state === "done"
              ? "border-emerald-200/80 bg-emerald-50/80 text-emerald-900"
              : "border-amber-200/80 bg-amber-50/90 text-amber-900";
        return (
          <li
            key={tool.callId}
            className={`flex items-start gap-2 rounded-lg border px-2.5 py-1.5 text-xs leading-5 motion-safe:animate-fade-in ${tone}`}
          >
            <span className="mt-1 flex shrink-0 items-center" aria-hidden="true">
              {tool.state === "running" ? (
                <span className={pulseDot} />
              ) : tool.state === "done" ? (
                <Icon name="check" className="size-3.5 text-emerald-700" />
              ) : (
                <span className="inline-block size-1.5 rounded-full bg-amber-600" />
              )}
            </span>
            <span className="min-w-0 flex-1 wrap-anywhere">
              <span className="font-semibold">{tool.label}</span>
              {tool.summary && tool.summary !== tool.label && (
                <span className="text-current/80"> — {tool.summary}</span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function fallbackStarters(entries: SearchEntry[]): AiStarterPrompt[] {
  const pages = new Set(entries.map((e) => e.to));
  const prompts: AiStarterPrompt[] = [];
  if (pages.has("/timetable")) {
    prompts.push({
      label: "Check my weekly schedule",
      prompt: "Show my weekly schedule and highlight any busy days.",
    });
  }
  if (pages.has("/schedule")) {
    prompts.push({
      label: "Review registered courses",
      prompt: "What courses and credit hours am I currently registered for?",
    });
  }
  if (pages.has("/requests")) {
    prompts.push({
      label: "Check swap options",
      prompt: "What whole-schedule swap options or requests do I have?",
    });
  }
  if (pages.has("/advising") || pages.has("/roster")) {
    prompts.push({
      label: "Review pending work",
      prompt: "Which students or requests currently need my attention?",
    });
  }
  if (pages.has("/courses") || pages.has("/offerings")) {
    prompts.push({
      label: "Inspect active term & offerings",
      prompt: "Summarize the active term and published offerings.",
    });
  }
  if (prompts.length === 0) {
    prompts.push(
      {
        label: "What can I do here?",
        prompt: "What can you help me with in my role?",
      },
      {
        label: "Check notifications",
        prompt: "Do I have any unread notifications?",
      },
    );
  }
  return prompts.slice(0, 4);
}

function formatUpdatedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function mapToolTrace(trace: AiToolTrace): ToolStep {
  return {
    callId: trace.callId,
    toolName: trace.toolName,
    label: trace.label,
    state: trace.ok ? "done" : "error",
    summary: trace.summary,
    mutatesData: trace.mutatesData,
  };
}

/** Agentic chat view inside the search dialog: live SSE streaming, tool timeline, history, and composer. */
export function AssistantPanel({
  entries,
  initialQuestion,
  onBack,
  onOpen,
}: {
  entries: SearchEntry[];
  initialQuestion: string;
  onBack: () => void;
  onOpen: (entry: SearchEntry) => void;
}) {
  const id = useId();
  const queryClient = useQueryClient();
  const agentGuide = entries.find((entry) => entry.kind === "page" && entry.to === "/ai-agents");

  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [mode, setMode] = useState<AiMode>(readSavedMode);
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [statusData, setStatusData] = useState<AiStatusResponse | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyFilter, setHistoryFilter] = useState("");
  const [historyItems, setHistoryItems] = useState<AiConversationSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [loadingConversationId, setLoadingConversationId] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<AiPendingAction | null>(null);

  const counter = useRef(0);
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const modeMenuRef = useRef<HTMLDivElement>(null);
  const asked = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const turnsRef = useRef<Turn[]>(turns);
  const conversationIdRef = useRef<string | null>(conversationId);
  const modeRef = useRef<AiMode>(mode);

  turnsRef.current = turns;
  conversationIdRef.current = conversationId;
  modeRef.current = mode;

  function changeMode(nextMode: AiMode) {
    setMode(nextMode);
    setModeMenuOpen(false);
    try {
      window.localStorage.setItem(MODE_STORAGE_KEY, nextMode);
    } catch {
      // Ignore storage write errors.
    }
    input.current?.focus();
  }

  useEffect(() => {
    if (!modeMenuOpen) return;
    function onPointerDown(event: MouseEvent) {
      if (modeMenuRef.current && !modeMenuRef.current.contains(event.target as Node)) {
        setModeMenuOpen(false);
      }
    }
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        setModeMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [modeMenuOpen]);

  const activeTurn = turns.find((turn) => turn.status === "streaming");
  const isStreaming = Boolean(activeTurn);

  const starters = useMemo(() => {
    if (statusData?.starters && statusData.starters.length > 0) {
      return statusData.starters;
    }
    return fallbackStarters(entries);
  }, [statusData, entries]);

  useEffect(() => {
    const controller = new AbortController();
    fetchAiStatus(controller.signal)
      .then((data) => setStatusData(data))
      .catch(() => {
        // Fallback starters handle offline or unauthenticated states gracefully.
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  function buildHistoryBefore(excludeTurnId?: number): AiHistoryMessage[] {
    const list: AiHistoryMessage[] = [];
    for (const turn of turnsRef.current) {
      if (excludeTurnId !== undefined && turn.id === excludeTurnId) break;
      if (turn.status !== "done" || !turn.text.trim()) continue;
      list.push({ role: "user", content: turn.question });
      list.push({ role: "assistant", content: turn.text });
    }
    return list.slice(-20);
  }

  async function ask(
    question: string,
    options?: { retryTurnId?: number; confirmation?: AiActionConfirmation },
  ) {
    const text = question.trim();
    if (!text) return;

    // Any new message answers or supersedes an action that was waiting for confirmation.
    setPendingAction(null);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setHistoryOpen(false);

    const history = buildHistoryBefore(options?.retryTurnId);
    const turnId = options?.retryTurnId ?? ++counter.current;

    if (options?.retryTurnId !== undefined) {
      setTurns((current) =>
        current.map((turn) =>
          turn.id === turnId
            ? {
                ...turn,
                status: "streaming",
                liveStatus: "Thinking…",
                tools: [],
                text: "",
                sources: [],
                error: undefined,
                mutated: false,
              }
            : turn,
        ),
      );
    } else {
      setTurns((current) => [
        ...current,
        {
          id: turnId,
          question: text,
          status: "streaming",
          liveStatus: "Thinking…",
          tools: [],
          text: "",
          sources: [],
        },
      ]);
    }

    let finished = false;

    const handleEvent = (event: AiStreamEvent) => {
      if (event.type === "confirmation_required") {
        setPendingAction(event.action);
        return;
      }

      if (event.type === "status") {
        const statusText = event.message ?? event.text ?? "Working…";
        setTurns((current) =>
          current.map((turn) => (turn.id === turnId ? { ...turn, liveStatus: statusText } : turn)),
        );
        return;
      }

      if (event.type === "tool_start") {
        setTurns((current) =>
          current.map((turn) => {
            if (turn.id !== turnId) return turn;
            const exists = turn.tools.some((t) => t.callId === event.callId);
            const nextTools: ToolStep[] = exists
              ? turn.tools.map((t) =>
                  t.callId === event.callId
                    ? { ...t, label: event.label, state: "running", mutatesData: event.mutatesData }
                    : t,
                )
              : [
                  ...turn.tools,
                  {
                    callId: event.callId,
                    toolName: event.toolName,
                    label: event.label,
                    state: "running",
                    mutatesData: event.mutatesData,
                  },
                ];
            return { ...turn, liveStatus: event.label, tools: nextTools };
          }),
        );
        return;
      }

      if (event.type === "tool_result") {
        setTurns((current) =>
          current.map((turn) => {
            if (turn.id !== turnId) return turn;
            const exists = turn.tools.some((t) => t.callId === event.callId);
            const updated: ToolStep = {
              callId: event.callId,
              toolName: event.toolName,
              label: event.label,
              state: event.ok ? "done" : "error",
              summary: event.summary,
              mutatesData: event.mutatesData,
            };
            const nextTools = exists
              ? turn.tools.map((t) => (t.callId === event.callId ? updated : t))
              : [...turn.tools, updated];
            return { ...turn, tools: nextTools };
          }),
        );
        return;
      }

      if (event.type === "delta") {
        setTurns((current) =>
          current.map((turn) =>
            turn.id === turnId
              ? { ...turn, liveStatus: "Writing reply…", text: turn.text + event.text }
              : turn,
          ),
        );
        return;
      }

      if (event.type === "done") {
        finished = true;
        if (event.conversationId) {
          setConversationId(event.conversationId);
        }
        if (event.pendingAction) {
          setPendingAction(event.pendingAction);
        }
        const resolvedSources = resolveSuggestedPages(entries, event.suggestedPages ?? []);
        setTurns((current) =>
          current.map((turn) => {
            if (turn.id !== turnId) return turn;
            const finalTools =
              turn.tools.length > 0
                ? turn.tools.map((tool) => {
                    const matched = event.toolCalls?.find((c) => c.callId === tool.callId);
                    return matched ? mapToolTrace(matched) : tool;
                  })
                : (event.toolCalls ?? []).map(mapToolTrace);
            return {
              ...turn,
              status: "done",
              liveStatus: "",
              text: event.reply || event.text || turn.text,
              tools: finalTools,
              sources: resolvedSources,
              mutated: event.mutated,
            };
          }),
        );
        if (event.mutated) {
          void queryClient.invalidateQueries();
        }
        return;
      }

      if (event.type === "error") {
        finished = true;
        setTurns((current) =>
          current.map((turn) =>
            turn.id === turnId
              ? {
                  ...turn,
                  status: "error",
                  liveStatus: "",
                  error: event.message || "Chronos AI ran into a problem.",
                }
              : turn,
          ),
        );
      }
    };

    try {
      await streamAiChat({
        message: text,
        mode: modeRef.current,
        conversationId: conversationIdRef.current ?? undefined,
        history,
        confirmation: options?.confirmation,
        signal: controller.signal,
        onEvent: handleEvent,
      });

      if (!finished) {
        setTurns((current) =>
          current.map((turn) => {
            if (turn.id !== turnId || turn.status !== "streaming") return turn;
            return turn.text.trim()
              ? { ...turn, status: "done", liveStatus: "" }
              : {
                  ...turn,
                  status: "error",
                  liveStatus: "",
                  error: "The response ended unexpectedly. Please try again.",
                };
          }),
        );
      }
    } catch (error) {
      if (controller.signal.aborted) {
        setTurns((current) =>
          current.map((turn) =>
            turn.id === turnId
              ? {
                  ...turn,
                  status: "stopped",
                  liveStatus: "",
                }
              : turn,
          ),
        );
      } else {
        const message =
          error instanceof Error && error.message.trim()
            ? error.message
            : "Could not reach Chronos AI. Please try again.";
        setTurns((current) =>
          current.map((turn) =>
            turn.id === turnId
              ? {
                  ...turn,
                  status: "error",
                  liveStatus: "",
                  error: message,
                }
              : turn,
          ),
        );
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  }

  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    if (initialQuestion.trim()) {
      void ask(initialQuestion);
    }
    input.current?.focus();
    // Asked once on entry when an initial question is provided; later questions come from the composer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    log.current?.scrollTo?.({ top: log.current.scrollHeight, behavior: "smooth" });
  }, [turns]);

  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [draft]);

  function stopStream() {
    abortRef.current?.abort();
  }

  function startNewChat() {
    abortRef.current?.abort();
    setPendingAction(null);
    setTurns([]);
    setConversationId(null);
    setHistoryOpen(false);
    input.current?.focus();
  }

  async function toggleHistory() {
    const next = !historyOpen;
    setHistoryOpen(next);
    if (!next) return;
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const items = await listAiConversations();
      setHistoryItems(items);
    } catch (error) {
      setHistoryError(
        error instanceof Error ? error.message : "Could not load conversation history.",
      );
    } finally {
      setHistoryLoading(false);
    }
  }

  async function openConversation(targetId: string) {
    abortRef.current?.abort();
    setPendingAction(null);
    setLoadingConversationId(targetId);
    setHistoryError(null);
    try {
      const detail = await getAiConversation(targetId);
      const loaded: Turn[] = [];
      let pendingUser: string | null = null;
      for (const msg of detail.messages) {
        if (msg.role === "user") {
          if (pendingUser !== null) {
            loaded.push({
              id: ++counter.current,
              question: pendingUser,
              status: "done",
              liveStatus: "",
              tools: [],
              text: "",
              sources: [],
            });
          }
          pendingUser = msg.content;
        } else {
          loaded.push({
            id: ++counter.current,
            question: pendingUser ?? "Previous question",
            status: "done",
            liveStatus: "",
            tools: (msg.toolCalls ?? []).map(mapToolTrace),
            text: msg.content,
            sources: resolveSuggestedPages(entries, msg.suggestedPages ?? []),
          });
          pendingUser = null;
        }
      }
      if (pendingUser !== null) {
        loaded.push({
          id: ++counter.current,
          question: pendingUser,
          status: "done",
          liveStatus: "",
          tools: [],
          text: "",
          sources: [],
        });
      }
      setConversationId(detail.id);
      setTurns(loaded);
      setHistoryOpen(false);
      input.current?.focus();
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : "Could not load that conversation.");
    } finally {
      setLoadingConversationId(null);
    }
  }

  async function removeConversation(targetId: string) {
    try {
      await deleteAiConversation(targetId);
      setHistoryItems((current) => current.filter((item) => item.id !== targetId));
      if (conversationId === targetId) {
        setConversationId(null);
      }
    } catch (error) {
      setHistoryError(
        error instanceof Error ? error.message : "Could not delete that conversation.",
      );
    }
  }

  function answerPendingAction(decision: AiActionConfirmation["decision"]) {
    if (!pendingAction || isStreaming) return;
    void ask(decision === "confirm" ? "Confirm" : "Cancel", {
      confirmation: { actionId: pendingAction.id, decision },
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (isStreaming || !draft.trim()) return;
    const text = draft;
    setDraft("");
    void ask(text);
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (!isStreaming && draft.trim()) {
        const text = draft;
        setDraft("");
        void ask(text);
      }
    }
  }

  const activeMode = DEFAULT_MODES.find((item) => item.id === mode) ?? DEFAULT_MODES[1]!;

  const filteredHistoryItems = useMemo(() => {
    const term = historyFilter.trim().toLowerCase();
    if (!term) return historyItems;
    return historyItems.filter((item) => item.title.toLowerCase().includes(term));
  }, [historyItems, historyFilter]);

  const headerSubtitle = historyOpen
    ? "Resume a previous chat or start fresh"
    : activeTurn
      ? activeTurn.liveStatus || "Working…"
      : statusData?.configured === false
        ? "AI service is not configured"
        : "Ready to help · AI may make mistakes";

  return (
    <div className="relative flex h-[calc(100svh-1.5rem)] flex-col bg-surface/35 sm:h-[min(36.5rem,80svh)]">
      {/* Unified Header */}
      <div className="flex shrink-0 items-center gap-2 border-b border-line bg-white px-3 py-2.5 sm:gap-3 sm:px-5">
        <button
          type="button"
          onClick={() => {
            if (historyOpen) setHistoryOpen(false);
            else onBack();
          }}
          aria-label={historyOpen ? "Back to chat" : "Back to search results"}
          className="grid size-11 shrink-0 place-items-center rounded-lg text-muted transition-[background-color,color,transform] duration-150 hover:bg-wash hover:text-ink active:scale-[0.94] motion-reduce:transition-none"
        >
          <Icon name="chevronLeft" />
        </button>
        {historyOpen ? (
          <span
            aria-hidden="true"
            className="grid size-9 shrink-0 place-items-center rounded-lg bg-wash text-secondary"
          >
            <Icon name="clock" className="size-5" />
          </span>
        ) : (
          <AiMark active={isStreaming} />
        )}
        <div className="min-w-0 flex-1">
          <h2 id={`${id}-title`} className="truncate text-sm font-semibold text-ink">
            {historyOpen ? "Conversation history" : "Chronos AI"}
          </h2>
          <p className="truncate text-xs text-muted">{headerSubtitle}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {(turns.length > 0 || historyOpen) && (
            <button
              type="button"
              onClick={startNewChat}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-line bg-white px-3 text-xs font-semibold text-ink transition-[background-color,border-color,color,transform] duration-150 hover:border-accent/50 hover:bg-wash hover:text-secondary active:scale-[0.97] motion-reduce:transition-none"
            >
              <span>New chat</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void toggleHistory()}
            aria-label={historyOpen ? "Close conversation history" : "Conversation history"}
            aria-expanded={historyOpen}
            aria-controls={`${id}-history`}
            title={historyOpen ? "Back to chat" : "Recent conversations"}
            className={`grid size-11 shrink-0 place-items-center rounded-lg border transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.94] motion-reduce:transition-none ${
              historyOpen
                ? "border-accent bg-wash text-secondary"
                : "border-transparent text-muted hover:bg-wash hover:text-ink"
            }`}
          >
            <Icon name={historyOpen ? "close" : "clock"} className="size-5" />
          </button>
        </div>
      </div>

      {/* Dedicated Full-Height History View or Chat View */}
      {historyOpen ? (
        <div
          key="history-view"
          id={`${id}-history`}
          aria-label="Recent conversations"
          className="flex min-h-72 flex-1 flex-col overflow-hidden bg-surface/35 motion-safe:animate-panel-enter"
        >
          {historyItems.length >= 4 && !historyLoading && !historyError && (
            <div className="shrink-0 border-b border-line/70 bg-white/80 px-4 py-2.5 sm:px-5">
              <div className="relative">
                <Icon
                  name="search"
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
                />
                <input
                  type="search"
                  value={historyFilter}
                  onChange={(event) => setHistoryFilter(event.target.value)}
                  placeholder="Filter conversations…"
                  aria-label="Filter conversations"
                  className="min-h-10 w-full rounded-lg border border-line bg-white pr-3 pl-9 text-base text-ink transition-[border-color,box-shadow] duration-150 placeholder:text-muted focus:border-accent focus:shadow-[0_0_0_3px_#17675f1a] focus:outline-none sm:text-sm"
                />
              </div>
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
            {historyLoading ? (
              <div className="space-y-2.5 py-1">
                {[0, 1, 2].map((idx) => (
                  <div
                    key={idx}
                    className="h-16 rounded-xl border border-line/70 bg-white/80 motion-safe:animate-pulse"
                  />
                ))}
              </div>
            ) : historyError ? (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3.5 text-xs text-red-800">
                <p className="font-semibold">Could not load conversation history</p>
                <p className="mt-1 text-red-700">{historyError}</p>
                <button
                  type="button"
                  onClick={() => {
                    setHistoryOpen(false);
                    void toggleHistory();
                  }}
                  className="mt-3 inline-flex min-h-9 items-center rounded-lg border border-red-300 bg-white px-3 font-semibold text-red-900 transition-[background-color,transform] duration-150 hover:bg-red-100 active:scale-[0.97]"
                >
                  Retry
                </button>
              </div>
            ) : historyItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-line bg-white px-5 py-10 text-center motion-safe:animate-rise">
                <span className="grid size-11 place-items-center rounded-full bg-surface text-secondary">
                  <Icon name="clock" className="size-5" />
                </span>
                <p className="mt-3 text-sm font-semibold text-ink">No saved conversations yet</p>
                <p className="mt-1 max-w-xs text-xs leading-relaxed text-muted">
                  Your Chronos AI chats will appear here automatically so you can pick up where you
                  left off.
                </p>
                <button
                  type="button"
                  onClick={() => setHistoryOpen(false)}
                  className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-secondary px-4 text-xs font-semibold text-white transition-[background-color,transform] duration-150 hover:bg-accent active:scale-[0.97]"
                >
                  Back to chat
                </button>
              </div>
            ) : filteredHistoryItems.length === 0 ? (
              <p className="py-8 text-center text-xs text-muted">
                No conversations match “{historyFilter.trim()}”.
              </p>
            ) : (
              <ul className="space-y-2">
                {filteredHistoryItems.map((item) => {
                  const isSelected = item.id === conversationId;
                  const isLoading = item.id === loadingConversationId;
                  return (
                    <li key={item.id} className="group flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isLoading}
                        onClick={() => void openConversation(item.id)}
                        className={`flex min-h-14 min-w-0 flex-1 items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-[background-color,border-color,box-shadow,transform] duration-150 ease-out active:scale-[0.99] motion-reduce:transition-none ${
                          isSelected
                            ? "border-accent bg-wash text-secondary shadow-[inset_3px_0_0_0_var(--color-accent)]"
                            : "border-line bg-white text-ink hover:border-accent/50 hover:bg-wash/60 hover:shadow-[inset_3px_0_0_0_var(--color-accent)]"
                        }`}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold">
                            {isLoading ? "Loading conversation…" : item.title}
                          </span>
                          <span className="mt-0.5 flex items-center gap-2 text-xs text-muted tabular-nums">
                            <span>
                              {item.messageCount} {item.messageCount === 1 ? "message" : "messages"}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{formatUpdatedAt(item.updatedAt)}</span>
                          </span>
                        </span>
                        {isSelected ? (
                          <span className={badge.accent}>Current</span>
                        ) : (
                          <Icon
                            name="chevronRight"
                            className="size-4 shrink-0 text-muted transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-secondary motion-reduce:transition-none"
                          />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void removeConversation(item.id)}
                        aria-label={`Delete conversation ${item.title}`}
                        title="Delete conversation"
                        className="grid size-11 shrink-0 place-items-center rounded-lg border border-transparent text-muted transition-[background-color,border-color,color,transform] duration-150 hover:border-red-200 hover:bg-red-50 hover:text-red-700 active:scale-[0.94] motion-reduce:transition-none"
                      >
                        <Icon name="close" className="size-4" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      ) : (
        <div key="chat-view" className="flex min-h-0 flex-1 flex-col motion-safe:animate-fade-in">
          {/* Message log or Starter experience */}
          <div
            ref={log}
            role="log"
            aria-live="polite"
            aria-labelledby={`${id}-title`}
            className="min-h-72 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-5 sm:px-5"
          >
            {turns.length === 0 ? (
              <div className="mx-auto flex max-w-xl flex-col items-start py-4 motion-safe:animate-rise">
                <div className="min-w-0">
                  <p className="text-base font-semibold text-ink">How can I help with Chronos?</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted">
                    Ask about your schedule, courses, or requests — or let me complete a task for
                    your role.
                  </p>
                </div>

                {statusData?.configured === false && (
                  <div
                    role="status"
                    className="mt-4 w-full rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs leading-relaxed text-amber-900"
                  >
                    Chronos AI is not configured on this server yet. You can still browse pages and
                    tasks from Search.
                  </div>
                )}

                <div className="mt-5 w-full">
                  <p className="mb-2 text-[11px] font-semibold tracking-[0.08em] text-muted uppercase">
                    Try asking
                  </p>
                  <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {starters.map((starter) => (
                      <li key={starter.prompt}>
                        <button
                          type="button"
                          onClick={() => void ask(starter.prompt)}
                          className="group flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-line bg-white px-3.5 py-2.5 text-left transition-[background-color,border-color,transform] duration-150 ease-out hover:border-accent/50 hover:bg-wash active:scale-[0.98] motion-reduce:transition-none"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-semibold text-ink group-hover:text-secondary">
                              {starter.label}
                            </span>
                            <span className="mt-0.5 line-clamp-1 block text-xs text-muted">
                              {starter.prompt}
                            </span>
                          </span>
                          <Icon
                            name="arrow"
                            className="size-4 shrink-0 text-muted transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-secondary motion-reduce:transition-none"
                          />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
                {agentGuide && (
                  <button
                    type="button"
                    onClick={() => onOpen(agentGuide)}
                    className="group mt-4 inline-flex min-h-11 items-center gap-1.5 text-xs font-semibold text-secondary underline decoration-accent/30 underline-offset-4 transition-[text-decoration-color] duration-150 hover:decoration-accent"
                  >
                    Use your own AI agent with Chronos
                    <Icon
                      name="arrow"
                      className="size-4 shrink-0 transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none"
                    />
                  </button>
                )}
              </div>
            ) : (
              turns.map((turn) => (
                <div key={turn.id} className="space-y-3 motion-safe:animate-rise">
                  <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-secondary px-3.5 py-2 text-sm leading-relaxed text-white wrap-anywhere">
                    {turn.question}
                  </p>
                  <div className="flex items-start gap-2.5">
                    <AiMark size="sm" active={turn.status === "streaming"} />
                    <div className="min-w-0 flex-1 rounded-2xl rounded-tl-md border border-line bg-white px-3.5 py-3 text-sm text-ink">
                      <ToolTimeline tools={turn.tools} />

                      {turn.status === "error" ? (
                        <div
                          role="alert"
                          className="rounded-xl border border-red-200 bg-red-50/70 px-3 py-2.5 text-xs leading-relaxed text-red-900"
                        >
                          <p className="font-semibold">Couldn&apos;t complete that request</p>
                          <p className="mt-0.5 text-red-800">{turn.error}</p>
                          <button
                            type="button"
                            onClick={() => void ask(turn.question, { retryTurnId: turn.id })}
                            className="mt-2.5 inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 text-xs font-semibold text-red-900 transition-[background-color,border-color,transform] duration-150 hover:border-red-400 hover:bg-red-50 active:scale-[0.97] motion-reduce:transition-none"
                          >
                            Retry
                          </button>
                        </div>
                      ) : turn.status === "stopped" && !turn.text.trim() ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                          <span>Response stopped.</span>
                          <button
                            type="button"
                            onClick={() => void ask(turn.question, { retryTurnId: turn.id })}
                            className="inline-flex min-h-11 items-center rounded-lg border border-line bg-surface/60 px-3 text-xs font-semibold text-ink transition-colors duration-150 hover:border-accent/50 hover:bg-wash"
                          >
                            Retry
                          </button>
                        </div>
                      ) : turn.status === "streaming" && !turn.text ? (
                        <WorkingIndicator label={turn.liveStatus} />
                      ) : (
                        <div className="motion-safe:animate-fade-in">
                          <MarkdownContent
                            content={turn.text}
                            streaming={turn.status === "streaming"}
                          />

                          {turn.status === "stopped" && (
                            <p className="mt-2 text-xs text-muted">Response stopped.</p>
                          )}

                          {turn.mutated && turn.status === "done" && (
                            <p className="mt-2.5 inline-flex items-center gap-1.5 text-xs font-medium text-emerald-800">
                              <Icon name="check" className="size-3.5 shrink-0" />
                              <span>Updated live Chronos data</span>
                            </p>
                          )}

                          {turn.sources.length > 0 && (
                            <ul className="mt-3 grid gap-1.5 border-t border-line/70 pt-3">
                              {turn.sources.map((entry) => (
                                <li key={entry.key}>
                                  <button
                                    type="button"
                                    onClick={() => onOpen(entry)}
                                    className="group flex min-h-11 w-full items-center gap-3 rounded-lg border border-line bg-surface/50 px-3 py-2 text-left transition-[background-color,border-color] duration-150 ease-out hover:border-accent/50 hover:bg-wash focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none"
                                  >
                                    <Icon
                                      name={entry.icon}
                                      className="size-4 shrink-0 text-secondary"
                                    />
                                    <span className="min-w-0 flex-1">
                                      <span className="block text-sm font-semibold text-ink">
                                        {entry.title}
                                      </span>
                                      {entry.description && (
                                        <span className="block truncate text-xs text-muted">
                                          {entry.description}
                                        </span>
                                      )}
                                    </span>
                                    <Icon
                                      name="arrow"
                                      className="size-4 shrink-0 text-muted transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-secondary motion-reduce:transition-none"
                                    />
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Unified Write Bar with integrated Mode Picker */}
          <form
            onSubmit={submit}
            className="shrink-0 border-t border-line bg-white px-3 py-3 sm:px-4"
          >
            <div className="rounded-xl border border-line bg-white shadow-[0_1px_2px_#202c3908] transition-[border-color,box-shadow] duration-150 focus-within:border-accent focus-within:shadow-[0_0_0_4px_#17675f1f] motion-reduce:transition-none">
              <div aria-live="polite">
                {pendingAction && !isStreaming && (
                  <div
                    role="group"
                    aria-labelledby={`${id}-confirm-title`}
                    aria-describedby={`${id}-confirm-detail`}
                    className="mx-1.5 mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-accent/40 bg-wash px-3 py-2 motion-safe:animate-rise"
                  >
                    <span
                      aria-hidden="true"
                      className="grid size-7 shrink-0 place-items-center rounded-md bg-white text-secondary"
                    >
                      <Icon name="check" className="size-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p id={`${id}-confirm-title`} className="text-xs font-semibold text-ink">
                        Confirm this action?
                      </p>
                      <p
                        id={`${id}-confirm-detail`}
                        className="text-xs leading-5 break-words text-muted"
                      >
                        {pendingAction.description}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => answerPendingAction("cancel")}
                        className="inline-flex min-h-9 items-center rounded-lg border border-line bg-white px-3 text-xs font-semibold text-ink transition-[background-color,border-color,transform] duration-150 hover:border-accent/50 hover:bg-surface active:scale-[0.97] motion-reduce:transition-none"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => answerPendingAction("confirm")}
                        className="inline-flex min-h-9 items-center rounded-lg bg-secondary px-3 text-xs font-semibold text-white transition-[background-color,transform] duration-150 hover:bg-accent active:scale-[0.97] motion-reduce:transition-none"
                      >
                        Confirm
                      </button>
                    </div>
                  </div>
                )}
              </div>
              <label htmlFor={`${id}-ask`} className="sr-only">
                Message Chronos AI
              </label>
              <textarea
                ref={input}
                id={`${id}-ask`}
                rows={1}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={handleComposerKeyDown}
                disabled={isStreaming}
                autoComplete="off"
                placeholder={
                  isStreaming
                    ? "Chronos AI is working…"
                    : pendingAction
                      ? "Or type a new message instead"
                      : "Ask Chronos AI"
                }
                className="max-h-32 min-h-11 w-full resize-none bg-transparent px-3.5 pt-2.5 pb-1 text-base leading-6 text-ink placeholder:text-muted focus:outline-none disabled:text-muted sm:text-sm sm:leading-5"
              />
              <div className="flex items-center justify-between gap-2 px-2 pb-2 pt-1">
                {/* Custom Fluid Mode Picker inside write bar */}
                <div ref={modeMenuRef} className="relative">
                  <button
                    type="button"
                    disabled={isStreaming}
                    aria-label={`AI mode: ${activeMode.label}`}
                    aria-haspopup="listbox"
                    aria-expanded={modeMenuOpen}
                    onClick={() => setModeMenuOpen((open) => !open)}
                    className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-[background-color,border-color,color,transform] duration-150 ease-out active:scale-[0.97] disabled:opacity-55 motion-reduce:transition-none ${
                      modeMenuOpen
                        ? "border-accent bg-wash text-secondary"
                        : "border-line/80 bg-surface/65 text-ink hover:border-accent/50 hover:bg-wash hover:text-secondary"
                    }`}
                  >
                    <span>{activeMode.label}</span>
                    <span className="hidden text-[11px] font-medium text-muted sm:inline">
                      · {activeMode.modelTag}
                    </span>
                    <Icon
                      name="chevronRight"
                      className={`size-3.5 text-muted transition-transform duration-150 motion-reduce:transition-none ${
                        modeMenuOpen ? "-rotate-90 text-secondary" : "rotate-90"
                      }`}
                    />
                  </button>

                  {modeMenuOpen && (
                    <div
                      role="listbox"
                      aria-label="Select AI mode"
                      className="absolute bottom-full left-0 z-20 mb-2 w-64 origin-bottom-left rounded-xl border border-line bg-white p-1.5 shadow-toast motion-safe:animate-pop-in"
                    >
                      {DEFAULT_MODES.map((opt) => {
                        const selected = opt.id === mode;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            onClick={() => changeMode(opt.id)}
                            className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-[background-color,color] duration-150 ${
                              selected ? "bg-wash text-secondary" : "text-ink hover:bg-surface/80"
                            }`}
                          >
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center gap-1.5 text-xs font-semibold">
                                <span>{opt.label}</span>
                                <span className="text-[11px] font-medium text-muted">
                                  · {opt.modelTag}
                                </span>
                              </span>
                              <span className="block text-[11px] text-muted">{opt.hint}</span>
                            </span>
                            {selected && (
                              <Icon name="check" className="size-4 shrink-0 text-accent" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <span className="hidden text-[11px] text-muted sm:inline">Enter to send</span>
                  {isStreaming ? (
                    <button
                      type="button"
                      onClick={stopStream}
                      aria-label="Stop generating"
                      className="grid size-9 shrink-0 place-items-center rounded-lg border border-line bg-ink text-white transition-[background-color,transform] duration-150 hover:bg-ink/90 active:scale-[0.94] motion-reduce:transition-none"
                    >
                      <span aria-hidden="true" className="size-2.5 rounded-[2px] bg-white" />
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={!draft.trim()}
                      aria-label="Send message"
                      className="grid size-9 shrink-0 place-items-center rounded-lg bg-secondary text-white transition-[background-color,opacity,transform] duration-150 hover:bg-accent active:scale-[0.94] disabled:opacity-40 motion-reduce:transition-none"
                    >
                      <Icon name="arrow" className="size-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
