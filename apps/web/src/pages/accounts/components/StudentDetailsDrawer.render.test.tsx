// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { StudentDetailsDrawer } from "./StudentDetailsDrawer";

const mocks = vi.hoisted(() => ({ role: "coordinator" }));

const student = {
  id: "student-1",
  fullName: "Laila Fictional",
  email: "laila.fictional@student.chronos.example",
  studentType: "advising-student",
  studentId: "49-0001",
  major: "Computer Engineering",
  currentSemester: 5,
  academicStanding: "probation",
  assignedAdvisor: null,
  schedule: { status: "draft", blockingStep: null, updatedAt: null },
  accountStatus: "active",
  faculty: "Engineering",
  gpa: 3.4,
  studyGroup: null,
  enrollmentStatus: "active",
  advisingReasons: ["GPA below the probation threshold"],
  creditHourAllowance: { standardHours: 30, allowedHours: 23, reductionPercent: 25 },
  bachelorProjectEligibility: null,
};

vi.mock("../session", () => ({
  useAccount: () => ({ data: { role: mocks.role } }),
}));
vi.mock("../queries", () => ({
  useStudentDetails: () => ({ isPending: false, isError: false, data: student }),
  useSetAccountStatus: () => ({ isPending: false, isError: false, mutate: vi.fn() }),
  useAdvisorOptions: () => ({ isPending: false, isError: false, data: [] }),
  useAssignAdvisor: () => ({ isPending: false, isError: false, mutate: vi.fn() }),
}));
vi.mock("../../advising/queries", () => ({
  useAdvisingStudentDetails: () => ({ isPending: false, isError: false, data: student }),
  useMandatoryCourseCandidates: () => ({
    isPending: false,
    isError: false,
    data: { candidates: [] },
  }),
}));
vi.mock("../../advising/components/StudentPreferencesCard", () => ({
  StudentPreferencesCard: () => null,
}));

afterEach(() => {
  cleanup();
  mocks.role = "coordinator";
});

function renderDrawer() {
  return render(
    <MemoryRouter>
      <StudentDetailsDrawer studentId="student-1" onClose={vi.fn()} />
    </MemoryRouter>,
  );
}

it("shows a coordinator every navigation row once, with semantic standing", () => {
  const { container } = renderDrawer();

  expect(screen.getByRole("heading", { name: "Laila Fictional" })).toBeTruthy();
  expect(container.querySelector("#drawerStudentId")?.textContent).toContain("Student ID: 49-0001");
  for (const name of [
    "Weekly timetable",
    "Transcript",
    "Academic history",
    "Graduation plan",
    "Schedule activity history",
  ]) {
    expect(screen.getByRole("link", { name })).toBeTruthy();
  }
  const timetableLinks = screen
    .getAllByRole("link")
    .filter((link) => link.getAttribute("href")?.startsWith("/timetable"));
  expect(timetableLinks).toHaveLength(1);
  expect(container.querySelector("#drawerTriggerReason")?.textContent).toBe(
    "Academic Probation (GPA 3.40)",
  );
  expect(screen.getByText("Academic probation")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Advisor assignment" })).toBeTruthy();
  expect(container.querySelector("#drawerPanel")?.getAttribute("aria-busy")).toBe("false");
});

it("limits an administrator to the timetable and activity history and offers account access", () => {
  mocks.role = "administrator";
  renderDrawer();

  expect(screen.getByRole("link", { name: "Weekly timetable" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Schedule activity history" })).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Transcript" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Advisor assignment" })).toBeNull();
  expect(screen.getByRole("button", { name: "Deactivate account" })).toBeTruthy();
});
