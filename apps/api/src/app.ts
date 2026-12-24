import helmet from "helmet";
import { trustedProxyHops } from "./infrastructure/config.js";
import { serveWebClient } from "./infrastructure/web-client.js";
import { hallRequestsRouter } from "./domains/rooms/hall-request-routes.js";
import { eventsRouter } from "./domains/events/routes.js";
import { clubsRouter } from "./domains/clubs/routes.js";
import { calendarRouter } from "./domains/calendar/routes.js";
import express from "express";
import { schedulingPreferencesRouter } from "./domains/advising/preferences-routes.js";
import type { createSchedulingPreferencesService } from "./domains/advising/preferences-service.js";
import { systemRouter } from "./domains/system/routes.js";
import { toNodeHandler } from "better-auth/node";
import type { Auth } from "./infrastructure/auth.js";
import { accountsRouter } from "./domains/accounts/routes.js";
import { notificationsRouter } from "./domains/notifications/routes.js";
import { offeringsRouter } from "./domains/offerings/routes.js";
import { schedulesRouter } from "./domains/schedules/routes.js";
import { termsRouter } from "./domains/terms/routes.js";
import { coursesRouter } from "./domains/courses/routes.js";
import { transcriptsRouter } from "./domains/transcripts/routes.js";
import { requestsRouter } from "./domains/requests/routes.js";
import { advisingRouter } from "./domains/advising/routes.js";
import { financeRouter } from "./domains/finance/routes.js";
import { graduationRouter } from "./domains/graduation/routes.js";
import { insightsRouter } from "./domains/insights/routes.js";
import { aiRouter } from "./domains/ai/routes.js";
import { roomsRouter } from "./domains/rooms/routes.js";
import { roomFacilitiesRouter } from "./domains/rooms/facilities-routes.js";
import { roomAvailabilityRouter } from "./domains/rooms/availability-routes.js";
import { roomReservationsRouter } from "./domains/rooms/reservation-routes.js";
import { roomStaffRouter } from "./domains/rooms/staff-routes.js";
import { studentRoomPolicyRouter } from "./domains/rooms/student-policy-routes.js";
import { RoomReservationConflictError } from "./domains/rooms/timetable-protection.js";
import { handleStripeCheckoutWebhook } from "./domains/finance/service.js";

export function createApp(
  auth: Auth,
  services: {
    calendar?: Parameters<typeof calendarRouter>[1];
    profiles?: Parameters<typeof accountsRouter>[1];
    notifications?: Parameters<typeof notificationsRouter>[1];
    offerings?: Parameters<typeof offeringsRouter>[1];
    schedules?: Parameters<typeof schedulesRouter>[1];
    assignStandardScheduleGroup?: Parameters<typeof schedulesRouter>[3];
    standardTemplates?: Parameters<typeof schedulesRouter>[4];
    terms?: Parameters<typeof termsRouter>[1];
    courses?: Parameters<typeof coursesRouter>[1];
    transcripts?: Parameters<typeof transcriptsRouter>[1];
    requests?: Parameters<typeof requestsRouter>[1];
    marketplace?: Parameters<typeof requestsRouter>[2];
    advising?: Parameters<typeof advisingRouter>[1];
    schedulingPreferences?: ReturnType<typeof createSchedulingPreferencesService>;
    finance?: Parameters<typeof financeRouter>[1];
    stripeWebhook?: typeof handleStripeCheckoutWebhook;
    graduation?: Parameters<typeof graduationRouter>[1];
    insights?: Parameters<typeof insightsRouter>[1];
    scheduleHelpers?: Parameters<typeof schedulesRouter>[5];
    ai?: Parameters<typeof aiRouter>[2];
    rooms?: Parameters<typeof roomsRouter>[1];
    roomFacilities?: Parameters<typeof roomFacilitiesRouter>[1];
    roomAvailability?: Parameters<typeof roomAvailabilityRouter>[1];
    roomReservations?: Parameters<typeof roomReservationsRouter>[1];
    roomStaff?: Parameters<typeof roomStaffRouter>[1];
    studentRoomPolicy?: Parameters<typeof studentRoomPolicyRouter>[1];
  } = {},
) {
  const secureOrigin = (process.env.WEB_ORIGIN ?? "").startsWith("https://");
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", trustedProxyHops());
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          // The client sets a few inline style attributes; scripts stay same-origin only.
          "style-src": ["'self'", "'unsafe-inline'"],
          "font-src": ["'self'", "data:"],
          // Plain-HTTP runs, such as a local container, must not upgrade their own assets.
          "upgrade-insecure-requests": secureOrigin ? [] : null,
        },
      },
      strictTransportSecurity: secureOrigin,
    }),
  );

  const allowed = new Set([
    "POST /sign-in/email",
    "POST /sign-out",
    "POST /email-otp/request-password-reset",
    "POST /email-otp/reset-password",
  ]);

  app.use("/api/auth", (req, res, next) => {
    if (!allowed.has(`${req.method} ${req.path}`)) {
      res.sendStatus(404);
      return;
    }

    next();
  });

  const authHandler = toNodeHandler(auth);
  // Replace any client-supplied value. Better Auth rate limits by this header only (see
  // auth.ts advanced.ipAddress); req.ip reads X-Forwarded-For only from trusted proxies.
  app.all("/api/auth/*splat", (req, res) => {
    req.headers["x-chronos-client-ip"] = req.ip ?? "";
    return authHandler(req, res);
  });
  app.post(
    "/api/finance/stripe/webhook",
    express.raw({ type: "application/json", limit: "64kb" }),
    async (req, res) => {
      if (!Buffer.isBuffer(req.body)) {
        res.status(400).json({ message: "Stripe webhook body must be JSON." });
        return;
      }
      try {
        await (services.stripeWebhook ?? handleStripeCheckoutWebhook)(
          req.body,
          req.header("stripe-signature"),
        );
        res.json({ received: true });
      } catch (error) {
        const message =
          error instanceof Error &&
          (error.message.includes("signature") ||
            error.message.includes("payload") ||
            error.message.includes("event type"))
            ? error.message
            : "Stripe event could not be applied to the approved request.";
        res.status(400).json({ message });
      }
    },
  );
  app.use("/api/courses/import", express.json({ limit: "250kb" }));
  app.use(express.json());

  app.use("/api", accountsRouter(auth, services.profiles));
  app.use("/api", clubsRouter(auth));
  app.use("/api", notificationsRouter(auth, services.notifications));
  app.use("/api", offeringsRouter(auth, services.offerings));
  app.use("/api", hallRequestsRouter(auth));
  app.use("/api", eventsRouter(auth));
  app.use("/api", roomAvailabilityRouter(auth, services.roomAvailability));
  app.use("/api", roomReservationsRouter(auth, services.roomReservations));
  app.use("/api", roomStaffRouter(auth, services.roomStaff));
  app.use("/api", studentRoomPolicyRouter(auth, services.studentRoomPolicy));
  app.use("/api", roomFacilitiesRouter(auth, services.roomFacilities));
  app.use("/api", roomsRouter(auth, services.rooms));
  app.use(
    "/api",
    schedulesRouter(
      auth,
      services.schedules,
      services.requests,
      services.assignStandardScheduleGroup,
      services.standardTemplates,
      services.scheduleHelpers,
    ),
  );
  app.use("/api", termsRouter(auth, services.terms));
  app.use("/api", coursesRouter(auth, services.courses));
  app.use("/api", transcriptsRouter(auth, services.transcripts));
  app.use("/api", requestsRouter(auth, services.requests, services.marketplace));
  app.use("/api", advisingRouter(auth, services.advising));
  app.use("/api", schedulingPreferencesRouter(auth, services.schedulingPreferences));
  app.use("/api", financeRouter(auth, services.finance));
  app.use("/api", graduationRouter(auth, services.graduation));
  app.use("/api", insightsRouter(auth, services.insights));

  app.use("/api", calendarRouter(auth, services.calendar));
  app.use(
    "/api",
    aiRouter(auth, () => app, services.ai),
  );
  app.use("/api", systemRouter);
  app.use("/api", (_req, res) => {
    res.status(404).json({ message: "Not found." });
  });
  serveWebClient(app);

  app.use(
    (error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      if (error instanceof RoomReservationConflictError) {
        const staff = ["administrator", "coordinator"].includes(res.locals.user?.role);
        res
          .status(409)
          .json({ message: error.message, ...(staff ? { conflicts: error.conflicts } : {}) });
        return;
      }
      if (
        typeof error === "object" &&
        error !== null &&
        "type" in error &&
        error.type === "entity.parse.failed"
      ) {
        res.status(400).json({ message: "Request body must be valid JSON." });
        return;
      }
      if (
        typeof error === "object" &&
        error !== null &&
        "status" in error &&
        error.status === 413
      ) {
        res.status(413).json({ message: "Request is too large." });
        return;
      }
      console.error("API request failed", error);
      res.status(500).json({ message: "The service is unavailable. Please try again." });
    },
  );

  return app;
}
