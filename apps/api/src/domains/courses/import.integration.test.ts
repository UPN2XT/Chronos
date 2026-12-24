import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";
import { Course } from "./model.js";
import { commitCourseImport, courseCsvHeaders, previewCourseImport } from "./import-service.js";
import { courseService } from "./service.js";

const header = courseCsvHeaders.join(",");
const csvRow = (code: string, name = code, prerequisites = "") =>
  `${code},${name},3,core,MET,CS,3,winter,${prerequisites}`;
const csv = (...rows: string[]) => `${header}\n${rows.join("\n")}\n`;

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "course CSV import on replica set",
  { timeout: 30000 },
  () => {
    const dbName = `chronos_course_import_test_${randomUUID().replaceAll("-", "")}`;
    const oldSecret = process.env.BETTER_AUTH_SECRET;
    let server: Server | undefined;
    let role = "administrator";

    beforeAll(async () => {
      process.env.BETTER_AUTH_SECRET = "test-secret-for-course-import-preview-128";
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName,
        serverSelectionTimeoutMS: 5000,
      });
      await Course.init();
    });
    beforeEach(async () => {
      role = "administrator";
      await Course.deleteMany({});
    });
    afterAll(async () => {
      if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== dbName ||
            !/^chronos_course_import_test_[a-f\d]{32}$/.test(dbName)
          )
            throw new Error("Refusing to remove a non-test database.");
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
        if (oldSecret === undefined) delete process.env.BETTER_AUTH_SECRET;
        else process.env.BETTER_AUTH_SECRET = oldSecret;
      }
    });

    async function approved(text: string) {
      const preview = await previewCourseImport(text, "admin-1");
      expect(preview.valid).toBe(true);
      expect(preview.previewToken).toBeTruthy();
      return preview.previewToken!;
    }

    it("creates a batch with same-file prerequisites and canonical course references", async () => {
      const text = csv(csvRow("IMPT A", "First", "impt b"), csvRow("IMPT B", "Second"));
      const preview = await previewCourseImport(text, "admin-1");
      expect(preview).toMatchObject({ valid: true, createCount: 2, updateCount: 0 });
      expect(await commitCourseImport(text, preview.previewToken!, "admin-1")).toEqual({
        created: 2,
        updated: 0,
      });
      expect((await Course.findOne({ code: "IMPT A" }).lean())?.prerequisites).toEqual(["IMPT B"]);
    });

    it("updates in place, replaces imported fields and preserves non-CSV metadata", async () => {
      const existing = await Course.create({
        code: "IMPT A",
        name: "Old",
        creditHours: 6,
        courseType: "elective",
        faculty: "MET",
        majors: ["CS"],
        recommendedSemesters: [5],
        offeringSeasons: ["spring"],
        prerequisites: [],
        requiredSessions: { lecture: 2, tutorial: 1, lab: 0 },
        sourceRows: [12],
        seedTag: "test-only",
      });
      const text = csv(csvRow("impt a", "Updated"), csvRow("IMPT B"));
      const preview = await previewCourseImport(text, "admin-1");
      expect(preview).toMatchObject({ valid: true, createCount: 1, updateCount: 1 });
      expect(preview.rows[0]?.changes).toContainEqual(
        expect.objectContaining({ field: "name", before: "Old", after: "Updated" }),
      );
      await commitCourseImport(text, preview.previewToken!, "admin-1");
      const updated = await Course.findById(existing._id).lean();
      expect(updated).toMatchObject({
        code: "IMPT A",
        name: "Updated",
        creditHours: 3,
        courseType: "core",
        requiredSessions: { lecture: 2, tutorial: 1, lab: 0 },
        sourceRows: [12],
        seedTag: "test-only",
      });
      expect(await Course.countDocuments()).toBe(2);
    });

    it("matches existing codes and prerequisites despite casing and repeated spaces", async () => {
      const existing = await Course.create({
        code: "CSEN 501",
        name: "Existing",
        creditHours: 3,
        courseType: "core",
        faculty: "MET",
        majors: ["CS"],
        recommendedSemesters: [5],
        offeringSeasons: ["winter"],
        prerequisites: [],
      });
      const text = ` CODE , NAME , CREDIT HOURS , COURSE TYPE , FACULTY , MAJORS , RECOMMENDED SEMESTERS , OFFERING SEASONS , PREREQUISITES \n csen   501 , Updated , 3 , CORE , MET , CS , 5 , WINTER , \n IMPT B , Follow-up , 3 , ELECTIVE , MET , CS , 6 , SPRING | SUMMER , cSeN   501 \n`;
      const preview = await previewCourseImport(text, "admin-1");
      expect(preview).toMatchObject({ valid: true, createCount: 1, updateCount: 1 });
      await commitCourseImport(text, preview.previewToken!, "admin-1");
      expect((await Course.findById(existing._id).lean())?.name).toBe("Updated");
      expect((await Course.findOne({ code: "IMPT B" }).lean())?.prerequisites).toEqual([
        "CSEN 501",
      ]);
      expect(await Course.countDocuments()).toBe(2);
    });

    it("resolves csen301 to the catalogue code and saves that spelling", async () => {
      const prerequisite = await Course.create({
        code: "CSEN 301",
        name: "Algorithms",
        creditHours: 3,
        courseType: "core",
        faculty: "MET",
        majors: ["CS"],
        recommendedSemesters: [3],
        offeringSeasons: ["winter"],
        prerequisites: [],
      });
      const text = csv(
        csvRow("csen301", "Updated Algorithms"),
        csvRow("CSEN 401", "Advanced Algorithms", "csen301"),
      );
      const preview = await previewCourseImport(text, "admin-1");
      expect(preview).toMatchObject({ valid: true, createCount: 1, updateCount: 1 });
      expect(preview.rows[1]?.changes).toContainEqual(
        expect.objectContaining({ field: "prerequisites", after: ["CSEN 301"] }),
      );
      await commitCourseImport(text, preview.previewToken!, "admin-1");
      expect((await Course.findById(prerequisite._id).lean())?.name).toBe("Updated Algorithms");
      expect((await Course.findOne({ code: "CSEN 401" }).lean())?.prerequisites).toEqual([
        "CSEN 301",
      ]);
      expect(await Course.countDocuments()).toBe(2);
    });

    it("reports duplicate codes, missing, self and circular prerequisites without writing", async () => {
      const text = csv(
        csvRow("IMPT A", "A", "IMPT B"),
        csvRow("IMPT B", "B", "IMPT A"),
        csvRow("impt a"),
        csvRow("IMPT C", "C", "IMPT C"),
        csvRow("IMPT D", "D", "MISSING"),
      );
      const preview = await previewCourseImport(text, "admin-1");
      expect(preview.valid).toBe(false);
      expect(preview.previewToken).toBeNull();
      expect(preview.errors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ row: 4, field: "code" }),
          expect.objectContaining({
            row: 2,
            field: "prerequisites",
            message:
              '"IMPT A" creates a prerequisite loop. Check its prerequisites and related rows.',
          }),
          expect.objectContaining({
            row: 5,
            field: "prerequisites",
            message: '"IMPT C" cannot list itself as a prerequisite.',
          }),
          expect.objectContaining({
            row: 6,
            field: "prerequisites",
            message:
              '"MISSING" is not in the catalogue or this file. Add that course or remove it from prerequisites.',
          }),
        ]),
      );
      expect(await Course.countDocuments()).toBe(0);
    });

    it("rejects stale previews after regular CRUD edits and binds previews to the admin and file", async () => {
      const text = csv(csvRow("IMPT A"));
      const token = await approved(text);
      await courseService.createCourse({
        code: "IMPT B",
        name: "Another",
        creditHours: 3,
        courseType: "core",
        faculty: "MET",
        majors: ["CS"],
        recommendedSemesters: [3],
        offeringSeasons: ["winter"],
        prerequisites: [],
      });
      await expect(commitCourseImport(text, token, "admin-1")).rejects.toMatchObject({
        status: 409,
      });
      await expect(commitCourseImport(text, token, "admin-2")).rejects.toMatchObject({
        status: 409,
      });
      await expect(
        commitCourseImport(csv(csvRow("IMPT C")), token, "admin-1"),
      ).rejects.toMatchObject({ status: 409 });
      expect(await Course.countDocuments()).toBe(1);
    });

    it("rejects a preview after a regular course update", async () => {
      const existing = await Course.create({
        code: "IMPT A",
        name: "First",
        creditHours: 3,
        courseType: "core",
        faculty: "MET",
        majors: ["CS"],
        recommendedSemesters: [3],
        offeringSeasons: ["winter"],
        prerequisites: [],
      });
      const text = csv(csvRow("IMPT A", "Updated"));
      const token = await approved(text);
      await courseService.updateCourse(existing._id.toString(), { name: "Edited elsewhere" });
      await expect(commitCourseImport(text, token, "admin-1")).rejects.toMatchObject({
        status: 409,
      });
      expect((await Course.findById(existing._id).lean())?.name).toBe("Edited elsewhere");
    });

    it("serializes concurrent imports from the same preview", async () => {
      const text = csv(csvRow("IMPT A"));
      const token = await approved(text);
      const outcomes = await Promise.allSettled([
        commitCourseImport(text, token, "admin-1"),
        commitCourseImport(text, token, "admin-1"),
      ]);
      expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
      expect(await Course.countDocuments()).toBe(1);
    });

    it("rolls back an earlier insert when a later database write fails", async () => {
      const text = csv(csvRow("IMPT A"), csvRow("IMPT B"));
      const token = await approved(text);
      const original = Course.create.bind(Course);
      let calls = 0;
      const spy = vi.spyOn(Course, "create").mockImplementation((async (...args: unknown[]) => {
        calls++;
        if (calls === 2) throw new Error("simulated later write failure");
        return original(...(args as Parameters<typeof Course.create>));
      }) as typeof Course.create);
      try {
        await expect(commitCourseImport(text, token, "admin-1")).rejects.toThrow(
          "simulated later write failure",
        );
        expect(await Course.countDocuments()).toBe(0);
      } finally {
        spy.mockRestore();
      }
    });

    it("enforces database-level case-insensitive uniqueness", async () => {
      await Course.create({
        code: "IMPT A",
        name: "First",
        creditHours: 3,
        courseType: "core",
        faculty: "MET",
        majors: ["CS"],
        recommendedSemesters: [3],
        offeringSeasons: ["winter"],
        prerequisites: [],
      });
      await expect(
        Course.create({
          code: "impt a",
          name: "Second",
          creditHours: 3,
          courseType: "core",
          faculty: "MET",
          majors: ["CS"],
          recommendedSemesters: [3],
          offeringSeasons: ["winter"],
          prerequisites: [],
        }),
      ).rejects.toMatchObject({ code: 11000 });
    });

    it("protects preview, import and template routes by role and trusted origin", async () => {
      const auth = {
        api: {
          getSession: async () =>
            role === "anonymous"
              ? null
              : {
                  user: {
                    id: "admin-1",
                    role,
                    active: true,
                    email: role.endsWith("student")
                      ? "test@student.chronos.example"
                      : "test@chronos.example",
                  },
                },
        },
      } as unknown as Auth;
      server = createApp(auth).listen(0, "127.0.0.1");
      await new Promise<void>((resolve) => server!.once("listening", resolve));
      const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/courses/import`;
      for (const denied of ["advisor", "coordinator", "advising-student", "normal-student"]) {
        role = denied;
        expect(
          (
            await fetch(`${base}/preview`, {
              method: "POST",
              headers: { Origin: "http://localhost:5173", "Content-Type": "application/json" },
              body: JSON.stringify({ csv: csv(csvRow("IMPT A")) }),
            })
          ).status,
        ).toBe(403);
        expect(
          (
            await fetch(base, {
              method: "POST",
              headers: { Origin: "http://localhost:5173", "Content-Type": "application/json" },
              body: JSON.stringify({ csv: "x", previewToken: "x" }),
            })
          ).status,
        ).toBe(403);
        expect((await fetch(`${base}/template`)).status).toBe(403);
      }
      role = "anonymous";
      expect((await fetch(`${base}/preview`, { method: "POST" })).status).toBe(401);
      role = "administrator";
      expect(
        (
          await fetch(`${base}/preview`, {
            method: "POST",
            headers: { Origin: "https://evil.example", "Content-Type": "application/json" },
            body: JSON.stringify({ csv: "x" }),
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await fetch(base, {
            method: "POST",
            headers: { Origin: "https://evil.example", "Content-Type": "application/json" },
            body: JSON.stringify({ csv: "x", previewToken: "x" }),
          })
        ).status,
      ).toBe(403);
      const template = await fetch(`${base}/template`);
      expect(template.status).toBe(200);
      expect(await template.text()).toBe(`${header}\n`);
      const oversized = await fetch(`${base}/preview`, {
        method: "POST",
        headers: { Origin: "http://localhost:5173", "Content-Type": "application/json" },
        body: JSON.stringify({ csv: "x".repeat(260_000) }),
      });
      expect(oversized.status).toBe(413);
      expect((await oversized.json()).message).toBe("Request is too large.");
      const text = csv(csvRow("IMPT A"));
      const previewResponse = await fetch(`${base}/preview`, {
        method: "POST",
        headers: { Origin: "http://localhost:5173", "Content-Type": "application/json" },
        body: JSON.stringify({ csv: text }),
      });
      expect(previewResponse.status).toBe(200);
      const preview = (await previewResponse.json()) as { previewToken: string };
      const importResponse = await fetch(base, {
        method: "POST",
        headers: { Origin: "http://localhost:5173", "Content-Type": "application/json" },
        body: JSON.stringify({ csv: text, previewToken: preview.previewToken }),
      });
      expect(importResponse.status).toBe(200);
      expect(await Course.countDocuments()).toBe(1);
    });
  },
);
