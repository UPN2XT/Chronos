import { beforeEach, describe, expect, it, vi } from "vitest";
import { recordSemesterAcademicStanding } from "./probation-service.js";

type Standing = "good-academic-standing" | "probation";

type HistoryRecord = {
  studentUserId: string;
  academicTermId: string;
  academicStanding: Standing;
};

const mocks = vi.hoisted(() => ({
  history: [] as HistoryRecord[],
  warnings: [] as { academicTermId: string; status: "pending" | "sent" }[],
  terms: [
    {
      _id: "winter-2025",
      season: "winter",
      startsAt: new Date("2025-01-01"),
      endsAt: new Date("2025-03-01"),
    },
    {
      _id: "spring-2025",
      season: "spring",
      startsAt: new Date("2025-04-01"),
      endsAt: new Date("2025-07-01"),
    },
    {
      _id: "summer-2025",
      season: "summer",
      startsAt: new Date("2025-08-01"),
      endsAt: new Date("2025-09-01"),
    },
    {
      _id: "winter-2026",
      season: "winter",
      startsAt: new Date("2026-01-01"),
      endsAt: new Date("2026-03-01"),
    },
  ],
}));

vi.mock("./probation-model.js", () => ({
  AcademicStandingHistory: {
    find: vi.fn(() => ({
      lean: async () => [...mocks.history],
    })),
    findOne: vi.fn((filter: { studentUserId: string; academicTermId: string }) => ({
      lean: async () =>
        mocks.history.find(
          (record) =>
            record.studentUserId === filter.studentUserId &&
            record.academicTermId === filter.academicTermId,
        ) ?? null,
    })),
    updateOne: vi.fn(
      async (
        filter: { studentUserId: string; academicTermId: string },
        update: { $setOnInsert: HistoryRecord },
      ) => {
        if (
          !mocks.history.some(
            (record) =>
              record.studentUserId === filter.studentUserId &&
              record.academicTermId === filter.academicTermId,
          )
        ) {
          mocks.history.push({ ...update.$setOnInsert });
        }
      },
    ),
  },
}));

vi.mock("../terms/model.js", () => ({
  AcademicTerm: {
    findById: vi.fn((id: string) => ({
      lean: async () => mocks.terms.find((term) => term._id === id) ?? null,
    })),
    find: vi.fn(() => ({
      lean: async () => mocks.terms,
    })),
  },
}));

vi.mock("./model.js", () => ({
  AccountIdentity: {
    findById: vi.fn(() => ({
      select: () => ({
        lean: async () => ({
          role: "advising-student",
          email: "student@student.chronos.example",
          name: "Test Student",
        }),
      }),
    })),
  },
}));

vi.mock("./probation-notification-model.js", () => ({
  ProbationWarningOutbox: {
    updateOne: vi.fn(async (filter: { academicTermId: string }) => {
      if (mocks.warnings.some((warning) => warning.academicTermId === filter.academicTermId)) {
        return { upsertedCount: 0 };
      }
      mocks.warnings.push({ academicTermId: filter.academicTermId, status: "pending" });
      return { upsertedCount: 1 };
    }),
    deleteMany: vi.fn(async (filter: { academicTermId: { $nin: string[] } }) => {
      mocks.warnings = mocks.warnings.filter(
        (warning) =>
          warning.status !== "pending" ||
          filter.academicTermId.$nin.includes(warning.academicTermId),
      );
    }),
  },
}));

function warningTermIds() {
  return mocks.warnings.map((warning) => warning.academicTermId);
}

beforeEach(() => {
  mocks.history = [];
  mocks.warnings = [];
});

describe("Semester academic-standing recording", () => {
  it("does not warn after the first probation semester", async () => {
    const queued = await recordSemesterAcademicStanding("student-1", "winter-2025", "probation");

    expect(queued).toBe(false);
    expect(mocks.history).toHaveLength(1);
    expect(mocks.warnings).toHaveLength(0);
  });

  it("queues a warning after two consecutive probation semesters", async () => {
    await recordSemesterAcademicStanding("student-1", "winter-2025", "probation");

    const queued = await recordSemesterAcademicStanding("student-1", "spring-2025", "probation");

    expect(queued).toBe(true);
    expect(mocks.history).toHaveLength(2);
    expect(warningTermIds()).toEqual(["spring-2025"]);
  });

  it("rejects summer semester records", async () => {
    await expect(
      recordSemesterAcademicStanding("student-1", "summer-2025", "probation"),
    ).rejects.toThrow("Academic standing cannot be recorded for summer terms.");

    expect(mocks.history).toHaveLength(0);
    expect(mocks.warnings).toHaveLength(0);
  });

  it("does not queue duplicate warnings", async () => {
    await recordSemesterAcademicStanding("student-1", "winter-2025", "probation");
    await recordSemesterAcademicStanding("student-1", "spring-2025", "probation");

    const queuedAgain = await recordSemesterAcademicStanding(
      "student-1",
      "spring-2025",
      "probation",
    );

    expect(queuedAgain).toBe(false);
    expect(mocks.warnings).toHaveLength(1);
  });

  it("rejects conflicting standing records", async () => {
    await recordSemesterAcademicStanding("student-1", "winter-2025", "probation");

    await expect(
      recordSemesterAcademicStanding("student-1", "winter-2025", "good-academic-standing"),
    ).rejects.toThrow("Academic standing has already been recorded differently");

    expect(mocks.history[0]?.academicStanding).toBe("probation");
  });

  it("queues the warning once when the later semester is recorded first", async () => {
    const firstQueued = await recordSemesterAcademicStanding(
      "student-1",
      "spring-2025",
      "probation",
    );
    expect(firstQueued).toBe(false);
    expect(warningTermIds()).toHaveLength(0);

    const secondQueued = await recordSemesterAcademicStanding(
      "student-1",
      "winter-2025",
      "probation",
    );
    expect(secondQueued).toBe(true);
    expect(warningTermIds()).toEqual(["spring-2025"]);
  });

  it("does not queue a second warning for a third consecutive probation semester", async () => {
    await recordSemesterAcademicStanding("student-1", "winter-2025", "probation");
    await recordSemesterAcademicStanding("student-1", "spring-2025", "probation");

    const thirdQueued = await recordSemesterAcademicStanding(
      "student-1",
      "winter-2026",
      "probation",
    );

    expect(thirdQueued).toBe(false);
    expect(warningTermIds()).toEqual(["spring-2025"]);
  });

  it("replaces a pending warning when an earlier semester completes the run", async () => {
    await recordSemesterAcademicStanding("student-1", "winter-2026", "probation");

    const provisionalQueued = await recordSemesterAcademicStanding(
      "student-1",
      "spring-2025",
      "probation",
    );
    expect(provisionalQueued).toBe(true);
    expect(warningTermIds()).toEqual(["winter-2026"]);

    const correctedQueued = await recordSemesterAcademicStanding(
      "student-1",
      "winter-2025",
      "probation",
    );
    expect(correctedQueued).toBe(true);
    expect(warningTermIds()).toEqual(["spring-2025"]);
  });
});
