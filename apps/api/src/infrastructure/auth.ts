import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { emailOTP } from "better-auth/plugins";
import { Types, type Connection } from "mongoose";
import type { BetterAuthOptions } from "better-auth";
import { canAuthenticate } from "../domains/accounts/policy.js";
import { emailSchema, loginSchema, resetSchema } from "../domains/accounts/auth-contract.js";
import { createMailer } from "./mail.js";
import { isTrustedRequestOrigin } from "./request-origin.js";

export function createAuth(connection: Connection, sendCode = createMailer()) {
  if (!connection.db) throw new Error("MongoDB must be connected before auth starts.");
  return configureAuth(
    mongodbAdapter(connection.db, { client: connection.getClient(), transaction: true }),
    async (value, byId) => {
      const user = await connection
        .db!.collection("user")
        .findOne(byId ? { _id: new Types.ObjectId(value) } : { email: value });
      return user as unknown as AuthAccount | null;
    },
    sendCode,
  );
}

type AuthAccount = { email: string; role?: unknown; active?: unknown };
export function configureAuth(
  database: BetterAuthOptions["database"],
  findUser: (value: string, byId?: boolean) => Promise<AuthAccount | null>,
  sendCode: (email: string, otp: string) => Promise<void>,
) {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32)
    throw new Error("Set BETTER_AUTH_SECRET to at least 32 characters.");
  return betterAuth({
    secret,
    baseURL: process.env.BETTER_AUTH_URL ?? "http://localhost:4000",
    trustedOrigins: [process.env.WEB_ORIGIN ?? "http://localhost:5173"],
    database,
    emailAndPassword: { enabled: true, disableSignUp: true, revokeSessionsOnPasswordReset: true },
    user: {
      additionalFields: {
        role: { type: "string", required: true, input: false },
        active: { type: "boolean", defaultValue: false, input: false },
        advisorMembershipActive: { type: "boolean", required: false, input: false },
        roleBeforeAdvisor: { type: "string", required: false, input: false },
        advisorEligibilityVersion: { type: "number", defaultValue: 0, input: false },
        clubHeadClubId: { type: "string", required: false, input: false },
        clubHeadClubName: { type: "string", required: false, input: false },
        seedTag: { type: "string", required: false, input: false },
      },
    },
    session: { cookieCache: { enabled: false } },
    rateLimit: { enabled: true, storage: "database", window: 60, max: 20 },
    // Better Auth only reads IP from configured headers (not the raw socket). Chronos sets
    // `x-chronos-client-ip` from the connection address in app.ts so local/direct traffic
    // is not collapsed into one shared anonymous bucket. Do not list spoofable client headers.
    advanced: {
      ipAddress: {
        ipAddressHeaders: ["x-chronos-client-ip"],
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-out") {
          const origin = ctx.headers?.get("origin");
          if (!isTrustedRequestOrigin(origin)) {
            throw new APIError("FORBIDDEN", { message: "Untrusted request origin." });
          }
        }
        const schema =
          ctx.path === "/sign-in/email"
            ? loginSchema
            : ctx.path === "/email-otp/reset-password"
              ? resetSchema
              : ctx.path === "/email-otp/request-password-reset"
                ? undefined
                : null;
        if (schema !== null) {
          const parsed = (schema ?? emailSchema).safeParse(schema ? ctx.body : ctx.body?.email);
          if (!parsed.success)
            throw new APIError("BAD_REQUEST", {
              message: "Invalid request. Use your university email and valid credentials.",
            });
          if (schema) ctx.body = parsed.data;
          else ctx.body.email = parsed.data;
        }
        if (ctx.path === "/sign-in/email" || ctx.path === "/email-otp/reset-password") {
          const email =
            typeof ctx.body?.email === "string" ? ctx.body.email.trim().toLowerCase() : "";
          const found = await ctx.context.internalAdapter.findUserByEmail(email);
          if (!found || !canAuthenticate(found.user))
            throw new APIError("UNAUTHORIZED", {
              message: "Invalid credentials or inactive account.",
            });
          ctx.body.email = email;
        }
      }),
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            const user = await findUser(session.userId, true);
            if (!user || !canAuthenticate(user)) return false;
            return { data: session };
          },
        },
      },
    },
    plugins: [
      emailOTP({
        disableSignUp: true,
        storeOTP: "hashed",
        expiresIn: 300,
        allowedAttempts: 3,
        async sendVerificationOTP({ email, otp, type }) {
          const user = await findUser(email);
          if (type === "forget-password" && user && canAuthenticate(user))
            await sendCode(email, otp);
        },
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
