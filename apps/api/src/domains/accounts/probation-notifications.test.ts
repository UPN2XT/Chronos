import { beforeEach, describe, expect, it, vi } from "vitest";
import { deliverPendingProbationWarnings } from "./probation-notification-service.js";

const outbox = vi.hoisted(() => ({
  rows: [] as Record<string, any>[],
  find: vi.fn(),
  findOneAndUpdate: vi.fn(),
  updateOne: vi.fn(),
}));

vi.mock("./probation-notification-model.js", () => ({
  ProbationWarningOutbox: {
    find: outbox.find,
    findOneAndUpdate: outbox.findOneAndUpdate,
    updateOne: outbox.updateOne,
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  outbox.rows = [];

  outbox.find.mockImplementation(() => ({
    sort: () => ({
      limit: () => ({
        lean: async () =>
          outbox.rows.filter((row) => row.status === "pending" && row.nextAttemptAt <= new Date()),
      }),
    }),
  }));

  outbox.findOneAndUpdate.mockImplementation((filter, update) => ({
    lean: async () => {
      const row = outbox.rows.find(
        (item) =>
          item._id === filter._id && item.status === "pending" && item.nextAttemptAt <= new Date(),
      );

      if (!row) return null;

      row.attempts += update.$inc.attempts;
      Object.assign(row, update.$set);

      return { ...row };
    },
  }));

  outbox.updateOne.mockImplementation(async (filter, update) => {
    const row = outbox.rows.find(
      (item) => item._id === filter._id && item.attempts === filter.attempts,
    );

    if (!row) return;

    Object.assign(row, update.$set);
  });
});

describe("Probation notification delivery", () => {
  it("sends a pending warning and marks it as sent", async () => {
    outbox.rows.push({
      _id: "warning-1",
      recipientEmail: "student@student.chronos.example",
      fullName: "Test Student",
      status: "pending",
      attempts: 0,
      nextAttemptAt: new Date(0),
    });

    const sendEmail = vi.fn(async () => {});

    await deliverPendingProbationWarnings(sendEmail);

    expect(sendEmail).toHaveBeenCalledWith("student@student.chronos.example", "Test Student");

    const warning = outbox.rows[0];

    expect(warning).toBeDefined();
    expect(warning!.status).toBe("sent");
    expect(warning!.attempts).toBe(1);
    expect(warning!.sentAt).toBeInstanceOf(Date);
  });

  it("retries a failed warning later", async () => {
    outbox.rows.push({
      _id: "warning-2",
      recipientEmail: "student@student.chronos.example",
      fullName: "Test Student",
      status: "pending",
      attempts: 0,
      nextAttemptAt: new Date(0),
    });

    const sendEmail = vi.fn(async () => {
      throw new Error("SMTP unavailable");
    });

    await deliverPendingProbationWarnings(sendEmail);

    const warning = outbox.rows[0];

    expect(warning).toBeDefined();
    expect(warning!.status).toBe("pending");
    expect(warning!.attempts).toBe(1);
    expect(warning!.lastError).toBe("SMTP unavailable");
    expect(warning!.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
  });

  it("does not send a warning already marked as sent", async () => {
    outbox.rows.push({
      _id: "warning-3",
      recipientEmail: "student@student.chronos.example",
      fullName: "Test Student",
      status: "sent",
      attempts: 1,
      nextAttemptAt: new Date(0),
    });

    const sendEmail = vi.fn(async () => {});

    await deliverPendingProbationWarnings(sendEmail);

    expect(sendEmail).not.toHaveBeenCalled();
  });
});
