import { expect, it } from "vitest";
import { csvCellNeedsFormulaGuard, historyCsv } from "./history-csv";
it("exports the displayed rows with escaped quotes and safe spreadsheet cells", () => {
  const csv = historyCsv([
    {
      studentUserId: "1",
      studentId: "64-1234",
      studentName: "Student",
      action: "reopened",
      revision: 2,
      staffName: '=HYPERLINK("x")',
      staffEmail: "sara@chronos.example",
      staffRole: "advisor",
      occurredAt: "2026-10-28T00:00:00Z",
      reason: "+unsafe",
    },
  ]);
  expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  expect(csv).toContain(`"'+unsafe"`);
});

it("guards formula cells that begin with control characters or whitespace", () => {
  expect(csvCellNeedsFormulaGuard("\u0000=cmd")).toBe(true);
  expect(csvCellNeedsFormulaGuard("\t@SUM(1)")).toBe(true);
  expect(csvCellNeedsFormulaGuard(" =1")).toBe(true);
  expect(csvCellNeedsFormulaGuard("safe")).toBe(false);
  const csv = historyCsv([
    {
      studentUserId: "1",
      studentId: " =1",
      studentName: "Student",
      action: "reopened",
      revision: 2,
      staffName: "\u0000=cmd",
      staffEmail: "sara@chronos.example",
      staffRole: "advisor",
      occurredAt: "2026-10-28T00:00:00Z",
      reason: "\t@SUM(1)",
    },
  ]);
  expect(csv).toContain(`"'\u0000=cmd"`);
  expect(csv).toContain(`"'\t@SUM(1)"`);
  expect(csv).toContain(`"' =1"`);
});
