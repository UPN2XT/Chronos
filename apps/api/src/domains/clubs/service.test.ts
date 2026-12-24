import type { ClientSession } from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";

const models = vi.hoisted(() => ({
  AccountIdentity: { findOneAndUpdate: vi.fn() },
  StudentProfile: { findOne: vi.fn() },
  Club: { findOne: vi.fn(), find: vi.fn(), init: vi.fn() },
}));
vi.mock("../accounts/model.js", () => models);
vi.mock("./model.js", () => ({ Club: models.Club }));

import { clubService } from "./service.js";

function query(value: unknown) {
  const result = {
    session: vi.fn(),
    select: vi.fn(),
    lean: vi.fn().mockResolvedValue(value),
  };
  result.session.mockReturnValue(result);
  result.select.mockReturnValue(result);
  return result;
}

describe("club-head hall eligibility", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lists clubs without depending on model index initialization", async () => {
    const records = [{ _id: "club-id", name: "Robotics", description: "Test club" }];
    const sorted = { sort: vi.fn(), lean: vi.fn().mockResolvedValue(records) };
    sorted.sort.mockReturnValue(sorted);
    models.Club.find.mockReturnValue(sorted);
    await expect(clubService.list()).resolves.toEqual([
      {
        id: "club-id",
        name: "Robotics",
        description: "Test club",
        clubHeadUserId: null,
        clubHeadName: null,
        clubHeadStudentId: null,
      },
    ]);
    expect(models.Club.init).not.toHaveBeenCalled();
  });

  it("requires an assigned club and an active student profile", async () => {
    const session = {} as ClientSession;
    models.Club.findOne.mockReturnValueOnce(query(null));
    expect(await clubService.claimHead("student-user", session)).toBeNull();
    expect(models.StudentProfile.findOne).not.toHaveBeenCalled();

    models.Club.findOne.mockReturnValueOnce(query({ _id: "club-id" }));
    models.StudentProfile.findOne.mockReturnValueOnce(query(null));
    expect(await clubService.claimHead("student-user", session)).toBeNull();
    expect(models.AccountIdentity.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("claims only an active normal or advising student in the hall transaction", async () => {
    const session = {} as ClientSession;
    models.Club.findOne.mockReturnValue(query({ _id: "club-id" }));
    models.StudentProfile.findOne.mockReturnValue(query({ userId: "student-user" }));
    models.AccountIdentity.findOneAndUpdate.mockReturnValue(
      query({
        name: "Fictional Student",
        email: "student@student.chronos.example",
        role: "normal-student",
      }),
    );

    await expect(clubService.claimHead("student-user", session)).resolves.toEqual({
      id: "student-user",
      name: "Fictional Student",
      email: "student@student.chronos.example",
      role: "normal-student",
      active: true,
    });
    expect(models.AccountIdentity.findOneAndUpdate).toHaveBeenCalledWith(
      {
        _id: "student-user",
        role: { $in: ["normal-student", "advising-student"] },
        active: true,
      },
      { $inc: { clubHeadEligibilityVersion: 1 } },
      { session, returnDocument: "after" },
    );
    expect(models.StudentProfile.findOne).toHaveBeenCalledWith({
      userId: "student-user",
      enrollmentStatus: "active",
    });
  });
});
