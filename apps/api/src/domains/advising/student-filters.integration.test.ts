import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAdvisorFixture, createStudentFixture } from "../accounts/test-support.js";
import { MandatoryCourseRemovalRequest } from "./model.js";
import {
  filterAdvisingStudents,
  getAdvisingStudentFilterOptions,
  getAdvisingStudents,
} from "./service.js";
import type { AdvisingStudentsQuery } from "./contract.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Advising student filters with MongoDB",
  { timeout: 30000 },
  () => {
    const databaseName = `chronos_advising_test_${randomUUID().replaceAll("-", "")}`;
    const ids: Record<string, string> = {};

    beforeAll(async () => {
      await mongoose.connect(process.env.MONGODB_TEST_URI!, {
        dbName: databaseName,
        serverSelectionTimeoutMS: 5000,
      });
      ids.me = await createAdvisorFixture("Dr. Ayman Mostafa");
      ids.other = await createAdvisorFixture("Dr. Salma Adel");
      ids.s1 = await createStudentFixture({
        name: "Student One",
        major: "CS",
        assignedAdvisorId: ids.me,
        advisingReasons: ["probation"],
      });
      ids.s2 = await createStudentFixture({
        name: "Student Two",
        major: "DMET",
        assignedAdvisorId: ids.me,
        advisingReasons: ["failed-courses"],
      });
      ids.s3 = await createStudentFixture({
        name: "Student Three",
        major: "CS",
        assignedAdvisorId: ids.other,
        advisingReasons: ["probation", "failed-courses"],
      });
      ids.s4 = await createStudentFixture({
        name: "Student Four",
        major: "DMET",
        assignedAdvisorId: ids.other,
      });
      ids.normal = await createStudentFixture({
        name: "Normal Student",
        role: "normal-student",
        major: "IET",
        assignedAdvisorId: ids.me,
        advisingReasons: ["probation"],
      });
      await MandatoryCourseRemovalRequest.create([
        { studentUserId: ids.s1, courseCode: "CSEN 401", status: "pending" },
        { studentUserId: ids.s3, courseCode: "CSEN 402", status: "pending" },
        { studentUserId: ids.s4, courseCode: "CSEN 403", status: "approved" },
        { studentUserId: ids.normal, courseCode: "CSEN 404", status: "pending" },
      ]);
    });

    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (
            mongoose.connection.name !== databaseName ||
            !/^chronos_advising_test_[a-f\d]{32}$/.test(mongoose.connection.name)
          )
            throw new Error("Refusing to remove a non-test database.");
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
      }
    });

    const names = async (query: AdvisingStudentsQuery) =>
      (await filterAdvisingStudents(query)).map((student) => student.fullName).sort();

    it("keeps the list of every advising student when unfiltered", async () => {
      const all = (await getAdvisingStudents()).map((student) => student.fullName).sort();
      expect(all).toEqual(["Student Four", "Student One", "Student Three", "Student Two"]);
      expect(await names({})).toEqual(all);
    });

    it("shows my assigned students and another Advisor's students", async () => {
      expect(await names({ assignedAdvisorId: ids.me })).toEqual(["Student One", "Student Two"]);
      expect(await names({ assignedAdvisorId: ids.other })).toEqual([
        "Student Four",
        "Student Three",
      ]);
    });

    it("filters by major, advising reason and pending-request type", async () => {
      expect(await names({ major: "cs" })).toEqual(["Student One", "Student Three"]);
      expect(await names({ advisingReason: "failed-courses" })).toEqual([
        "Student Three",
        "Student Two",
      ]);
      expect(await names({ pendingRequestType: "mandatory-course-removal" })).toEqual([
        "Student One",
        "Student Three",
      ]);
    });

    it("filters by the derived schedule status", async () => {
      expect(await names({ scheduleStatus: "not-started" })).toHaveLength(4);
      expect(await names({ scheduleStatus: "draft" })).toEqual([]);
    });

    it("requires every combined filter to match", async () => {
      expect(
        await names({
          assignedAdvisorId: ids.me,
          major: "CS",
          advisingReason: "probation",
          pendingRequestType: "mandatory-course-removal",
          scheduleStatus: "not-started",
        }),
      ).toEqual(["Student One"]);
      expect(
        await names({ assignedAdvisorId: ids.other, major: "DMET", advisingReason: "probation" }),
      ).toEqual([]);
      expect(await names({ q: "Student T", assignedAdvisorId: ids.me })).toEqual(["Student Two"]);
    });

    it("never returns normal students through any filter", async () => {
      expect(await names({ major: "IET" })).toEqual([]);
      expect(await names({ assignedAdvisorId: ids.me, advisingReason: "probation" })).toEqual([
        "Student One",
      ]);
    });

    it("offers active Advisors and the majors of advising students", async () => {
      const options = await getAdvisingStudentFilterOptions();
      expect(options.advisors.map((advisor) => advisor.id).sort()).toEqual(
        [ids.me, ids.other].sort(),
      );
      expect(options.majors).toEqual(["CS", "DMET"]);
    });
  },
);
