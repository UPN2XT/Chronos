// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { StudentRosterTable } from "./StudentRosterTable";
import type { paths } from "../../../shared/api/schema";

afterEach(cleanup);
it("keeps table semantics and exposes a named, selected student action", () => {
  const select = vi.fn();
  const student = {
    id: "student-1",
    fullName: "Mariam Example",
    email: "mariam@student.chronos.example",
    studentId: "1",
    studentType: "advising-student",
    accountStatus: "active",
    major: "CS",
    currentSemester: 6,
    academicStanding: "good-academic-standing",
    assignedAdvisor: null,
    schedule: { status: "draft", blockingStep: null, updatedAt: null },
  } as paths["/api/accounts/students"]["get"]["responses"][200]["content"]["application/json"][number];
  const { rerender, container } = render(
    <StudentRosterTable students={[student]} selectedStudentId={null} onSelect={select} />,
  );
  const mobile = container.querySelector(".md\\:hidden") as HTMLElement;
  expect(within(mobile).getByText("mariam@student.chronos.example")).toBeTruthy();
  expect(within(mobile).getByText(/CS · Semester 6/)).toBeTruthy();
  expect(within(mobile).getByText("Draft")).toBeTruthy();
  expect(within(mobile).queryByText("Inactive")).toBeNull();
  expect(screen.getAllByRole("row")).toHaveLength(2);
  const button = within(screen.getByRole("table")).getByRole("button", {
    name: "View details for Mariam Example",
  });
  button.focus();
  expect(document.activeElement).toBe(button);
  fireEvent.click(button);
  expect(select).toHaveBeenCalledWith("student-1");
  rerender(
    <StudentRosterTable students={[student]} selectedStudentId="student-1" onSelect={select} />,
  );
  expect(button.getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("columnheader", { name: "Schedule status" })).toBeTruthy();
});
