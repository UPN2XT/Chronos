// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StandardScheduleTemplatesPage } from "./StandardScheduleTemplatesPage";
import { selectTemplateOfferingGroup, templateOfferingGroups } from "./template-creation-form";
import type { StandardScheduleTemplate, TemplateCreationOptions } from "./queries";
const { get, post, put, account } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  account: vi.fn(),
}));
vi.mock("../../shared/api/client", () => ({ apiClient: { GET: get, POST: post, PUT: put } }));
vi.mock("../accounts/session", () => ({ useAccount: account }));

const term = {
  id: "c31000000000000000000001",
  name: "Winter 2026",
  academicYear: "2026/2027",
  season: "winter" as const,
  timezone: "Africa/Cairo" as const,
  startsAt: "2026-01-01T00:00:00Z",
  endsAt: "2026-04-30T00:00:00Z",
  teachingStartsAt: "2026-01-10T00:00:00Z",
  teachingEndsAt: "2026-04-20T00:00:00Z",
  advisingDeadline: "2026-01-05T00:00:00Z",
  swapDeadline: "2026-01-20T00:00:00Z",
};
const slot = {
  id: "lecture-1-1",
  component: "lecture" as const,
  groupNumber: "1",
  sessionNumber: 1,
  day: 0,
  startTime: "08:30",
  endTime: "10:00",
  room: "C1",
  instructor: "Dr. Smith",
  maximumCapacity: 100,
  assignedStudentCount: 10,
  remainingCapacity: 90,
};
const offering: TemplateCreationOptions["offerings"][number] = {
  id: "offering-1",
  academicTermId: term.id,
  academicTerm: {
    id: term.id,
    name: term.name,
    academicYear: term.academicYear,
    season: term.season,
  },
  course: {
    code: "CSEN 601",
    name: "Architecture",
    creditHours: 6,
    courseType: "core",
    faculty: "MET",
  },
  revision: 3,
  published: true,
  slotCount: 5,
  maximumCapacity: 500,
  assignedStudentCount: 50,
  remainingCapacity: 450,
  instructors: ["Dr. Smith"],
  eligibleGroups: [{ major: "CS", semester: 6 }],
  slots: [
    slot,
    { ...slot, id: "lecture-1-2", sessionNumber: 2, day: 1 },
    { ...slot, id: "lecture-2-1", groupNumber: "2", day: 2 },
    { ...slot, id: "lecture-2-2", groupNumber: "2", sessionNumber: 2, day: 3 },
    { ...slot, id: "tutorial-1-1", component: "tutorial", day: 4 },
  ],
};
const created: StandardScheduleTemplate = {
  id: "template-1",
  academicTermId: term.id,
  major: "CS",
  semester: 6,
  groupNumber: "2",
  published: true,
  assignments: [
    {
      courseCode: "CSEN 601",
      offeringRevision: 3,
      slotIds: ["lecture-2-1", "lecture-2-2", "tutorial-1-1"],
    },
  ],
};
const success = (data: unknown) => ({ data, response: new Response(null, { status: 200 }) });
let cache: QueryClient;
let templates: StandardScheduleTemplate[];
beforeEach(() => {
  cache = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  get.mockReset();
  post.mockReset();
  put.mockReset();
  account.mockReset();
  templates = [];
  account.mockReturnValue({ data: { role: "coordinator" }, isPending: false, isError: false });
  get.mockImplementation(async (path, options) =>
    success(
      path.endsWith("creation-options")
        ? { terms: [term], offerings: options.params.query.academicTermId ? [offering] : [] }
        : templates,
    ),
  );
  put.mockImplementation(async () => success(created));
  post.mockImplementation(async () => {
    templates = [created];
    return success(created);
  });
});
afterEach(() => {
  cleanup();
  cache.clear();
});
function show() {
  return render(
    <MemoryRouter>
      <QueryClientProvider client={cache}>
        <StandardScheduleTemplatesPage />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
async function openForm() {
  show();
  fireEvent.click(screen.getByRole("button", { name: "Create template" }));
  await screen.findByRole("option", { name: "Winter 2026 · 2026/2027" });
}
async function chooseScope() {
  fireEvent.change(screen.getByLabelText("Academic term"), { target: { value: term.id } });
  fireEvent.change(screen.getByLabelText("Major"), { target: { value: "CS" } });
  fireEvent.change(screen.getByLabelText("Semester"), { target: { value: "6" } });
  fireEvent.change(screen.getByLabelText("Study group"), { target: { value: " 2 " } });
  await screen.findByRole("option", { name: "CSEN 601 · Architecture" });
}
function addCourse() {
  fireEvent.change(screen.getByLabelText("Published course"), { target: { value: "CSEN 601" } });
  fireEvent.click(screen.getByRole("button", { name: "Add course" }));
}
function chooseGroups() {
  fireEvent.change(screen.getByLabelText("lecture group for CSEN 601"), { target: { value: "2" } });
  fireEvent.change(screen.getByLabelText("tutorial group for CSEN 601"), {
    target: { value: "1" },
  });
}

describe("Standard template creation flow", () => {
  it("includes every session of a teaching group while preserving other components", () => {
    expect(
      templateOfferingGroups(offering, "lecture").map(([group, slots]) => [group, slots.length]),
    ).toEqual([
      ["1", 2],
      ["2", 2],
    ]);
    const result = selectTemplateOfferingGroup(
      {
        courseCode: offering.course.code,
        offeringRevision: 1,
        slotIds: ["tutorial-1-1", "lecture-1-1", "lecture-1-2"],
      },
      offering,
      "lecture",
      "2",
    );
    expect(result).toEqual({
      courseCode: "CSEN 601",
      offeringRevision: 3,
      slotIds: ["tutorial-1-1", "lecture-2-1", "lecture-2-2"],
    });
  });
  it("edits groups using readable choices and sends current revision and all group sessions", async () => {
    templates = [created];
    show();
    fireEvent.click(await screen.findByRole("button", { name: /CS · Semester 6 · Group 2/ }));
    await screen.findByLabelText("lecture group for CSEN 601");
    fireEvent.change(screen.getByLabelText("lecture group for CSEN 601"), {
      target: { value: "1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save template" }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith("/api/schedules/standard-templates", {
        body: {
          academicTermId: term.id,
          major: "CS",
          semester: 6,
          groupNumber: "2",
          assignments: [
            {
              courseCode: "CSEN 601",
              offeringRevision: 3,
              slotIds: ["tutorial-1-1", "lecture-1-1", "lecture-1-2"],
            },
          ],
        },
      }),
    );
  });
  it("requires a changed offering to be reviewed and groups reselected before saving", async () => {
    templates = [
      {
        ...created,
        assignments: [{ courseCode: "CSEN 601", offeringRevision: 2, slotIds: ["old-slot"] }],
      },
    ];
    show();
    fireEvent.click(await screen.findByRole("button", { name: /CS · Semester 6 · Group 2/ }));
    const review = await screen.findByRole("button", { name: "Review CSEN 601" });
    const save = screen.getByRole("button", { name: "Save template" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(review);
    expect((screen.getByLabelText("lecture group for CSEN 601") as HTMLSelectElement).value).toBe(
      "",
    );
    expect((screen.getByLabelText("tutorial group for CSEN 601") as HTMLSelectElement).value).toBe(
      "",
    );
    fireEvent.click(save);
    expect(put).not.toHaveBeenCalled();
    chooseGroups();
    fireEvent.click(save);
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith("/api/schedules/standard-templates", {
        body: {
          academicTermId: term.id,
          major: "CS",
          semester: 6,
          groupNumber: "2",
          assignments: created.assignments,
        },
      }),
    );
  });
  it("filters the template list by readable scope and marks the selected template", async () => {
    templates = [created, { ...created, id: "template-2", groupNumber: "3", published: false }];
    show();
    const groupTwo = await screen.findByRole("button", { name: /CS · Semester 6 · Group 2/ });
    expect(screen.getByRole("button", { name: /Group 3/ })).toBeTruthy();
    expect(screen.getByText("No template selected")).toBeTruthy();
    fireEvent.click(groupTwo);
    expect(groupTwo.getAttribute("aria-pressed")).toBe("true");
    await screen.findByLabelText("lecture group for CSEN 601");
    fireEvent.change(screen.getByLabelText("Filter templates"), { target: { value: "group 3" } });
    expect(screen.queryByRole("button", { name: /Group 2/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Group 3/ }).textContent).toContain("Unpublished");
    expect(screen.getByText("1 of 2")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Filter templates"), { target: { value: "DMET" } });
    expect(screen.getByText(/No templates match/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filter" }));
    expect(screen.getAllByRole("button", { name: /CS · Semester 6/ })).toHaveLength(2);
  });
  it("does not redirect or fetch coordinator data while session is loading", () => {
    account.mockReturnValue({ isPending: true, isError: false });
    show();
    expect(get).not.toHaveBeenCalled();
    expect(screen.queryByText("Schedule templates")).toBeNull();
  });
  it("hides creation and never fetches its choices for another role", () => {
    account.mockReturnValue({ data: { role: "advisor" }, isPending: false, isError: false });
    show();
    expect(get).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Create template" })).toBeNull();
  });
  it("creates from readable term choices and published groups, then returns to the template list", async () => {
    await openForm();
    await chooseScope();
    addCourse();
    chooseGroups();
    expect(screen.getByRole("option", { name: /Group 2 · Tue 08:30/ }).textContent).toContain(
      "Wed 08:30",
    );
    fireEvent.click(screen.getByRole("button", { name: "Create template" }));
    await screen.findByText("Standard schedule template created. Ready for group assignment.");
    expect(
      screen.queryByRole("heading", { name: "Create a standard schedule template" }),
    ).toBeNull();
    expect(screen.getByRole("heading", { name: "Select a template" })).toBeTruthy();
    expect(post).toHaveBeenCalledWith("/api/schedules/standard-templates", {
      body: {
        academicTermId: term.id,
        major: "CS",
        semester: 6,
        groupNumber: "2",
        assignments: created.assignments,
      },
    });
    expect(get.mock.calls.every(([path]) => path.startsWith("/api/schedules/"))).toBe(true);
  });
  it("uses the selected Coordinator scope and discards course choices when major changes", async () => {
    await openForm();
    await chooseScope();
    addCourse();
    chooseGroups();
    expect(get).toHaveBeenCalledWith("/api/schedules/standard-templates/creation-options", {
      params: { query: { academicTermId: term.id, major: "CS", semester: 6 } },
    });
    fireEvent.change(screen.getByLabelText("Major"), { target: { value: "DMET" } });
    expect(screen.queryByLabelText("lecture group for CSEN 601")).toBeNull();
    expect(screen.getByRole("button", { name: "Create template" }).hasAttribute("disabled")).toBe(
      true,
    );
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith("/api/schedules/standard-templates/creation-options", {
        params: { query: { academicTermId: term.id, major: "DMET", semester: 6 } },
      }),
    );
  });
  it("disables empty creation, prevents duplicate courses, and supports removal", async () => {
    await openForm();
    expect(screen.getByRole("button", { name: "Create template" }).hasAttribute("disabled")).toBe(
      true,
    );
    await chooseScope();
    addCourse();
    expect(screen.queryByRole("option", { name: "CSEN 601 · Architecture" })).toBeNull();
    expect(screen.getByRole("button", { name: "Create template" }).hasAttribute("disabled")).toBe(
      true,
    );
    chooseGroups();
    expect(screen.getByRole("button", { name: "Create template" }).hasAttribute("disabled")).toBe(
      false,
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove CSEN 601" }));
    expect(screen.getByRole("button", { name: "Create template" }).hasAttribute("disabled")).toBe(
      true,
    );
    expect(screen.getByRole("option", { name: "CSEN 601 · Architecture" })).toBeTruthy();
  });
  it("retains input and shows server duplicate/academic errors for correction", async () => {
    await openForm();
    await chooseScope();
    addCourse();
    chooseGroups();
    post.mockResolvedValue({
      error: { message: "A template already exists for this study group." },
      response: new Response(null, { status: 409 }),
    });
    fireEvent.click(screen.getByRole("button", { name: "Create template" }));
    expect((await screen.findByRole("alert")).textContent).toContain("already exists");
    expect((screen.getByLabelText("Study group") as HTMLInputElement).value).toBe(" 2 ");
    expect((screen.getByLabelText("lecture group for CSEN 601") as HTMLSelectElement).value).toBe(
      "2",
    );
    expect(
      screen.queryByText("Standard schedule template created. Ready for group assignment."),
    ).toBeNull();
  });
  it("cancels creation back to the list without posting", async () => {
    await openForm();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("heading", { name: "Select a template" })).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
  });
  it("shows empty published offerings and prevents creation", async () => {
    get.mockImplementation(async (path) =>
      success(path.endsWith("creation-options") ? { terms: [term], offerings: [] } : []),
    );
    await openForm();
    fireEvent.change(screen.getByLabelText("Academic term"), { target: { value: term.id } });
    fireEvent.change(screen.getByLabelText("Major"), { target: { value: "CS" } });
    fireEvent.change(screen.getByLabelText("Semester"), { target: { value: "6" } });
    await screen.findByText("No published offerings are eligible for this major and semester.");
    expect(screen.getByRole("button", { name: "Create template" }).hasAttribute("disabled")).toBe(
      true,
    );
  });
});
