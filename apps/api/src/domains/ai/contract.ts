import type { OpenAPIRegistry } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";

export const aiToolTraceSchema = z.object({
  callId: z.string(),
  toolName: z.string(),
  label: z.string(),
  ok: z.boolean(),
  summary: z.string(),
  mutatesData: z.boolean(),
});

export const aiSuggestedPageSchema = z.object({
  to: z.string(),
  title: z.string(),
  description: z.string(),
  workflowId: z.number().int().positive().optional(),
});

export const aiConversationMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  toolCalls: z.array(aiToolTraceSchema).default([]),
  suggestedPages: z.array(aiSuggestedPageSchema).default([]),
  createdAt: z.iso.datetime(),
});

export const aiModeSchema = z.enum(["smart", "fast", "instant"]);
export type AiMode = z.infer<typeof aiModeSchema>;

export const aiModeOptionSchema = z.object({
  id: aiModeSchema,
  label: z.string(),
  description: z.string(),
  model: z.string(),
});

export const aiActionDecisionSchema = z.enum(["confirm", "cancel"]);

export const aiActionConfirmationSchema = z.object({
  actionId: z.uuid("Invalid action ID."),
  decision: aiActionDecisionSchema,
});

export const aiPendingActionSchema = z.object({
  id: z.uuid(),
  label: z.string(),
  description: z.string(),
  expiresAt: z.iso.datetime(),
});

export const aiChatRequestSchema = z.object({
  message: z.string().trim().min(1, "Message is required.").max(4000, "Message is too long."),
  mode: aiModeSchema.optional(),
  conversationId: z
    .string()
    .trim()
    .regex(/^[a-f\d]{24}$/i, "Invalid conversation ID.")
    .optional(),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(8000),
      }),
    )
    .max(20)
    .optional(),
  /** Answers a pending state-changing action instead of asking the model a new question. */
  confirmation: aiActionConfirmationSchema.optional(),
});

export const aiChatResponseSchema = z.object({
  conversationId: z.string().nullable(),
  reply: z.string(),
  toolCalls: z.array(aiToolTraceSchema),
  suggestedPages: z.array(aiSuggestedPageSchema),
  mutated: z.boolean(),
  blocked: z.boolean().optional(),
  /** Present when a state-changing action is waiting for the user's confirmation. */
  pendingAction: aiPendingActionSchema.optional(),
});

export const aiStarterPromptSchema = z.object({
  label: z.string(),
  prompt: z.string(),
});

export const aiStatusResponseSchema = z.object({
  configured: z.boolean(),
  provider: z.string(),
  model: z.string(),
  defaultMode: aiModeSchema,
  modes: z.array(aiModeOptionSchema),
  starters: z.array(aiStarterPromptSchema),
});

export const aiConversationSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  messageCount: z.number().int().nonnegative(),
  updatedAt: z.iso.datetime(),
});

export const aiConversationDetailSchema = z.object({
  id: z.string(),
  title: z.string(),
  messages: z.array(aiConversationMessageSchema),
  updatedAt: z.iso.datetime(),
});

export const aiConversationIdParamsSchema = z.object({
  conversationId: z
    .string()
    .trim()
    .regex(/^[a-f\d]{24}$/i, "Invalid conversation ID."),
});

export type AiChatRequest = z.infer<typeof aiChatRequestSchema>;
export type AiChatResponse = z.infer<typeof aiChatResponseSchema>;
export type AiStatusResponse = z.infer<typeof aiStatusResponseSchema>;
export type AiSuggestedPage = z.infer<typeof aiSuggestedPageSchema>;
export type AiActionConfirmation = z.infer<typeof aiActionConfirmationSchema>;
export type AiPendingAction = z.infer<typeof aiPendingActionSchema>;

export function registerAiOpenApi(registry: OpenAPIRegistry) {
  const json = (schema: z.ZodType) => ({ "application/json": { schema } });
  const errors = {
    400: { description: "Invalid request", content: json(z.object({ message: z.string() })) },
    401: { description: "Unauthenticated or inactive account" },
    403: { description: "Untrusted request origin or forbidden" },
    503: { description: "AI provider is not configured or temporarily unavailable" },
  };

  registry.registerPath({
    method: "post",
    path: "/api/ai/mcp",
    summary: "Discover and call read-only Chronos AI tools via MCP Streamable HTTP",
    request: {
      body: {
        required: true,
        content: json(z.object({ jsonrpc: z.literal("2.0"), method: z.string() }).passthrough()),
      },
    },
    responses: {
      200: { description: "MCP JSON-RPC response" },
      202: { description: "MCP notification accepted" },
      400: errors[400],
      401: errors[401],
      403: errors[403],
      406: { description: "MCP response media types were not accepted by the client" },
      415: { description: "Unsupported request media type" },
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/ai/status",
    summary: "Check Chronos AI configuration status and role-tailored starter prompts",
    responses: {
      200: { description: "Chronos AI status", content: json(aiStatusResponseSchema) },
      401: errors[401],
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/ai/chat",
    summary: "Send a message to the Chronos AI agentic assistant",
    request: { body: { content: json(aiChatRequestSchema) } },
    responses: {
      200: { description: "Agentic assistant reply", content: json(aiChatResponseSchema) },
      ...errors,
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/ai/chat/stream",
    summary: "Stream a Chronos AI agentic conversation over Server-Sent Events",
    request: { body: { content: json(aiChatRequestSchema) } },
    responses: {
      200: {
        description:
          "SSE stream of status, tool_start, tool_result, confirmation_required, delta, done, and error events",
        content: { "text/event-stream": { schema: z.string() } },
      },
      ...errors,
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/ai/conversations",
    summary: "List the signed-in user's recent Chronos AI conversations",
    responses: {
      200: {
        description: "Recent conversations",
        content: json(z.object({ items: z.array(aiConversationSummarySchema) })),
      },
      401: errors[401],
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/ai/conversations/{conversationId}",
    summary: "Load one of the signed-in user's Chronos AI conversations",
    request: { params: aiConversationIdParamsSchema },
    responses: {
      200: { description: "Conversation detail", content: json(aiConversationDetailSchema) },
      400: errors[400],
      401: errors[401],
      404: { description: "Conversation not found" },
    },
  });

  registry.registerPath({
    method: "delete",
    path: "/api/ai/conversations/{conversationId}",
    summary: "Delete one of the signed-in user's Chronos AI conversations",
    request: { params: aiConversationIdParamsSchema },
    responses: {
      204: { description: "Conversation deleted" },
      400: errors[400],
      401: errors[401],
      403: errors[403],
      404: { description: "Conversation not found" },
    },
  });
}
