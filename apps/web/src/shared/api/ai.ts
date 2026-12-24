export type AiToolTrace = {
  callId: string;
  toolName: string;
  label: string;
  ok: boolean;
  summary: string;
  mutatesData: boolean;
};

export type AiSuggestedPage = {
  to: string;
  title: string;
  description: string;
  workflowId?: number;
};

export type AiStarterPrompt = {
  label: string;
  prompt: string;
};

export type AiMode = "smart" | "fast" | "instant";

export type AiModeOption = {
  id: AiMode;
  label: string;
  description: string;
  model: string;
};

export type AiStatusResponse = {
  configured: boolean;
  provider: string;
  model: string;
  defaultMode?: AiMode;
  modes?: AiModeOption[];
  starters: AiStarterPrompt[];
};

export type AiConversationMessage = {
  role: "user" | "assistant";
  content: string;
  toolCalls: AiToolTrace[];
  suggestedPages: AiSuggestedPage[];
  createdAt: string;
};

export type AiConversationSummary = {
  id: string;
  title: string;
  messageCount: number;
  updatedAt: string;
};

export type AiConversationDetail = {
  id: string;
  title: string;
  messages: AiConversationMessage[];
  updatedAt: string;
};

export type AiHistoryMessage = {
  role: "user" | "assistant";
  content: string;
};

export type AiPendingAction = {
  id: string;
  label: string;
  description: string;
  expiresAt: string;
};

export type AiActionConfirmation = {
  actionId: string;
  decision: "confirm" | "cancel";
};

export type AiStreamEvent =
  | { type: "status"; text?: string; message?: string }
  | { type: "confirmation_required"; action: AiPendingAction }
  | {
      type: "tool_start";
      callId: string;
      toolName: string;
      label: string;
      mutatesData?: boolean;
    }
  | {
      type: "tool_result";
      callId: string;
      toolName: string;
      label: string;
      ok: boolean;
      summary: string;
      mutatesData: boolean;
    }
  | { type: "delta"; text: string }
  | {
      type: "done";
      reply?: string;
      text?: string;
      conversationId: string | null;
      toolCalls: AiToolTrace[];
      suggestedPages: AiSuggestedPage[];
      mutated: boolean;
      blocked?: boolean;
      pendingAction?: AiPendingAction;
    }
  | { type: "error"; message: string; code?: string };

export class AiApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "AiApiError";
    this.status = status;
  }
}

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const data = (await response.json()) as { message?: unknown };
      if (typeof data?.message === "string" && data.message.trim()) {
        return data.message.trim();
      }
    } else {
      const text = (await response.text()).trim();
      if (text) return text;
    }
  } catch {
    // Ignore parse errors and fall back to the default message.
  }
  return fallback;
}

export async function fetchAiStatus(signal?: AbortSignal): Promise<AiStatusResponse> {
  const response = await fetch("/api/ai/status", {
    method: "GET",
    credentials: "include",
    headers: { Accept: "application/json" },
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new AiApiError(
      await readErrorMessage(response, "Could not load Chronos AI status."),
      response.status,
    );
  }
  return (await response.json()) as AiStatusResponse;
}

export async function listAiConversations(signal?: AbortSignal): Promise<AiConversationSummary[]> {
  const response = await fetch("/api/ai/conversations", {
    method: "GET",
    credentials: "include",
    headers: { Accept: "application/json" },
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new AiApiError(
      await readErrorMessage(response, "Could not load conversation history."),
      response.status,
    );
  }
  const payload = (await response.json()) as { items?: AiConversationSummary[] };
  return Array.isArray(payload.items) ? payload.items : [];
}

export async function getAiConversation(
  id: string,
  signal?: AbortSignal,
): Promise<AiConversationDetail> {
  const response = await fetch(`/api/ai/conversations/${encodeURIComponent(id)}`, {
    method: "GET",
    credentials: "include",
    headers: { Accept: "application/json" },
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new AiApiError(
      await readErrorMessage(response, "Could not load that conversation."),
      response.status,
    );
  }
  return (await response.json()) as AiConversationDetail;
}

export async function deleteAiConversation(id: string): Promise<void> {
  const response = await fetch(`/api/ai/conversations/${encodeURIComponent(id)}`, {
    method: "DELETE",
    credentials: "include",
  });
  if (!response.ok) {
    throw new AiApiError(
      await readErrorMessage(response, "Could not delete that conversation."),
      response.status,
    );
  }
}

function parseSseFrame(frame: string): AiStreamEvent | null {
  const dataLines: string[] = [];
  for (const rawLine of frame.split("\n")) {
    const line = rawLine.trimEnd();
    if (!line || line.startsWith(":")) continue;
    if (line.startsWith("data:")) {
      const value = line.slice(5);
      dataLines.push(value.startsWith(" ") ? value.slice(1) : value);
    }
  }
  if (dataLines.length === 0) return null;
  const payload = dataLines.join("\n").trim();
  if (!payload || payload === "[DONE]") return null;
  try {
    const parsed = JSON.parse(payload) as Partial<AiStreamEvent>;
    if (typeof parsed?.type === "string") {
      return parsed as AiStreamEvent;
    }
  } catch {
    // Ignore malformed SSE frames.
  }
  return null;
}

export async function streamAiChat({
  message,
  mode,
  conversationId,
  history,
  confirmation,
  signal,
  onEvent,
}: {
  message: string;
  mode?: AiMode | undefined;
  conversationId?: string | undefined;
  history?: AiHistoryMessage[] | undefined;
  confirmation?: AiActionConfirmation | undefined;
  signal?: AbortSignal | undefined;
  onEvent: (event: AiStreamEvent) => void;
}): Promise<void> {
  const body: {
    message: string;
    mode?: AiMode;
    conversationId?: string;
    history?: AiHistoryMessage[];
    confirmation?: AiActionConfirmation;
  } = { message };
  if (mode) body.mode = mode;
  if (conversationId) body.conversationId = conversationId;
  if (history && history.length > 0) body.history = history.slice(-20);
  if (confirmation) body.confirmation = confirmation;

  const response = await fetch("/api/ai/chat/stream", {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });

  if (!response.ok) {
    throw new AiApiError(
      await readErrorMessage(
        response,
        response.status === 503
          ? "Chronos AI is temporarily unavailable."
          : "Chronos AI could not complete that request.",
      ),
      response.status,
    );
  }

  let buffer = "";
  const processBuffer = (flushAll = false) => {
    buffer = buffer.replace(/\r\n/g, "\n");
    let separatorIndex = buffer.indexOf("\n\n");
    while (separatorIndex !== -1) {
      const frame = buffer.slice(0, separatorIndex);
      buffer = buffer.slice(separatorIndex + 2);
      const event = parseSseFrame(frame);
      if (event) onEvent(event);
      separatorIndex = buffer.indexOf("\n\n");
    }
    if (flushAll && buffer.trim()) {
      const event = parseSseFrame(buffer);
      if (event) onEvent(event);
      buffer = "";
    }
  };

  if (!response.body) {
    buffer = await response.text();
    processBuffer(true);
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      processBuffer(false);
    }
    buffer += decoder.decode();
    processBuffer(true);
  } finally {
    reader.releaseLock();
  }
}

/** A tool the signed-in account's MCP endpoint offers to external agents. */
export type McpTool = {
  name: string;
  title?: string;
  description?: string;
};

/** Lists the MCP tools this account can use, exactly as an external agent sees them. */
export async function fetchMcpTools(signal?: AbortSignal): Promise<McpTool[]> {
  const response = await fetch("/api/ai/mcp", {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new AiApiError(
      await readErrorMessage(response, "Could not load the agent tools."),
      response.status,
    );
  }
  const payload = (await response.json()) as { result?: { tools?: McpTool[] } };
  if (!Array.isArray(payload.result?.tools)) {
    throw new AiApiError("Could not load the agent tools.", response.status);
  }
  return payload.result.tools;
}
