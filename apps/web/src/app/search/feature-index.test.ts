import { expect, it } from "vitest";
import { searchEntries, type PageLink } from "./feature-index";
import { searchFeatures } from "./match";

const requests: PageLink = { to: "/requests", label: "Schedule swaps", icon: "swap" };

it("lists the marketplace for students and coordinators", () => {
  for (const role of ["normal-student", "coordinator"]) {
    const entries = searchEntries(role, [requests]);
    const feature = entries.find(
      (entry) => entry.key === "feature:smart-schedule-swap-marketplace",
    );
    expect(feature?.kind).toBe("feature");
    expect(feature?.to).toBe("/requests");
    expect(feature?.workflowId).toBeUndefined();
  }
});

it("does not offer the marketplace to roles that cannot open it", () => {
  const entries = searchEntries("advisor", [requests]);
  expect(entries.some((entry) => entry.kind === "feature")).toBe(false);
});

it("finds the marketplace by its keywords alongside the swap page", () => {
  const entries = searchEntries("normal-student", [requests]);
  const results = searchFeatures(entries, "circular exchange");
  expect(results.tasks.map((result) => result.entry.key)).toContain(
    "feature:smart-schedule-swap-marketplace",
  );
  expect(results.pages.map((result) => result.entry.to)).toContain("/requests");
});
