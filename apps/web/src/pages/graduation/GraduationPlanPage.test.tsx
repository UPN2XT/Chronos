// @vitest-environment happy-dom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { GraduationPlanPage } from "./GraduationPlanPage";
import type { GraduationPlanContext } from "./queries";

const mockMutate = vi.fn();
const mockUpdateMutate = vi.fn();
const mockSubmitMutate = vi.fn();
const mockDeleteMutate = vi.fn();
const mockRequestExitExamMutate = vi.fn();
const mockDecideExitExamMutate = vi.fn();
const mockDecidePlanMutate = vi.fn();

const mockContext: GraduationPlanContext = {
  student: {
    id: "student123",
    fullName: "Mariam Advising",
    studentId: "64-12345",
    advisor: { id: "adv1", fullName: "Dr. Karim", email: "karim@chronos.example" },
    major: "CS",
    gpa: 2.1,
    completedHours: 112,
    currentSemester: 8,
    academicStanding: "good-academic-standing",
    standardCreditHours: 24,
    allowedCreditHours: 24,
    reductionPercent: 0,
  },
  remainingCourses: [
    {
      code: "CSEN 601",
      name: "Software Engineering",
      creditHours: 4,
      prerequisites: [],
      offeringSeasons: ["winter", "spring"],
    },
    {
      code: "CSEN 701",
      name: "Distributed Systems",
      creditHours: 4,
      prerequisites: ["CSEN 601"],
      offeringSeasons: ["spring"],
    },
  ],
  completedCourses: [],
  currentCourses: [],
  approvedExitExam: {
    courseCode: "CSEN 701",
    reason: "Course not offered before graduation",
    decidedAt: "2026-10-15T10:00:00.000Z",
  },
  failedRemainingCourses: [],
  exitExamEligibility: {
    eligible: false,
    blockedReason:
      "The student has no failed remaining courses that could be replaced by an exit exam.",
    unplaceableReasons: [],
  },
  exitExamRequest: null,
  approvedCreditHourLimit: null,
  existingPlan: null,
  availableTerms: [
    { name: "Winter 2026", academicYear: "2026/2027", season: "winter" },
    { name: "Spring 2027", academicYear: "2026/2027", season: "spring" },
    { name: "Summer 2027", academicYear: "2026/2027", season: "summer" },
  ],
};

let currentMockContext: GraduationPlanContext = { ...mockContext };
let currentMockContextPending = false;

// The signed-in account is role-switchable so coordinator-only
// workflows can be exercised.
let currentMockAccount = { id: "adv1", role: "advisor", fullName: "Dr. Karim" };

vi.mock("../accounts/session", () => ({
  useAccount: () => ({
    data: currentMockAccount,
    isPending: false,
    isError: false,
  }),
}));

vi.mock("./queries", () => ({
  useGraduationPlanContext: () => ({
    data: currentMockContext,
    isPending: currentMockContextPending,
    isError: false,
    refetch: vi.fn(),
  }),
  useCreateGraduationPlan: () => ({
    mutate: mockMutate,
    isPending: false,
  }),
  useUpdateGraduationPlan: () => ({
    mutate: mockUpdateMutate,
    isPending: false,
  }),
  useSubmitGraduationPlan: () => ({
    mutate: mockSubmitMutate,
    isPending: false,
  }),
  useDeleteGraduationPlan: () => ({
    mutate: mockDeleteMutate,
    isPending: false,
  }),
  useRequestExitExam: () => ({
    mutate: mockRequestExitExamMutate,
    isPending: false,
  }),
  useDecideExitExam: () => ({
    mutate: mockDecideExitExamMutate,
    isPending: false,
  }),
  useDecideGraduationPlan: () => ({
    mutate: mockDecidePlanMutate,
    isPending: false,
  }),
}));

describe("GraduationPlanPage component", () => {
  beforeEach(() => {
    cleanup();
    mockMutate.mockClear();
    mockUpdateMutate.mockClear();
    mockSubmitMutate.mockClear();
    mockDeleteMutate.mockClear();
    mockRequestExitExamMutate.mockClear();
    mockDecideExitExamMutate.mockClear();
    mockDecidePlanMutate.mockClear();
    currentMockContext = { ...mockContext };
    currentMockContextPending = false;
    currentMockAccount = { id: "adv1", role: "advisor", fullName: "Dr. Karim" };
  });

  it("renders student details, allowance and remaining courses", () => {
    render(
      <MemoryRouter initialEntries={["/graduation-plan?student=student123"]}>
        <GraduationPlanPage />
      </MemoryRouter>,
    );

    expect(screen.getByText("Mariam Advising")).toBeDefined();
    expect(screen.getByText(/Student ID: 64-12345/)).toBeDefined();
    expect(screen.getByText("Remaining courses")).toBeDefined();
    expect(screen.getByText("CSEN 601")).toBeDefined();
    expect(screen.getByText("Software Engineering")).toBeDefined();
  });

  it("survives the pending → loaded context transition without a hook-order crash", () => {
    // A cold query cache renders the loading screen first; resolving it must
    // not change the number of hooks the component runs (white-screen bug).
    currentMockContextPending = true;
    const { rerender } = render(
      <MemoryRouter initialEntries={["/graduation-plan?student=student123"]}>
        <GraduationPlanPage />
      </MemoryRouter>,
    );

    expect(screen.getByText(/Loading graduation plan context/)).toBeDefined();

    currentMockContextPending = false;
    rerender(
      <MemoryRouter initialEntries={["/graduation-plan?student=student123"]}>
        <GraduationPlanPage />
      </MemoryRouter>,
    );

    expect(screen.getByText("Mariam Advising")).toBeDefined();
  });

  it("shows approved exit exam notice and checkbox", () => {
    render(
      <MemoryRouter initialEntries={["/graduation-plan?student=student123"]}>
        <GraduationPlanPage />
      </MemoryRouter>,
    );

    expect(screen.getByText(/Approved Exit Exam: CSEN 701/)).toBeDefined();
    expect(screen.getByLabelText("Replace with Exit Exam")).toBeDefined();
  });

  it("allows assigning a course to a term and submittng the plan", () => {
    render(
      <MemoryRouter initialEntries={["/graduation-plan?student=student123"]}>
        <GraduationPlanPage />
      </MemoryRouter>,
    );

    // Select course CSEN 601 in Term 1 (Winter)
    const select = screen.getByLabelText(/Select course to assign to Winter 2026\/2027/);
    fireEvent.change(select, { target: { value: "CSEN 601" } });

    // Since CSEN 701 is covered by the exit exam, and CSEN 601 is in term 1,
    // all remaining courses are assigned!
    const createButton = screen.getByRole("button", { name: "Create graduation plan" });
    expect(createButton).toBeDefined();

    fireEvent.click(createButton);
    expect(mockMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        studentUserId: "student123",
        exitExamCourseCode: "CSEN 701",
        terms: expect.arrayContaining([
          expect.objectContaining({
            season: "winter",
            courseCodes: ["CSEN 601"],
          }),
        ]),
      }),
      expect.anything(),
    );
  });

  describe("Save unfinished plan as private draft", () => {
    it("saves an unfinished plan with isDraft=true while the complete-plan button stays disabled", () => {
      render(
        <MemoryRouter initialEntries={["/graduation-plan?student=student123"]}>
          <GraduationPlanPage />
        </MemoryRouter>,
      );

      // Uncheck the exit exam so CSEN 701 becomes an unassigned remaining course.
      fireEvent.click(screen.getByLabelText("Replace with Exit Exam"));

      // Assign CSEN 601 to Winter so at least one term has a course.
      const select = screen.getByLabelText(/Select course to assign to Winter 2026\/2027/);
      fireEvent.change(select, { target: { value: "CSEN 601" } });

      // The complete-plan button is disabled because CSEN 701 is still unassigned.
      expect(
        (screen.getByRole("button", { name: "Create graduation plan" }) as HTMLButtonElement)
          .disabled,
      ).toBe(true);

      // The "Save as draft" button is enabled (no hard issues) and saves with isDraft=true.
      const saveDraftButton = screen.getByRole("button", { name: "Save as draft" });
      expect((saveDraftButton as HTMLButtonElement).disabled).toBe(false);

      fireEvent.click(saveDraftButton);
      expect(mockMutate).toHaveBeenCalledWith(
        expect.objectContaining({
          studentUserId: "student123",
          isDraft: true,
          terms: expect.arrayContaining([
            expect.objectContaining({
              season: "winter",
              courseCodes: ["CSEN 601"],
            }),
          ]),
        }),
        expect.anything(),
      );
    });
  });

  describe("Submit finalized graduation plan", () => {
    const draftPlan = {
      id: "planDraft1",
      studentUserId: "student123",
      advisorUserId: "adv1",
      status: "draft",
      terms: [
        {
          termId: null,
          season: "winter" as const,
          academicYear: "2026/2027",
          courses: [
            {
              code: "CSEN 601",
              name: "Software Engineering",
              creditHours: 4,
              prerequisites: [],
              offeringSeasons: ["winter", "spring"],
            },
          ],
          totalCreditHours: 4,
          maxCreditHours: 24,
        },
      ],
      totalCreditHours: 4,
      exitExamCourseCode: "CSEN 701",
      responseNote: null,
      submittedAt: null,
      decidedAt: null,
      decidedBy: null,
      createdAt: "2026-11-01T12:00:00.000Z",
      updatedAt: "2026-11-01T12:00:00.000Z",
    };

    it("submits a complete draft owned by the advisor", () => {
      currentMockContext = {
        ...mockContext,
        existingPlan: draftPlan as GraduationPlanContext["existingPlan"],
      };
      render(
        <MemoryRouter initialEntries={["/graduation-plan?student=student123"]}>
          <GraduationPlanPage />
        </MemoryRouter>,
      );

      const submitButton = screen.getByRole("button", { name: "Submit plan" });
      expect((submitButton as HTMLButtonElement).disabled).toBe(false);

      fireEvent.click(submitButton);
      expect(mockSubmitMutate).toHaveBeenCalledWith(
        { planId: "planDraft1", studentUserId: "student123" },
        expect.anything(),
      );
    });

    it("does not offer to submit while a remaining course is unassigned", () => {
      currentMockContext = {
        ...mockContext,
        approvedExitExam: null,
        existingPlan: {
          ...draftPlan,
          exitExamCourseCode: null,
        } as GraduationPlanContext["existingPlan"],
      };
      render(
        <MemoryRouter initialEntries={["/graduation-plan?student=student123"]}>
          <GraduationPlanPage />
        </MemoryRouter>,
      );

      // Incomplete draft: no "Submit plan" yet; the primary button is a disabled update.
      expect(screen.queryByRole("button", { name: "Submit plan" })).toBeNull();
      const updateButton = screen.getByRole("button", { name: "Update graduation plan" });
      expect((updateButton as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(updateButton);
      expect(mockSubmitMutate).not.toHaveBeenCalled();
    });
  });

  it("displays an error and prompts for appropriate limit when approved limit exceeds 34", () => {
    render(
      <MemoryRouter initialEntries={["/graduation-plan?student=student123"]}>
        <GraduationPlanPage />
      </MemoryRouter>,
    );

    const limitInput = screen.getByLabelText("Approved credit limit");
    fireEvent.change(limitInput, { target: { value: "36" } });

    expect(screen.getByRole("alert").textContent).toContain(
      "Approved credit limit cannot exceed 34 credit hours. Please enter an appropriate credit hour limit.",
    );
    expect(
      screen.getAllByText(
        "Approved credit limit cannot exceed 34 credit hours. Please enter an appropriate credit hour limit.",
      ),
    ).toHaveLength(2);

    const createButton = screen.getByRole("button", { name: "Create graduation plan" });
    expect((createButton as HTMLButtonElement).disabled).toBe(true);
  });

  it("filters assignable courses by term season and excludes already selected courses", () => {
    render(
      <MemoryRouter initialEntries={["/graduation-plan?student=student123"]}>
        <GraduationPlanPage />
      </MemoryRouter>,
    );

    // Uncheck exit exam so CSEN 701 (which is spring only) becomes a normal remaining candidate
    const exitCheckbox = screen.getByLabelText("Replace with Exit Exam");
    fireEvent.click(exitCheckbox);

    // Term 1 is Winter: CSEN 601 is offered in winter and spring, CSEN 701 is spring-only
    const winterSelect = screen.getByLabelText(/Select course to assign to Winter 2026\/2027/);
    const winterOptions = Array.from(winterSelect.querySelectorAll("option")).map((o) => o.value);

    // CSEN 601 (winter offering) must be present
    expect(winterOptions).toContain("CSEN 601");
    // CSEN 701 (spring offering only) must NOT be present in winter term
    expect(winterOptions).not.toContain("CSEN 701");

    // Assign CSEN 601 to Winter term
    fireEvent.change(winterSelect, { target: { value: "CSEN 601" } });

    // Once assigned, CSEN 601 must NO LONGER appear in the dropdown
    const updatedWinterOptions = Array.from(winterSelect.querySelectorAll("option")).map(
      (o) => o.value,
    );
    expect(updatedWinterOptions).not.toContain("CSEN 601");

    // Term 2 is Spring: CSEN 701 is offered in spring, but CSEN 601 is already assigned so it must NOT appear
    const springSelect = screen.getByLabelText(/Select course to assign to Spring 2026\/2027/);
    const springOptions = Array.from(springSelect.querySelectorAll("option")).map((o) => o.value);
    expect(springOptions).toContain("CSEN 701");
    expect(springOptions).not.toContain("CSEN 601");
  });

  describe("Update draft graduation plan", () => {
    it("updates an existing draft via 'Save as draft' (a complete draft offers to submit)", () => {
      currentMockContext = {
        ...mockContext,
        existingPlan: {
          id: "plan-abc-123",
          studentUserId: "student123",
          advisorUserId: "adv1", // Same as current user adv1
          status: "draft",
          terms: [
            {
              termId: null,
              season: "winter",
              academicYear: "2026/2027",
              courses: [
                {
                  code: "CSEN 601",
                  name: "Software Engineering",
                  creditHours: 4,
                  prerequisites: [],
                  offeringSeasons: ["winter", "spring"],
                },
              ],
              totalCreditHours: 4,
              maxCreditHours: 24,
            },
          ],
          totalCreditHours: 4,
          exitExamCourseCode: "CSEN 701",
          responseNote: null,
          submittedAt: null,
          decidedAt: null,
          decidedBy: null,
          createdAt: "2026-10-20T10:00:00.000Z",
          updatedAt: "2026-10-20T10:00:00.000Z",
        },
      };

      render(
        <MemoryRouter initialEntries={["/graduation-plan?student=student123"]}>
          <GraduationPlanPage />
        </MemoryRouter>,
      );

      // The draft is complete, so the primary action now offers to submit it
      //; editing is still available through "Save as draft".
      expect(screen.getByRole("button", { name: "Submit plan" })).toBeDefined();

      const saveDraftButton = screen.getByRole("button", { name: "Save as draft" });
      fireEvent.click(saveDraftButton);
      expect(mockUpdateMutate).toHaveBeenCalledWith(
        expect.objectContaining({
          planId: "plan-abc-123",
          input: expect.objectContaining({
            isDraft: true,
            exitExamCourseCode: "CSEN 701",
          }),
        }),
        expect.anything(),
      );
    });

    it("disables editing and submit button when plan is already submitted", () => {
      currentMockContext = {
        ...mockContext,
        existingPlan: {
          id: "plan-abc-123",
          studentUserId: "student123",
          advisorUserId: "adv1",
          status: "submitted", // Submitted!
          terms: [
            {
              termId: null,
              season: "winter",
              academicYear: "2026/2027",
              courses: [
                {
                  code: "CSEN 601",
                  name: "Software Engineering",
                  creditHours: 4,
                  prerequisites: [],
                  offeringSeasons: ["winter", "spring"],
                },
              ],
              totalCreditHours: 4,
              maxCreditHours: 24,
            },
          ],
          totalCreditHours: 4,
          exitExamCourseCode: "CSEN 701",
          responseNote: null,
          submittedAt: null,
          decidedAt: null,
          decidedBy: null,
          createdAt: "2026-10-20T10:00:00.000Z",
          updatedAt: "2026-10-20T10:00:00.000Z",
        },
      };

      render(
        <MemoryRouter initialEntries={["/graduation-plan?student=student123"]}>
          <GraduationPlanPage />
        </MemoryRouter>,
      );

      expect(screen.getByText("A submitted plan cannot be updated.")).toBeDefined();
      const planSubmittedBtn = screen.getByRole("button", { name: "Plan submitted" });
      expect((planSubmittedBtn as HTMLButtonElement).disabled).toBe(true);
    });

    it("disables editing when draft plan was created by another advisor", () => {
      currentMockContext = {
        ...mockContext,
        existingPlan: {
          id: "plan-abc-123",
          studentUserId: "student123",
          advisorUserId: "adv-other-999", // Different advisor!
          status: "draft",
          terms: [],
          totalCreditHours: 0,
          exitExamCourseCode: null,
          responseNote: null,
          submittedAt: null,
          decidedAt: null,
          decidedBy: null,
          createdAt: "2026-10-20T10:00:00.000Z",
          updatedAt: "2026-10-20T10:00:00.000Z",
        },
      };

      render(
        <MemoryRouter initialEntries={["/graduation-plan?student=student123"]}>
          <GraduationPlanPage />
        </MemoryRouter>,
      );

      expect(
        screen.getByText("This draft plan was created by another advisor and cannot be updated."),
      ).toBeDefined();
      const disabledBtn = screen.getByRole("button", { name: "Created by another advisor" });
      expect((disabledBtn as HTMLButtonElement).disabled).toBe(true);
    });
  });

  describe("Delete graduation plan", () => {
    it("renders Delete draft plan button when plan is draft and created by user", () => {
      currentMockContext = {
        ...mockContext,
        existingPlan: {
          id: "plan-abc-123",
          studentUserId: "student123",
          advisorUserId: "adv1", // Same advisor
          status: "draft",
          terms: [],
          totalCreditHours: 0,
          exitExamCourseCode: null,
          responseNote: null,
          submittedAt: null,
          decidedAt: null,
          decidedBy: null,
          createdAt: "2026-10-20T10:00:00.000Z",
          updatedAt: "2026-10-20T10:00:00.000Z",
        },
      };

      window.confirm = vi.fn(() => true);

      render(
        <MemoryRouter initialEntries={["/graduation-plan?student=student123"]}>
          <GraduationPlanPage />
        </MemoryRouter>,
      );

      const deleteBtn = screen.getByRole("button", { name: "Delete draft plan" });
      expect(deleteBtn).toBeDefined();

      fireEvent.click(deleteBtn);
      expect(window.confirm).toHaveBeenCalled();
      expect(mockDeleteMutate).toHaveBeenCalledWith(
        expect.objectContaining({
          planId: "plan-abc-123",
          studentUserId: "student123",
        }),
        expect.anything(),
      );
    });

    it("does not render Delete draft plan button when plan is submitted", () => {
      currentMockContext = {
        ...mockContext,
        existingPlan: {
          id: "plan-abc-123",
          studentUserId: "student123",
          advisorUserId: "adv1",
          status: "submitted",
          terms: [],
          totalCreditHours: 4,
          exitExamCourseCode: null,
          responseNote: null,
          submittedAt: null,
          decidedAt: null,
          decidedBy: null,
          createdAt: "2026-10-20T10:00:00.000Z",
          updatedAt: "2026-10-20T10:00:00.000Z",
        },
      };

      render(
        <MemoryRouter initialEntries={["/graduation-plan?student=student123"]}>
          <GraduationPlanPage />
        </MemoryRouter>,
      );

      expect(screen.queryByRole("button", { name: "Delete draft plan" })).toBeNull();
    });

    it("does not render Delete draft plan button when created by another advisor", () => {
      currentMockContext = {
        ...mockContext,
        existingPlan: {
          id: "plan-abc-123",
          studentUserId: "student123",
          advisorUserId: "adv-other-999",
          status: "draft",
          terms: [],
          totalCreditHours: 0,
          exitExamCourseCode: null,
          responseNote: null,
          submittedAt: null,
          decidedAt: null,
          decidedBy: null,
          createdAt: "2026-10-20T10:00:00.000Z",
          updatedAt: "2026-10-20T10:00:00.000Z",
        },
      };

      render(
        <MemoryRouter initialEntries={["/graduation-plan?student=student123"]}>
          <GraduationPlanPage />
        </MemoryRouter>,
      );

      expect(screen.queryByRole("button", { name: "Delete draft plan" })).toBeNull();
    });
  });

  describe("Exit exam request", () => {
    const failedCourse = {
      code: "CSEN 701",
      name: "Distributed Systems",
      creditHours: 4,
      prerequisites: ["CSEN 602"],
      offeringSeasons: ["summer"] as Array<"winter" | "spring" | "summer">,
    };

    // The plan rows are the placement window for the exit-exam eligibility, so
    // these tests use a term list without a summer row to make the summer-only
    // failed course unplaceable.
    const winterSpringTerms = [
      { name: "Winter 2026", academicYear: "2026/2027", season: "winter" as const },
      { name: "Spring 2027", academicYear: "2026/2027", season: "spring" as const },
    ];

    function renderPage() {
      return render(
        <MemoryRouter initialEntries={["/graduation-plan?student=student123"]}>
          <GraduationPlanPage />
        </MemoryRouter>,
      );
    }

    it("hides the exit exam panel when there are no failed remaining courses", () => {
      renderPage();
      expect(screen.queryByRole("heading", { name: "Exit exam" })).toBeNull();
    });

    it("shows the eligible failed course and why it cannot be placed", () => {
      currentMockContext = {
        ...mockContext,
        approvedExitExam: null,
        failedRemainingCourses: [failedCourse],
        exitExamEligibility: {
          eligible: true,
          blockedReason: null,
          unplaceableReasons: [
            "Course CSEN 701 is not offered in any of the next terms (Winter 2026, Spring 2027).",
          ],
        },
        exitExamRequest: null,
        availableTerms: winterSpringTerms,
      };

      renderPage();

      expect(screen.getByRole("heading", { name: "Exit exam" })).toBeDefined();
      expect(screen.getAllByText("Distributed Systems").length).toBeGreaterThan(0);
      expect(
        screen.getByText(/Course CSEN 701 is not offered in any of the next terms/),
      ).toBeDefined();
      expect(screen.getByRole("button", { name: "Request exit exam" })).toBeDefined();
    });

    it("submits an exit-exam request with the course and the advisor's explanation", () => {
      currentMockContext = {
        ...mockContext,
        approvedExitExam: null,
        failedRemainingCourses: [failedCourse],
        exitExamEligibility: {
          eligible: true,
          blockedReason: null,
          unplaceableReasons: [
            "Course CSEN 701 is not offered in any of the next terms (Winter 2026, Spring 2027).",
          ],
        },
        exitExamRequest: null,
        availableTerms: winterSpringTerms,
      };

      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Request exit exam" }));

      const dialog = screen.getByRole("dialog");
      expect(dialog.textContent).toContain("CSEN 701");

      // The submit button stays disabled until the explanation is long enough.
      const submitButton = screen.getByRole("button", {
        name: "Submit exit-exam request",
      }) as HTMLButtonElement;
      expect(submitButton.disabled).toBe(true);

      fireEvent.change(screen.getByLabelText(/Why cannot this course be placed/), {
        target: { value: "The course is not offered in any remaining term." },
      });
      fireEvent.click(submitButton);

      expect(mockRequestExitExamMutate).toHaveBeenCalledWith(
        {
          studentUserId: "student123",
          input: {
            courseCode: "CSEN 701",
            reason: "The course is not offered in any remaining term.",
            planTerms: [
              { season: "winter", academicYear: "2026/2027" },
              { season: "spring", academicYear: "2026/2027" },
            ],
          },
        },
        expect.objectContaining({ onSuccess: expect.any(Function) }),
      );
    });

    it("shows a pending request and hides the request button while it awaits a decision", () => {
      currentMockContext = {
        ...mockContext,
        approvedExitExam: null,
        failedRemainingCourses: [failedCourse],
        exitExamEligibility: {
          eligible: true,
          blockedReason: null,
          unplaceableReasons: [
            "Course CSEN 701 is not offered in any of the next terms (Winter 2026, Spring 2027).",
          ],
        },
        exitExamRequest: {
          id: "req-1",
          studentUserId: "student123",
          advisorUserId: "adv1",
          courseCode: "CSEN 701",
          course: failedCourse,
          status: "pending",
          reason: "The course is not offered in any remaining term.",
          responseNote: null,
          createdAt: "2026-11-08T09:00:00.000Z",
          decidedAt: null,
          decidedBy: null,
        },
        availableTerms: winterSpringTerms,
      };

      renderPage();

      expect(screen.getByText("Pending")).toBeDefined();
      expect(screen.getByText(/The course is not offered in any remaining term/)).toBeDefined();
      expect(screen.queryByRole("button", { name: "Request exit exam" })).toBeNull();
    });

    it("shows a rejected request with the coordinator response and allows re-requesting", () => {
      currentMockContext = {
        ...mockContext,
        approvedExitExam: null,
        failedRemainingCourses: [failedCourse],
        exitExamEligibility: {
          eligible: true,
          blockedReason: null,
          unplaceableReasons: [
            "Course CSEN 701 is not offered in any of the next terms (Winter 2026, Spring 2027).",
          ],
        },
        exitExamRequest: {
          id: "req-1",
          studentUserId: "student123",
          advisorUserId: "adv1",
          courseCode: "CSEN 701",
          course: failedCourse,
          status: "rejected",
          reason: "The course is not offered in any remaining term.",
          responseNote: "Please place the course in Summer 2027 instead.",
          createdAt: "2026-11-08T09:00:00.000Z",
          decidedAt: "2026-11-09T10:00:00.000Z",
          decidedBy: "coordinator-1",
        },
        availableTerms: winterSpringTerms,
      };

      renderPage();

      expect(screen.getByText("Rejected")).toBeDefined();
      expect(
        screen.getByText("Coordinator response: Please place the course in Summer 2027 instead."),
      ).toBeDefined();
      expect(screen.getByRole("button", { name: "Request exit exam" })).toBeDefined();
    });

    it("shows the blocking reason when the student is not eligible", () => {
      currentMockContext = {
        ...mockContext,
        approvedExitExam: null,
        failedRemainingCourses: [failedCourse],
        exitExamEligibility: {
          eligible: false,
          blockedReason:
            "Course CSEN 701 can still be placed in the next Winter, Spring or Summer term. Assign it to a term instead of requesting an exit exam.",
          unplaceableReasons: [],
        },
        exitExamRequest: null,
      };

      renderPage();

      expect(
        screen.getByText(/can still be placed in the next Winter, Spring or Summer term/),
      ).toBeDefined();
      expect(screen.queryByRole("button", { name: "Request exit exam" })).toBeNull();
    });

    it("toggles the exit-exam option when the advisor removes a plan term row", () => {
      currentMockContext = {
        ...mockContext,
        approvedExitExam: null,
        failedRemainingCourses: [failedCourse],
        exitExamEligibility: {
          eligible: false,
          blockedReason:
            "Course CSEN 701 can still be placed in the next Winter, Spring or Summer term. Assign it to a term instead of requesting an exit exam.",
          unplaceableReasons: [],
        },
        exitExamRequest: null,
      };

      renderPage();

      // The default rows include Summer 2027, so the summer-only course is
      // still placeable and the request button stays hidden.
      expect(
        screen.getByText(/can still be placed in the next Winter, Spring or Summer term/),
      ).toBeDefined();
      expect(screen.queryByRole("button", { name: "Request exit exam" })).toBeNull();

      // Remove the summer term row (the third default row).
      fireEvent.click(screen.getAllByText("Remove term")[2]!);

      // Without a summer row the course cannot be placed, so the advisor can
      // request an exit exam.
      expect(screen.getByRole("button", { name: "Request exit exam" })).toBeDefined();
      expect(
        screen.getByText(/Course CSEN 701 is not offered in any of the next terms/),
      ).toBeDefined();
    });
  });

  describe("Exit exam decision", () => {
    const failedCourse = {
      code: "CSEN 701",
      name: "Distributed Systems",
      creditHours: 4,
      prerequisites: ["CSEN 602"],
      offeringSeasons: ["summer"] as Array<"winter" | "spring" | "summer">,
    };

    const pendingRequest = {
      id: "req-1",
      studentUserId: "student123",
      advisorUserId: "adv1",
      courseCode: "CSEN 701",
      course: failedCourse,
      status: "pending" as const,
      reason: "The course is not offered in any remaining term.",
      responseNote: null,
      createdAt: "2026-11-08T09:00:00.000Z",
      decidedAt: null,
      decidedBy: null,
    };

    function pendingContext() {
      return {
        ...mockContext,
        approvedExitExam: null,
        failedRemainingCourses: [failedCourse],
        exitExamEligibility: {
          eligible: true,
          blockedReason: null,
          unplaceableReasons: [
            "Course CSEN 701 is not offered in any of the next terms (Winter 2026, Spring 2027).",
          ],
        },
        exitExamRequest: pendingRequest,
      };
    }

    function renderPage() {
      return render(
        <MemoryRouter initialEntries={["/graduation-plan?student=student123"]}>
          <GraduationPlanPage />
        </MemoryRouter>,
      );
    }

    it("lets a coordinator approve a pending request with a response note", () => {
      currentMockAccount = { id: "coord1", role: "coordinator", fullName: "Dr. Coordinator" };
      currentMockContext = pendingContext();

      renderPage();

      // The coordinator sees both decision buttons on the pending request.
      expect(screen.getByRole("button", { name: "Approve" })).toBeDefined();
      expect(screen.getByRole("button", { name: "Reject" })).toBeDefined();

      fireEvent.click(screen.getByRole("button", { name: "Approve" }));

      const dialog = screen.getByRole("dialog");
      expect(dialog.textContent).toContain("CSEN 701");
      expect(dialog.textContent).toContain("The course is not offered in any remaining term.");
      expect(dialog.textContent).toContain(
        "On approval, the course can be represented in the graduation plan by an exit exam.",
      );

      // The submit button stays disabled until a response note is entered.
      const submitButton = screen.getByRole("button", {
        name: "Approve exit exam",
      }) as HTMLButtonElement;
      expect(submitButton.disabled).toBe(true);

      fireEvent.change(screen.getByLabelText(/^Response note$/), {
        target: { value: "Covered by the exit exam." },
      });
      expect(submitButton.disabled).toBe(false);

      fireEvent.click(submitButton);

      expect(mockDecideExitExamMutate).toHaveBeenCalledWith(
        {
          studentUserId: "student123",
          requestId: "req-1",
          input: { decision: "approved", responseNote: "Covered by the exit exam." },
        },
        expect.objectContaining({ onSuccess: expect.any(Function) }),
      );
    });

    it("lets a coordinator reject a pending request with the rejection consequence", () => {
      currentMockAccount = { id: "coord1", role: "coordinator", fullName: "Dr. Coordinator" };
      currentMockContext = pendingContext();

      renderPage();

      fireEvent.click(screen.getByRole("button", { name: "Reject" }));

      const dialog = screen.getByRole("dialog");
      expect(dialog.textContent).toContain(
        "On rejection, the Advisor must place the course in a valid term before submitting the plan.",
      );

      fireEvent.change(screen.getByLabelText(/^Response note$/), {
        target: { value: "Please place the course in Summer 2027 instead." },
      });
      fireEvent.click(screen.getByRole("button", { name: "Reject exit exam" }));

      expect(mockDecideExitExamMutate).toHaveBeenCalledWith(
        {
          studentUserId: "student123",
          requestId: "req-1",
          input: {
            decision: "rejected",
            responseNote: "Please place the course in Summer 2027 instead.",
          },
        },
        expect.objectContaining({ onSuccess: expect.any(Function) }),
      );
    });

    it("does not show decision buttons to an advisor for a pending request", () => {
      currentMockAccount = { id: "adv1", role: "advisor", fullName: "Dr. Karim" };
      currentMockContext = pendingContext();

      renderPage();

      expect(screen.getByText("Pending")).toBeDefined();
      expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
    });
  });

  describe("Plan decision", () => {
    function planWithStatus(
      status: "submitted" | "accepted" | "rejected",
      responseNote: string | null = null,
    ) {
      return {
        id: "plan-1",
        studentUserId: "student123",
        advisorUserId: "adv1",
        status,
        terms: [
          {
            termId: null,
            season: "winter" as const,
            academicYear: "2026/2027",
            courses: [
              {
                code: "CSEN 601",
                name: "Software Engineering",
                creditHours: 4,
                prerequisites: [],
                offeringSeasons: ["winter", "spring"] as Array<"winter" | "spring" | "summer">,
              },
            ],
            totalCreditHours: 4,
            maxCreditHours: 24,
          },
        ],
        totalCreditHours: 4,
        exitExamCourseCode: null,
        exitExamCourse: null,
        responseNote,
        submittedAt: "2026-11-03T09:00:00.000Z",
        decidedAt: status === "submitted" ? null : "2026-11-09T10:00:00.000Z",
        decidedBy: status === "submitted" ? null : "coord1",
        createdAt: "2026-11-01T12:00:00.000Z",
        updatedAt: "2026-11-01T12:00:00.000Z",
      };
    }

    function planContext(plan: NonNullable<GraduationPlanContext["existingPlan"]>) {
      return {
        ...mockContext,
        approvedExitExam: null,
        exitExamRequest: null,
        existingPlan: plan,
      };
    }

    function renderPage() {
      return render(
        <MemoryRouter initialEntries={["/graduation-plan?student=student123"]}>
          <GraduationPlanPage />
        </MemoryRouter>,
      );
    }

    it("lets a coordinator accept a submitted plan with a response note", () => {
      currentMockAccount = { id: "coord1", role: "coordinator", fullName: "Dr. Coordinator" };
      currentMockContext = planContext(planWithStatus("submitted"));

      renderPage();

      expect(screen.getByText(/Awaiting your decision/)).toBeDefined();
      expect(screen.getByRole("button", { name: "Accept plan" })).toBeDefined();
      expect(screen.getByRole("button", { name: "Reject plan" })).toBeDefined();

      fireEvent.click(screen.getByRole("button", { name: "Accept plan" }));

      const dialog = screen.getByRole("dialog");
      expect(dialog.textContent).toContain(
        "Acceptance confirms that the student can complete the remaining graduation requirements within one year.",
      );

      // The submit button stays disabled until a response note is entered.
      const submitButton = screen.getByRole("button", {
        name: "Accept graduation plan",
      }) as HTMLButtonElement;
      expect(submitButton.disabled).toBe(true);

      fireEvent.change(screen.getByLabelText(/^Response note$/), {
        target: { value: "The student can finish the remaining requirements within one year." },
      });
      expect(submitButton.disabled).toBe(false);

      fireEvent.click(submitButton);

      expect(mockDecidePlanMutate).toHaveBeenCalledWith(
        {
          planId: "plan-1",
          input: {
            decision: "accepted",
            responseNote: "The student can finish the remaining requirements within one year.",
          },
        },
        expect.objectContaining({ onSuccess: expect.any(Function) }),
      );
    });

    it("lets a coordinator reject a submitted plan with the rejection consequence", () => {
      currentMockAccount = { id: "coord1", role: "coordinator", fullName: "Dr. Coordinator" };
      currentMockContext = planContext(planWithStatus("submitted"));

      renderPage();

      fireEvent.click(screen.getByRole("button", { name: "Reject plan" }));

      const dialog = screen.getByRole("dialog");
      expect(dialog.textContent).toContain(
        "Rejection returns the plan to its creating Advisor as a private draft that can be corrected and resubmitted.",
      );

      fireEvent.change(screen.getByLabelText(/^Response note$/), {
        target: { value: "CSEN 701 must be moved to a term it is actually offered in." },
      });
      fireEvent.click(screen.getByRole("button", { name: "Reject graduation plan" }));

      expect(mockDecidePlanMutate).toHaveBeenCalledWith(
        {
          planId: "plan-1",
          input: {
            decision: "rejected",
            responseNote: "CSEN 701 must be moved to a term it is actually offered in.",
          },
        },
        expect.objectContaining({ onSuccess: expect.any(Function) }),
      );
    });

    it("shows the rejection note and returns the plan to the advisor as an editable draft", () => {
      currentMockAccount = { id: "adv1", role: "advisor", fullName: "Dr. Karim" };
      currentMockContext = planContext(
        planWithStatus("rejected", "CSEN 701 must be moved to a term it is actually offered in."),
      );

      renderPage();

      expect(screen.getByText(/Rejected by the Coordinator/)).toBeDefined();
      expect(
        screen.getByText(
          "Coordinator's response: CSEN 701 must be moved to a term it is actually offered in.",
        ),
      ).toBeDefined();

      // The rejected plan behaves as a private draft: the creating advisor can
      // correct and delete it, and no decision buttons are shown.
      expect(screen.getByRole("button", { name: "Delete draft plan" })).toBeDefined();
      expect(screen.queryByRole("button", { name: "Accept plan" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Reject plan" })).toBeNull();
    });

    it("shows the acceptance note and no decision buttons for an accepted plan", () => {
      currentMockAccount = { id: "coord1", role: "coordinator", fullName: "Dr. Coordinator" };
      currentMockContext = planContext(planWithStatus("accepted", "Looks feasible within a year."));

      renderPage();

      expect(screen.getByText(/Accepted by the Coordinator/)).toBeDefined();
      expect(
        screen.getByText("Coordinator's response: Looks feasible within a year."),
      ).toBeDefined();
      expect(screen.queryByRole("button", { name: "Accept plan" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Reject plan" })).toBeNull();
    });
  });
});
