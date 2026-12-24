import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { Ajv } from "ajv";
import type { AiCaller } from "../../../infrastructure/ai/index.js";
import { buildToolsForCaller, type ToolRegistryDependencies } from "./registry.js";

const exposedTools = new Set([
  "get_my_profile",
  "get_my_schedule",
  "get_my_course_slots",
  "get_my_term_recommendation",
  "list_courses",
  "list_terms",
  "list_offerings",
  "get_insights_summary",
  "get_student_recommendations",
]);

const argumentValidator = new Ajv();
const argumentSchemas = new Map<string, ReturnType<typeof argumentValidator.compile>>();

export function createChronosMcpTools(
  caller: AiCaller,
  dependencies: Omit<ToolRegistryDependencies, "lookupWorkflow">,
) {
  const tools = buildToolsForCaller(caller, {
    ...dependencies,
    lookupWorkflow: () => undefined,
  })
    .filter((tool) => exposedTools.has(tool.name) && tool.mutatesData === false)
    .map((tool) => ({
      ...tool,
      inputSchema: {
        ...tool.parametersJsonSchema,
        type: "object" as const,
        additionalProperties: false,
      },
    }));

  return {
    list(): Tool[] {
      return tools.map((tool) => ({
        name: tool.name,
        title: tool.label,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      }));
    },

    async call(
      name: string,
      args: Record<string, unknown>,
      signal: AbortSignal,
    ): Promise<CallToolResult> {
      const tool = tools.find((entry) => entry.name === name);
      if (!tool) return toolError("Tool is unavailable for this Chronos account.");

      let validate = argumentSchemas.get(tool.name);
      if (!validate) {
        validate = argumentValidator.compile(tool.inputSchema);
        argumentSchemas.set(tool.name, validate);
      }
      if (!validate(args)) return toolError("Arguments do not match the tool input schema.");

      const result = await tool.execute(args, { caller, signal });
      if (!result.ok) return toolError("Chronos could not complete this request.");

      const structuredContent = { data: result.data ?? null };
      return {
        content: [{ type: "text", text: JSON.stringify(structuredContent) }],
        structuredContent,
      };
    },
  };
}

function toolError(message: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: message }] };
}
