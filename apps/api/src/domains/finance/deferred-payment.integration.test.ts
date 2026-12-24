import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DeferredCharge, ExtraHoursRequest, UniversityInstallment } from "./model.js";
import { confirmDeferredExtraHours } from "./service.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)("Deferred installment transaction", () => {
  const databaseName = `chronos_it92_${randomUUID().replaceAll("-", "")}`;
  const now = new Date("2026-10-31T10:00:00.000Z");
  let studentUserId = "student-test";
  let requestId = "";
  let installmentId = "";
  let noInstallmentRequestId = "";
  let raceRequestId = "";
  const noInstallmentStudentId = "student-deferred-no-installment";
  const raceStudentId = "student-deferred-race";

  beforeAll(async () => {
    await mongoose.connect(process.env.MONGODB_TEST_URI!, {
      dbName: databaseName,
      serverSelectionTimeoutMS: 5000,
    });
    await Promise.all([ExtraHoursRequest.init(), UniversityInstallment.init()]);
    // Legacy finance records can predate request references; they must not make
    // the one-charge-per-request index impossible to build during demo:init.
    await mongoose.connection
      .collection("deferredcharges")
      .insertMany([{ requestId: null }, { requestId: null }, {}]);
    await DeferredCharge.init();
    const request = await ExtraHoursRequest.create({
      studentUserId,
      academicTermId: "winter-2026",
      status: "awaiting-payment-choice",
      courses: [
        {
          courseCode: "CSEN 501",
          courseName: "Data Base I",
          creditHours: 6,
          pricePerHour: 100,
          subtotal: 600,
        },
      ],
      totalCost: 600,
      approvedAt: new Date("2026-10-30T10:00:00.000Z"),
    });
    requestId = request._id.toString();
    const installment = await UniversityInstallment.create({
      studentUserId,
      dueAt: new Date("2026-12-01T00:00:00.000Z"),
      status: "upcoming",
    });
    installmentId = installment._id.toString();
    await UniversityInstallment.create({
      studentUserId,
      dueAt: new Date("2027-03-01T00:00:00.000Z"),
      status: "upcoming",
    });
    const noInstallmentRequest = await ExtraHoursRequest.create({
      studentUserId: noInstallmentStudentId,
      academicTermId: "winter-2026",
      courses: [
        {
          courseCode: "CSEN 501",
          courseName: "Data Base I",
          creditHours: 6,
          pricePerHour: 100,
          subtotal: 600,
        },
      ],
      totalCost: 600,
      approvedAt: now,
    });
    noInstallmentRequestId = noInstallmentRequest._id.toString();
    const raceRequest = await ExtraHoursRequest.create({
      studentUserId: raceStudentId,
      academicTermId: "winter-2026",
      courses: [
        {
          courseCode: "CSEN 501",
          courseName: "Data Base I",
          creditHours: 6,
          pricePerHour: 100,
          subtotal: 600,
        },
      ],
      totalCost: 600,
      approvedAt: now,
    });
    raceRequestId = raceRequest._id.toString();
    await UniversityInstallment.create({
      studentUserId: raceStudentId,
      dueAt: new Date("2026-12-01T00:00:00.000Z"),
      status: "upcoming",
    });
  });

  afterAll(async () => {
    try {
      if (mongoose.connection.readyState === 1) {
        if (
          mongoose.connection.name !== databaseName ||
          !/^chronos_it92_[a-f\d]{32}$/.test(mongoose.connection.name)
        )
          throw new Error("Refusing to remove a non-test database.");
        await mongoose.connection.dropDatabase();
      }
    } finally {
      await mongoose.disconnect();
    }
  });

  it("creates one outstanding charge on the next installment and activates courses atomically", async () => {
    const result = await confirmDeferredExtraHours(studentUserId, requestId, now);
    expect(result).toMatchObject({ amount: 600, installmentId, activatedCourses: ["CSEN 501"] });
    expect(
      await DeferredCharge.countDocuments({
        requestId,
        status: "outstanding",
        installmentId,
        amount: 600,
      }),
    ).toBe(1);
    expect(await ExtraHoursRequest.findById(requestId).lean()).toMatchObject({
      status: "deferred",
      activatedAt: now,
      activatedCreditHours: 6,
      activeCourseCodes: ["CSEN 501"],
      deferredChargeId: new mongoose.Types.ObjectId(result.chargeId),
    });
    await expect(confirmDeferredExtraHours(studentUserId, requestId, now)).rejects.toMatchObject({
      status: 409,
    });
    expect(await DeferredCharge.countDocuments({ requestId })).toBe(1);
  });

  it("does not charge a wallet or gateway", async () => {
    expect(
      await mongoose.connection
        .collection("wallettransactions")
        .countDocuments({ userId: studentUserId }),
    ).toBe(0);
  });

  it("does not activate or charge an approved request when no installment is upcoming", async () => {
    await expect(
      confirmDeferredExtraHours(noInstallmentStudentId, noInstallmentRequestId, now),
    ).rejects.toMatchObject({ status: 404 });
    expect(await ExtraHoursRequest.findById(noInstallmentRequestId).lean()).toMatchObject({
      status: "awaiting-payment-choice",
      activatedAt: null,
      activeCourseCodes: [],
    });
    expect(await DeferredCharge.countDocuments({ requestId: noInstallmentRequestId })).toBe(0);
  });

  it("allows only one confirmation when two requests race", async () => {
    const outcomes = await Promise.allSettled([
      confirmDeferredExtraHours(raceStudentId, raceRequestId, now),
      confirmDeferredExtraHours(raceStudentId, raceRequestId, now),
    ]);
    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.status === "rejected")).toHaveLength(1);
    const failure = outcomes.find((outcome) => outcome.status === "rejected");
    expect(failure).toMatchObject({ reason: { status: 409 } });
    expect(await DeferredCharge.countDocuments({ requestId: raceRequestId })).toBe(1);
    expect(await ExtraHoursRequest.countDocuments({ _id: raceRequestId, status: "deferred" })).toBe(
      1,
    );
  });
});
