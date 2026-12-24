import { describe, expect, it } from "vitest";
import { demoEmail, financeStudentFixtures, legacyDemoEmails } from "./demo-fixtures.js";

describe("bulk finance seed accounts", () => {
  it("uses distinct readable names and current logins while retaining the legacy mapping", () => {
    expect(financeStudentFixtures).toHaveLength(100);
    expect(new Set(financeStudentFixtures.map(({ name }) => name)).size).toBe(100);
    expect(financeStudentFixtures[0]).toMatchObject({
      name: "Yasmine Khalil",
      loginAlias: "finance-student-001",
    });
    expect(demoEmail(financeStudentFixtures[0]!)).toBe(
      "finance-student-001@student.chronos.example",
    );
    expect(legacyDemoEmails(financeStudentFixtures[0]!)).toEqual([
      "finance-demo-student-1@student.chronos.example",
    ]);
    expect(financeStudentFixtures.every(({ name }) => !/demo|test|fictional/i.test(name))).toBe(
      true,
    );
  });
});
