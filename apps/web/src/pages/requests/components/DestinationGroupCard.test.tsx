// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DestinationGroupCard } from "./DestinationGroupCard";
import type { DestinationGroupSchedule } from "../../../shared/api/requests";

const group: DestinationGroupSchedule = {
  templateId: "template-1",
  groupNumber: "2",
  major: "CS",
  semester: 5,
  academicTermId: "term-1",
  courseCodes: ["CSEN 501"],
  daysOff: [5],
  sessions: [
    {
      id: "slot-1",
      courseCode: "CSEN 501",
      courseName: "Database Systems",
      component: "lecture",
      groupNumber: "2",
      sessionNumber: 1,
      day: 0,
      startTime: "08:30",
      endTime: "10:00",
      room: "C1.101",
      instructor: "Dr. Example",
    },
  ],
};
afterEach(cleanup);
it("keeps selection and session details available while changing display modes", () => {
  const select = vi.fn();
  render(<DestinationGroupCard group={group} onSelectionChange={select} />);
  fireEvent.click(screen.getByRole("checkbox", { name: "Request this group" }));
  expect(select).toHaveBeenCalledWith(true);
  expect(screen.queryByRole("button", { name: "Day list" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "View weekly schedule" }));
  expect(screen.getByText(/C1.101/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Day list" }));
  expect(screen.getByRole("button", { name: "Day list" }).getAttribute("aria-pressed")).toBe(
    "true",
  );
  expect(screen.getByText("Database Systems")).toBeTruthy();
  expect(screen.getByText("Dr. Example")).toBeTruthy();
});

it("renders multiple destination cards that share a group number without duplicate React keys", () => {
  const keyWarnings: string[] = [];
  const consoleError = vi.spyOn(console, "error").mockImplementation((...args) => {
    keyWarnings.push(args.map(String).join(" "));
  });
  const twin: DestinationGroupSchedule = {
    ...group,
    templateId: "template-2",
    groupNumber: "3",
    major: "DMET",
    sessions: group.sessions.map((session) => ({
      ...session,
      id: "slot-2",
      groupNumber: "3",
    })),
  };
  const first: DestinationGroupSchedule = {
    ...group,
    templateId: "template-1",
    groupNumber: "3",
  };
  render(
    <div>
      <DestinationGroupCard key={first.templateId} group={first} />
      <DestinationGroupCard key={twin.templateId} group={twin} />
    </div>,
  );
  expect(screen.getAllByRole("heading", { name: "Group 3" })).toHaveLength(2);
  expect(keyWarnings.some((message) => /same key/i.test(message))).toBe(false);
  consoleError.mockRestore();
});
