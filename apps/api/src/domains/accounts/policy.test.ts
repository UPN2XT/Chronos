import { describe, expect, it } from "vitest";
import { canAuthenticate } from "./policy.js";

describe("advisor account membership", () => {
  it("allows an active advisor membership and rejects a removed membership", () => {
    const base = { email: "advisor@chronos.example", role: "advisor", active: true };
    expect(canAuthenticate({ ...base, advisorMembershipActive: true })).toBe(true);
    expect(canAuthenticate({ ...base, advisorMembershipActive: false })).toBe(false);
  });

  it("does not allow coordinator re-add to reactivate an administrator-disabled account", () => {
    expect(
      canAuthenticate({
        email: "advisor@chronos.example",
        role: "advisor",
        active: false,
        advisorMembershipActive: true,
      }),
    ).toBe(false);
  });
});
