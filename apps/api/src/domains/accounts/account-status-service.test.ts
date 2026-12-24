import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountIdentity, StudentProfile } from "./model.js";
import { setAccountStatus } from "./service.js";

afterEach(() => vi.restoreAllMocks());

describe("setAccountStatus", () => {
  const userId = "507f1f77bcf86cd799439011";

  it("updates only the identity active flag and returns the new account status", async () => {
    const select = vi.fn().mockReturnValue({
      lean: async () => ({
        _id: { toString: () => userId },
        name: "Mariam El-Sayed",
        email: "mariam.elsayed@student.chronos.example",
        role: "advising-student",
        active: false,
      }),
    });
    const findByIdAndUpdate = vi
      .spyOn(AccountIdentity, "findByIdAndUpdate")
      .mockReturnValue({ select } as unknown as ReturnType<
        typeof AccountIdentity.findByIdAndUpdate
      >);
    const studentUpdate = vi.spyOn(StudentProfile, "updateOne");

    const result = await setAccountStatus(userId, { active: false });

    expect(findByIdAndUpdate).toHaveBeenCalledWith(
      userId,
      { $set: { active: false } },
      { returnDocument: "after", runValidators: true },
    );
    expect(studentUpdate).not.toHaveBeenCalled();
    expect(result).toEqual({
      id: userId,
      fullName: "Mariam El-Sayed",
      email: "mariam.elsayed@student.chronos.example",
      role: "advising-student",
      accountStatus: "inactive",
    });
  });

  it("returns null for invalid or unknown user IDs", async () => {
    const findByIdAndUpdate = vi.spyOn(AccountIdentity, "findByIdAndUpdate");

    await expect(setAccountStatus("not-an-object-id", { active: true })).resolves.toBeNull();
    expect(findByIdAndUpdate).not.toHaveBeenCalled();

    findByIdAndUpdate.mockReturnValue({
      select: vi.fn().mockReturnValue({ lean: async () => null }),
    } as unknown as ReturnType<typeof AccountIdentity.findByIdAndUpdate>);
    await expect(setAccountStatus(userId, { active: true })).resolves.toBeNull();
  });
});
