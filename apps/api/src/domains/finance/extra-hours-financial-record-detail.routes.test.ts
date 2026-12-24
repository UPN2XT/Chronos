import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import type { Auth } from "../../infrastructure/auth.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import { createApp } from "../../app.js";

let server: Server | undefined;

afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});

function authFor(role: string | null, active = true) {
  const user = role
    ? {
        id: "staff-101",
        name: "Staff",
        email: role.endsWith("student")
          ? "student@student.chronos.example"
          : "staff@chronos.example",
        role,
        active,
      }
    : null;
  return { api: { getSession: async () => (user ? { user } : null) } } as unknown as Auth;
}

const paidDetail = {
  requestId: "507f1f77bcf86cd799439011",
  student: { id: "student-a", fullName: "Mariam Example", studentId: "64-12345" },
  amount: 2400,
  status: "paid" as const,
  settlementOption: "pay-now" as const,
  paymentMethod: "wallet" as const,
  settlementStatus: "settled" as const,
  transactionReference: "507f1f77bcf86cd799439012",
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
    transactionReference: "507f1f77bcf86cd799439012",
    amount: 2400,
    occurredAt: "2026-11-02T10:00:00.000Z",
    type: "payment-debit" as const,
  },
  deferredCharge: null,
  reversal: null,
};

const deferredDetail = {
  ...paidDetail,
  requestId: "507f1f77bcf86cd799439021",
  amount: 4000,
  status: "deferred" as const,
  settlementOption: "next-installment" as const,
  paymentMethod: null,
  settlementStatus: "outstanding" as const,
  transactionReference: null,
  deferredChargeReference: "507f1f77bcf86cd799439022",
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
    deferredChargeReference: "507f1f77bcf86cd799439022",
    amount: 4000,
    status: "outstanding" as const,
    confirmedAt: "2026-11-04T10:00:00.000Z",
    installmentId: "507f1f77bcf86cd799439023",
    installmentDueAt: "2026-12-01T10:00:00.000Z",
  },
  reversal: null,
};

async function start(
  role: string | null,
  active = true,
  getExtraHoursFinancialRecordDetail = vi.fn(async (requestId: string) => {
    if (requestId === paidDetail.requestId) return paidDetail;
    if (requestId === deferredDetail.requestId) return deferredDetail;
    return null;
  }),
  reverseExtraHoursRequest = vi.fn(async (_actorUserId: string, requestId: string) => ({
    requestId,
    status: "cancelled" as const,
    type: "refund" as const,
    amount: 2400,
    reversalTransactionId: "507f1f77bcf86cd799439099",
    resultingBalance: 2400,
    cancelledAt: "2026-11-16T10:00:00.000Z",
  })),
) {
  server = createApp(authFor(role, active), {
    finance: { getExtraHoursFinancialRecordDetail, reverseExtraHoursRequest },
  }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const { port } = server.address() as { port: number };
  return { port, getExtraHoursFinancialRecordDetail, reverseExtraHoursRequest };
}

describe("Extra-hours financial record detail routes", () => {
  it.each(["coordinator", "administrator"])(
    "allows %s to open paid and deferred financial record details",
    async (role) => {
      const { port, getExtraHoursFinancialRecordDetail } = await start(role);
      const paid = await fetch(
        `http://127.0.0.1:${port}/api/finance/extra-hours/financial-records/${paidDetail.requestId}`,
      );
      expect(paid.status).toBe(200);
      expect(await paid.json()).toEqual(paidDetail);

      const deferred = await fetch(
        `http://127.0.0.1:${port}/api/finance/extra-hours/financial-records/${deferredDetail.requestId}`,
      );
      expect(deferred.status).toBe(200);
      expect(await deferred.json()).toEqual(deferredDetail);
      expect(getExtraHoursFinancialRecordDetail).toHaveBeenCalledWith(paidDetail.requestId);
      expect(getExtraHoursFinancialRecordDetail).toHaveBeenCalledWith(deferredDetail.requestId);
    },
  );

  it.each(["advisor", "normal-student", "advising-student"])(
    "rejects %s from financial record detail",
    async (role) => {
      const { port, getExtraHoursFinancialRecordDetail } = await start(role);
      expect(
        (
          await fetch(
            `http://127.0.0.1:${port}/api/finance/extra-hours/financial-records/${paidDetail.requestId}`,
          )
        ).status,
      ).toBe(403);
      expect(getExtraHoursFinancialRecordDetail).not.toHaveBeenCalled();
    },
  );

  it("rejects unauthenticated and inactive staff", async () => {
    const unauthenticated = await start(null);
    expect(
      (
        await fetch(
          `http://127.0.0.1:${unauthenticated.port}/api/finance/extra-hours/financial-records/${paidDetail.requestId}`,
        )
      ).status,
    ).toBe(401);
    expect(unauthenticated.getExtraHoursFinancialRecordDetail).not.toHaveBeenCalled();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;

    for (const role of ["coordinator", "administrator"] as const) {
      const inactive = await start(role, false);
      expect(
        (
          await fetch(
            `http://127.0.0.1:${inactive.port}/api/finance/extra-hours/financial-records/${paidDetail.requestId}`,
          )
        ).status,
      ).toBe(401);
      expect(inactive.getExtraHoursFinancialRecordDetail).not.toHaveBeenCalled();
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  it("rejects malformed identifiers and returns 404 for unknown records", async () => {
    const { port, getExtraHoursFinancialRecordDetail } = await start("coordinator");
    expect(
      (
        await fetch(
          `http://127.0.0.1:${port}/api/finance/extra-hours/financial-records/not-a-valid-id`,
        )
      ).status,
    ).toBe(400);
    expect(getExtraHoursFinancialRecordDetail).not.toHaveBeenCalled();

    const missing = await fetch(
      `http://127.0.0.1:${port}/api/finance/extra-hours/financial-records/507f1f77bcf86cd799439099`,
    );
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({
      message: "Extra-hours financial record not found.",
    });
  });
});

describe("Extra-hours reversal route", () => {
  it.each(["coordinator", "administrator"])(
    "allows %s to reverse a financial record",
    async (role) => {
      const { port, reverseExtraHoursRequest } = await start(role);
      const response = await fetch(
        `http://127.0.0.1:${port}/api/finance/extra-hours/financial-records/${paidDetail.requestId}/reversal`,
        { method: "POST" },
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ status: "cancelled", type: "refund" });
      expect(reverseExtraHoursRequest).toHaveBeenCalledWith("staff-101", paidDetail.requestId);
    },
  );

  it.each(["advisor", "normal-student", "advising-student"])("rejects %s", async (role) => {
    const { port, reverseExtraHoursRequest } = await start(role);
    const response = await fetch(
      `http://127.0.0.1:${port}/api/finance/extra-hours/financial-records/${paidDetail.requestId}/reversal`,
      { method: "POST" },
    );
    expect(response.status).toBe(403);
    expect(reverseExtraHoursRequest).not.toHaveBeenCalled();
  });
});
