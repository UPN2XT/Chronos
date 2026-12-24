import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";
import type { CourseView, CreateCourseInput } from "./contract.js";
import {
  CourseChangedError,
  CourseCodeInUseError,
  CourseCodeReferencedError,
  CourseInUseError,
  CourseNotFoundError,
  CourseReferencedError,
  DuplicateCourseError,
  InvalidCourseError,
} from "./service.js";

let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
});

const validCourse: CreateCourseInput = {
  code: "CSEN 102",
  name: "Introduction to Computer Science",
  creditHours: 6,
  courseType: "core",
  faculty: "MET",
  majors: ["CS", "DMET"],
  recommendedSemesters: [1],
  offeringSeasons: ["winter"],
  prerequisites: [],
  requiredSessions: {
    lecture: 1,
    tutorial: 1,
    lab: 1,
  },
};

const created: CourseView = {
  id: "c31000000000000000000001",
  ...validCourse,
  createdAt: "2026-10-04T12:00:00.000Z",
  updatedAt: "2026-10-04T12:00:00.000Z",
};

const user = (role: string, active = true) => ({
  id: "caller",
  name: "Caller",
  email: `caller@${role.endsWith("student") ? "student.chronos.example" : "chronos.example"}`,
  role,
  active,
});

async function start(sessionUser: unknown) {
  const auth = {
    api: { getSession: async () => (sessionUser ? { user: sessionUser } : null) },
  } as unknown as Auth;

  const courses = {
    createCourse: vi.fn(async () => created),
    updateCourse: vi.fn(async (_courseId: string, changes: object) => ({ ...created, ...changes })),
    deleteCourse: vi.fn(async () => created),
    listCourses: vi.fn(async () => [created]),
    getCoursesByCodes: vi.fn(async () => []),
  };

  server = createApp(auth, { courses }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/courses`;

  const post = (body: unknown, origin: string | null = "http://localhost:5173") =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) },
      body: JSON.stringify(body),
    });

  const get = () => fetch(url);
  const remove = (courseId: string, origin: string | null = "http://localhost:5173") =>
    fetch(`${url}/${courseId}`, { method: "DELETE", headers: origin ? { Origin: origin } : {} });
  const patch = (
    courseId: string,
    body: unknown,
    origin: string | null = "http://localhost:5173",
  ) =>
    fetch(`${url}/${courseId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) },
      body: JSON.stringify(body),
    });

  return { post, get, remove, patch, courses };
}

describe("POST /api/courses", () => {
  it("rejects unauthenticated requests with 401", async () => {
    const api = await start(null);
    const res = await api.post(validCourse);
    expect(res.status).toBe(401);
  });

  for (const role of ["normal-student", "advising-student", "advisor", "coordinator"]) {
    it(`rejects non-administrator role "${role}" with 403`, async () => {
      const api = await start(user(role));
      const res = await api.post(validCourse);
      expect(res.status).toBe(403);
      expect((await res.json()).message).toContain("Only administrators can create courses");
    });
  }

  it("rejects untrusted request origins with 403", async () => {
    const api = await start(user("administrator"));
    const res = await api.post(validCourse, "https://evil.example.com");
    expect(res.status).toBe(403);
    expect((await res.json()).message).toBe("Untrusted request origin.");
  });

  it("creates a course and returns 201 for an administrator", async () => {
    const api = await start(user("administrator"));
    const res = await api.post(validCourse);
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.code).toBe("CSEN 102");
    expect(body.name).toBe("Introduction to Computer Science");
    expect(body.courseType).toBe("core");
    expect(api.courses.createCourse).toHaveBeenCalledWith(validCourse);
  });

  it("rejects invalid input schema with 400", async () => {
    const api = await start(user("administrator"));
    const invalidInputs = [
      { ...validCourse, code: "" },
      { ...validCourse, name: "" },
      { ...validCourse, creditHours: -1 },
      { ...validCourse, courseType: "unknown" },
      { ...validCourse, faculty: "" },
      { ...validCourse, majors: [] },
      { ...validCourse, recommendedSemesters: [] },
      { ...validCourse, recommendedSemesters: [0] },
      { ...validCourse, recommendedSemesters: [11] },
      { ...validCourse, offeringSeasons: [] },
      { ...validCourse, offeringSeasons: ["invalid-season"] },
    ];

    for (const input of invalidInputs) {
      const res = await api.post(input);
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.message).toBeTruthy();
    }
  });

  it("returns 409 when the course code already exists", async () => {
    const api = await start(user("administrator"));
    api.courses.createCourse.mockRejectedValueOnce(new DuplicateCourseError("CSEN 102"));
    const res = await api.post(validCourse);
    expect(res.status).toBe(409);
    expect((await res.json()).message).toContain("already exists");
  });

  it("returns 400 when a prerequisite does not exist in the catalogue", async () => {
    const api = await start(user("administrator"));
    api.courses.createCourse.mockRejectedValueOnce(
      new InvalidCourseError(
        'Prerequisite course "CSEN 999" does not exist in the course catalogue.',
      ),
    );
    const res = await api.post({ ...validCourse, prerequisites: ["CSEN 999"] });
    expect(res.status).toBe(400);
    expect((await res.json()).message).toContain("does not exist in the course catalogue");
  });
});

describe("GET /api/courses", () => {
  it("rejects unauthenticated requests with 401", async () => {
    const api = await start(null);
    const res = await api.get();
    expect(res.status).toBe(401);
  });

  it("returns 200 and course list for authenticated users", async () => {
    const api = await start(user("administrator"));
    const res = await api.get();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(body[0]?.code).toBe("CSEN 102");
  });
});

describe("PATCH /api/courses/:courseId", () => {
  it("rejects unauthenticated requests with 401", async () => {
    const api = await start(null);
    expect((await api.patch(created.id, { name: "Renamed" })).status).toBe(401);
    expect(api.courses.updateCourse).not.toHaveBeenCalled();
  });

  for (const role of ["normal-student", "advising-student", "advisor", "coordinator"]) {
    it(`rejects non-administrator role "${role}" with 403`, async () => {
      const api = await start(user(role));
      const res = await api.patch(created.id, { name: "Renamed" });
      expect(res.status).toBe(403);
      expect((await res.json()).message).toContain("Only administrators can update courses");
      expect(api.courses.updateCourse).not.toHaveBeenCalled();
    });
  }

  it("rejects untrusted request origins with 403", async () => {
    const api = await start(user("administrator"));
    const res = await api.patch(created.id, { name: "Renamed" }, "https://evil.example.com");
    expect(res.status).toBe(403);
    expect(api.courses.updateCourse).not.toHaveBeenCalled();
  });

  it("updates the selected course for an administrator without creating a new one", async () => {
    const api = await start(user("administrator"));
    const changes = {
      code: "CSEN 103",
      name: "Computer Science Fundamentals",
      creditHours: 4,
      courseType: "elective",
      faculty: "MET",
      majors: ["CS"],
      recommendedSemesters: [2],
      offeringSeasons: ["spring", "summer"],
      prerequisites: ["MATH 103"],
    };
    const res = await api.patch(created.id, changes);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ id: created.id, ...changes });
    expect(api.courses.updateCourse).toHaveBeenCalledWith(created.id, changes);
    expect(api.courses.createCourse).not.toHaveBeenCalled();
  });

  it("updates an elective through the same catalogue route", async () => {
    const api = await start(user("administrator"));
    const res = await api.patch(created.id, { courseType: "elective", recommendedSemesters: [9] });
    expect(res.status).toBe(200);
    expect((await res.json()).courseType).toBe("elective");
    expect(api.courses.updateCourse).toHaveBeenCalledWith(created.id, {
      courseType: "elective",
      recommendedSemesters: [9],
    });
  });

  it("rejects a malformed course identifier with 400", async () => {
    const api = await start(user("administrator"));
    const res = await api.patch("not-an-id", { name: "Renamed" });
    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe("Invalid course identifier.");
    expect(api.courses.updateCourse).not.toHaveBeenCalled();
  });

  it("rejects an empty update with 400", async () => {
    const api = await start(user("administrator"));
    const res = await api.patch(created.id, {});
    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe("Provide at least one course field to update.");
  });

  it("ignores protected and internal fields", async () => {
    const api = await start(user("administrator"));
    const internal = {
      id: "c31000000000000000000999",
      _id: "c31000000000000000000999",
      createdAt: "2020-01-01T00:00:00.000Z",
      updatedAt: "2020-01-01T00:00:00.000Z",
      seedTag: "demo",
      sourceRows: [1, 2],
    };
    expect((await api.patch(created.id, internal)).status).toBe(400);
    expect(api.courses.updateCourse).not.toHaveBeenCalled();

    const res = await api.patch(created.id, { ...internal, name: "Renamed" });
    expect(res.status).toBe(200);
    expect(api.courses.updateCourse).toHaveBeenCalledWith(created.id, { name: "Renamed" });
  });

  it("rejects invalid course data with 400 using the creation rules", async () => {
    const api = await start(user("administrator"));
    const invalidChanges = [
      { code: "" },
      { name: "   " },
      { creditHours: -1 },
      { creditHours: 31 },
      { courseType: "optional" },
      { faculty: "" },
      { majors: [] },
      { recommendedSemesters: [] },
      { recommendedSemesters: [0] },
      { recommendedSemesters: [11] },
      { recommendedSemesters: [1.5] },
      { offeringSeasons: [] },
      { offeringSeasons: ["autumn"] },
      { prerequisites: [""] },
      { prerequisites: "CSEN 102" },
    ];
    for (const changes of invalidChanges) {
      const res = await api.patch(created.id, changes);
      expect(res.status, JSON.stringify(changes)).toBe(400);
      expect((await res.json()).message).toBeTruthy();
    }
    expect(api.courses.updateCourse).not.toHaveBeenCalled();
  });

  it("returns 404 when the course does not exist", async () => {
    const api = await start(user("administrator"));
    api.courses.updateCourse.mockRejectedValueOnce(new CourseNotFoundError());
    const res = await api.patch(created.id, { name: "Renamed" });
    expect(res.status).toBe(404);
    expect((await res.json()).message).toContain("not found");
  });

  it("returns 400 when the final course breaks a catalogue rule", async () => {
    const api = await start(user("administrator"));
    api.courses.updateCourse.mockRejectedValueOnce(
      new InvalidCourseError(
        'Prerequisite course "CSEN 999" does not exist in the course catalogue.',
      ),
    );
    const res = await api.patch(created.id, { prerequisites: ["CSEN 999"] });
    expect(res.status).toBe(400);
    expect((await res.json()).message).toContain("does not exist in the course catalogue");
  });

  it.each([
    ["a duplicate course code", new DuplicateCourseError("CSEN 103"), "already exists"],
    [
      "a code still required as a prerequisite",
      new CourseCodeInUseError("CSEN 102", "CSEN 901"),
      "prerequisite",
    ],
    [
      "a code referenced by offerings or schedules",
      new CourseCodeReferencedError("CSEN 102", "an existing course offering"),
      "already referenced by an existing course offering",
    ],
    ["a concurrent change", new CourseChangedError(), "changed by someone else"],
  ])("returns 409 for %s", async (_label, error, message) => {
    const api = await start(user("administrator"));
    api.courses.updateCourse.mockRejectedValueOnce(error);
    const res = await api.patch(created.id, { code: "CSEN 103" });
    expect(res.status).toBe(409);
    expect((await res.json()).message).toContain(message);
  });
});

describe("DELETE /api/courses/:courseId", () => {
  it("rejects unauthenticated requests with 401", async () => {
    const api = await start(null);
    expect((await api.remove(created.id)).status).toBe(401);
  });

  it("rejects non-administrators with 403", async () => {
    const api = await start(user("coordinator"));
    const res = await api.remove(created.id);
    expect(res.status).toBe(403);
    expect((await res.json()).message).toContain("Only administrators can delete");
  });

  it("rejects an untrusted request origin with 403", async () => {
    const api = await start(user("administrator"));
    expect((await api.remove(created.id, "https://evil.example.com")).status).toBe(403);
  });

  it("deletes a course for an administrator", async () => {
    const api = await start(user("administrator"));
    const res = await api.remove(created.id);
    expect(res.status).toBe(204);
    expect(api.courses.deleteCourse).toHaveBeenCalledWith(created.id);
  });

  it("returns 404 when the course no longer exists", async () => {
    const api = await start(user("administrator"));
    api.courses.deleteCourse.mockRejectedValueOnce(new CourseNotFoundError());
    expect((await api.remove(created.id)).status).toBe(404);
  });

  it("returns 409 when another course requires this course", async () => {
    const api = await start(user("administrator"));
    api.courses.deleteCourse.mockRejectedValueOnce(new CourseInUseError("CSEN 102", "CSEN 901"));
    const res = await api.remove(created.id);
    expect(res.status).toBe(409);
    expect((await res.json()).message).toContain("prerequisite");
  });

  it("returns 409 when an offering or schedule references the course", async () => {
    const api = await start(user("administrator"));
    api.courses.deleteCourse.mockRejectedValueOnce(
      new CourseReferencedError("CSEN 102", "an existing course offering"),
    );
    const res = await api.remove(created.id);
    expect(res.status).toBe(409);
    expect((await res.json()).message).toContain("referenced");
  });
});
