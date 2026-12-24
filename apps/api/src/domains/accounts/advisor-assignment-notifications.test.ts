import { Types } from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { assignAdvisorToAdvisingStudent } from "./advisor-assignment-service.js";
import {
  advisorAssignmentEventId,
  buildAdvisorAssignmentNotification,
} from "./advisor-notifications.js";
import { notificationEventSchema } from "../notifications/contract.js";

const models = vi.hoisted(() => ({
  findIdentity: vi.fn(),
  lockAdvisor: vi.fn(),
  findProfile: vi.fn(),
  updateProfile: vi.fn(),
  publish: vi.fn(),
  session: {
    withTransaction: vi.fn(async (callback: () => Promise<void>) => callback()),
    endSession: vi.fn(async () => {}),
  },
}));

vi.mock("./model.js", () => ({
  AccountIdentity: {
    findOne: models.findIdentity,
    findOneAndUpdate: models.lockAdvisor,
    db: { startSession: vi.fn(async () => models.session) },
  },
  StudentProfile: { findOne: models.findProfile, findOneAndUpdate: models.updateProfile },
}));
vi.mock("../notifications/service.js", () => ({ notifications: { publish: models.publish } }));

const STUDENT_ID = "64a000000000000000000001";
const CURRENT_ADVISOR_ID = "64a000000000000000000002";
const NEXT_ADVISOR_ID = "64a000000000000000000003";

function query<T>(value: T) {
  const result = { select: vi.fn(), session: vi.fn(), lean: vi.fn().mockResolvedValue(value) };
  result.select.mockReturnValue(result);
  result.session.mockReturnValue(result);
  return result;
}

function arrange({
  currentAdvisorId = null as string | null,
  history = [] as { advisorId: string; changedAt: Date }[],
  updateWins = true,
} = {}) {
  const student = { _id: new Types.ObjectId(STUDENT_ID), name: "Mohamed Salah" };
  const advisor = {
    _id: new Types.ObjectId(NEXT_ADVISOR_ID),
    name: "Dr. New Advisor",
    email: "new.advisor@chronos.example",
  };
  models.findIdentity.mockReturnValue(query(student));
  models.lockAdvisor.mockReturnValue(query(advisor));
  models.findProfile.mockReturnValue(
    query({ assignedAdvisorId: currentAdvisorId, advisorHistory: history }),
  );
  const updatedHistory = currentAdvisorId
    ? [...history, { advisorId: currentAdvisorId, changedAt: new Date() }]
    : history;
  models.updateProfile.mockReturnValue(
    query(
      updateWins
        ? {
            userId: STUDENT_ID,
            studentId: "64-10002",
            assignedAdvisorId: NEXT_ADVISOR_ID,
            advisorHistory: updatedHistory,
          }
        : null,
    ),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  models.publish.mockResolvedValue(undefined);
});

describe("Advisor assignment notifications", () => {
  it("notifies the newly assigned advisor once, inside the assignment transaction", async () => {
    arrange();

    await assignAdvisorToAdvisingStudent(STUDENT_ID, NEXT_ADVISOR_ID);

    expect(models.publish).toHaveBeenCalledTimes(1);
    const [event, options] = models.publish.mock.calls[0]!;
    expect(options).toEqual({ session: models.session });
    expect(event).toMatchObject({
      eventId: `accounts:advisor-assignment:${STUDENT_ID}:${NEXT_ADVISOR_ID}:0`,
      recipientUserId: NEXT_ADVISOR_ID,
      type: "advising.student-assigned",
      title: "New advising student assigned",
      actionUrl: "/advising",
      source: { area: "accounts", entityId: STUDENT_ID },
    });
    expect(event.body).toContain("Mohamed Salah (64-10002)");
    expect(() => notificationEventSchema.parse(event)).not.toThrow();
    // Published after the conditional profile update succeeded.
    expect(models.updateProfile.mock.invocationCallOrder[0]).toBeLessThan(
      models.publish.mock.invocationCallOrder[0]!,
    );
  });

  it("notifies only the new advisor on reassignment, with a history-specific event", async () => {
    arrange({ currentAdvisorId: CURRENT_ADVISOR_ID });

    await assignAdvisorToAdvisingStudent(STUDENT_ID, NEXT_ADVISOR_ID);

    expect(models.publish).toHaveBeenCalledTimes(1);
    const [event] = models.publish.mock.calls[0]!;
    expect(event.recipientUserId).toBe(NEXT_ADVISOR_ID);
    expect(event.eventId).toBe(`accounts:advisor-assignment:${STUDENT_ID}:${NEXT_ADVISOR_ID}:1`);
    expect(models.publish.mock.calls.some(([e]) => e.recipientUserId === CURRENT_ADVISOR_ID)).toBe(
      false,
    );
  });

  it("does not notify when the student is reassigned to the same advisor", async () => {
    arrange({ currentAdvisorId: NEXT_ADVISOR_ID });

    await assignAdvisorToAdvisingStudent(STUDENT_ID, NEXT_ADVISOR_ID);

    expect(models.updateProfile).not.toHaveBeenCalled();
    expect(models.publish).not.toHaveBeenCalled();
  });

  it("does not notify when a concurrent assignment wins (409)", async () => {
    arrange({ currentAdvisorId: CURRENT_ADVISOR_ID, updateWins: false });

    await expect(assignAdvisorToAdvisingStudent(STUDENT_ID, NEXT_ADVISOR_ID)).rejects.toMatchObject(
      { statusCode: 409 },
    );
    expect(models.publish).not.toHaveBeenCalled();
  });

  it("does not notify when the advisor or student is unavailable (404)", async () => {
    arrange();
    models.lockAdvisor.mockReturnValue(query(null));
    await expect(assignAdvisorToAdvisingStudent(STUDENT_ID, NEXT_ADVISOR_ID)).rejects.toMatchObject(
      { statusCode: 404 },
    );

    arrange();
    models.findIdentity.mockReturnValue(query(null));
    await expect(assignAdvisorToAdvisingStudent(STUDENT_ID, NEXT_ADVISOR_ID)).rejects.toMatchObject(
      { statusCode: 404 },
    );

    await expect(
      assignAdvisorToAdvisingStudent("not-an-id", NEXT_ADVISOR_ID),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(models.publish).not.toHaveBeenCalled();
  });

  it("propagates a publishing failure so the assignment transaction aborts", async () => {
    arrange();
    models.publish.mockRejectedValueOnce(new Error("Inbox unavailable"));

    await expect(assignAdvisorToAdvisingStudent(STUDENT_ID, NEXT_ADVISOR_ID)).rejects.toThrow(
      "Inbox unavailable",
    );
    expect(models.session.endSession).toHaveBeenCalled();
  });

  it("builds a stable, valid notification without a student name", () => {
    const notice = {
      studentUserId: STUDENT_ID,
      advisorUserId: NEXT_ADVISOR_ID,
      historyLength: 2,
      student: { fullName: null, studentId: null },
      occurredAt: new Date("2026-11-14T10:00:00.000Z"),
    };
    const event = buildAdvisorAssignmentNotification(notice);
    expect(event.eventId).toBe(advisorAssignmentEventId(notice));
    expect(event.body).toBe("You are now the assigned advisor for an advising student.");
    expect(event.occurredAt).toBe("2026-11-14T10:00:00.000Z");
    expect(buildAdvisorAssignmentNotification(notice)).toEqual(event);
  });
});
