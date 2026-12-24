import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  findOneRequest,
  findOnePayment,
  findOneCharge,
  findByIdInstallment,
  getAccountIdentity,
  getStudentProfile,
} = vi.hoisted(() => ({
  findOneRequest: vi.fn(),
  findOnePayment: vi.fn(),
  findOneCharge: vi.fn(),
  findByIdInstallment: vi.fn(),
  getAccountIdentity: vi.fn(),
  getStudentProfile: vi.fn(),
}));

vi.mock("./model.js", () => ({
  ExtraHoursRequest: { findOne: (...args: unknown[]) => findOneRequest(...args) },
  WalletTransaction: { findOne: (...args: unknown[]) => findOnePayment(...args) },
  DeferredCharge: { findOne: (...args: unknown[]) => findOneCharge(...args) },
  UniversityInstallment: { findById: (...args: unknown[]) => findByIdInstallment(...args) },
  WalletAccount: {},
}));

vi.mock("../accounts/service.js", () => ({
  getAccountIdentity: (...args: unknown[]) => getAccountIdentity(...args),
  getStudentProfile: (...args: unknown[]) => getStudentProfile(...args),
  findAdvisingStudentsByStudentId: vi.fn(),
}));

import { getExtraHoursFinancialRecordDetail } from "./service.js";

const paidRequestId = "507f1f77bcf86cd799439011";
const paymentId = "507f1f77bcf86cd799439012";
const deferredRequestId = "507f1f77bcf86cd799439021";
const chargeId = "507f1f77bcf86cd799439022";
const installmentId = "507f1f77bcf86cd799439023";
const studentUserId = "student-a";

function lean<T>(value: T) {
  return { lean: async () => value };
}

beforeEach(() => {
  findOneRequest.mockReset();
  findOnePayment.mockReset();
  findOneCharge.mockReset();
  findByIdInstallment.mockReset();
  getAccountIdentity.mockReset();
  getStudentProfile.mockReset();
  getAccountIdentity.mockResolvedValue({ fullName: "Mariam Example" });
  getStudentProfile.mockResolvedValue({ studentId: "64-12345" });
});

describe("Extra-hours financial record detail", () => {
  it("resolves paid record identity with course itemization and payment details", async () => {
    findOneRequest.mockReturnValue(
      lean({
        _id: { toString: () => paidRequestId },
        studentUserId,
        academicTermId: "winter-2026",
        status: "paid",
        totalCost: 2400,
        approvedAt: new Date("2026-11-01T10:00:00.000Z"),
        decidedAt: new Date("2026-11-01T10:00:00.000Z"),
        responseNote: "Approved for overload.",
        activatedAt: new Date("2026-11-02T10:00:00.000Z"),
        createdAt: new Date("2026-10-30T10:00:00.000Z"),
        paymentTransactionId: { toString: () => paymentId },
        deferredChargeId: null,
        courses: [
          {
            courseCode: "CSEN 401",
            courseName: "Networks",
            creditHours: 3,
            pricePerHour: 800,
            subtotal: 2400,
          },
        ],
      }),
    );
    findOnePayment.mockReturnValue(
      lean({
        _id: { toString: () => paymentId },
        amount: 2400,
        occurredAt: new Date("2026-11-02T10:00:00.000Z"),
        type: "payment-debit",
        related: { type: "request", id: paidRequestId },
      }),
    );

    const detail = await getExtraHoursFinancialRecordDetail(paidRequestId);
    expect(detail).toMatchObject({
      requestId: paidRequestId,
      student: { id: studentUserId, fullName: "Mariam Example", studentId: "64-12345" },
      amount: 2400,
      status: "paid",
      settlementOption: "pay-now",
      settlementStatus: "settled",
      transactionReference: paymentId,
      deferredChargeReference: null,
      recordedAt: "2026-11-02T10:00:00.000Z",
      academicTermId: "winter-2026",
      approvedAt: "2026-11-01T10:00:00.000Z",
      decidedAt: "2026-11-01T10:00:00.000Z",
      responseNote: "Approved for overload.",
      courses: [
        {
          courseCode: "CSEN 401",
          courseName: "Networks",
          creditHours: 3,
          pricePerHour: 800,
          subtotal: 2400,
        },
      ],
      payment: {
        transactionReference: paymentId,
        amount: 2400,
        occurredAt: "2026-11-02T10:00:00.000Z",
        type: "payment-debit",
      },
      deferredCharge: null,
    });
  });

  it("resolves deferred record identity with charge and installment details", async () => {
    findOneRequest.mockReturnValue(
      lean({
        _id: { toString: () => deferredRequestId },
        studentUserId,
        academicTermId: "winter-2026",
        status: "deferred",
        totalCost: 4000,
        approvedAt: new Date("2026-11-03T10:00:00.000Z"),
        decidedAt: new Date("2026-11-03T10:00:00.000Z"),
        responseNote: "Defer to installment.",
        activatedAt: new Date("2026-11-04T10:00:00.000Z"),
        createdAt: new Date("2026-11-01T10:00:00.000Z"),
        paymentTransactionId: null,
        deferredChargeId: { toString: () => chargeId },
        courses: [
          {
            courseCode: "MATH 301",
            courseName: "Analysis",
            creditHours: 4,
            pricePerHour: 1000,
            subtotal: 4000,
          },
        ],
      }),
    );
    findOneCharge.mockReturnValue(
      lean({
        _id: { toString: () => chargeId },
        requestId: { toString: () => deferredRequestId },
        amount: 4000,
        status: "outstanding",
        confirmedAt: new Date("2026-11-04T10:00:00.000Z"),
        installmentId: { toString: () => installmentId },
      }),
    );
    findByIdInstallment.mockReturnValue({
      select: () => lean({ dueAt: new Date("2026-12-01T10:00:00.000Z") }),
    });

    const detail = await getExtraHoursFinancialRecordDetail(deferredRequestId);
    expect(detail).toMatchObject({
      requestId: deferredRequestId,
      status: "deferred",
      settlementOption: "next-installment",
      settlementStatus: "outstanding",
      deferredChargeReference: chargeId,
      transactionReference: null,
      recordedAt: "2026-11-04T10:00:00.000Z",
      responseNote: "Defer to installment.",
      courses: [
        {
          courseCode: "MATH 301",
          courseName: "Analysis",
          creditHours: 4,
          pricePerHour: 1000,
          subtotal: 4000,
        },
      ],
      payment: null,
      deferredCharge: {
        deferredChargeReference: chargeId,
        amount: 4000,
        status: "outstanding",
        confirmedAt: "2026-11-04T10:00:00.000Z",
        installmentId,
        installmentDueAt: "2026-12-01T10:00:00.000Z",
      },
    });
  });

  it("resolves sandbox gateway payment details without reading a wallet transaction", async () => {
    const gatewayReference = "sandbox_507f1f77bcf86cd799439099";
    const paidAt = new Date("2026-11-03T10:00:00.000Z");
    findOneRequest.mockReturnValue(
      lean({
        _id: { toString: () => paidRequestId },
        studentUserId,
        academicTermId: "winter-2026",
        status: "paid",
        totalCost: 2400,
        approvedAt: new Date("2026-11-01T10:00:00.000Z"),
        activatedAt: paidAt,
        paymentMethod: "gateway",
        paymentTransactionId: null,
        gatewayPaymentReference: gatewayReference,
        deferredChargeId: null,
        courses: [
          {
            courseCode: "CSEN 401",
            courseName: "Networks",
            creditHours: 3,
            pricePerHour: 800,
            subtotal: 2400,
          },
        ],
      }),
    );

    const detail = await getExtraHoursFinancialRecordDetail(paidRequestId);

    expect(detail).toMatchObject({
      paymentMethod: "gateway",
      transactionReference: gatewayReference,
      recordedAt: paidAt.toISOString(),
      payment: {
        transactionReference: gatewayReference,
        amount: 2400,
        occurredAt: paidAt.toISOString(),
        type: "gateway-payment",
      },
    });
    expect(findOnePayment).not.toHaveBeenCalled();
  });

  it("retains reversal actor, time and refund reference in a cancelled financial detail", async () => {
    const cancelledAt = new Date("2026-11-05T10:00:00.000Z");
    const refundId = "507f1f77bcf86cd799439099";
    findOneRequest.mockReturnValue(
      lean({
        _id: { toString: () => paidRequestId },
        studentUserId,
        academicTermId: "winter-2026",
        status: "cancelled",
        totalCost: 2400,
        approvedAt: new Date("2026-11-01T10:00:00.000Z"),
        activatedAt: new Date("2026-11-02T10:00:00.000Z"),
        paymentMethod: "wallet",
        paymentTransactionId: { toString: () => paymentId },
        refundTransactionId: { toString: () => refundId },
        cancelledAt,
        cancelledByUserId: "coordinator-a",
        reversalType: "refund",
        courses: [
          {
            courseCode: "CSEN 401",
            courseName: "Networks",
            creditHours: 3,
            pricePerHour: 800,
            subtotal: 2400,
          },
        ],
      }),
    );
    findOnePayment.mockReturnValue(
      lean({
        _id: { toString: () => paymentId },
        amount: 2400,
        occurredAt: new Date("2026-11-02T10:00:00.000Z"),
        type: "payment-debit",
        related: { type: "request", id: paidRequestId },
      }),
    );

    const detail = await getExtraHoursFinancialRecordDetail(paidRequestId);

    expect(detail).toMatchObject({
      status: "cancelled",
      settlementStatus: "cancelled",
      reversal: {
        type: "refund",
        cancelledAt: cancelledAt.toISOString(),
        cancelledByUserId: "coordinator-a",
        refundTransactionReference: refundId,
      },
    });
  });

  it("returns null for unknown, pending, mismatched or unrelated finance links", async () => {
    findOneRequest.mockReturnValue(lean(null));
    expect(await getExtraHoursFinancialRecordDetail(paidRequestId)).toBeNull();

    findOneRequest.mockReturnValue(
      lean({
        _id: { toString: () => paidRequestId },
        studentUserId,
        status: "pending",
        courses: [],
        totalCost: 0,
      }),
    );
    // Query constrains status, but guard anyway if lean returns pending.
    expect(await getExtraHoursFinancialRecordDetail(paidRequestId)).toBeNull();

    findOneRequest.mockReturnValue(
      lean({
        _id: { toString: () => paidRequestId },
        studentUserId,
        academicTermId: "winter-2026",
        status: "paid",
        totalCost: 2400,
        paymentTransactionId: { toString: () => paymentId },
        courses: [],
      }),
    );
    findOnePayment.mockReturnValue(lean(null));
    expect(await getExtraHoursFinancialRecordDetail(paidRequestId)).toBeNull();

    findOneRequest.mockReturnValue(
      lean({
        _id: { toString: () => deferredRequestId },
        studentUserId,
        academicTermId: "winter-2026",
        status: "deferred",
        totalCost: 4000,
        deferredChargeId: { toString: () => chargeId },
        courses: [],
      }),
    );
    findOneCharge.mockReturnValue(lean(null));
    expect(await getExtraHoursFinancialRecordDetail(deferredRequestId)).toBeNull();

    expect(await getExtraHoursFinancialRecordDetail("not-an-object-id")).toBeNull();
  });
});
