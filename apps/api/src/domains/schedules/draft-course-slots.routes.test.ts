import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import type { getAdvisingDraftCourseSlots } from "./draft-course-addition.js";

let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});

const studentId = "507f1f77bcf86cd799439011";
const offering: Awaited<ReturnType<typeof getAdvisingDraftCourseSlots>> = {
  id: "507f1f77bcf86cd799439012",
  academicTermId: "507f1f77bcf86cd799439013",
  academicTerm: {
    id: "507f1f77bcf86cd799439013",
    name: "Winter",
    academicYear: "2026/2027",
    season: "winter" as const,
  },
  course: {
    code: "CSEN 501",
    name: "Computer Networks",
    creditHours: 4,
    courseType: "core",
    faculty: "MET",
  },
  revision: 1,
  published: true,
  slotCount: 1,
  maximumCapacity: 20,
  assignedStudentCount: 17,
  remainingCapacity: 3,
  instructors: ["Dr. Networks"],
  eligibleGroups: [{ major: "CS", semester: 5 }],
  slots: [
    {
      id: "lec-1",
      component: "lecture",
      groupNumber: "1",
      sessionNumber: 1,
      day: 0,
      startTime: "08:30",
      endTime: "10:30",
      room: "C1.101",
      instructor: "Dr. Networks",
      maximumCapacity: 20,
      assignedStudentCount: 17,
      remainingCapacity: 3,
    },
  ],
};

async function start(role: string | null) {
  const getSlots = vi.fn<typeof getAdvisingDraftCourseSlots>(async () => offering);
  const auth = {
    api: {
      getSession: async () =>
        role
          ? {
              user: {
                id: `${role}-user`,
                name: role,
                email:
                  role === "normal-student" || role === "advising-student"
                    ? `${role}@student.chronos.example`
                    : `${role}@chronos.example`,
                role,
                active: true,
              },
            }
          : null,
    },
  } as unknown as Auth;
  server = createApp(auth, { scheduleHelpers: { getAdvisingDraftCourseSlots: getSlots } }).listen(
    0,
    "127.0.0.1",
  );
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  return {
    getSlots,
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}/api/schedules/students/${studentId}/draft-courses/CSEN%20501/slots`,
  };
}

describe("Chosen advising course slot lookup HTTP boundary", () => {
  it.each(["advisor", "coordinator"])("returns published term slots to %s", async (role) => {
    const { getSlots, url } = await start(role);
    const response = await fetch(url);
    expect(response.status).toBe(200);
    expect((await response.json()).slots[0]).toMatchObject({
      component: "lecture",
      remainingCapacity: 3,
      maximumCapacity: 20,
    });
    expect(getSlots).toHaveBeenCalledWith(expect.objectContaining({ role }), studentId, "CSEN 501");
  });

  it.each(["administrator", "normal-student", "advising-student"])(
    "rejects %s before loading slots",
    async (role) => {
      const { getSlots, url } = await start(role);
      expect((await fetch(url)).status).toBe(403);
      expect(getSlots).not.toHaveBeenCalled();
    },
  );

  it("requires authentication before loading slots", async () => {
    const { getSlots, url } = await start(null);
    expect((await fetch(url)).status).toBe(401);
    expect(getSlots).not.toHaveBeenCalled();
  });

  it("rejects malformed course codes before lookup", async () => {
    const { getSlots, url } = await start("coordinator");
    expect((await fetch(url.replace("CSEN%20501", "invalid%40course"))).status).toBe(400);
    expect(getSlots).not.toHaveBeenCalled();
  });

  it("rejects malformed student identifiers before lookup", async () => {
    const { getSlots, url } = await start("coordinator");
    expect((await fetch(url.replace(studentId, "not-an-id"))).status).toBe(400);
    expect(getSlots).not.toHaveBeenCalled();
  });
});
