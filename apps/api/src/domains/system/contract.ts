import type { OpenAPIRegistry } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";

export function registerSystemOpenApi(registry: OpenAPIRegistry) {
  registry.registerPath({
    method: "get",
    path: "/api/health",
    summary: "Technical health check",
    responses: {
      200: {
        description: "API process is running",
        content: {
          "application/json": {
            schema: z.object({ status: z.literal("ok") }),
          },
        },
      },
    },
  });
  registry.registerPath({
    method: "get",
    path: "/api/ready",
    summary: "Readiness check, including the database",
    responses: {
      200: {
        description: "API can serve requests",
        content: { "application/json": { schema: z.object({ status: z.literal("ready") }) } },
      },
      503: {
        description: "Database is unreachable",
        content: { "application/json": { schema: z.object({ status: z.literal("unavailable") }) } },
      },
    },
  });
}
