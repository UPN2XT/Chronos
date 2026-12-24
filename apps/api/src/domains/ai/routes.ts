import { Router, type Express, type Request, type Response } from "express";
import type { Auth } from "../../infrastructure/auth.js";
import { requireAuth } from "../../infrastructure/auth-middleware.js";
import { isTrustedRequestOrigin } from "../../infrastructure/request-origin.js";
import type { AiCaller, AiProvider, AiRole } from "../../infrastructure/ai/index.js";
import { aiChatRequestSchema, aiConversationIdParamsSchema } from "./contract.js";
import { serveChronosMcp } from "./mcp.js";
import { createAiService, mapAiErrorToHttp, type AiService } from "./service.js";

function extractCaller(res: Response): AiCaller {
  const user = res.locals.user as {
    id: string;
    role: AiRole;
    email: string;
    name?: string;
  };
  return {
    id: user.id,
    role: user.role,
    email: user.email,
    name: user.name?.trim() || user.email.split("@")[0] || "Chronos User",
  };
}

function buildRequestContext(req: Request) {
  const cookieHeader = typeof req.headers.cookie === "string" ? req.headers.cookie : undefined;
  const origin = req.get("origin");
  return {
    ...(cookieHeader ? { cookieHeader } : {}),
    ...(origin ? { origin } : {}),
  };
}

export function aiRouter(
  auth: Auth,
  getApp: () => Express,
  options: { service?: AiService; provider?: AiProvider } = {},
) {
  const service =
    options.service ??
    createAiService({
      getApp,
      ...(options.provider ? { provider: options.provider } : {}),
    });

  const router = Router();
  router.use("/ai", requireAuth(auth));

  router.all(
    "/ai/mcp",
    serveChronosMcp(extractCaller, (req) => ({
      app: getApp(),
      requestContext: buildRequestContext(req),
    })),
  );

  router.get("/ai/status", (_req, res) => {
    const caller = extractCaller(res);
    res.json(service.getStatus(caller.role));
  });

  router.get("/ai/conversations", async (_req, res, next) => {
    try {
      const caller = extractCaller(res);
      const list = await service.listConversations(caller.id);
      res.json(list);
    } catch (error) {
      next(error);
    }
  });

  router.get("/ai/conversations/:conversationId", async (req, res, next) => {
    const parsed = aiConversationIdParamsSchema.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({ message: "Invalid conversation ID." });
      return;
    }
    try {
      const caller = extractCaller(res);
      const conversation = await service.getConversation(caller.id, parsed.data.conversationId);
      if (!conversation) {
        res.status(404).json({ message: "Conversation not found." });
        return;
      }
      res.json(conversation);
    } catch (error) {
      next(error);
    }
  });

  router.delete("/ai/conversations/:conversationId", async (req, res, next) => {
    if (!isTrustedRequestOrigin(req.get("origin"))) {
      res.status(403).json({ message: "Untrusted request origin." });
      return;
    }
    const parsed = aiConversationIdParamsSchema.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({ message: "Invalid conversation ID." });
      return;
    }
    try {
      const caller = extractCaller(res);
      const deleted = await service.deleteConversation(caller.id, parsed.data.conversationId);
      if (!deleted) {
        res.status(404).json({ message: "Conversation not found." });
        return;
      }
      res.sendStatus(204);
    } catch (error) {
      next(error);
    }
  });

  router.post("/ai/chat", async (req, res) => {
    if (!isTrustedRequestOrigin(req.get("origin"))) {
      res.status(403).json({ message: "Untrusted request origin." });
      return;
    }
    const parsed = aiChatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        message: parsed.error.issues[0]?.message ?? "Invalid chat request.",
      });
      return;
    }

    const caller = extractCaller(res);
    const controller = new AbortController();
    req.on("close", () => {
      if (!res.writableEnded) controller.abort();
    });

    try {
      const result = await service.chat({
        caller,
        message: parsed.data.message,
        ...(parsed.data.mode ? { mode: parsed.data.mode } : {}),
        ...(parsed.data.conversationId ? { conversationId: parsed.data.conversationId } : {}),
        ...(parsed.data.history ? { history: parsed.data.history } : {}),
        ...(parsed.data.confirmation ? { confirmation: parsed.data.confirmation } : {}),
        requestContext: buildRequestContext(req),
        signal: controller.signal,
      });
      res.json(result);
    } catch (error) {
      const mapped = mapAiErrorToHttp(error);
      res.status(mapped.status).json({ message: mapped.message });
    }
  });

  router.post("/ai/chat/stream", async (req, res) => {
    if (!isTrustedRequestOrigin(req.get("origin"))) {
      res.status(403).json({ message: "Untrusted request origin." });
      return;
    }
    const parsed = aiChatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        message: parsed.error.issues[0]?.message ?? "Invalid chat request.",
      });
      return;
    }

    const caller = extractCaller(res);
    const controller = new AbortController();
    req.on("close", () => {
      if (!res.writableEnded) controller.abort();
    });

    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    const sendEvent = (payload: unknown) => {
      if (res.writableEnded) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      await service.chat({
        caller,
        message: parsed.data.message,
        ...(parsed.data.mode ? { mode: parsed.data.mode } : {}),
        ...(parsed.data.conversationId ? { conversationId: parsed.data.conversationId } : {}),
        ...(parsed.data.history ? { history: parsed.data.history } : {}),
        ...(parsed.data.confirmation ? { confirmation: parsed.data.confirmation } : {}),
        requestContext: buildRequestContext(req),
        signal: controller.signal,
        onEvent: (event) => {
          sendEvent(event);
        },
      });
    } catch (error) {
      if (!controller.signal.aborted) {
        const mapped = mapAiErrorToHttp(error);
        sendEvent({
          type: "error",
          message: mapped.message,
          code: String(mapped.status),
        });
      }
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  return router;
}
