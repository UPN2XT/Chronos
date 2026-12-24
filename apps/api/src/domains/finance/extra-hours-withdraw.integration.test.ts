import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAdvisorFixture, createStudentFixture } from "../accounts/test-support.js";
import { StudentProfile } from "../accounts/model.js";
import { ExtraHoursRequest } from "./model.js";
import { extraCreditHoursService } from "./extra-credit-hours.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)("Extra-hours withdrawal", { timeout: 30000 }, () => {
  const databaseName = `chronos_it96_${randomUUID().replaceAll("-", "")}`;
  let advisorId = "";
  let otherAdvisorId = "";
  let studentId = "";
  let termId = "";

  async function makeRequest(
    status: "pending" | "awaiting-payment-choice" | "rejected" | "paid" | "deferred",
  ) {
    return ExtraHoursRequest.create({
      studentUserId: studentId,
      advisorUserId: advisorId,
      academicTermId: termId,
      status,
      ...(status === "awaiting-payment-choice" || status === "deferred" || status === "paid"
        ? { approvedAt: new Date("2026-11-01T12:00:00.000Z") }
        : {}),
      ...(status === "rejected"
        ? { decidedAt: new Date("2026-11-01T12:00:00.000Z"), responseNote: "Not eligible." }
        : {}),
      courses: [
        {
          courseCode: "CSEN 501",
          courseName: "Networks",
          creditHours: 2,
          classification: "new",
          pricePerHour: 800,
          subtotal: 1600,
        },
      ],
      requestedHours: 2,
      totalCost: 1600,
    });
  }

  beforeAll(async () => {
    await mongoose.connect(process.env.MONGODB_TEST_URI!, {
      dbName: databaseName,
      serverSelectionTimeoutMS: 5000,
    });
    await ExtraHoursRequest.init();
    const { termService } = await import("../terms/service.js");
    termId = (
      await termService.createTerm({
        name: "Winter",
        academicYear: "2890/2891",
        season: "winter",
        startsAt: "2026-01-01T00:00:00Z",
        endsAt: "2026-04-30T00:00:00Z",
        teachingStartsAt: "2026-01-10T00:00:00Z",
        teachingEndsAt: "2026-04-20T00:00:00Z",
        advisingDeadline: "2026-01-05T00:00:00Z",
        swapDeadline: "2026-01-20T00:00:00Z",
      })
    ).id;
    advisorId = await createAdvisorFixture("Advisor");
    otherAdvisorId = await createAdvisorFixture("Other Advisor");
    studentId = await createStudentFixture({
      name: "Student",
      assignedAdvisorId: advisorId,
      currentAcademicTermId: termId,
    });
  });

  afterAll(async () => {
    if (mongoose.connection.readyState === 1 && mongoose.connection.name === databaseName) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  });

  it("withdraws only a request authored by the currently assigned Advisor and preserves its record", async () => {
    const request = await makeRequest("pending");
    const result = await extraCreditHoursService.withdrawRequest(
      { id: advisorId, role: "advisor" },
      request.id,
    );
    expect(result.status).toBe("withdrawn");
    expect(Number.isNaN(Date.parse(result.withdrawnAt))).toBe(false);
    expect(await ExtraHoursRequest.findById(request._id).lean()).toMatchObject({
      status: "withdrawn",
      withdrawnByUserId: advisorId,
      withdrawnAt: new Date(result.withdrawnAt),
      totalCost: 1600,
      courses: [{ courseCode: "CSEN 501" }],
    });
    await expect(
      extraCreditHoursService.withdrawRequest({ id: advisorId, role: "advisor" }, request.id),
    ).rejects.toMatchObject({ status: 409 });
  });

  it.each(["awaiting-payment-choice", "rejected", "paid", "deferred"] as const)(
    "cannot withdraw %s",
    async (status) => {
      const request = await makeRequest(status);
      const before = await ExtraHoursRequest.findById(request._id).lean();
      await expect(
        extraCreditHoursService.withdrawRequest({ id: advisorId, role: "advisor" }, request.id),
      ).rejects.toMatchObject({ status: 409 });
      expect(await ExtraHoursRequest.findById(request._id).lean()).toMatchObject({
        status: before!.status,
      });
    },
  );

  it("masks another Advisor's request and rejects non-Advisors", async () => {
    const request = await makeRequest("pending");
    await expect(
      extraCreditHoursService.withdrawRequest({ id: otherAdvisorId, role: "advisor" }, request.id),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      extraCreditHoursService.withdrawRequest({ id: advisorId, role: "coordinator" }, request.id),
    ).rejects.toMatchObject({ status: 403 });
    expect((await ExtraHoursRequest.findById(request._id).lean())?.status).toBe("pending");
  });

  it("rejects withdrawal after the student has been reassigned", async () => {
    const request = await makeRequest("pending");
    await StudentProfile.updateOne(
      { userId: studentId },
      { $set: { assignedAdvisorId: otherAdvisorId } },
    );
    await expect(
      extraCreditHoursService.withdrawRequest({ id: advisorId, role: "advisor" }, request.id),
    ).rejects.toMatchObject({ status: 404 });
    expect((await ExtraHoursRequest.findById(request._id).lean())?.status).toBe("pending");
    await StudentProfile.updateOne(
      { userId: studentId },
      { $set: { assignedAdvisorId: advisorId } },
    );
  });

  it("allows only one of two simultaneous duplicate withdrawal attempts", async () => {
    const request = await makeRequest("pending");
    const attempts = await Promise.allSettled([
      extraCreditHoursService.withdrawRequest({ id: advisorId, role: "advisor" }, request.id),
      extraCreditHoursService.withdrawRequest({ id: advisorId, role: "advisor" }, request.id),
    ]);
    expect(attempts.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(
      attempts.filter((result) => result.status === "rejected" && result.reason.status === 409),
    ).toHaveLength(1);
    expect((await ExtraHoursRequest.findById(request._id).lean())?.status).toBe("withdrawn");
  });

  it("allows only one winner when withdrawal races a Coordinator's pending claim", async () => {
    const request = await makeRequest("pending");
    const withdraw = extraCreditHoursService.withdrawRequest(
      { id: advisorId, role: "advisor" },
      request.id,
    );
    const approveClaim = ExtraHoursRequest.findOneAndUpdate(
      { _id: request._id, status: "pending" },
      {
        $set: {
          status: "awaiting-payment-choice",
          approvedAt: new Date(),
          decidedAt: new Date(),
        },
      },
      { returnDocument: "after", overwriteImmutable: true, runValidators: true },
    ).lean();
    const results = await Promise.allSettled([withdraw, approveClaim]);
    const stored = await ExtraHoursRequest.findById(request._id).lean();
    expect(["withdrawn", "awaiting-payment-choice"]).toContain(stored?.status);
    expect(
      results.filter((result) => result.status === "fulfilled" && result.value !== null),
    ).toHaveLength(1);
    if (stored?.status === "withdrawn") expect(stored.withdrawnByUserId).toBe(advisorId);
    else expect(stored?.approvedAt).toBeInstanceOf(Date);
  });
});
