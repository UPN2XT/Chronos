import type { roles } from "../../domains/accounts/policy.js";

export type AiRole = (typeof roles)[number];

export type AiCaller = {
  id: string;
  role: AiRole;
  email: string;
  name: string;
};

export type AiMessage = {
  role: "user" | "assistant";
  content: string;
};

export type AiToolCall = {
  id?: string;
  name: string;
  args: Record<string, unknown>;
};

export type AiToolResult = {
  id?: string;
  name: string;
  ok: boolean;
  data?: unknown;
  error?: string;
  mutatesData?: boolean;
  workflowIds?: number[];
};

export type AiToolExecutionContext = {
  caller: AiCaller;
  signal?: AbortSignal;
};

export type AiToolExecutionResult = {
  ok: boolean;
  data?: unknown;
  error?: string;
  summary?: string;
};

export type AiToolDefinition = {
  name: string;
  label: string;
  description: string;
  parametersJsonSchema: Record<string, unknown>;
  allowedRoles: readonly AiRole[];
  mutatesData?: boolean;
  /**
   * Whether this specific call changes data and must wait for the user's explicit
   * confirmation in chat. Defaults to `mutatesData`.
   */
  requiresConfirmation?: (args: Record<string, unknown>) => boolean;
  /** Plain-language description of this specific call, shown when asking for confirmation. */
  describeCall?: (args: Record<string, unknown>) => string;
  workflowIds?: readonly number[];
  execute: (
    args: Record<string, unknown>,
    context: AiToolExecutionContext,
  ) => Promise<AiToolExecutionResult>;
};

export type AiToolDeclaration = {
  name: string;
  description: string;
  parametersJsonSchema: Record<string, unknown>;
};

export type AiToolTrace = {
  callId: string;
  toolName: string;
  label: string;
  ok: boolean;
  summary: string;
  mutatesData: boolean;
};

/** A state-changing tool call that is paused until the user confirms it. */
export type AiProposedAction = {
  toolName: string;
  label: string;
  description: string;
  args: Record<string, unknown>;
};

/** What the client shows in the message box while an action awaits confirmation. */
export type AiPendingActionView = {
  id: string;
  label: string;
  description: string;
  expiresAt: string;
};

export type AiStreamEvent =
  | { type: "status"; message: string }
  | { type: "confirmation_required"; action: AiPendingActionView }
  | {
      type: "tool_start";
      callId: string;
      toolName: string;
      label: string;
      mutatesData: boolean;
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
  | { type: "done"; text: string; toolCalls: AiToolTrace[]; mutated: boolean }
  | { type: "error"; message: string; code?: string };

export type AiToolResponsePart = {
  id?: string;
  name: string;
  response: Record<string, unknown>;
};

export type AiConversationTurn =
  | { role: "user"; text: string }
  | {
      role: "model";
      text?: string;
      toolCalls?: AiToolCall[];
      rawParts?: unknown[];
    }
  | { role: "tool"; responses: AiToolResponsePart[] };

export type AiTurnContent = AiConversationTurn;

export type AiTurnResponse = {
  text: string;
  toolCalls: AiToolCall[];
  rawParts?: unknown[];
};

export interface AiProvider {
  readonly name: string;
  readonly model: string;
  isConfigured(): boolean;
  generateText(options: {
    systemPrompt?: string;
    prompt: string;
    temperature?: number;
    signal?: AbortSignal;
  }): Promise<string>;
  generateStructured<T>(options: {
    systemPrompt?: string;
    prompt: string;
    schema: Record<string, unknown>;
    parse: (raw: unknown) => T;
    temperature?: number;
    signal?: AbortSignal;
  }): Promise<T>;
  chatTurn(options: {
    systemPrompt: string;
    contents: AiConversationTurn[];
    tools?: AiToolDeclaration[];
    temperature?: number;
    model?: string;
    fallbackModels?: readonly string[];
    signal?: AbortSignal;
    onTextDelta?: (delta: string) => void;
  }): Promise<AiTurnResponse>;
  embedBatch(texts: string[]): Promise<number[][] | null>;
}

export class AiError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(message: string, statusCode = 500, code = "AI_ERROR") {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.statusCode = statusCode;
  }
}

export class AiNotConfiguredError extends AiError {
  constructor(
    message = "AI features are not configured on this server. Set GEMINI_API_KEY to enable them.",
  ) {
    super(message, 503, "AI_NOT_CONFIGURED");
  }
}

export class AiProviderError extends AiError {
  constructor(message: string, statusCode = 502, code = "AI_PROVIDER_ERROR") {
    super(message, statusCode, code);
  }
}

export class AiSecurityError extends AiError {
  constructor(message: string, statusCode = 403, code = "AI_SECURITY_ERROR") {
    super(message, statusCode, code);
  }
}
