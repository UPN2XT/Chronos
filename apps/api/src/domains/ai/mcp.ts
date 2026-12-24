import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { RequestHandler } from "express";
import type { AiCaller } from "../../infrastructure/ai/index.js";
import { isTrustedRequestOrigin } from "../../infrastructure/request-origin.js";
import { createChronosMcpTools } from "./tools/mcp-tools.js";
import type { ToolRegistryDependencies } from "./tools/registry.js";

export function serveChronosMcp(
  getCaller: (response: Parameters<RequestHandler>[1]) => AiCaller,
  getDependencies: (
    request: Parameters<RequestHandler>[0],
  ) => Omit<ToolRegistryDependencies, "lookupWorkflow">,
): RequestHandler {
  return async (req, res) => {
    const origin = req.get("origin");
    if (origin !== undefined && !isTrustedRequestOrigin(origin)) {
      res.status(403).json({ message: "Untrusted request origin." });
      return;
    }

    res.set("Cache-Control", "no-store");
    if (req.method !== "POST") {
      res.set("Allow", "POST").sendStatus(405);
      return;
    }

    const caller = getCaller(res);
    const tools = createChronosMcpTools(caller, getDependencies(req));
    const server = new Server(
      { name: "chronos", version: "1.0.0" },
      { capabilities: { tools: {} } },
    );
    server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: tools.list() }));
    server.setRequestHandler(CallToolRequestSchema, ({ params }, { signal }) =>
      tools.call(params.name, params.arguments ?? {}, signal),
    );

    const transport = new StreamableHTTPServerTransport({
      enableJsonResponse: true,
    });
    res.once("close", () => {
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  };
}
