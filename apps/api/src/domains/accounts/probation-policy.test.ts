import { describe, expect, it } from "vitest";
import {
  hasTwoConsecutiveProbationSemesters,
  probationWarningTermIds,
} from "./probation-policy.js";

describe("Consecutive probation detection", () => {
  it("detects two consecutive probation semesters", () => {
    expect(
      hasTwoConsecutiveProbationSemesters([
        { semester: 5, standing: "probation" },
        { semester: 6, standing: "probation" },
      ]),
    ).toBe(true);
  });

  it("does not warn after only one probation semester", () => {
    expect(
      hasTwoConsecutiveProbationSemesters([
        { semester: 5, standing: "good-academic-standing" },
        { semester: 6, standing: "probation" },
      ]),
    ).toBe(false);
  });

  it("does not warn when probation semesters are not consecutive", () => {
    expect(
      hasTwoConsecutiveProbationSemesters([
        { semester: 5, standing: "probation" },
        { semester: 7, standing: "probation" },
      ]),
    ).toBe(false);
  });

  it("does not warn when the latest semester is good standing", () => {
    expect(
      hasTwoConsecutiveProbationSemesters([
        { semester: 5, standing: "probation" },
        { semester: 6, standing: "good-academic-standing" },
      ]),
    ).toBe(false);
  });
});

describe("Academic term probation detection", () => {
  const terms = [
    {
      id: "winter-2025",
      season: "winter" as const,
      startsAt: new Date("2025-01-01"),
    },
    {
      id: "spring-2025",
      season: "spring" as const,
      startsAt: new Date("2025-05-01"),
    },
    {
      id: "summer-2025",
      season: "summer" as const,
      startsAt: new Date("2025-07-01"),
    },
    {
      id: "winter-2026",
      season: "winter" as const,
      startsAt: new Date("2026-01-01"),
    },
  ];

  const threeConsecutiveTerms = [
    ...terms.filter((term) => term.id !== "summer-2025"),
    {
      id: "spring-2026",
      season: "spring" as const,
      startsAt: new Date("2026-05-01"),
    },
  ];

  it("returns the second term of two consecutive regular semesters", () => {
    expect(
      probationWarningTermIds(
        [
          { academicTermId: "winter-2025", standing: "probation" },
          { academicTermId: "spring-2025", standing: "probation" },
        ],
        terms,
      ),
    ).toEqual(["spring-2025"]);
  });

  it("gives the same answer regardless of the order records are supplied in", () => {
    expect(
      probationWarningTermIds(
        [
          { academicTermId: "spring-2025", standing: "probation" },
          { academicTermId: "winter-2025", standing: "probation" },
        ],
        terms,
      ),
    ).toEqual(["spring-2025"]);
  });

  it("ignores summer when checking consecutive semesters", () => {
    expect(
      probationWarningTermIds(
        [
          { academicTermId: "spring-2025", standing: "probation" },
          {
            academicTermId: "summer-2025",
            standing: "good-academic-standing",
          },
          { academicTermId: "winter-2026", standing: "probation" },
        ],
        terms,
      ),
    ).toEqual(["winter-2026"]);
  });

  it("does not warn if an intervening regular semester is missing", () => {
    expect(
      probationWarningTermIds(
        [
          { academicTermId: "winter-2025", standing: "probation" },
          { academicTermId: "winter-2026", standing: "probation" },
        ],
        terms,
      ),
    ).toEqual([]);
  });

  it("does not warn if the later regular semester is good standing", () => {
    expect(
      probationWarningTermIds(
        [
          { academicTermId: "winter-2025", standing: "probation" },
          {
            academicTermId: "spring-2025",
            standing: "good-academic-standing",
          },
        ],
        terms,
      ),
    ).toEqual([]);
  });

  it("does not warn again for a third consecutive probation semester", () => {
    expect(
      probationWarningTermIds(
        [
          { academicTermId: "winter-2025", standing: "probation" },
          { academicTermId: "spring-2025", standing: "probation" },
          { academicTermId: "winter-2026", standing: "probation" },
          { academicTermId: "spring-2026", standing: "probation" },
        ],
        threeConsecutiveTerms,
      ),
    ).toEqual(["spring-2025"]);
  });

  it("starts a new run after a good-standing semester", () => {
    expect(
      probationWarningTermIds(
        [
          { academicTermId: "winter-2025", standing: "probation" },
          { academicTermId: "spring-2025", standing: "probation" },
          { academicTermId: "winter-2026", standing: "good-academic-standing" },
          { academicTermId: "spring-2026", standing: "probation" },
        ],
        threeConsecutiveTerms,
      ),
    ).toEqual(["spring-2025"]);
  });
});
