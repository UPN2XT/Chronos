import express from "express";
import type { Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Types } from "mongoose";

import type { Auth } from "../../infrastructure/auth.js";
import { accountsRouter } from "./routes.js";
import { assignAdvisorToAdvisingStudent } from "./advisor-assignment-service.js";

const models = vi.hoisted(() => ({
  findIdentity: vi.fn(),
  lockAdvisor: vi.fn(),
  findProfiles: vi.fn(),
  findProfile: vi.fn(),
  updateProfile: vi.fn(),
  session: {
    withTransaction: vi.fn(async (callback: () => Promise<void>) => callback()),
    endSession: vi.fn(async () => {}),
  },
}));

vi.mock("./model.js", () => ({
  AccountIdentity: {
    findOne: models.findIdentity,
    findOneAndUpdate: models.lockAdvisor,
    find: models.findProfiles,
    db: { startSession: vi.fn(async () => models.session) },
  },
  StudentProfile: { findOne: models.findProfile, findOneAndUpdate: models.updateProfile },
}));

// Notification publishing is covered by advisor-assignment-notifications.test.ts.
vi.mock("./advisor-notifications.js", () => ({ notifyAdvisorOfAssignment: vi.fn() }));

const STUDENT_ID = "64a000000000000000000001";
const CURRENT_ADVISOR_ID = "64a000000000000000000002";
const NEXT_ADVISOR_ID = "64a000000000000000000003";
const EARLIER_ADVISOR_ID = "64a000000000000000000004";

let server: Server | undefined;

function query<T>(value: T) {
  const result = {
    select: vi.fn(),
    sort: vi.fn(),
    session: vi.fn(),
    lean: vi.fn().mockResolvedValue(value),
  };
  result.select.mockReturnValue(result);
  result.sort.mockReturnValue(result);
  result.session.mockReturnValue(result);
  return result;
}

function arrangeAssignment({
  currentAdvisorId = null,
  history = [],
}: {
  currentAdvisorId?: string | null;
  history?: { advisorId: string; changedAt: Date }[];
} = {}) {
  const student = { _id: new Types.ObjectId(STUDENT_ID), role: "advising-student" };
  const advisor = {
    _id: new Types.ObjectId(NEXT_ADVISOR_ID),
    name: "Dr. New Advisor",
    email: "new.advisor@chronos.example",
  };
  const updatedHistory = [...history];
  if (currentAdvisorId) {
    updatedHistory.push({ advisorId: currentAdvisorId, changedAt: new Date() });
  }
  const updatedProfile = {
    userId: STUDENT_ID,
    assignedAdvisorId: NEXT_ADVISOR_ID,
    advisorHistory: updatedHistory,
    currentAcademicTermId: "term-1",
  };

  models.findIdentity.mockImplementation((filter: { role: string }) =>
    query(filter.role === "advising-student" ? student : advisor),
  );
  models.lockAdvisor.mockReturnValue(query(advisor));
  models.findProfile.mockReturnValue(
    query({
      userId: STUDENT_ID,
      assignedAdvisorId: currentAdvisorId,
      advisorHistory: history,
      currentAcademicTermId: "term-1",
    }),
  );
  models.updateProfile.mockReturnValue(query(updatedProfile));
}

afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});

beforeEach(() => vi.clearAllMocks());

describe("Advisor assignment", () => {
  it("assigns an advisor with a narrow update that leaves other profile data untouched", async () => {
    arrangeAssignment();

    const result = await assignAdvisorToAdvisingStudent(STUDENT_ID, NEXT_ADVISOR_ID);

    expect(models.updateProfile).toHaveBeenCalledWith(
      { userId: STUDENT_ID, assignedAdvisorId: null },
      { $set: { assignedAdvisorId: NEXT_ADVISOR_ID } },
      { returnDocument: "after", runValidators: true, session: models.session },
    );
    expect(models.lockAdvisor).toHaveBeenCalledWith(
      {
        _id: NEXT_ADVISOR_ID,
        role: "advisor",
        active: true,
        advisorMembershipActive: { $ne: false },
      },
      { $inc: { advisorEligibilityVersion: 1 } },
      { returnDocument: "after", session: models.session },
    );
    expect(result.assignedAdvisor).toEqual({
      id: NEXT_ADVISOR_ID,
      fullName: "Dr. New Advisor",
      email: "new.advisor@chronos.example",
    });
  });

  it("appends the previous advisor and timestamp when reassigning", async () => {
    const earlierAssignment = {
      advisorId: EARLIER_ADVISOR_ID,
      changedAt: new Date("2026-01-01T00:00:00.000Z"),
    };
    arrangeAssignment({
      currentAdvisorId: CURRENT_ADVISOR_ID,
      history: [earlierAssignment],
    });

    const result = await assignAdvisorToAdvisingStudent(STUDENT_ID, NEXT_ADVISOR_ID);

    const [filter, update] = models.updateProfile.mock.calls[0] as [
      { userId: string; assignedAdvisorId: string },
      {
        $set: { assignedAdvisorId: string };
        $push: { advisorHistory: { advisorId: string; changedAt: Date } };
      },
    ];
    expect(filter).toEqual({ userId: STUDENT_ID, assignedAdvisorId: CURRENT_ADVISOR_ID });
    expect(update.$set).toEqual({ assignedAdvisorId: NEXT_ADVISOR_ID });
    expect(update.$push.advisorHistory).toEqual({
      advisorId: CURRENT_ADVISOR_ID,
      changedAt: expect.any(Date),
    });
    expect(models.updateProfile.mock.calls[0]?.[2]).toMatchObject({ session: models.session });
    expect(result.advisorHistory).toEqual(
      expect.arrayContaining([
        { advisorId: EARLIER_ADVISOR_ID, changedAt: earlierAssignment.changedAt.toISOString() },
        expect.objectContaining({ advisorId: CURRENT_ADVISOR_ID }),
      ]),
    );
  });

  it("rejects accounts that are not advising students", async () => {
    const advisor = {
      _id: new Types.ObjectId(NEXT_ADVISOR_ID),
      name: "Dr. New Advisor",
      email: "new.advisor@chronos.example",
    };
    models.findIdentity.mockImplementation((filter: { role: string }) =>
      query(filter.role === "advisor" ? advisor : null),
    );

    await expect(assignAdvisorToAdvisingStudent(STUDENT_ID, NEXT_ADVISOR_ID)).rejects.toMatchObject(
      { statusCode: 404 },
    );
    expect(models.findProfile).not.toHaveBeenCalled();
    expect(models.updateProfile).not.toHaveBeenCalled();
  });

  it("rejects unavailable advisor accounts", async () => {
    const student = { _id: new Types.ObjectId(STUDENT_ID), role: "advising-student" };
    models.findIdentity.mockImplementation((filter: { role: string }) =>
      query(filter.role === "advising-student" ? student : null),
    );
    models.lockAdvisor.mockReturnValue(query(null));

    await expect(assignAdvisorToAdvisingStudent(STUDENT_ID, NEXT_ADVISOR_ID)).rejects.toMatchObject(
      { statusCode: 404 },
    );
    expect(models.findProfile).not.toHaveBeenCalled();
    expect(models.updateProfile).not.toHaveBeenCalled();
  });

  it("does not write a student assignment when removal or deactivation wins the eligibility race", async () => {
    arrangeAssignment();
    models.lockAdvisor.mockReturnValue(query(null));

    await expect(assignAdvisorToAdvisingStudent(STUDENT_ID, NEXT_ADVISOR_ID)).rejects.toMatchObject(
      {
        statusCode: 404,
      },
    );
    expect(models.updateProfile).not.toHaveBeenCalled();
    expect(models.session.withTransaction).toHaveBeenCalled();
  });

  it("rejects stale concurrent writes instead of losing advisor history", async () => {
    arrangeAssignment({ currentAdvisorId: CURRENT_ADVISOR_ID });
    models.updateProfile.mockReturnValue(query(null));

    await expect(assignAdvisorToAdvisingStudent(STUDENT_ID, NEXT_ADVISOR_ID)).rejects.toMatchObject(
      {
        statusCode: 409,
      },
    );
  });

  it("allows only coordinators to call the assignment endpoint", async () => {
    const assignAdvisor = vi.fn(async () => ({
      studentId: STUDENT_ID,
      assignedAdvisor: {
        id: NEXT_ADVISOR_ID,
        fullName: "Dr. New Advisor",
        email: "new.advisor@chronos.example",
      },
      advisorHistory: [],
    }));

    const requestAs = async (role: "coordinator" | "administrator") => {
      const auth = {
        api: {
          getSession: async () => ({
            user: {
              id: "64a000000000000000000005",
              name: "Staff Member",
              email: "staff@chronos.example",
              role,
              active: true,
            },
          }),
        },
      } as unknown as Auth;
      const app = express();
      app.use(express.json());
      app.use(
        "/api",
        accountsRouter(auth, { assignAdvisorToAdvisingStudent: assignAdvisor as never }),
      );
      server = app.listen(0, "127.0.0.1");
      await new Promise<void>((resolve) => server!.once("listening", resolve));
      const address = server!.address() as { port: number };
      return fetch(`http://127.0.0.1:${address.port}/api/accounts/students/${STUDENT_ID}/advisor`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ advisorId: NEXT_ADVISOR_ID }),
      });
    };

    expect((await requestAs("administrator")).status).toBe(403);
    expect(assignAdvisor).not.toHaveBeenCalled();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;

    expect((await requestAs("coordinator")).status).toBe(200);
    expect(assignAdvisor).toHaveBeenCalledWith(STUDENT_ID, NEXT_ADVISOR_ID);
  });
});
