import { Types } from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRequestsService } from "./service.js";
import { SwapRequest } from "./model.js";
import type { CurrentAccount } from "../accounts/service.js";
import type { EligibleDestinationGroup } from "../schedules/service.js";

const normalStudent: CurrentAccount = {
  id: "normal-student-account",
  name: "Normal Student",
  email: "normal@student.chronos.example",
  role: "normal-student",
};

describe("View my submitted and completed swap requests", () => {
  afterEach(() => vi.restoreAllMocks());

  it("queries by the requester's BSON ObjectId and returns populated current and desired groups", async () => {
    const requesterId = new Types.ObjectId("507f1f77bcf86cd799439011");
    const currentTemplateId = new Types.ObjectId("507f1f77bcf86cd799439012");
    const desiredTemplateId = new Types.ObjectId("507f1f77bcf86cd799439013");
    const session = {
      id: "CSEN-lecture-1",
      courseCode: "CSEN 501",
      courseName: "Data Base I",
      component: "lecture" as const,
      groupNumber: "1",
      sessionNumber: 1,
      day: 0,
      startTime: "08:30",
      endTime: "10:00",
      room: "C1.101",
      instructor: null,
    };
    const groupSchedules: EligibleDestinationGroup[] = [
      {
        templateId: currentTemplateId.toString(),
        groupNumber: "1",
        major: "CS",
        semester: 5,
        academicTermId: "term-1",
        courseCodes: ["CSEN 501"],
        sessions: [session],
        daysOff: [4, 5],
      },
      {
        templateId: desiredTemplateId.toString(),
        groupNumber: "2",
        major: "CS",
        semester: 5,
        academicTermId: "term-1",
        courseCodes: ["CSEN 501"],
        sessions: [{ ...session, id: "CSEN-lecture-2", groupNumber: "2" }],
        daysOff: [2, 3],
      },
    ];
    const requests = [
      {
        _id: new Types.ObjectId("507f1f77bcf86cd799439014"),
        academicTermId: "term-1",
        currentGroup: "1",
        currentGroupTemplateId: {
          _id: currentTemplateId,
          academicTermId: "term-1",
          major: "CS",
          semester: 5,
          groupNumber: "1",
          assignments: [{ courseCode: "CSEN 501", slotIds: ["slot-1"] }],
        },
        currentSchedule: {
          scheduleId: "schedule-1",
          revision: 1,
          sessions: [session],
          daysOff: [4, 5],
        },
        desiredGroups: ["2"],
        desiredGroupTemplateIds: [
          {
            _id: desiredTemplateId,
            academicTermId: "term-1",
            major: "CS",
            semester: 5,
            groupNumber: "2",
            assignments: [{ courseCode: "CSEN 501", slotIds: ["slot-2"] }],
          },
        ],
        status: "Completed",
        createdAt: new Date("2026-10-15T09:00:00.000Z"),
      },
    ];
    const query = {
      sort: vi.fn(),
      populate: vi.fn(),
      lean: vi.fn(async () => requests),
    };
    query.sort.mockReturnThis();
    query.populate.mockReturnThis();
    const find = vi.spyOn(SwapRequest, "find").mockReturnValue(query as never);
    const service = createRequestsService({
      getStudentProfile: vi.fn(
        async () =>
          ({
            _id: requesterId,
            major: "CS",
            currentSemester: 5,
          }) as never,
      ),
      getGroupSchedules: vi.fn(async () => groupSchedules),
    });

    const result = await service.getMySwapRequests(normalStudent);

    expect(find).toHaveBeenCalledWith({ requester: requesterId });
    expect(query.populate).toHaveBeenNthCalledWith(
      1,
      "currentGroupTemplateId",
      "academicTermId major semester groupNumber assignments",
    );
    expect(query.populate).toHaveBeenNthCalledWith(
      2,
      "desiredGroupTemplateIds",
      "academicTermId major semester groupNumber assignments",
    );
    expect(result).toEqual([
      {
        id: "507f1f77bcf86cd799439014",
        academicTermId: "term-1",
        currentGroup: {
          templateId: currentTemplateId.toString(),
          groupNumber: "1",
          major: "CS",
          semester: 5,
          courseCodes: ["CSEN 501"],
          sessions: [session],
          daysOff: [4, 5],
        },
        desiredGroups: [
          {
            templateId: desiredTemplateId.toString(),
            groupNumber: "2",
            major: "CS",
            semester: 5,
            courseCodes: ["CSEN 501"],
            sessions: [{ ...session, id: "CSEN-lecture-2", groupNumber: "2" }],
            daysOff: [2, 3],
          },
        ],
        submittedAt: "2026-10-15T09:00:00.000Z",
        status: "Completed",
      },
    ]);
  });

  it("rejects users outside the Normal Student role", async () => {
    const service = createRequestsService();
    await expect(
      service.getMySwapRequests({ ...normalStudent, role: "advisor" }),
    ).rejects.toMatchObject({ status: 403 });
  });
});
