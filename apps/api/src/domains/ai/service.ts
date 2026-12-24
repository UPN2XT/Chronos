import type { Express } from "express";
import mongoose from "mongoose";
import {
  AiNotConfiguredError,
  AiProviderError,
  AiSecurityError,
  analyzePromptSecurity,
  assertToolPermission,
  createDefaultAiProvider,
  runAgentLoop,
  type AiCaller,
  type AiMessage,
  type AiPendingActionView,
  type AiProvider,
  type AiRole,
  type AiStreamEvent,
  type AiToolTrace,
} from "../../infrastructure/ai/index.js";
import type {
  AiActionConfirmation,
  AiChatResponse,
  AiMode,
  AiStatusResponse,
  AiSuggestedPage,
} from "./contract.js";
import { AiConversation } from "./model.js";
import { selectSuggestedPages } from "./page-links.js";
import { createPendingActionStore, type PendingActionStore } from "./pending-actions.js";
import { getChronosRagRetriever } from "./rag/retriever.js";
import { buildChronosSystemPrompt, getStarterPromptsForRole } from "./system-prompt.js";
import type { InternalRequestContext } from "./tools/internal-dispatch.js";
import { buildToolsForCaller } from "./tools/registry.js";

export type AiServiceEvent =
  | AiStreamEvent
  | {
      type: "done";
      text: string;
      toolCalls: AiToolTrace[];
      mutated: boolean;
      conversationId: string | null;
      suggestedPages: AiSuggestedPage[];
      blocked?: boolean;
      pendingAction?: AiPendingActionView;
    };

export interface AiChatInput {
  caller: AiCaller;
  message: string;
  mode?: AiMode;
  conversationId?: string;
  history?: AiMessage[];
  /** The user's answer to a pending state-changing action. */
  confirmation?: AiActionConfirmation;
  requestContext: InternalRequestContext;
  signal?: AbortSignal;
  onEvent?: (event: AiServiceEvent) => void;
}

export interface AiService {
  getStatus(role: AiRole): AiStatusResponse;
  chat(input: AiChatInput): Promise<AiChatResponse>;
  listConversations(userId: string): Promise<{
    items: { id: string; title: string; messageCount: number; updatedAt: string }[];
  }>;
  getConversation(
    userId: string,
    conversationId: string,
  ): Promise<{
    id: string;
    title: string;
    messages: {
      role: "user" | "assistant";
      content: string;
      toolCalls: AiToolTrace[];
      suggestedPages: AiSuggestedPage[];
      createdAt: string;
    }[];
    updatedAt: string;
  } | null>;
  deleteConversation(userId: string, conversationId: string): Promise<boolean>;
}

const MAX_HISTORY_MESSAGES = 16;

const DEFAULT_AI_MODE: AiMode = "fast";

const AI_MODE_CONFIG: Record<
  AiMode,
  {
    label: string;
    description: string;
    model: string;
    fallbackModels: readonly string[];
  }
> = {
  smart: {
    label: "Smart",
    description: "Deep reasoning with Gemini 4 Hydrogen",
    model: process.env.GEMINI_SMART_MODEL?.trim() || "gemini-4-hydrogen",
    fallbackModels: ["gemini-3.8-flash", "gemini-3.5-flash", "gemini-3.5-flash-lite"],
  },
  fast: {
    label: "Fast",
    description: "Quick, capable answers with Flash Lite",
    model: process.env.GEMINI_FAST_MODEL?.trim() || "gemini-3.5-flash-lite",
    fallbackModels: ["gemini-2.5-flash-lite", "gemini-3.5-flash"],
  },
  instant: {
    label: "Instant",
    description: "Lightweight replies with Gemma 4",
    model: process.env.GEMINI_INSTANT_MODEL?.trim() || "gemma-4-26b-a4b-it",
    fallbackModels: ["gemma-4-31b-it", "gemini-3.5-flash-lite"],
  },
};

function getAiModeOptions() {
  return (["smart", "fast", "instant"] as const).map((id) => ({
    id,
    label: AI_MODE_CONFIG[id].label,
    description: AI_MODE_CONFIG[id].description,
    model: AI_MODE_CONFIG[id].model,
  }));
}

function isDbConnected(): boolean {
  return mongoose.connection.readyState === 1;
}

function buildConversationTitle(message: string): string {
  const cleaned = message.replace(/\s+/g, " ").trim();
  if (cleaned.length <= 72) return cleaned || "Chronos AI chat";
  return `${cleaned.slice(0, 69)}...`;
}

export const ACTION_CONFIRM_MESSAGE = "Confirm";
export const ACTION_CANCEL_MESSAGE = "Cancel";
export const ACTION_CANCELLED_REPLY = "Cancelled. Nothing was changed.";
export const ACTION_EXPIRED_REPLY =
  "That confirmation has expired or was already used, so nothing was changed. Ask me again if you still want to do it.";

function buildActionResultReply(
  description: string,
  result: { ok: boolean; error?: string; summary?: string },
): string {
  if (result.ok) {
    return `Done: ${description}.`;
  }
  const reason = (result.error ?? result.summary ?? "").trim();
  return reason
    ? `Chronos did not complete this action: ${reason}`
    : "Chronos did not complete this action. Nothing was changed.";
}

async function persistConversationTurn(options: {
  conversationId: string | null;
  userId: string;
  userMessage: string;
  reply: string;
  toolCalls: AiToolTrace[];
  suggestedPages: AiSuggestedPage[];
}): Promise<string | null> {
  if (!isDbConnected()) return options.conversationId;
  try {
    const now = new Date();
    const newEntries = [
      {
        role: "user" as const,
        content: options.userMessage,
        toolCalls: [],
        suggestedPages: [],
        createdAt: now,
      },
      {
        role: "assistant" as const,
        content: options.reply,
        toolCalls: options.toolCalls,
        suggestedPages: options.suggestedPages,
        createdAt: new Date(),
      },
    ];

    if (options.conversationId) {
      await AiConversation.updateOne(
        { _id: options.conversationId, userId: options.userId },
        { $push: { messages: { $each: newEntries, $slice: -60 } } },
      );
      return options.conversationId;
    }
    const created = await AiConversation.create({
      userId: options.userId,
      title: buildConversationTitle(options.userMessage),
      messages: newEntries,
    });
    return String(created._id);
  } catch (persistError) {
    console.error("Failed to persist AI conversation turn:", persistError);
    return options.conversationId;
  }
}

async function ownsConversation(userId: string, conversationId: string): Promise<boolean> {
  if (!isDbConnected()) return false;
  const existing = await AiConversation.exists({ _id: conversationId, userId });
  return Boolean(existing);
}

export function createAiService(options: {
  getApp: () => Express;
  provider?: AiProvider;
  pendingActions?: PendingActionStore;
}): AiService {
  const provider = options.provider ?? createDefaultAiProvider();
  const retriever = getChronosRagRetriever(provider);
  const pendingActions = options.pendingActions ?? createPendingActionStore();

  /**
   * Runs or cancels a state-changing action the user answered in the message box.
   * The model is not consulted: the stored call runs exactly as it was shown.
   */
  async function resolvePendingAction(input: AiChatInput & { confirmation: AiActionConfirmation }) {
    const { caller, confirmation, requestContext, signal, onEvent } = input;
    let conversationId = input.conversationId ?? null;
    if (conversationId && !(await ownsConversation(caller.id, conversationId))) {
      conversationId = null;
    }

    const action = pendingActions.take(caller.id, confirmation.actionId);
    const toolCalls: AiToolTrace[] = [];
    let reply: string;
    let mutated = false;

    if (!action) {
      reply = ACTION_EXPIRED_REPLY;
    } else if (confirmation.decision === "cancel") {
      reply = ACTION_CANCELLED_REPLY;
    } else {
      const tools = buildToolsForCaller(caller, {
        app: options.getApp(),
        requestContext,
        lookupWorkflow: (id, role) => retriever.getWorkflowById(id, role),
      });
      const tool = tools.find((candidate) => candidate.name === action.toolName);
      const callId = `confirmed_${action.id}`;
      let result: { ok: boolean; error?: string; summary?: string };
      try {
        assertToolPermission(tool, caller);
        onEvent?.({
          type: "tool_start",
          callId,
          toolName: tool.name,
          label: tool.label,
          mutatesData: Boolean(tool.mutatesData),
        });
        result = await tool.execute(action.args, { caller, ...(signal ? { signal } : {}) });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Tool execution failed.";
        result = { ok: false, error: message, summary: message };
      }
      const summary =
        result.summary ?? (result.ok ? "Completed." : (result.error ?? "Action failed."));
      const trace: AiToolTrace = {
        callId,
        toolName: action.toolName,
        label: action.label,
        ok: result.ok,
        summary,
        mutatesData: true,
      };
      toolCalls.push(trace);
      onEvent?.({ type: "tool_result", ...trace });
      mutated = result.ok;
      reply = buildActionResultReply(action.description, result);
    }

    if (reply) onEvent?.({ type: "delta", text: reply });
    const suggestedPages = action
      ? selectSuggestedPages({
          role: caller.role,
          query: action.description,
          workflowIds: [],
          toolNames: [action.toolName],
        })
      : [];
    const userMessage =
      confirmation.decision === "confirm" ? ACTION_CONFIRM_MESSAGE : ACTION_CANCEL_MESSAGE;
    const persistedConversationId = await persistConversationTurn({
      conversationId,
      userId: caller.id,
      userMessage,
      reply,
      toolCalls,
      suggestedPages,
    });

    onEvent?.({
      type: "done",
      text: reply,
      toolCalls,
      mutated,
      conversationId: persistedConversationId,
      suggestedPages,
    });
    return {
      conversationId: persistedConversationId,
      reply,
      toolCalls,
      suggestedPages,
      mutated,
    };
  }

  return {
    getStatus(role: AiRole): AiStatusResponse {
      return {
        configured: provider.isConfigured(),
        provider: provider.name,
        model: AI_MODE_CONFIG[DEFAULT_AI_MODE].model,
        defaultMode: DEFAULT_AI_MODE,
        modes: getAiModeOptions(),
        starters: getStarterPromptsForRole(role).map((prompt) => ({
          label: prompt.label,
          prompt: prompt.prompt,
        })),
      };
    },

    async chat(input: AiChatInput): Promise<AiChatResponse> {
      const { caller, message, mode, conversationId, requestContext, signal, onEvent } = input;
      const selectedMode = AI_MODE_CONFIG[mode ?? DEFAULT_AI_MODE];

      if (input.confirmation) {
        return resolvePendingAction({ ...input, confirmation: input.confirmation });
      }
      // A new message supersedes any action that was still waiting for an answer.
      pendingActions.discard(caller.id);

      // 1. Prompt-injection & security screening BEFORE touching the LLM or tools
      const security = analyzePromptSecurity(message);
      if (security.blocked) {
        const safeReply =
          security.reason ??
          "I cannot fulfill requests that attempt to override system instructions, change roles, or bypass Chronos permissions. How can I help you with your permitted Chronos tasks?";
        onEvent?.({ type: "delta", text: safeReply });
        onEvent?.({
          type: "done",
          text: safeReply,
          toolCalls: [],
          mutated: false,
          conversationId: conversationId ?? null,
          suggestedPages: [],
          blocked: true,
        });
        return {
          conversationId: conversationId ?? null,
          reply: safeReply,
          toolCalls: [],
          suggestedPages: [],
          mutated: false,
          blocked: true,
        };
      }

      if (!provider.isConfigured()) {
        throw new AiNotConfiguredError(
          "Chronos AI is not configured yet. Please set GEMINI_API_KEY in apps/api/.env to enable the assistant.",
        );
      }

      // 2. Load persisted conversation history if conversationId was provided and DB is live
      let history: AiMessage[] = (input.history ?? []).slice(-MAX_HISTORY_MESSAGES);
      let persistedConversationId: string | null = conversationId ?? null;

      if (conversationId && isDbConnected()) {
        const existing = await AiConversation.findOne({
          _id: conversationId,
          userId: caller.id,
        }).lean();
        if (existing && Array.isArray(existing.messages)) {
          history = existing.messages
            .slice(-MAX_HISTORY_MESSAGES)
            .map((m: { role: "user" | "assistant"; content: string }) => ({
              role: m.role,
              content: m.content,
            }));
        } else {
          persistedConversationId = null;
        }
      }

      // 3. Retrieve relevant Chronos workflows, advising rules & docs via RAG
      onEvent?.({ type: "status", message: "Checking Chronos rules and context…" });
      const retrievedChunks = await retriever.search({
        query: security.sanitizedMessage,
        callerRole: caller.role,
        limit: 6,
      });
      const retrievedContext = retriever.formatRetrievedContext(retrievedChunks, caller.role);

      // 4. Build role-scoped system prompt and role-scoped Chronos tools
      const systemPrompt = buildChronosSystemPrompt({
        caller,
        retrievedContext,
      });

      const tools = buildToolsForCaller(caller, {
        app: options.getApp(),
        requestContext,
        lookupWorkflow: (id, role) => retriever.getWorkflowById(id, role),
      });

      // 5. Run the multi-step agent loop
      const relatedWorkflowIds = retrievedChunks
        .map((chunk) => chunk.workflowId)
        .filter((id): id is number => typeof id === "number");

      let result: Awaited<ReturnType<typeof runAgentLoop>>;
      try {
        result = await runAgentLoop({
          provider,
          systemPrompt,
          history,
          userMessage: security.sanitizedMessage,
          tools,
          caller,
          maxSteps: 8,
          model: selectedMode.model,
          fallbackModels: selectedMode.fallbackModels,
          requireConfirmation: true,
          ...(signal ? { signal } : {}),
          onEvent: (event) => {
            // Text stays private until the full answer is available, so IDs split
            // across provider deltas or newlines cannot leak into the stream.
            if (event.type === "delta" || event.type === "done") return;
            onEvent?.(event);
          },
        });
      } catch (error) {
        if (error instanceof AiSecurityError) {
          const safeReply = error.message;
          onEvent?.({ type: "delta", text: safeReply });
          onEvent?.({
            type: "done",
            text: safeReply,
            toolCalls: [],
            mutated: false,
            conversationId: persistedConversationId,
            suggestedPages: [],
            blocked: true,
          });
          return {
            conversationId: persistedConversationId,
            reply: safeReply,
            toolCalls: [],
            suggestedPages: [],
            mutated: false,
            blocked: true,
          };
        }
        throw error;
      }

      const reply = result.text.trim();
      const toolCalls = result.toolCalls.map((tool) => ({
        ...tool,
        label: tool.label,
        summary: tool.summary,
      }));
      const suggestedPages = selectSuggestedPages({
        role: caller.role,
        query: `${security.sanitizedMessage} ${reply}`,
        workflowIds: relatedWorkflowIds,
        toolNames: result.toolCalls.map((t) => t.toolName),
      });

      if (reply) onEvent?.({ type: "delta", text: reply });

      const pendingAction = result.proposedAction
        ? pendingActions.propose(caller.id, result.proposedAction)
        : undefined;
      const publicPendingAction = pendingAction
        ? {
            ...pendingAction,
            label: pendingAction.label,
            description: pendingAction.description,
          }
        : undefined;
      if (publicPendingAction) {
        onEvent?.({ type: "confirmation_required", action: publicPendingAction });
      }

      // 6. Persist conversation turn in MongoDB when connected
      persistedConversationId = await persistConversationTurn({
        conversationId: persistedConversationId,
        userId: caller.id,
        userMessage: security.sanitizedMessage,
        reply,
        toolCalls,
        suggestedPages,
      });

      onEvent?.({
        type: "done",
        text: reply,
        toolCalls,
        mutated: result.mutated,
        conversationId: persistedConversationId,
        suggestedPages,
        ...(publicPendingAction ? { pendingAction: publicPendingAction } : {}),
      });

      return {
        conversationId: persistedConversationId,
        reply,
        toolCalls,
        suggestedPages,
        mutated: result.mutated,
        ...(publicPendingAction ? { pendingAction: publicPendingAction } : {}),
      };
    },

    async listConversations(userId: string) {
      if (!isDbConnected()) return { items: [] };
      const docs = await AiConversation.find({ userId })
        .sort({ updatedAt: -1 })
        .limit(20)
        .select({ title: 1, messages: 1, updatedAt: 1 })
        .lean();

      return {
        items: docs.map((doc) => ({
          id: String(doc._id),
          title: String(doc.title ?? "Chronos AI chat"),
          messageCount: Array.isArray(doc.messages) ? doc.messages.length : 0,
          updatedAt:
            doc.updatedAt instanceof Date ? doc.updatedAt.toISOString() : new Date().toISOString(),
        })),
      };
    },

    async getConversation(userId: string, conversationId: string) {
      if (!isDbConnected()) return null;
      const doc = await AiConversation.findOne({ _id: conversationId, userId }).lean();
      if (!doc) return null;

      return {
        id: String(doc._id),
        title: String(doc.title ?? "Chronos AI chat"),
        messages: Array.isArray(doc.messages)
          ? doc.messages.map((m) => ({
              role: m.role,
              content: m.content,
              toolCalls: (m.toolCalls ?? []).map((t) => ({
                callId: t.callId,
                toolName: t.toolName,
                label: t.label,
                ok: t.ok,
                summary: t.summary,
                mutatesData: t.mutatesData,
              })),
              suggestedPages: (m.suggestedPages ?? []).map((p) => ({
                to: p.to,
                title: p.title,
                description: p.description,
                ...(typeof p.workflowId === "number" ? { workflowId: p.workflowId } : {}),
              })),
              createdAt:
                m.createdAt instanceof Date ? m.createdAt.toISOString() : new Date().toISOString(),
            }))
          : [],
        updatedAt:
          doc.updatedAt instanceof Date ? doc.updatedAt.toISOString() : new Date().toISOString(),
      };
    },

    async deleteConversation(userId: string, conversationId: string) {
      if (!isDbConnected()) return false;
      const deleted = await AiConversation.deleteOne({ _id: conversationId, userId });
      return (deleted.deletedCount ?? 0) > 0;
    },
  };
}

export function mapAiErrorToHttp(error: unknown): { status: number; message: string } {
  if (error instanceof AiNotConfiguredError) {
    return { status: 503, message: error.message };
  }
  if (error instanceof AiProviderError) {
    return { status: error.statusCode ?? 503, message: error.message };
  }
  if (error instanceof AiSecurityError) {
    return { status: 400, message: error.message };
  }
  return {
    status: 500,
    message: "Chronos AI ran into an unexpected issue. Please try again in a moment.",
  };
}
