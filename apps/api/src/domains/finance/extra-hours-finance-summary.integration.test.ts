import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AcademicTerm } from "../terms/model.js";
import { AccountIdentity, StudentProfile } from "../accounts/model.js";
import {
  DeferredCharge,
  ExtraHoursRequest,
  UniversityInstallment,
  WalletTransaction,
} from "./model.js";
import { getExtraHoursFinanceSummary } from "./finance-summary.js";

// Fixed "today" for deterministic aging: Cairo calendar date 2026-12-08 (UTC+2).
const FIXED_NOW = new Date("2026-12-08T12:00:00.000Z");

let mongo: MongoMemoryServer | undefined;

describe("per-term extra-hours finance summary", { timeout: 30000 }, () => {
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(FIXED_NOW);
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri(), { dbName: "chronos_finance_summary_test" });
    await Promise.all([
      AcademicTerm.init(),
      ExtraHoursRequest.init(),
      DeferredCharge.init(),
      UniversityInstallment.init(),
      WalletTransaction.init(),
      AccountIdentity.init(),
      StudentProfile.init(),
    ]);
  }, 60000);

  beforeEach(async () => {
    await Promise.all([
      AcademicTerm.deleteMany({}),
      ExtraHoursRequest.deleteMany({}),
      DeferredCharge.deleteMany({}),
      UniversityInstallment.deleteMany({}),
      WalletTransaction.deleteMany({}),
      AccountIdentity.deleteMany({}),
      StudentProfile.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    vi.useRealTimers();
    await mongoose.disconnect();
    await mongo?.stop();
  });

  async function student(name: string, studentId: string) {
    const user = await AccountIdentity.create({
      name,
      email: `${studentId.replace("-", ".")}@student.chronos.example`,
      role: "advising-student",
      active: true,
    });
    await StudentProfile.create({
      userId: user._id.toString(),
      studentId,
      faculty: "Engineering",
      currentSemester: 4,
      academicStanding: "good-academic-standing",
    });
    return user._id.toString();
  }

  async function term(overrides: {
    name: string;
    academicYear: string;
    season: "winter" | "spring" | "summer";
    startsAt: string;
    endsAt: string;
  }) {
    return AcademicTerm.create({
      ...overrides,
      teachingStartsAt: new Date(overrides.startsAt),
      teachingEndsAt: new Date(overrides.endsAt),
      advisingDeadline: new Date(overrides.endsAt),
      swapDeadline: new Date(overrides.endsAt),
    });
  }

  const course = (code: string, creditHours: number, pricePerHour: number) => ({
    courseCode: code,
    courseName: `${code} fixture`,
    creditHours,
    pricePerHour,
    subtotal: creditHours * pricePerHour,
  });

  async function request(
    fields: {
      studentUserId: string;
      academicTermId: string;
      status: "paid" | "deferred" | "cancelled" | "awaiting-payment-choice";
      totalCost: number;
      paymentMethod?: "wallet" | "gateway";
      reversalType?: "refund" | "deferred-charge-cancellation";
      gatewayPaymentReference?: string;
      gatewayPaymentHistory?: Array<{ status: "failed" | "cancelled" }>;
    } & Record<string, unknown>,
  ) {
    return ExtraHoursRequest.create({
      courses: [course("CSEN 502", 4, fields.totalCost / 4)],
      approvedAt: new Date("2026-11-20T09:00:00.000Z"),
      activatedAt: new Date("2026-11-20T09:00:00.000Z"),
      ...fields,
    });
  }

  async function debit(userId: string, requestId: string, amount: number) {
    const payment = await WalletTransaction.create({
      userId,
      type: "payment-debit",
      amount,
      occurredAt: new Date("2026-12-05T10:00:00.000Z"),
      related: { type: "request", id: requestId, label: "Fixture payment" },
      resultingBalance: 0,
    });
    await ExtraHoursRequest.updateOne(
      { _id: requestId },
      { $set: { paymentTransactionId: payment._id } },
    );
    return payment;
  }

  async function installment(userId: string, dueAt: string) {
    return UniversityInstallment.create({ studentUserId: userId, dueAt: new Date(dueAt) });
  }

  async function charge(
    requestId: mongoose.Types.ObjectId | string,
    installmentId: mongoose.Types.ObjectId | string,
    amount: number,
    status: "outstanding" | "settled" | "cancelled",
  ) {
    const request = await ExtraHoursRequest.findById(requestId).select("studentUserId").lean();
    const charge = await DeferredCharge.create({
      requestId,
      studentUserId: request!.studentUserId,
      installmentId,
      amount,
      status,
      confirmedAt: new Date("2026-11-25T09:00:00.000Z"),
    });
    await ExtraHoursRequest.updateOne(
      { _id: requestId },
      { $set: { deferredChargeId: charge._id } },
    );
    return charge;
  }

  /** Active Winter 2026 term plus one earlier Spring 2026 term and every fixture request. */
  async function seedTermsAndRequests() {
    const winter = await term({
      name: "Winter 2026",
      academicYear: "2026/2027",
      season: "winter",
      startsAt: "2026-11-01T09:00:00.000Z",
      endsAt: "2027-03-01T09:00:00.000Z",
    });
    const spring = await term({
      name: "Spring 2026",
      academicYear: "2025/2026",
      season: "spring",
      startsAt: "2026-01-15T09:00:00.000Z",
      endsAt: "2026-05-30T09:00:00.000Z",
    });

    const studentA = await student("Aya Adel", "64-10001");
    const studentB = await student("Omar Farouk", "64-10002");
    const studentC = await student("Laila Mostafa", "64-10003");
    const studentD = await student("Karim Samir", "64-10004");

    // Installment due dates around FIXED_NOW (Cairo 2026-12-08): -7d, +28d, +48d.
    const overdueDue = await installment(studentA, "2026-12-01T09:00:00.000Z");
    const within30Due = await installment(studentB, "2027-01-05T09:00:00.000Z");
    const days3160Due = await installment(studentA, "2027-01-25T09:00:00.000Z");

    // Collected: wallet and gateway payments.
    const paidWallet = await request({
      studentUserId: studentA,
      academicTermId: winter._id.toString(),
      status: "paid",
      totalCost: 1600,
      paymentMethod: "wallet",
    });
    await debit(studentA, paidWallet._id.toString(), 1600);
    const paidGateway = await request({
      studentUserId: studentB,
      academicTermId: winter._id.toString(),
      status: "paid",
      totalCost: 2400,
      paymentMethod: "gateway",
      gatewayPaymentReference: "pi_test_finance_summary_a",
    });
    await ExtraHoursRequest.updateOne(
      { _id: paidGateway._id },
      { $set: { activatedAt: new Date("2026-12-05T10:00:00.000Z") } },
    );

    // Deferred charges: two outstanding for A (repeat deferrer), one settled and one
    // outstanding for B, plus a cancelled charge for C.
    const deferredOverdue = await request({
      studentUserId: studentA,
      academicTermId: winter._id.toString(),
      status: "deferred",
      totalCost: 800,
    });
    await charge(deferredOverdue._id, overdueDue._id, 800, "outstanding");
    const deferred3160 = await request({
      studentUserId: studentA,
      academicTermId: winter._id.toString(),
      status: "deferred",
      totalCost: 1200,
    });
    await charge(deferred3160._id, days3160Due._id, 1200, "outstanding");
    const deferredSettled = await request({
      studentUserId: studentB,
      academicTermId: winter._id.toString(),
      status: "deferred",
      totalCost: 1000,
    });
    await charge(deferredSettled._id, within30Due._id, 1000, "settled");
    const deferredWithin30 = await request({
      studentUserId: studentB,
      academicTermId: winter._id.toString(),
      status: "deferred",
      totalCost: 1000,
    });
    await charge(deferredWithin30._id, within30Due._id, 1000, "outstanding");

    // Reversals: a wallet refund and a deferred-charge cancellation.
    const refunded = await request({
      studentUserId: studentC,
      academicTermId: winter._id.toString(),
      status: "cancelled",
      totalCost: 800,
      paymentMethod: "wallet",
      reversalType: "refund",
    });
    await debit(studentC, refunded._id.toString(), 800);
    const chargeCancelled = await request({
      studentUserId: studentC,
      academicTermId: winter._id.toString(),
      status: "cancelled",
      totalCost: 400,
      reversalType: "deferred-charge-cancellation",
    });
    await charge(chargeCancelled._id, days3160Due._id, 400, "cancelled");

    // Not billed yet: approved and awaiting the student's payment choice after two
    // failed/cancelled gateway attempts.
    await request({
      studentUserId: studentD,
      academicTermId: winter._id.toString(),
      status: "awaiting-payment-choice",
      totalCost: 3200,
      gatewayPaymentHistory: [{ status: "failed" }, { status: "cancelled" }],
    });

    // Other-term cohort: billed in Spring 2026, so Winter totals must exclude it.
    const springPaid = await request({
      studentUserId: studentB,
      academicTermId: spring._id.toString(),
      status: "paid",
      totalCost: 1500,
      paymentMethod: "wallet",
    });
    await debit(studentB, springPaid._id.toString(), 1500);

    return { winter, spring };
  }

  it("aggregates the active term with aging and repeat deferrers by default", async () => {
    const { winter } = await seedTermsAndRequests();
    const result = await getExtraHoursFinanceSummary();

    expect(result.terms.map((t) => t.name)).toEqual(["Spring 2026", "Winter 2026"]);
    expect(result.selectedTermId).toBe(winter._id.toString());
    expect(result.summary).toMatchObject({
      termId: winter._id.toString(),
      billedTotal: 9200,
      collected: { wallet: 1600, gateway: 2400, viaInstallment: 1000 },
      outstandingDeferred: { students: 2, amount: 3000 },
      refunded: { count: 1, amount: 800 },
      chargeCancelled: { count: 1, amount: 400 },
      failedGatewayAttempts: { count: 2, attemptedAmount: 6400 },
      awaitingSettlement: { requests: 1, amount: 3200 },
    });

    // Q1 identity: billed total is the disjoint sum of every money bucket.
    const { summary } = result;
    expect(summary.billedTotal).toBe(
      summary.collected.wallet +
        summary.collected.gateway +
        summary.collected.viaInstallment +
        summary.outstandingDeferred.amount +
        summary.refunded.amount +
        summary.chargeCancelled.amount,
    );

    // Aging by installment due date vs Cairo "today" (2026-12-08).
    expect(summary.aging).toEqual([
      { bucket: "overdue", students: 1, amount: 800 },
      { bucket: "within-30-days", students: 1, amount: 1000 },
      { bucket: "days-31-60", students: 1, amount: 1200 },
      { bucket: "beyond-60-days", students: 0, amount: 0 },
    ]);

    // A has two outstanding deferrals; B's single charge does not qualify.
    expect(summary.repeatDeferrers).toEqual([
      {
        studentId: "64-10001",
        fullName: "Aya Adel",
        outstandingCharges: 2,
        outstandingAmount: 2000,
      },
    ]);
  });

  it("scopes each term to the charges billed in that term", async () => {
    const { spring } = await seedTermsAndRequests();
    const result = await getExtraHoursFinanceSummary(spring._id.toString());

    expect(result.selectedTermId).toBe(spring._id.toString());
    expect(result.summary.billedTotal).toBe(1500);
    expect(result.summary.collected).toEqual({ wallet: 1500, gateway: 0, viaInstallment: 0 });
    expect(result.summary.outstandingDeferred).toEqual({ students: 0, amount: 0 });
    expect(result.summary.refunded).toEqual({ count: 0, amount: 0 });
    expect(result.summary.chargeCancelled).toEqual({ count: 0, amount: 0 });
    expect(result.summary.repeatDeferrers).toEqual([]);
  });

  it("selects the most recent term when no term is active", async () => {
    const older = await term({
      name: "Winter 2025",
      academicYear: "2024/2025",
      season: "winter",
      startsAt: "2024-11-01T09:00:00.000Z",
      endsAt: "2025-03-01T09:00:00.000Z",
    });
    const newer = await term({
      name: "Summer 2026",
      academicYear: "2025/2026",
      season: "summer",
      startsAt: "2026-09-01T09:00:00.000Z",
      endsAt: "2026-11-30T09:00:00.000Z",
    });

    const result = await getExtraHoursFinanceSummary();
    expect(result.selectedTermId).toBe(newer._id.toString());
    expect(result.terms.map((t) => t.id)).toEqual([older._id.toString(), newer._id.toString()]);
    expect(result.summary.billedTotal).toBe(0);
  });

  it("computes a zeroed summary for an unknown term id", async () => {
    await seedTermsAndRequests();
    const unknown = "c31000000000000000000099";
    const result = await getExtraHoursFinanceSummary(unknown);

    expect(result.selectedTermId).toBe(unknown);
    expect(result.terms).toHaveLength(2);
    expect(result.summary.billedTotal).toBe(0);
    expect(result.summary.outstandingDeferred).toEqual({ students: 0, amount: 0 });
  });
});
