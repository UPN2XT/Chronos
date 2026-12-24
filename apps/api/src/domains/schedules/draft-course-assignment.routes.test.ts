import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import type {
  assignAdvisingDraftCourseSlots,
  changeAdvisingDraftCourseSlots,
  removeAdvisingDraftCourseSlot,
} from "./draft-course-assignment.js";

let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});

const studentId = "507f1f77bcf86cd799439011";
async function start(role: string | null) {
  const getSlots = vi.fn<typeof assignAdvisingDraftCourseSlots>(async () => ({
    availability: "no-schedule",
    student: {
      id: studentId,
      fullName: "Fictional student",
      studentId: "64-10001",
      studentType: "advising-student",
    },
    schedule: null,
  }));
  const changeSlots = vi.fn<typeof changeAdvisingDraftCourseSlots>(async () => ({
    availability: "no-schedule",
    student: {
      id: studentId,
      fullName: "Fictional student",
      studentId: "64-10001",
      studentType: "advising-student",
    },
    schedule: null,
  }));
  const removeSlot = vi.fn<typeof removeAdvisingDraftCourseSlot>(async () => ({
    availability: "no-schedule",
    student: {
      id: studentId,
      fullName: "Fictional student",
      studentId: "64-10001",
      studentType: "advising-student",
    },
    schedule: null,
  }));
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
  server = createApp(auth, {
    scheduleHelpers: {
      assignAdvisingDraftCourseSlots: getSlots,
      changeAdvisingDraftCourseSlots: changeSlots,
      removeAdvisingDraftCourseSlot: removeSlot,
    },
  }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  return {
    getSlots,
    changeSlots,
    removeSlot,
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}/api/schedules/students/${studentId}/draft-courses/CSEN%20501/slots`,
  };
}

function assign(
  url: string,
  body: unknown = { expectedRevision: 1, offeringRevision: 1, slotIds: ["lec-1"] },
  origin = "http://localhost:5173",
) {
  return fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify(body),
  });
}
function change(
  url: string,
  body: unknown = { expectedRevision: 2, offeringRevision: 1, slotIds: ["lec-2"] },
) {
  return fetch(url, {
    method: "PUT",
    headers: { "content-type": "application/json", origin: "http://localhost:5173" },
    body: JSON.stringify(body),
  });
}
describe("Assignment HTTP boundary", () => {
  it.each(["advisor", "coordinator"])("allows %s", async (role) => {
    const { getSlots, url } = await start(role);
    expect((await assign(url)).status).toBe(200);
    expect(getSlots).toHaveBeenCalledWith(
      expect.objectContaining({ role }),
      studentId,
      "CSEN 501",
      { expectedRevision: 1, offeringRevision: 1, slotIds: ["lec-1"] },
    );
  });
  it.each(["administrator", "normal-student", "advising-student", null])(
    "rejects %s",
    async (role) => {
      const { getSlots, url } = await start(role);
      expect((await assign(url)).status).toBe(role ? 403 : 401);
      expect(getSlots).not.toHaveBeenCalled();
    },
  );
  it.each([
    {},
    { expectedRevision: 0, offeringRevision: 1, slotIds: ["lec-1"] },
    { expectedRevision: 1, offeringRevision: 1, slotIds: [] },
    { expectedRevision: 1, offeringRevision: 1, slotIds: ["lec-1", "lec-1"] },
    { expectedRevision: 1, offeringRevision: 1, slotIds: ["lec-1"], studentUserId: "other" },
  ])("rejects malformed body %j before mutation", async (body) => {
    const { getSlots, url } = await start("advisor");
    expect((await assign(url, body)).status).toBe(400);
    expect(getSlots).not.toHaveBeenCalled();
  });
  it("rejects untrusted origin and malformed identifiers", async () => {
    const { getSlots, url } = await start("advisor");
    expect((await assign(url, undefined, "https://untrusted.example")).status).toBe(403);
    expect((await assign(url.replace(studentId, "invalid"))).status).toBe(400);
    expect((await assign(url.replace("CSEN%20501", "invalid%40"))).status).toBe(400);
    expect(getSlots).not.toHaveBeenCalled();
  });
});

describe("Change assigned course slot HTTP boundary", () => {
  it.each(["advisor", "coordinator"])("allows %s", async (role) => {
    const { changeSlots, url } = await start(role);
    expect((await change(url)).status).toBe(200);
    expect(changeSlots).toHaveBeenCalledWith(
      expect.objectContaining({ role }),
      studentId,
      "CSEN 501",
      { expectedRevision: 2, offeringRevision: 1, slotIds: ["lec-2"] },
    );
  });
  it.each(["administrator", "normal-student", "advising-student", null])(
    "rejects %s",
    async (role) => {
      const { changeSlots, url } = await start(role);
      expect((await change(url)).status).toBe(role ? 403 : 401);
      expect(changeSlots).not.toHaveBeenCalled();
    },
  );
  it("rejects a malformed body and an untrusted origin before changing", async () => {
    const { changeSlots, url } = await start("advisor");
    expect((await change(url, {})).status).toBe(400);
    expect(
      (
        await fetch(url, {
          method: "PUT",
          headers: { "content-type": "application/json", origin: "https://untrusted.example" },
          body: JSON.stringify({ expectedRevision: 2, offeringRevision: 1, slotIds: ["lec-2"] }),
        })
      ).status,
    ).toBe(403);
    expect(changeSlots).not.toHaveBeenCalled();
  });
});

describe("Remove assigned component group HTTP boundary", () => {
  async function remove(
    url: string,
    component = "tutorial",
    body: unknown = { expectedRevision: 2, offeringRevision: 1 },
    origin = "http://localhost:5173",
  ) {
    return fetch(`${url}/${component}`, {
      method: "DELETE",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify(body),
    });
  }
  it.each(["advisor", "coordinator"])(
    "allows %s and forwards validated selection",
    async (role) => {
      const { removeSlot, url } = await start(role);
      expect((await remove(url)).status).toBe(200);
      expect(removeSlot).toHaveBeenCalledWith(
        expect.objectContaining({ role }),
        studentId,
        "CSEN 501",
        "tutorial",
        { expectedRevision: 2, offeringRevision: 1 },
      );
    },
  );
  it.each(["administrator", "normal-student", "advising-student", null])(
    "rejects %s",
    async (role) => {
      const { removeSlot, url } = await start(role);
      expect((await remove(url)).status).toBe(role ? 403 : 401);
      expect(removeSlot).not.toHaveBeenCalled();
    },
  );
  it("rejects malformed input and untrusted origins before mutation", async () => {
    const { removeSlot, url } = await start("advisor");
    expect((await remove(url, "seminar")).status).toBe(400);
    expect(
      (await remove(url, "lecture", { expectedRevision: 0, offeringRevision: 1 })).status,
    ).toBe(400);
    expect((await remove(url, "lecture", undefined, "https://untrusted.example")).status).toBe(403);
    expect(removeSlot).not.toHaveBeenCalled();
  });
});
