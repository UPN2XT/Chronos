import { describe, expect, it, vi } from "vitest";
import { Course } from "./model.js";
import {
  CourseChangedError,
  CourseCodeInUseError,
  CourseCodeReferencedError,
  CourseInUseError,
  CourseNotFoundError,
  CourseReferencedError,
  createCourseCodeReferenceLookup,
  createCourseService,
  DuplicateCourseError,
  InvalidCourseError,
} from "./service.js";
import type { CreateCourseInput, UpdateCourseInput } from "./contract.js";

const validCoreCourse: CreateCourseInput = {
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

const validElectiveCourse: CreateCourseInput = {
  code: "CSEN 901",
  name: "Advanced Artificial Intelligence",
  creditHours: 4,
  courseType: "elective",
  faculty: "MET",
  majors: ["CS"],
  recommendedSemesters: [9, 10],
  offeringSeasons: ["winter", "spring"],
  prerequisites: ["CSEN 102"],
  requiredSessions: {
    lecture: 1,
    tutorial: 1,
    lab: 0,
  },
};

describe("createCourse", () => {
  it("persists a course catalogue entry with all required and optional fields", async () => {
    const create = vi.fn(async (doc: object) => {
      const course = new Course(doc);
      await expect(course.validate()).resolves.toBeUndefined();
      return course;
    });
    const findOne = vi.fn().mockReturnValue({ lean: async () => null });

    const service = createCourseService({ create, findOne } as never);
    const result = await service.createCourse(validCoreCourse);

    expect(create).toHaveBeenCalledTimes(1);
    expect(result.code).toBe("CSEN 102");
    expect(result.name).toBe("Introduction to Computer Science");
    expect(result.creditHours).toBe(6);
    expect(result.courseType).toBe("core");
    expect(result.faculty).toBe("MET");
    expect(result.majors).toEqual(["CS", "DMET"]);
    expect(result.recommendedSemesters).toEqual([1]);
    expect(result.offeringSeasons).toEqual(["winter"]);
    expect(result.prerequisites).toEqual([]);
    expect(result.requiredSessions).toEqual({ lecture: 1, tutorial: 1, lab: 1 });
    expect(result.id).toMatch(/^[a-f\d]{24}$/);
  });

  it("manages electives through the same catalogue with multiple semesters and seasons", async () => {
    const create = vi.fn(async (doc: object) => new Course(doc));
    const findOne = vi.fn().mockReturnValue({ lean: async () => null });
    const find = vi.fn().mockReturnValue({
      select: () => ({ lean: async () => [{ code: "CSEN 102" }] }),
    });

    const service = createCourseService({ create, findOne, find } as never);
    const result = await service.createCourse(validElectiveCourse);

    expect(result.courseType).toBe("elective");
    expect(result.recommendedSemesters).toEqual([9, 10]);
    expect(result.offeringSeasons).toEqual(["winter", "spring"]);
    expect(result.prerequisites).toEqual(["CSEN 102"]);
  });

  it("rejects duplicate course codes with DuplicateCourseError", async () => {
    const findOne = vi.fn().mockReturnValue({ lean: async () => ({ code: "CSEN 102" }) });
    const service = createCourseService({ findOne } as never);

    await expect(service.createCourse(validCoreCourse)).rejects.toThrow(DuplicateCourseError);
  });

  it("maps duplicate key database error (code 11000) to DuplicateCourseError", async () => {
    const findOne = vi.fn().mockReturnValue({ lean: async () => null });
    const create = vi.fn(async () => {
      throw Object.assign(new Error("E11000 duplicate key"), { code: 11000 });
    });
    const service = createCourseService({ findOne, create } as never);

    await expect(service.createCourse(validCoreCourse)).rejects.toThrow(DuplicateCourseError);
  });

  it("rejects a course if it lists itself as a prerequisite", async () => {
    const findOne = vi.fn().mockReturnValue({ lean: async () => null });
    const service = createCourseService({ findOne } as never);

    const selfPrereqInput: CreateCourseInput = {
      ...validCoreCourse,
      prerequisites: ["CSEN 102"],
    };

    await expect(service.createCourse(selfPrereqInput)).rejects.toThrow(InvalidCourseError);
    await expect(service.createCourse(selfPrereqInput)).rejects.toThrow(
      "A course cannot have itself as a prerequisite.",
    );
  });

  it("rejects prerequisites that do not exist in the course catalogue", async () => {
    const findOne = vi.fn().mockReturnValue({ lean: async () => null });
    const find = vi.fn().mockReturnValue({
      select: () => ({ lean: async () => [] }),
    });
    const service = createCourseService({ findOne, find } as never);

    await expect(service.createCourse(validElectiveCourse)).rejects.toThrow(
      'Prerequisite course "CSEN 102" does not exist in the course catalogue.',
    );
  });

  it("deduplicates prerequisites before saving", async () => {
    let savedPrereqs: string[] = [];
    const create = vi.fn(async (doc: { prerequisites: string[] }) => {
      savedPrereqs = doc.prerequisites;
      return new Course(doc);
    });
    const findOne = vi.fn().mockReturnValue({ lean: async () => null });
    const find = vi.fn().mockReturnValue({
      select: () => ({ lean: async () => [{ code: "CSEN 102" }] }),
    });
    const service = createCourseService({ create, findOne, find } as never);

    await service.createCourse({
      ...validElectiveCourse,
      prerequisites: ["CSEN 102", "CSEN 102"],
    });

    expect(savedPrereqs).toEqual(["CSEN 102"]);
  });
});

describe("listCourses", () => {
  it("returns course views sorted by code", async () => {
    const docs = [new Course(validCoreCourse), new Course(validElectiveCourse)];
    const find = vi.fn().mockReturnValue({
      sort: () => ({
        lean: async () => docs,
      }),
    });
    const service = createCourseService({ find } as never);
    const list = await service.listCourses();

    expect(list).toHaveLength(2);
    expect(list[0]?.code).toBe("CSEN 102");
    expect(list[1]?.code).toBe("CSEN 901");
  });
});

describe("updateCourse", () => {
  const updatedAt = new Date("2026-10-01T09:00:00.000Z");

  function setup(
    stored: CreateCourseInput | null = validCoreCourse,
    options: {
      duplicate?: object | null;
      dependent?: object | null;
      existingCodes?: string[];
      changedConcurrently?: boolean;
      writeError?: unknown;
      referencedBy?: string[];
    } = {},
  ) {
    const current = stored ? new Course({ ...stored, updatedAt }) : null;
    const references = (code: string, reference: string) =>
      code === current?.code && (options.referencedBy ?? []).includes(reference);
    const referenceQueries = {
      isCourseCodeOffered: vi.fn(async (code: string) =>
        references(code, "CourseOffering.courseCode"),
      ),
      findScheduleCourseCodeReference: vi.fn(async (code: string) => {
        if (references(code, "StandardScheduleTemplate.assignments.courseCode"))
          return "standard-schedule-template" as const;
        if (references(code, "StudentSchedule.requiredCourseCodes"))
          return "student-schedule-required-courses" as const;
        if (references(code, "StudentSchedule.assignments.courseCode"))
          return "student-schedule-assignments" as const;
        return null;
      }),
    };
    const findById = vi.fn().mockReturnValue({ lean: async () => current?.toObject() ?? null });
    const findOne = vi.fn((filter: { prerequisites?: string }) => ({
      lean: async () =>
        filter.prerequisites ? (options.dependent ?? null) : (options.duplicate ?? null),
    }));
    const find = vi.fn().mockReturnValue({
      select: () => ({
        lean: async () =>
          (options.existingCodes ?? ["CSEN 102", "MATH 103"]).map((code) => ({ code })),
      }),
    });
    const findOneAndUpdate = vi.fn((_filter: object, update: { $set: object }) => ({
      lean: async () => {
        if (options.writeError) throw options.writeError;
        if (options.changedConcurrently || !current) return null;
        return { ...current.toObject(), ...update.$set, updatedAt: new Date() };
      },
    }));
    const create = vi.fn();
    const service = createCourseService(
      {
        findById,
        findOne,
        find,
        findOneAndUpdate,
        create,
      } as never,
      createCourseCodeReferenceLookup(referenceQueries),
    );
    return {
      service,
      current,
      findById,
      findOne,
      find,
      findOneAndUpdate,
      create,
      referenceQueries,
    };
  }

  it.each([
    ["CourseOffering.courseCode", "an existing course offering"],
    ["StandardScheduleTemplate.assignments.courseCode", "an existing standard schedule template"],
    ["StudentSchedule.requiredCourseCodes", "an existing student schedule's required courses"],
    ["StudentSchedule.assignments.courseCode", "an existing student schedule's assignments"],
  ])("rejects a code change while %s references the old code", async (reference, label) => {
    const ctx = setup(validCoreCourse, { referencedBy: [reference] });
    const update = ctx.service.updateCourse(ctx.current!.id, { code: "CSEN 103" });
    await expect(update).rejects.toThrow(CourseCodeReferencedError);
    await expect(update).rejects.toThrow(
      `Course code "CSEN 102" cannot be changed because it is already referenced by ${label}.`,
    );
    expect(ctx.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("protects completed-course profile history from course deletion", async () => {
    const course = new Course(validCoreCourse);
    const findById = vi.fn().mockReturnValue({ lean: async () => course });
    const findOne = vi.fn().mockReturnValue({ lean: async () => null });
    const deleteOne = vi.fn();
    const lookup = createCourseCodeReferenceLookup({
      isCourseCodeOffered: async () => false,
      findScheduleCourseCodeReference: async () => null,
      hasCompletedCourseReference: async (code) => code === course.code,
      isCourseCodeRecorded: async () => false,
    });
    const service = createCourseService({ findById, findOne, deleteOne } as never, lookup);

    await expect(service.deleteCourse(course.id)).rejects.toThrow(
      "referenced by a student's completed course history",
    );
    expect(deleteOne).not.toHaveBeenCalled();
  });

  it("protects recorded transcript course attempts from deletion", async () => {
    const course = new Course(validCoreCourse);
    const findById = vi.fn().mockReturnValue({ lean: async () => course });
    const findOne = vi.fn().mockReturnValue({ lean: async () => null });
    const deleteOne = vi.fn();
    const lookup = createCourseCodeReferenceLookup({
      isCourseCodeOffered: async () => false,
      findScheduleCourseCodeReference: async () => null,
      hasCompletedCourseReference: async () => false,
      isCourseCodeRecorded: async (code) => code === course.code,
    });
    const service = createCourseService({ findById, findOne, deleteOne } as never, lookup);

    await expect(service.deleteCourse(course.id)).rejects.toThrow(
      "referenced by an existing transcript course attempt",
    );
    expect(deleteOne).not.toHaveBeenCalled();
  });

  it("still updates other fields while offerings and schedules reference the code", async () => {
    const ctx = setup(validCoreCourse, {
      referencedBy: [
        "CourseOffering.courseCode",
        "StandardScheduleTemplate.assignments.courseCode",
        "StudentSchedule.requiredCourseCodes",
        "StudentSchedule.assignments.courseCode",
      ],
    });
    await expect(
      ctx.service.updateCourse(ctx.current!.id, { code: "CSEN 102", name: "New Course Name" }),
    ).resolves.toMatchObject({ code: "CSEN 102", name: "New Course Name" });
    expect(ctx.referenceQueries.isCourseCodeOffered).not.toHaveBeenCalled();
    expect(ctx.referenceQueries.findScheduleCourseCodeReference).not.toHaveBeenCalled();
  });

  it("asks the offerings and schedules services about the old code before a rename", async () => {
    const ctx = setup();
    await expect(
      ctx.service.updateCourse(ctx.current!.id, { code: "CSEN 103" }),
    ).resolves.toMatchObject({ code: "CSEN 103" });
    expect(ctx.referenceQueries.isCourseCodeOffered).toHaveBeenCalledWith("CSEN 102");
    expect(ctx.referenceQueries.findScheduleCourseCodeReference).toHaveBeenCalledWith(
      "CSEN 102",
      null,
    );
  });

  it("updates every course catalogue field in place on the existing course", async () => {
    const ctx = setup();
    const changes: UpdateCourseInput = {
      code: "CSEN 103",
      name: "Computer Science Fundamentals",
      creditHours: 4,
      courseType: "elective",
      faculty: "Media Engineering and Technology",
      majors: ["DMET"],
      recommendedSemesters: [2, 3],
      offeringSeasons: ["spring", "summer"],
      prerequisites: ["MATH 103"],
      requiredSessions: { lecture: 2, tutorial: 1, lab: 0 },
    };

    const result = await ctx.service.updateCourse(ctx.current!.id, changes);

    expect(result).toMatchObject({ id: ctx.current!.id, ...changes });
    expect(ctx.create).not.toHaveBeenCalled();
    expect(ctx.findOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(ctx.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: ctx.current!.id, updatedAt },
      { $set: changes },
      { returnDocument: "after", runValidators: true },
    );
  });

  it.each<[string, UpdateCourseInput]>([
    ["name", { name: "Intro to CS" }],
    ["credit hours", { creditHours: 8 }],
    ["course type", { courseType: "huma" }],
    ["faculty and major", { faculty: "DMET", majors: ["DMET"] }],
    ["recommended semester", { recommendedSemesters: [3] }],
    ["offering season", { offeringSeasons: ["spring"] }],
    ["prerequisites", { prerequisites: ["MATH 103"] }],
  ])("persists a %s change and keeps every other stored field", async (_label, changes) => {
    const ctx = setup();
    const result = await ctx.service.updateCourse(ctx.current!.id, changes);

    const expected = {
      code: validCoreCourse.code,
      name: validCoreCourse.name,
      creditHours: validCoreCourse.creditHours,
      courseType: validCoreCourse.courseType,
      faculty: validCoreCourse.faculty,
      majors: validCoreCourse.majors,
      recommendedSemesters: validCoreCourse.recommendedSemesters,
      offeringSeasons: validCoreCourse.offeringSeasons,
      prerequisites: validCoreCourse.prerequisites,
      requiredSessions: validCoreCourse.requiredSessions,
      ...changes,
    };
    expect(ctx.findOneAndUpdate.mock.calls[0]?.[1]).toEqual({ $set: expected });
    expect(result).toMatchObject({ id: ctx.current!.id, ...expected });
  });

  it("does not clear stored prerequisites when they are omitted", async () => {
    const ctx = setup(validElectiveCourse);
    const result = await ctx.service.updateCourse(ctx.current!.id, { name: "Advanced AI" });
    expect(result.prerequisites).toEqual(["CSEN 102"]);
  });

  it("updates electives and humanities courses through the same catalogue service", async () => {
    const elective = setup(validElectiveCourse);
    await expect(
      elective.service.updateCourse(elective.current!.id, { offeringSeasons: ["summer"] }),
    ).resolves.toMatchObject({ courseType: "elective", offeringSeasons: ["summer"] });

    const huma = setup({ ...validCoreCourse, code: "GERM 101", courseType: "huma" });
    await expect(
      huma.service.updateCourse(huma.current!.id, { name: "German I" }),
    ).resolves.toMatchObject({ code: "GERM 101", courseType: "huma", name: "German I" });
  });

  it("rejects an update for a course that does not exist", async () => {
    const ctx = setup(null);
    await expect(
      ctx.service.updateCourse("c31000000000000000000001", { name: "Renamed" }),
    ).rejects.toThrow(CourseNotFoundError);
    expect(ctx.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("changes the course code when it is unique and not required by another course", async () => {
    const ctx = setup();
    const result = await ctx.service.updateCourse(ctx.current!.id, { code: "CSEN 103" });
    expect(result.code).toBe("CSEN 103");
    expect(result.id).toBe(ctx.current!.id);
    expect(ctx.findOne).toHaveBeenCalledWith(
      expect.objectContaining({ _id: { $ne: ctx.current!.id } }),
    );
  });

  it("rejects a code that another catalogue course already uses", async () => {
    const ctx = setup(validCoreCourse, { duplicate: { code: "CSEN 103" } });
    await expect(ctx.service.updateCourse(ctx.current!.id, { code: "csen 103" })).rejects.toThrow(
      DuplicateCourseError,
    );
    expect(ctx.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("rejects changing a code that another course lists as a prerequisite", async () => {
    const ctx = setup(validCoreCourse, { dependent: { code: "CSEN 901" } });
    await expect(ctx.service.updateCourse(ctx.current!.id, { code: "CSEN 103" })).rejects.toThrow(
      CourseCodeInUseError,
    );
    expect(ctx.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("skips code checks when the code is unchanged", async () => {
    const ctx = setup(validCoreCourse, { duplicate: { code: "CSEN 102" } });
    await ctx.service.updateCourse(ctx.current!.id, { code: "CSEN 102", name: "Renamed" });
    expect(ctx.findOne).not.toHaveBeenCalled();
  });

  it("maps a duplicate key error during the write to DuplicateCourseError", async () => {
    const ctx = setup(validCoreCourse, {
      writeError: Object.assign(new Error("E11000 duplicate key"), { code: 11000 }),
    });
    await expect(ctx.service.updateCourse(ctx.current!.id, { code: "CSEN 103" })).rejects.toThrow(
      DuplicateCourseError,
    );
  });

  it("rejects a self-prerequisite against the final course code", async () => {
    const ctx = setup(validElectiveCourse);
    await expect(ctx.service.updateCourse(ctx.current!.id, { code: "CSEN 102" })).rejects.toThrow(
      "A course cannot have itself as a prerequisite.",
    );
    expect(ctx.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("rejects prerequisites that do not exist in the catalogue", async () => {
    const ctx = setup(validCoreCourse, { existingCodes: [] });
    await expect(
      ctx.service.updateCourse(ctx.current!.id, { prerequisites: ["CSEN 999"] }),
    ).rejects.toThrow('Prerequisite course "CSEN 999" does not exist in the course catalogue.');
  });

  it("deduplicates prerequisites before saving", async () => {
    const ctx = setup();
    const result = await ctx.service.updateCourse(ctx.current!.id, {
      prerequisites: ["MATH 103", "MATH 103"],
    });
    expect(result.prerequisites).toEqual(["MATH 103"]);
  });

  it("rejects a prerequisite update that closes a catalogue cycle", async () => {
    const ctx = setup();
    ctx.find
      .mockReturnValueOnce({
        select: () => ({ lean: async () => [{ code: "MATH 103" }] }),
      } as never)
      .mockReturnValueOnce({
        select: () => ({ lean: async () => [{ code: "MATH 103", prerequisites: ["CSEN 102"] }] }),
      } as never);

    await expect(
      ctx.service.updateCourse(ctx.current!.id, { prerequisites: ["MATH 103"] }),
    ).rejects.toThrow("Prerequisite relationships cannot contain a cycle.");
    expect(ctx.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("validates the merged final course with the creation rules", async () => {
    const ctx = setup({ ...validCoreCourse, creditHours: null as unknown as number });
    await expect(ctx.service.updateCourse(ctx.current!.id, { name: "Renamed" })).rejects.toThrow(
      InvalidCourseError,
    );
    await expect(
      ctx.service.updateCourse(ctx.current!.id, { name: "Renamed", creditHours: 6 }),
    ).resolves.toMatchObject({ name: "Renamed", creditHours: 6 });
  });

  it("rejects the write when the course changed after it was read", async () => {
    const ctx = setup(validCoreCourse, { changedConcurrently: true });
    await expect(ctx.service.updateCourse(ctx.current!.id, { name: "Renamed" })).rejects.toThrow(
      CourseChangedError,
    );
  });
});

describe("deleteCourse", () => {
  it("deletes an existing course that no other catalogue course requires", async () => {
    const course = new Course(validCoreCourse);
    const findById = vi.fn().mockReturnValue({ lean: async () => course });
    const findOne = vi.fn().mockReturnValue({ lean: async () => null });
    const deleteOne = vi.fn(async () => ({ deletedCount: 1 }));
    const lookup = vi.fn(async () => null);
    const service = createCourseService({ findById, findOne, deleteOne } as never, lookup);

    const deleted = await service.deleteCourse(course.id);

    expect(deleted.code).toBe("CSEN 102");
    expect(deleteOne).toHaveBeenCalledWith({ _id: course.id });
  });

  it("rejects deletion when the course does not exist", async () => {
    const findById = vi.fn().mockReturnValue({ lean: async () => null });
    const service = createCourseService({ findById } as never);

    await expect(service.deleteCourse("c31000000000000000000001")).rejects.toThrow(
      CourseNotFoundError,
    );
  });

  it("deletes a course with prerequisites when no other course depends on it", async () => {
    const course = new Course(validElectiveCourse);
    const findById = vi.fn().mockReturnValue({ lean: async () => course });
    const findOne = vi.fn().mockReturnValue({ lean: async () => null });
    const deleteOne = vi.fn(async () => ({ deletedCount: 1 }));
    const service = createCourseService({ findById, findOne, deleteOne } as never);

    await expect(service.deleteCourse(course.id)).resolves.toMatchObject({ code: "CSEN 901" });
    expect(findOne).toHaveBeenCalledWith({ prerequisites: course.code });
    expect(deleteOne).toHaveBeenCalledWith({ _id: course.id });
  });

  it("prevents deleting a course with its own prerequisites when another course requires it", async () => {
    const course = new Course(validElectiveCourse);
    const findById = vi.fn().mockReturnValue({ lean: async () => course });
    const findOne = vi.fn().mockReturnValue({ lean: async () => ({ code: "CSEN 902" }) });
    const deleteOne = vi.fn();
    const service = createCourseService({ findById, findOne, deleteOne } as never);

    await expect(service.deleteCourse(course.id)).rejects.toThrow(CourseInUseError);
    expect(deleteOne).not.toHaveBeenCalled();
  });

  it("prevents deleting a course that another course requires as a prerequisite", async () => {
    const course = new Course(validCoreCourse);
    const findById = vi.fn().mockReturnValue({ lean: async () => course });
    const findOne = vi.fn().mockReturnValue({ lean: async () => ({ code: "CSEN 901" }) });
    const deleteOne = vi.fn();
    const service = createCourseService({ findById, findOne, deleteOne } as never);

    await expect(service.deleteCourse(course.id)).rejects.toThrow(CourseInUseError);
    expect(deleteOne).not.toHaveBeenCalled();
  });

  it.each([
    "an existing course offering",
    "an existing standard schedule template",
    "an existing student schedule's assignments",
  ])("prevents deleting a course referenced by %s", async (reference) => {
    const course = new Course(validCoreCourse);
    const findById = vi.fn().mockReturnValue({ lean: async () => course });
    const findOne = vi.fn().mockReturnValue({ lean: async () => null });
    const deleteOne = vi.fn();
    const lookup = vi.fn(async () => reference);
    const service = createCourseService({ findById, findOne, deleteOne } as never, lookup);

    await expect(service.deleteCourse(course.id)).rejects.toBeInstanceOf(CourseReferencedError);
    expect(lookup).toHaveBeenCalledWith(course.code);
    expect(deleteOne).not.toHaveBeenCalled();
  });
});
