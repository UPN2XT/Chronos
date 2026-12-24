import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Auth } from "../../infrastructure/auth.js";
import { addAdvisor, removeAdvisor, retryAdvisorNotifications } from "./advisor-service.js";

const outbox = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  create: vi.fn(),
  find: vi.fn(),
  findOneAndUpdate: vi.fn(),
  updateOne: vi.fn(),
  user: null as null | Record<string, unknown>,
  identityFindOne: vi.fn(),
  identityUpdate: vi.fn(),
  session: {
    withTransaction: vi.fn(async (callback: () => Promise<void>) => callback()),
    endSession: vi.fn(async () => {}),
  },
}));

vi.mock("./model.js", () => ({
  AccountIdentity: {
    findOne: outbox.identityFindOne,
    findOneAndUpdate: outbox.identityUpdate,
    db: { startSession: vi.fn(async () => outbox.session) },
  },
  AdvisorNotificationOutbox: {
    create: outbox.create,
    find: outbox.find,
    findOneAndUpdate: outbox.findOneAndUpdate,
    updateOne: outbox.updateOne,
  },
}));

function createAuth(role: string, extras: Record<string, unknown> = {}) {
  const user = {
    id: "advisor-1",
    _id: { toString: () => "advisor-1" },
    name: "Salma Adel",
    email: "salma@chronos.example",
    role,
    active: true,
    ...extras,
  };
  outbox.user = user;
  const updateUser = vi.fn();
  const auth = {
    $context: Promise.resolve({
      internalAdapter: {
        findUserByEmail: vi.fn(async () => ({ user })),
        updateUser,
      },
    }),
  } as unknown as Auth;
  return { auth, updateUser };
}

beforeEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  outbox.rows = [];
  outbox.user = null;
  outbox.identityFindOne.mockImplementation((filter: { email: string }) => {
    const query = {
      session: vi.fn(),
      lean: vi.fn(async () => (outbox.user?.email === filter.email ? outbox.user : null)),
    };
    query.session.mockReturnValue(query);
    return query;
  });
  outbox.identityUpdate.mockImplementation(
    (
      filter: Record<string, unknown>,
      update: { $set?: Record<string, unknown> },
      options: { session?: unknown },
    ) => {
      const query = {
        lean: vi.fn(async () => {
          const user = outbox.user;
          if (!user || user._id !== filter._id || user.role !== filter.role) return null;
          if (filter.active === true && user.active !== true) return null;
          if (filter.advisorMembershipActive === false && user.advisorMembershipActive !== false)
            return null;
          if (
            typeof filter.advisorMembershipActive === "object" &&
            user.advisorMembershipActive === false
          )
            return null;
          Object.assign(user, update.$set);
          user.advisorEligibilityVersion = Number(user.advisorEligibilityVersion ?? 0) + 1;
          return { ...user };
        }),
      };
      void options;
      return query;
    },
  );
  outbox.create.mockImplementation(
    async (data: Record<string, unknown> | Record<string, unknown>[]) => {
      const entries = Array.isArray(data) ? data : [data];
      for (const entry of entries) {
        outbox.rows.push({
          _id: `outbox-${outbox.rows.length + 1}`,
          status: "pending",
          attempts: 0,
          nextAttemptAt: new Date(),
          ...entry,
        });
      }
    },
  );
  outbox.find.mockImplementation((filter: { nextAttemptAt: { $lte: Date } }) => {
    const query = {
      sort: vi.fn(),
      limit: vi.fn(),
      lean: vi.fn(async () =>
        outbox.rows.filter(
          (row) =>
            row.status === "pending" &&
            (row.nextAttemptAt as Date).getTime() <= filter.nextAttemptAt.$lte.getTime(),
        ),
      ),
    };
    query.sort.mockReturnValue(query);
    query.limit.mockReturnValue(query);
    return query;
  });
  outbox.findOneAndUpdate.mockImplementation(
    (filter: { _id: string; nextAttemptAt: { $lte: Date } }) => {
      const query = {
        lean: vi.fn(async () => {
          const row = outbox.rows.find(
            (candidate) =>
              candidate._id === filter._id &&
              candidate.status === "pending" &&
              (candidate.nextAttemptAt as Date).getTime() <= filter.nextAttemptAt.$lte.getTime(),
          );
          if (!row) return null;
          row.attempts = Number(row.attempts ?? 0) + 1;
          row.nextAttemptAt = new Date(Date.now() + 30_000);
          return { ...row };
        }),
      };
      return query;
    },
  );
  outbox.updateOne.mockImplementation(
    async (
      filter: { _id?: string; status?: string; attempts?: number },
      update: { $set?: Record<string, unknown> },
    ) => {
      const row = outbox.rows.find((candidate) => candidate._id === filter._id);
      if (row && row.status === filter.status && row.attempts === filter.attempts && update.$set)
        Object.assign(row, update.$set);
    },
  );
});

afterEach(() => vi.useRealTimers());

describe("advisor system change notifications", () => {
  it("renews a slow delivery claim so another worker cannot send it", async () => {
    vi.useFakeTimers();
    await outbox.create({
      recipientEmail: "advisor@chronos.example",
      fullName: "Advisor",
      change: "added",
    });
    let finish!: () => void;
    const send = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const first = retryAdvisorNotifications(send);
    await vi.advanceTimersByTimeAsync(35_000);
    await retryAdvisorNotifications(send);
    expect(send).toHaveBeenCalledTimes(1);
    finish();
    await first;
    expect(outbox.rows[0]).toMatchObject({ status: "sent", attempts: 1 });
  });

  it("waits for an in-flight renewal before setting failure backoff", async () => {
    vi.useFakeTimers();
    await outbox.create({
      recipientEmail: "advisor@chronos.example",
      fullName: "Advisor",
      change: "added",
    });
    const update = outbox.updateOne.getMockImplementation()!;
    let finishRenewal!: () => void;
    outbox.updateOne.mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => {
        finishRenewal = resolve;
      });
      return update(...args);
    });
    let fail!: (error: Error) => void;
    const delivery = retryAdvisorNotifications(
      () =>
        new Promise<void>((_, reject) => {
          fail = reject;
        }),
    );
    await vi.advanceTimersByTimeAsync(10_000);
    fail(new Error("SMTP failed"));
    await vi.advanceTimersByTimeAsync(0);
    finishRenewal();
    await delivery;
    expect(outbox.rows[0]?.nextAttemptAt).toEqual(new Date(Date.now() + 60_000));
  });

  it("queues and delivers the add email after advisor membership is enabled", async () => {
    const { auth, updateUser } = createAuth("coordinator");
    const sendEmail = vi.fn(async () => {});

    await addAdvisor(auth, "salma@chronos.example", sendEmail);

    expect(updateUser).not.toHaveBeenCalled();
    expect(outbox.identityUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ active: true, role: "coordinator" }),
      expect.objectContaining({
        $set: { role: "advisor", advisorMembershipActive: true, roleBeforeAdvisor: "coordinator" },
        $inc: { advisorEligibilityVersion: 1 },
      }),
      expect.objectContaining({ session: outbox.session }),
    );
    expect(outbox.rows[0]).toMatchObject({
      recipientEmail: "salma@chronos.example",
      fullName: "Salma Adel",
      change: "added",
      status: "sent",
      attempts: 1,
    });
    expect(sendEmail).toHaveBeenCalledWith("salma@chronos.example", "Salma Adel", "added");
  });

  it("removes advisor membership while preserving account activity and prior role", async () => {
    const { auth, updateUser } = createAuth("advisor", { roleBeforeAdvisor: "coordinator" });
    const sendEmail = vi.fn(async () => {});

    await removeAdvisor(auth, "salma@chronos.example", sendEmail);

    expect(updateUser).not.toHaveBeenCalled();
    expect(outbox.identityUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ role: "advisor", advisorMembershipActive: { $ne: false } }),
      expect.objectContaining({
        $set: { role: "coordinator", advisorMembershipActive: false, roleBeforeAdvisor: null },
        $inc: { advisorEligibilityVersion: 1 },
      }),
      expect.objectContaining({ session: outbox.session }),
    );
    expect(outbox.rows[0]).toMatchObject({ change: "removed", status: "sent" });
    expect(sendEmail).toHaveBeenCalledWith("salma@chronos.example", "Salma Adel", "removed");
  });

  it("allows a coordinator to add an advisor again after removal without reactivating an admin-disabled account", async () => {
    const { auth, updateUser } = createAuth("coordinator");
    const sendEmail = vi.fn(async () => {});

    await addAdvisor(auth, "salma@chronos.example", sendEmail);
    await removeAdvisor(auth, "salma@chronos.example", sendEmail);
    await addAdvisor(auth, "salma@chronos.example", sendEmail);

    expect(updateUser).not.toHaveBeenCalled();
    expect(outbox.user).toMatchObject({ role: "advisor", advisorMembershipActive: true });
    expect(sendEmail).toHaveBeenCalledTimes(3);
  });

  it("does not let coordinator add override administrator deactivation", async () => {
    const { auth, updateUser } = createAuth("administrator", { active: false });

    await expect(
      addAdvisor(
        auth,
        "salma@chronos.example",
        vi.fn(async () => {}),
      ),
    ).rejects.toThrow("Account is inactive; an administrator must activate it");
    expect(updateUser).not.toHaveBeenCalled();
    expect(outbox.create).not.toHaveBeenCalled();
  });

  it("retains a failed email in the outbox with a later retry time", async () => {
    const { auth } = createAuth("coordinator");
    const sendEmail = vi
      .fn()
      .mockRejectedValueOnce(new Error("SMTP unavailable"))
      .mockResolvedValue(undefined);
    vi.useFakeTimers();

    await expect(addAdvisor(auth, "salma@chronos.example", sendEmail)).resolves.toMatchObject({
      email: "salma@chronos.example",
    });

    expect(outbox.rows[0]).toMatchObject({
      change: "added",
      status: "pending",
      attempts: 1,
      lastError: "SMTP unavailable",
    });
    expect(outbox.rows[0]?.nextAttemptAt).toBeInstanceOf(Date);
    const retryAt = outbox.rows[0]?.nextAttemptAt as Date;
    vi.setSystemTime(new Date(retryAt.getTime() + 1_000));
    await retryAdvisorNotifications(sendEmail);
    expect(outbox.rows[0]).toMatchObject({ status: "sent", attempts: 2, lastError: null });
    expect(sendEmail).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});
