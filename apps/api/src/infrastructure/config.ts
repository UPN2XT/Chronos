import { z } from "zod";

const placeholderSecret = "replace-this-with-a-random-secret-of-at-least-32-characters";
const defaultEmailDomain = "chronos.example";

const url = (name: string) => z.url(`${name} must be a full URL.`);
const productionSchema = z.object({
  MONGODB_URI: z
    .string("Set MONGODB_URI.")
    .regex(/^mongodb(\+srv)?:\/\//, "MONGODB_URI must be a MongoDB URI."),
  BETTER_AUTH_SECRET: z
    .string("Set BETTER_AUTH_SECRET.")
    .min(32, "BETTER_AUTH_SECRET needs at least 32 characters.")
    .refine((value) => value !== placeholderSecret, "Replace the example BETTER_AUTH_SECRET."),
  BETTER_AUTH_URL: url("BETTER_AUTH_URL"),
  WEB_ORIGIN: url("WEB_ORIGIN"),
  SMTP_HOST: z.string("Set SMTP_HOST.").min(1, "Set SMTP_HOST."),
  SMTP_FROM: z.string("Set SMTP_FROM.").min(1, "Set SMTP_FROM."),
});

/**
 * Stops a production start that would otherwise fall back to localhost defaults.
 * Development keeps those defaults, so it is not checked.
 */
export function assertProductionConfig(env: NodeJS.ProcessEnv = process.env) {
  if (env.NODE_ENV !== "production") return;
  const parsed = productionSchema.safeParse(env);
  if (parsed.success) return;
  const problems = parsed.error.issues.map((issue) => `- ${issue.message}`).join("\n");
  throw new Error(`Chronos cannot start with this configuration:\n${problems}`);
}

/**
 * How many reverse proxies sit in front of the API. Rate limits use the client address,
 * and a forwarded address is only believed when it comes from that many trusted hops.
 */
export function trustedProxyHops(env: NodeJS.ProcessEnv = process.env) {
  const value = env.TRUST_PROXY_HOPS?.trim();
  if (!value) return 0;
  const hops = Number(value);
  if (!Number.isInteger(hops) || hops < 0 || hops > 10)
    throw new Error("TRUST_PROXY_HOPS must be a whole number from 0 to 10.");
  return hops;
}

/** Staff sign in with this domain and students with its `student.` subdomain. */
export function emailDomain(audience: "staff" | "student") {
  const domain = process.env.UNIVERSITY_EMAIL_DOMAIN?.trim().toLowerCase() || defaultEmailDomain;
  return audience === "student" ? `student.${domain}` : domain;
}

export function hasEmailDomain(email: string, audience: "staff" | "student") {
  const [local, domain, ...rest] = email.trim().toLowerCase().split("@");
  return (
    Boolean(local) && !/\s/.test(local!) && rest.length === 0 && domain === emailDomain(audience)
  );
}
