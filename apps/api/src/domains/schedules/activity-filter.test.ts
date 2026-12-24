import { describe, expect, it, vi } from "vitest";
import { cairoDate, filteredHistory, historyCsv } from "./activity-filter.js";
import { getScheduleHistory } from "./activity-service.js";
vi.mock("./activity-service.js", () => ({ getScheduleHistory: vi.fn() }));
const entry = {
  studentUserId: "1",
  studentId: "64-1234",
  studentName: "Student",
  action: "processed" as const,
  revision: 2,
  staffName: "Sara Ahmed",
  staffEmail: "sara@chronos.example",
  staffRole: "advisor" as const,
  occurredAt: "2026-10-24T21:30:00.000Z",
  reason: null,
};
describe("schedule activity filters and export", () => {
  it("uses Cairo calendar dates at the UTC day boundary", () => {
    expect(cairoDate("2026-10-24T21:30:00.000Z")).toBe("2026-10-25");
  });
  it("combines action, Cairo dates and literal case-insensitive staff or ID search", async () => {
    vi.mocked(getScheduleHistory).mockResolvedValue([entry]);
    expect(
      await filteredHistory({
        action: "processed",
        from: "2026-10-25",
        to: "2026-10-25",
        search: "SARA",
      }),
    ).toEqual([entry]);
    expect(await filteredHistory({ search: ".*" })).toEqual([]);
    expect(await filteredHistory({ to: "2026-10-24" })).toEqual([]);
    expect(await filteredHistory({ action: "reopened" })).toEqual([]);
  });
  it("escapes CSV quotes and spreadsheet formula prefixes", () => {
    const csv = historyCsv([{ ...entry, staffName: '=HYPERLINK("x")', reason: "+1" }]);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain(`"'+1"`);
  });

  it("guards formula cells that begin with control characters or whitespace", () => {
    const csv = historyCsv([
      { ...entry, staffName: "\u0000=cmd", reason: "\t@SUM(1)", studentId: " =1" },
    ]);
    expect(csv).toContain(`"'\u0000=cmd"`);
    expect(csv).toContain(`"'\t@SUM(1)"`);
    expect(csv).toContain(`"' =1"`);
  });
});
