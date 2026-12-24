import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";
import { StandardScheduleTemplate } from "./model.js";
import { StudentSchedule } from "./model.js";
import { updateStandardScheduleTemplate } from "./standard-template-service.js";
import * as offeringService from "../offerings/service.js";
import * as courseService from "../courses/service.js";

let server: Server | undefined;

afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
  vi.restoreAllMocks();
});

const template = {
  id: "507f1f77bcf86cd799439001",
  academicTermId: "term-2026-fall",
  major: "CS",
  semester: 6,
  groupNumber: "2",
  published: false,
  assignments: [
    { courseCode: "CSEN 601", offeringRevision: 3, slotIds: ["lecture-1-1", "tutorial-1-1"] },
  ],
};

const update = {
  academicTermId: template.academicTermId,
  major: template.major,
  semester: template.semester,
  groupNumber: template.groupNumber,
  assignments: template.assignments,
};

function coordinatorAuth() {
  const user = {
    id: "coordinator-1",
    name: "Coordinator",
    email: "coordinator@chronos.example",
    role: "coordinator" as const,
    active: true,
  };
  return { api: { getSession: async () => ({ user }) } } as unknown as Auth;
}

async function startServer(
  auth: Auth,
  standardTemplates: { list: () => Promise<unknown>; update: (value: never) => Promise<unknown> },
) {
  server = createApp(auth, { standardTemplates: standardTemplates as never }).listen(
    0,
    "127.0.0.1",
  );
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const address = server.address() as { port: number };
  return `http://127.0.0.1:${address.port}`;
}

describe("Standard schedule template updates", () => {
  it("updates only the exact term, major, semester, and group and returns the new record", async () => {
    const session = {} as never;
    vi.spyOn(offeringService, "withOfferingMutation").mockImplementation(async (_termId, mutate) =>
      mutate(session),
    );
    vi.spyOn(StandardScheduleTemplate, "findOne").mockReturnValue({
      session: () => ({
        lean: async () => ({ _id: { toString: () => template.id }, ...template }),
      }),
    } as never);
    vi.spyOn(StudentSchedule, "exists").mockReturnValue({
      session: async () => null,
    } as never);
    vi.spyOn(courseService, "getCoursesByCodes").mockResolvedValue([
      {
        code: "CSEN 601",
        name: "Course",
        requiredSessions: { lecture: 1, tutorial: 1, lab: 0 },
      },
    ] as never);
    vi.spyOn(offeringService, "getTermOfferings").mockResolvedValue([
      {
        academicTermId: template.academicTermId,
        courseCode: "CSEN 601",
        published: true,
        revision: 3,
        eligibleGroups: [{ major: "CS", semester: 6 }],
        slots: [
          {
            id: "lecture-1-1",
            component: "lecture",
            groupNumber: "1",
            sessionNumber: 1,
            day: 0,
            startTime: "08:30",
            endTime: "10:00",
            room: "C1",
            maximumCapacity: 20,
            assignedStudentCount: 0,
          },
          {
            id: "tutorial-1-1",
            component: "tutorial",
            groupNumber: "1",
            sessionNumber: 1,
            day: 1,
            startTime: "10:00",
            endTime: "11:30",
            room: "C2",
            maximumCapacity: 20,
            assignedStudentCount: 0,
          },
        ],
      },
    ] as never);
    const lean = vi.fn().mockResolvedValue({
      _id: { toString: () => template.id },
      ...template,
    });
    const findOneAndUpdate = vi
      .spyOn(StandardScheduleTemplate, "findOneAndUpdate")
      .mockReturnValue({
        lean,
      } as unknown as ReturnType<typeof StandardScheduleTemplate.findOneAndUpdate>);

    const result = await updateStandardScheduleTemplate(update);

    expect(findOneAndUpdate).toHaveBeenCalledWith(
      {
        academicTermId: update.academicTermId,
        major: update.major,
        semester: update.semester,
        groupNumber: update.groupNumber,
      },
      { $set: { assignments: update.assignments } },
      { returnDocument: "after", runValidators: true, session },
    );
    expect(result).toEqual(template);
  });

  it("rejects edits while a student schedule references the template", async () => {
    const session = {} as never;
    vi.spyOn(offeringService, "withOfferingMutation").mockImplementation(async (_termId, mutate) =>
      mutate(session),
    );
    vi.spyOn(StandardScheduleTemplate, "findOne").mockReturnValue({
      session: () => ({
        lean: async () => ({ _id: { toString: () => template.id }, ...template }),
      }),
    } as never);
    vi.spyOn(StudentSchedule, "exists").mockReturnValue({
      session: async () => ({ _id: "schedule" }),
    } as never);
    const findOneAndUpdate = vi.spyOn(StandardScheduleTemplate, "findOneAndUpdate");

    await expect(updateStandardScheduleTemplate(update)).rejects.toMatchObject({ status: 409 });
    expect(findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("allows a Coordinator to list templates and update a template", async () => {
    const list = vi.fn(async () => [template]);
    const updateTemplate = vi.fn(async () => template);
    const baseUrl = await startServer(coordinatorAuth(), { list, update: updateTemplate });

    const listResponse = await fetch(`${baseUrl}/api/schedules/standard-templates`);
    const updateResponse = await fetch(`${baseUrl}/api/schedules/standard-templates`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(update),
    });

    expect(listResponse.status).toBe(200);
    expect(await listResponse.json()).toEqual([template]);
    expect(updateResponse.status).toBe(200);
    expect(await updateResponse.json()).toEqual(template);
    expect(updateTemplate).toHaveBeenCalledWith(update);
  });

  it("rejects non-Coordinator roles before listing or updating templates", async () => {
    const user = {
      id: "admin-1",
      name: "Administrator",
      email: "admin@chronos.example",
      role: "administrator" as const,
      active: true,
    };
    const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
    const list = vi.fn(async () => [template]);
    const updateTemplate = vi.fn(async () => template);
    const baseUrl = await startServer(auth, { list, update: updateTemplate });

    const listResponse = await fetch(`${baseUrl}/api/schedules/standard-templates`);
    const updateResponse = await fetch(`${baseUrl}/api/schedules/standard-templates`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(update),
    });

    expect(listResponse.status).toBe(403);
    expect(updateResponse.status).toBe(403);
    expect(list).not.toHaveBeenCalled();
    expect(updateTemplate).not.toHaveBeenCalled();
  });

  it("validates schedule assignment values before calling the update service", async () => {
    const list = vi.fn(async () => [template]);
    const updateTemplate = vi.fn(async () => template);
    const baseUrl = await startServer(coordinatorAuth(), { list, update: updateTemplate });

    const response = await fetch(`${baseUrl}/api/schedules/standard-templates`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...update, assignments: [{ courseCode: "", offeringRevision: 0 }] }),
    });

    expect(response.status).toBe(400);
    expect(updateTemplate).not.toHaveBeenCalled();
  });

  it("returns 404 when the selected compound-key template does not exist", async () => {
    const list = vi.fn(async () => [template]);
    const updateTemplate = vi.fn(async () => null);
    const baseUrl = await startServer(coordinatorAuth(), { list, update: updateTemplate });

    const response = await fetch(`${baseUrl}/api/schedules/standard-templates`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(update),
    });

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ message: "Standard schedule template not found." });
  });
});
