import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../shared/api/client";
import { updateCourse } from "./queries";
import {
  canCreateCourses,
  courseToFormValues,
  createCourseErrorMessage,
  toCreateCourseBody,
  toUpdateCourseBody,
  updateCourseErrorMessage,
  type CourseCatalogueEntry,
  type CourseFormValues,
} from "./course-form";

const validValues: CourseFormValues = {
  code: "CSEN 102",
  name: "Introduction to Computer Science",
  creditHours: "6",
  courseType: "core",
  faculty: "MET",
  majors: ["CS", "DMET"],
  recommendedSemesters: [1],
  offeringSeasons: ["winter"],
  prerequisites: [],
  lectureSessions: "1",
  tutorialSessions: "1",
  labSessions: "1",
};

afterEach(() => vi.restoreAllMocks());

describe("canCreateCourses", () => {
  it("permits only administrators", () => {
    expect(canCreateCourses("administrator")).toBe(true);
    expect(canCreateCourses("coordinator")).toBe(false);
    expect(canCreateCourses("advisor")).toBe(false);
    expect(canCreateCourses("normal-student")).toBe(false);
    expect(canCreateCourses("advising-student")).toBe(false);
    expect(canCreateCourses(undefined)).toBe(false);
  });
});

describe("toCreateCourseBody", () => {
  it("converts valid form values to CreateCourseBody", () => {
    const result = toCreateCourseBody(validValues);
    expect("body" in result).toBe(true);
    if ("body" in result) {
      expect(result.body.code).toBe("CSEN 102");
      expect(result.body.name).toBe("Introduction to Computer Science");
      expect(result.body.creditHours).toBe(6);
      expect(result.body.courseType).toBe("core");
      expect(result.body.faculty).toBe("MET");
      expect(result.body.majors).toEqual(["CS", "DMET"]);
      expect(result.body.recommendedSemesters).toEqual([1]);
      expect(result.body.offeringSeasons).toEqual(["winter"]);
      expect(result.body.prerequisites).toEqual([]);
      expect(result.body.requiredSessions).toEqual({ lecture: 1, tutorial: 1, lab: 1 });
    }
  });

  it("handles electives with multiple semesters and prerequisites", () => {
    const result = toCreateCourseBody({
      ...validValues,
      code: "CSEN 901",
      name: "Computer Vision",
      courseType: "elective",
      recommendedSemesters: [9, 10],
      offeringSeasons: ["winter", "spring"],
      prerequisites: ["CSEN 102", "MATH 103"],
    });
    expect("body" in result).toBe(true);
    if ("body" in result) {
      expect(result.body.courseType).toBe("elective");
      expect(result.body.recommendedSemesters).toEqual([9, 10]);
      expect(result.body.offeringSeasons).toEqual(["winter", "spring"]);
      expect(result.body.prerequisites).toEqual(["CSEN 102", "MATH 103"]);
    }
  });

  it("rejects empty code", () => {
    const result = toCreateCourseBody({ ...validValues, code: "   " });
    expect(result).toEqual({ error: "Course code is required." });
  });

  it("rejects empty name", () => {
    const result = toCreateCourseBody({ ...validValues, name: "   " });
    expect(result).toEqual({ error: "Course name is required." });
  });

  it("rejects invalid credit hours", () => {
    expect(toCreateCourseBody({ ...validValues, creditHours: "-1" })).toEqual({
      error: "Credit hours must be a non-negative number.",
    });
    expect(toCreateCourseBody({ ...validValues, creditHours: "abc" })).toEqual({
      error: "Credit hours must be a non-negative number.",
    });
  });

  it("rejects empty majors", () => {
    expect(toCreateCourseBody({ ...validValues, majors: [] })).toEqual({
      error: "Select at least one major.",
    });
  });

  it("rejects empty recommended semesters", () => {
    expect(toCreateCourseBody({ ...validValues, recommendedSemesters: [] })).toEqual({
      error: "Select at least one recommended semester.",
    });
  });

  it("rejects empty offering seasons", () => {
    expect(toCreateCourseBody({ ...validValues, offeringSeasons: [] })).toEqual({
      error: "Select at least one offering season.",
    });
  });
});

describe("createCourseErrorMessage", () => {
  it("provides specific message for 403", () => {
    expect(createCourseErrorMessage(403)).toBe(
      "Only administrators can create courses in the course catalogue.",
    );
  });

  it("provides specific message for 409", () => {
    expect(createCourseErrorMessage(409, "A course with code CSEN 102 already exists.")).toBe(
      "A course with code CSEN 102 already exists.",
    );
  });
});

describe("updating an existing course", () => {
  const existing: CourseCatalogueEntry = {
    id: "c31000000000000000000001",
    code: "CSEN 102",
    name: "Introduction to Computer Science",
    creditHours: 6,
    courseType: "core",
    faculty: "MET",
    majors: ["CS", "DMET"],
    recommendedSemesters: [1],
    offeringSeasons: ["winter"],
    prerequisites: [],
    requiredSessions: { lecture: 1, tutorial: 1, lab: 1 },
  };
  const elective: CourseCatalogueEntry = {
    ...existing,
    id: "c31000000000000000000002",
    code: "CSEN 901",
    name: "Advanced Artificial Intelligence",
    creditHours: 4,
    courseType: "elective",
    majors: ["CS"],
    recommendedSemesters: [9, 10],
    offeringSeasons: ["winter", "spring"],
    prerequisites: ["CSEN 102"],
  };

  it("pre-fills the form with the stored course values", () => {
    expect(courseToFormValues(existing)).toEqual(validValues);
    expect(courseToFormValues({ ...existing, creditHours: null, requiredSessions: null })).toEqual({
      ...validValues,
      creditHours: "",
      lectureSessions: "",
      tutorialSessions: "",
      labSessions: "",
    });
  });

  it("rejects saving when nothing changed", () => {
    expect(toUpdateCourseBody(existing, courseToFormValues(existing))).toEqual({
      error: "No changes to save for this course.",
    });
    expect(
      toUpdateCourseBody(
        { ...existing, requiredSessions: null },
        courseToFormValues({ ...existing, requiredSessions: null }),
      ),
    ).toEqual({ error: "No changes to save for this course." });
  });

  it("sends only the changed course fields", () => {
    const values: CourseFormValues = {
      ...courseToFormValues(existing),
      code: " CSEN 103 ",
      name: "Computer Science Fundamentals",
      creditHours: "4",
      courseType: "huma",
      faculty: "DMET",
      majors: ["DMET"],
      recommendedSemesters: [2],
      offeringSeasons: ["spring", "summer"],
      prerequisites: ["MATH 103"],
      labSessions: "0",
    };
    expect(toUpdateCourseBody(existing, values)).toEqual({
      body: {
        code: "CSEN 103",
        name: "Computer Science Fundamentals",
        creditHours: 4,
        courseType: "huma",
        faculty: "DMET",
        majors: ["DMET"],
        recommendedSemesters: [2],
        offeringSeasons: ["spring", "summer"],
        prerequisites: ["MATH 103"],
        requiredSessions: { lecture: 1, tutorial: 1, lab: 0 },
      },
    });
  });

  it("treats reordered multi-value selections as unchanged", () => {
    const values = {
      ...courseToFormValues(elective),
      majors: ["CS"],
      offeringSeasons: ["spring", "winter"] as CourseFormValues["offeringSeasons"],
      name: "Advanced AI",
    };
    expect(toUpdateCourseBody(elective, values)).toEqual({ body: { name: "Advanced AI" } });
  });

  it("edits electives through the same form helpers", () => {
    expect(
      toUpdateCourseBody(elective, { ...courseToFormValues(elective), prerequisites: [] }),
    ).toEqual({ body: { prerequisites: [] } });
  });

  it("applies the creation validation before building an update", () => {
    expect(
      toUpdateCourseBody(existing, { ...courseToFormValues(existing), creditHours: "-1" }),
    ).toEqual({ error: "Credit hours must be a non-negative number." });
    expect(
      toUpdateCourseBody(existing, { ...courseToFormValues(existing), offeringSeasons: [] }),
    ).toEqual({ error: "Select at least one offering season." });
  });

  it("sends a PATCH for the selected course and never calls create", async () => {
    const updated = { ...existing, name: "Intro to CS" };
    const patch = vi.spyOn(apiClient, "PATCH").mockResolvedValue({
      data: updated,
      response: new Response(null, { status: 200 }),
    } as never);
    const post = vi.spyOn(apiClient, "POST");

    await expect(
      updateCourse({ courseId: existing.id, body: { name: "Intro to CS" } }),
    ).resolves.toEqual(updated);
    expect(patch).toHaveBeenCalledWith("/api/courses/{courseId}", {
      params: { path: { courseId: existing.id } },
      body: { name: "Intro to CS" },
    });
    expect(post).not.toHaveBeenCalled();
  });

  it.each([
    [
      404,
      undefined,
      "This course no longer exists in the catalogue. Reload the catalogue and try again.",
    ],
    [409, 'A course with code "CSEN 103" already exists in the course catalogue.', undefined],
    [400, 'Prerequisite course "CSEN 999" does not exist in the course catalogue.', undefined],
    [403, undefined, "Only administrators can update courses in the course catalogue."],
  ])("surfaces a readable %i update error", async (status, message, expected) => {
    vi.spyOn(apiClient, "PATCH").mockResolvedValue({
      error: message ? { message } : undefined,
      response: new Response(null, { status }),
    } as never);
    await expect(
      updateCourse({ courseId: existing.id, body: { code: "CSEN 103" } }),
    ).rejects.toThrow(expected ?? message!);
  });

  it("explains update failures without server details", () => {
    expect(updateCourseErrorMessage(500)).toBe(
      "Could not update the course in the catalogue. Please verify the information and try again.",
    );
  });
});
