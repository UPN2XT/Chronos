import { hasEmailDomain } from "../../infrastructure/config.js";
import type { Auth } from "../../infrastructure/auth.js";
import {
  createAdvisorSystemChangeMailer,
  type AdvisorSystemChange,
} from "../../infrastructure/mail.js";
import { AccountIdentity, AdvisorNotificationOutbox } from "./model.js";

type AdvisorSystemChangeMailer = (
  email: string,
  fullName: string,
  change: AdvisorSystemChange,
) => Promise<void>;

export class AdvisorServiceError extends Error {
  constructor(
    message: string,
    readonly statusCode: 400 | 404 | 409,
  ) {
    super(message);
    this.name = "AdvisorServiceError";
  }
}

function normalizeAdvisorEmail(email: string) {
  const normalizedEmail = email.trim().toLowerCase();
  if (!hasEmailDomain(normalizedEmail, "staff")) {
    throw new AdvisorServiceError("Invalid advisor university email", 400);
  }
  return normalizedEmail;
}

export async function getAdvisorCandidate(email: string) {
  const normalizedEmail = normalizeAdvisorEmail(email);
  const user = await AccountIdentity.findOne({ email: normalizedEmail }).select("name").lean();
  if (!user) throw new AdvisorServiceError("No account with entered university email", 404);
  return { fullName: user.name ?? "" };
}

async function deliverPendingAdvisorNotifications(
  sendEmail: AdvisorSystemChangeMailer,
  limit = 20,
) {
  const now = new Date();
  const pending = await AdvisorNotificationOutbox.find({
    status: "pending",
    nextAttemptAt: { $lte: now },
  })
    .sort({ createdAt: 1 })
    .limit(limit)
    .lean();

  for (const notification of pending) {
    const claimed = await AdvisorNotificationOutbox.findOneAndUpdate(
      { _id: notification._id, status: "pending", nextAttemptAt: { $lte: now } },
      { $inc: { attempts: 1 }, $set: { nextAttemptAt: new Date(now.getTime() + 30_000) } },
      { returnDocument: "after" },
    ).lean();
    if (!claimed) continue;
    // Extend the lease while delivery is in progress, including slow SMTP sessions.
    const claimFilter = {
      _id: claimed._id,
      status: "pending" as const,
      attempts: claimed.attempts,
    };
    let renewalInFlight: Promise<void> | undefined;
    const renewal = setInterval(() => {
      if (renewalInFlight) return;
      renewalInFlight = AdvisorNotificationOutbox.updateOne(claimFilter, {
        $set: { nextAttemptAt: new Date(Date.now() + 30_000) },
      })
        .then(
          () => {},
          (error: unknown) => {
            console.error("Unable to renew advisor notification claim", error);
          },
        )
        .finally(() => {
          renewalInFlight = undefined;
        });
    }, 10_000);
    renewal.unref();
    let failure: unknown;
    let failed = false;
    try {
      await sendEmail(claimed.recipientEmail, claimed.fullName, claimed.change);
    } catch (error) {
      failed = true;
      failure = error;
    } finally {
      clearInterval(renewal);
      await renewalInFlight;
    }
    if (!failed) {
      await AdvisorNotificationOutbox.updateOne(claimFilter, {
        $set: { status: "sent", sentAt: new Date(), lastError: null },
      });
    } else {
      const backoffMs = Math.min(60 * 60_000, 30_000 * 2 ** Math.min(claimed.attempts, 7));
      await AdvisorNotificationOutbox.updateOne(claimFilter, {
        $set: {
          nextAttemptAt: new Date(Date.now() + backoffMs),
          lastError:
            failure instanceof Error ? failure.message.slice(0, 500) : "Email delivery failed",
        },
      });
    }
  }
}

export async function retryAdvisorNotifications(
  sendEmail: AdvisorSystemChangeMailer = createAdvisorSystemChangeMailer(),
) {
  await deliverPendingAdvisorNotifications(sendEmail);
}

/** Starts the durable advisor email retry loop after the database is connected. */
export function startAdvisorNotificationWorker() {
  const sendEmail = createAdvisorSystemChangeMailer();
  const timer = setInterval(() => {
    void retryAdvisorNotifications(sendEmail).catch((error) => {
      console.error("Unable to process advisor notification outbox", error);
    });
  }, 15_000);
  timer.unref();
  void retryAdvisorNotifications(sendEmail).catch((error) => {
    console.error("Unable to process advisor notification outbox", error);
  });
  return () => clearInterval(timer);
}

export async function addAdvisor(
  _auth: Auth,
  email: string,
  sendEmail: AdvisorSystemChangeMailer = createAdvisorSystemChangeMailer(),
) {
  const normalizedEmail = normalizeAdvisorEmail(email);
  const session = await AccountIdentity.db.startSession();
  const outcome: { user: { id: string; email: string; name: string } | undefined } = {
    user: undefined,
  };
  try {
    await session.withTransaction(async () => {
      // withTransaction may rerun this callback after a transient transaction error.
      // Never let a previous attempt's result escape if the retry takes another path.
      outcome.user = undefined;
      const existing = await AccountIdentity.findOne({ email: normalizedEmail })
        .session(session)
        .lean();
      if (!existing) throw new AdvisorServiceError("User does not exist", 404);
      const user = existing as unknown as {
        _id: { toString(): string };
        email: string;
        name: string;
        role?: string;
        active?: boolean;
        advisorMembershipActive?: boolean;
        roleBeforeAdvisor?: string | null;
      };
      if (user.role === "advisor" && user.advisorMembershipActive !== false) {
        throw new AdvisorServiceError("User is already an advisor", 409);
      }
      if (user.active !== true) {
        throw new AdvisorServiceError(
          "Account is inactive; an administrator must activate it",
          409,
        );
      }

      const filter: Record<string, unknown> = { _id: user._id, active: true, role: user.role };
      if (user.role === "advisor") filter.advisorMembershipActive = false;
      const changed = await AccountIdentity.findOneAndUpdate(
        filter,
        {
          $set: {
            role: "advisor",
            advisorMembershipActive: true,
            roleBeforeAdvisor:
              user.role === "advisor" ? (user.roleBeforeAdvisor ?? null) : user.role,
          },
          $inc: { advisorEligibilityVersion: 1 },
        },
        { returnDocument: "after", runValidators: true, session },
      ).lean();
      if (!changed)
        throw new AdvisorServiceError("Account changed while adding advisor access", 409);
      outcome.user = { id: changed._id.toString(), email: changed.email!, name: changed.name! };
      await AdvisorNotificationOutbox.create(
        [{ recipientEmail: outcome.user.email, fullName: outcome.user.name, change: "added" }],
        { session },
      );
    });
  } finally {
    await session.endSession();
  }
  if (!outcome.user) throw new Error("Advisor membership transaction did not return an account");
  await deliverPendingAdvisorNotifications(sendEmail, 20);
  return { ...outcome.user, fullName: outcome.user.name };
}

export async function removeAdvisor(
  _auth: Auth,
  email: string,
  sendEmail: AdvisorSystemChangeMailer = createAdvisorSystemChangeMailer(),
) {
  const normalizedEmail = normalizeAdvisorEmail(email);
  const session = await AccountIdentity.db.startSession();
  const outcome: { user: { id: string; email: string; name: string } | undefined } = {
    user: undefined,
  };
  try {
    await session.withTransaction(async () => {
      outcome.user = undefined;
      const existing = await AccountIdentity.findOne({ email: normalizedEmail })
        .session(session)
        .lean();
      if (!existing) throw new AdvisorServiceError("User does not exist", 404);
      const user = existing as unknown as {
        _id: { toString(): string };
        email: string;
        name: string;
        role?: string;
        advisorMembershipActive?: boolean;
        roleBeforeAdvisor?: string | null;
      };
      if (user.role !== "advisor" || user.advisorMembershipActive === false) {
        throw new AdvisorServiceError("User is not an active advisor", 409);
      }

      const changed = await AccountIdentity.findOneAndUpdate(
        {
          _id: user._id,
          role: "advisor",
          advisorMembershipActive: { $ne: false },
        },
        {
          $set: {
            role: user.roleBeforeAdvisor ?? "advisor",
            advisorMembershipActive: false,
            roleBeforeAdvisor: null,
          },
          $inc: { advisorEligibilityVersion: 1 },
        },
        { returnDocument: "after", runValidators: true, session },
      ).lean();
      if (!changed)
        throw new AdvisorServiceError("Account changed while removing advisor access", 409);
      outcome.user = { id: changed._id.toString(), email: changed.email!, name: changed.name! };
      await AdvisorNotificationOutbox.create(
        [{ recipientEmail: outcome.user.email, fullName: outcome.user.name, change: "removed" }],
        { session },
      );
    });
  } finally {
    await session.endSession();
  }
  if (!outcome.user) throw new Error("Advisor membership transaction did not return an account");
  await deliverPendingAdvisorNotifications(sendEmail, 20);
  return { ...outcome.user, fullName: outcome.user.name };
}
