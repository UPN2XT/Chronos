import type { OpenAPIRegistry } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import { hasEmailDomain } from "../../infrastructure/config.js";
import { json, accountErrorResponses as errors } from "./contract-responses.js";

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email())
  .refine(
    (value) => hasEmailDomain(value, "staff") || hasEmailDomain(value, "student"),
    "Use your university email.",
  );
export const loginSchema = z.object({ email: emailSchema, password: z.string().min(1).max(128) });
export const resetSchema = z.object({
  email: emailSchema,
  otp: z.string().regex(/^\d{6}$/),
  password: z.string().min(8).max(128),
});

export function registerAuthOpenApi(registry: OpenAPIRegistry) {
  for (const [path, schema, response] of [
    [
      "/api/auth/sign-in/email",
      loginSchema,
      z.object({
        redirect: z.boolean(),
        token: z.string(),
        user: z.object({ id: z.string(), name: z.string(), email: z.string() }).passthrough(),
      }),
    ],
    [
      "/api/auth/email-otp/request-password-reset",
      z.object({ email: emailSchema }),
      z.object({ success: z.boolean() }),
    ],
    ["/api/auth/email-otp/reset-password", resetSchema, z.object({ success: z.boolean() })],
    ["/api/auth/sign-out", z.object({}), z.object({ success: z.boolean() })],
  ] as const) {
    registry.registerPath({
      method: "post",
      path,
      request: { body: { content: json(schema) } },
      responses: { 200: { description: "Successful request", content: json(response) }, ...errors },
    });
  }
}
