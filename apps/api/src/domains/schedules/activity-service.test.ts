import { expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  getAllStudents: vi.fn(),
  getScheduleStudent: vi.fn(),
  getAccountIdentity: vi.fn(),
  getStudentSwapActivity: vi.fn(),
  getPendingMandatoryRemovals: vi.fn(),
  getPendingSlotChangeRequests: vi.fn(async (): Promise<unknown[]> => []),
  getOpenExtraHoursRequests: vi.fn(async (): Promise<unknown[]> => []),
  find: vi.fn(),
}));
vi.mock("../accounts/service.js", () => ({
  getAllStudents: mocks.getAllStudents,
  getScheduleStudent: mocks.getScheduleStudent,
  getAccountIdentity: mocks.getAccountIdentity,
}));
vi.mock("../requests/activity-service.js", () => ({
  getStudentSwapActivity: mocks.getStudentSwapActivity,
  getPendingSlotChangeRequests: mocks.getPendingSlotChangeRequests,
}));
vi.mock("../finance/activity-service.js", () => ({
  getOpenExtraHoursRequests: mocks.getOpenExtraHoursRequests,
}));
vi.mock("../advising/service.js", () => ({
  getPendingMandatoryRemovals: mocks.getPendingMandatoryRemovals,
}));
vi.mock("./model.js", () => ({ ScheduleWorkflow: { find: mocks.find } }));
import { getPendingWork, getScheduleHistory } from "./activity-service.js";
const student = {
  id: "student",
  fullName: "Nour",
  email: "n@student.chronos.example",
  studentId: "64-1234",
  studentType: "advising-student",
  assignedAdvisor: null,
  schedule: { status: "deferred-to-next-installment", blockingStep: null, updatedAt: null },
};
it("includes an unassigned advising student and actual pending removals without treating deferred payment as a blocker", async () => {
  mocks.getAllStudents.mockResolvedValue([student]);
  mocks.getScheduleStudent.mockResolvedValue(null);
  mocks.getPendingMandatoryRemovals.mockResolvedValue([
    {
      type: "Mandatory course removal",
      status: "pending",
      detail: "CSEN 101",
      updatedAt: "2026-10-28T00:00:00.000Z",
    },
  ]);
  const result = await getPendingWork();
  expect(result[0]?.schedule.blockingStep).toBeNull();
  expect(result[0]?.requests[0]?.detail).toBe("CSEN 101");
});
it("returns stored history with snapshot staff identity even when account is unavailable", async () => {
  mocks.getAllStudents.mockResolvedValue([student]);
  mocks.getAccountIdentity.mockResolvedValue(null);
  mocks.find.mockReturnValue({
    lean: async () => [
      {
        studentUserId: "student",
        actions: [
          {
            action: "reopened",
            actorUserId: "old",
            actorRole: "advisor",
            actorName: "Sara",
            actorEmail: "sara@chronos.example",
            occurredAt: new Date("2026-10-28T00:00:00Z"),
            revision: 2,
            reason: "Correction",
          },
        ],
      },
    ],
  });
  const [record] = await getScheduleHistory("student");
  expect(record).toMatchObject({
    staffName: "Sara",
    staffEmail: "sara@chronos.example",
    reason: "Correction",
    revision: 2,
  });
});
it.each([
  ["not-started", "Draft schedule", null],
  ["draft", "Complete and release draft", null],
  ["ready-for-student-review", "Student review", null],
  ["change-request-pending", "Change request decision", "Advising change request"],
  ["pending-approval", "Approval", "Advising approval"],
  ["awaiting-payment-choice", "Payment choice", "Payment choice"],
  ["deferred-to-next-installment", null, null],
  ["ready-to-process", "Schedule processing", null],
  ["processed", null, null],
  ["reopened", "Complete and release draft", null],
])("derives %s workload from the stored state", async (status, blocker, category) => {
  mocks.getAllStudents.mockResolvedValue([
    { ...student, schedule: { status, updatedAt: null, blockingStep: null } },
  ]);
  mocks.getScheduleStudent.mockResolvedValue(null);
  mocks.getPendingMandatoryRemovals.mockResolvedValue([]);
  expect((await getPendingWork())[0]).toMatchObject({
    schedule: { status, blockingStep: blocker },
    workCategory: category,
  });
});
it("uses current-term swap records and gives the latest completed action precedence", async () => {
  mocks.getAllStudents.mockResolvedValue([
    {
      ...student,
      studentType: "normal-student",
      schedule: {
        status: "schedule-assigned",
        updatedAt: "2026-10-01T00:00:00.000Z",
        blockingStep: null,
      },
    },
  ]);
  mocks.getScheduleStudent.mockResolvedValue({ currentAcademicTermId: "current-term" });
  mocks.getStudentSwapActivity.mockResolvedValue([
    { status: "Open", updatedAt: "2026-10-02T00:00:00.000Z", desiredGroups: ["2"] },
  ]);
  let result = await getPendingWork();
  expect(mocks.getStudentSwapActivity).toHaveBeenLastCalledWith("student", "current-term");
  expect(result[0]?.schedule).toMatchObject({
    status: "swap-request-open",
    blockingStep: "Matching student",
  });
  mocks.getAllStudents.mockResolvedValue([
    {
      ...student,
      studentType: "normal-student",
      schedule: {
        status: "schedule-assigned",
        updatedAt: "2026-10-03T00:00:00.000Z",
        blockingStep: null,
      },
    },
  ]);
  result = await getPendingWork();
  expect(result[0]?.schedule.status).toBe("schedule-assigned");
});
it("lists an advising student's pending slot-change and open extra-hours requests for the current term", async () => {
  mocks.getAllStudents.mockResolvedValue([
    {
      ...student,
      schedule: { status: "ready-for-student-review", updatedAt: null, blockingStep: null },
    },
  ]);
  mocks.getScheduleStudent.mockResolvedValue({ currentAcademicTermId: "current-term" });
  mocks.getPendingMandatoryRemovals.mockResolvedValue([]);
  mocks.getPendingSlotChangeRequests.mockResolvedValueOnce([
    {
      type: "Slot change",
      status: "Pending",
      detail: "CSEN 401 tutorial group 3",
      updatedAt: "2026-11-02T00:00:00.000Z",
    },
  ]);
  mocks.getOpenExtraHoursRequests.mockResolvedValueOnce([
    {
      type: "Extra hours payment choice",
      status: "awaiting-payment-choice",
      detail: "MATH 203 · 3 credit hours",
      updatedAt: "2026-11-01T00:00:00.000Z",
    },
  ]);
  const [entry] = await getPendingWork();
  expect(mocks.getPendingSlotChangeRequests).toHaveBeenLastCalledWith("student", "current-term");
  expect(mocks.getOpenExtraHoursRequests).toHaveBeenLastCalledWith("student", "current-term");
  expect(entry?.schedule).toMatchObject({
    status: "ready-for-student-review",
    blockingStep: "Change request decision",
  });
  expect(entry?.requests.map((request) => request.type)).toEqual([
    "Slot change",
    "Extra hours payment choice",
  ]);
});
it.each([
  ["Extra hours approval", "pending", "Extra-hours approval"],
  ["Extra hours payment choice", "awaiting-payment-choice", "Payment choice"],
])("uses an open %s request as the blocking step", async (type, status, blocker) => {
  mocks.getAllStudents.mockResolvedValue([
    { ...student, schedule: { status: "draft", updatedAt: null, blockingStep: null } },
  ]);
  mocks.getScheduleStudent.mockResolvedValue({ currentAcademicTermId: "current-term" });
  mocks.getPendingMandatoryRemovals.mockResolvedValue([]);
  mocks.getOpenExtraHoursRequests.mockResolvedValueOnce([
    { type, status, detail: "MATH 203 · 3 credit hours", updatedAt: "2026-11-01T00:00:00.000Z" },
  ]);
  expect((await getPendingWork())[0]?.schedule.blockingStep).toBe(blocker);
});
it("does not query advising requests for normal students", async () => {
  mocks.getAllStudents.mockResolvedValue([
    {
      ...student,
      studentType: "normal-student",
      schedule: { status: "schedule-assigned", updatedAt: null, blockingStep: null },
    },
  ]);
  mocks.getScheduleStudent.mockResolvedValue({ currentAcademicTermId: "current-term" });
  mocks.getStudentSwapActivity.mockResolvedValue([]);
  mocks.getPendingSlotChangeRequests.mockClear();
  mocks.getOpenExtraHoursRequests.mockClear();
  await getPendingWork();
  expect(mocks.getPendingSlotChangeRequests).not.toHaveBeenCalled();
  expect(mocks.getOpenExtraHoursRequests).not.toHaveBeenCalled();
});
