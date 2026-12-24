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

function authFor(role: string | null, active = true, id = "student-88") {
  const user = role
    ? {
        id,
        name: "Student",
        email: role.endsWith("student")
          ? "student@student.chronos.example"
          : "staff@chronos.example",
        role,
        active,
      }
    : null;
  return { api: { getSession: async () => (user ? { user } : null) } } as unknown as Auth;
}

async function start(
  role: string | null,
  active = true,
  id = "student-88",
  getApprovedExtraHours = vi.fn(async () => [
    {
      id: "request-88",
      academicTermId: "winter-2026",
      courses: [
        {
          courseCode: "CSEN 401",
          courseName: "Networks",
          creditHours: 3,
          pricePerHour: 800,
          subtotal: 2400,
        },
      ],
      totalCost: 2400,
      approvedAt: "2026-11-05T10:00:00.000Z",
      nextInstallment: null,
      gatewayPaymentStatus: null,
    },
  ]),
  getOwnExtraHoursHistory = vi.fn(async () => [
    {
      id: "request-88-deferred",
      academicTermId: "winter-2026",
      status: "deferred" as const,
      settlementOption: "next-installment" as const,
      paymentMethod: null,
      settlementStatus: "outstanding" as const,
      courses: [
        {
          courseCode: "MATH 301",
          courseName: "Calculus",
          creditHours: 4,
          pricePerHour: 1000,
          subtotal: 4000,
        },
      ],
      totalCost: 4000,
      approvedAt: "2026-11-01T10:00:00.000Z",
      submittedAt: "2026-10-31T10:00:00.000Z",
      requestHistory: {
        status: "deferred" as const,
        decision: {
          result: "approved" as const,
          decidedAt: "2026-11-01T10:00:00.000Z",
          responseNote: null,
        },
        events: [
          {
            kind: "awaiting-payment-choice" as const,
            occurredAt: "2026-11-01T10:00:00.000Z",
          },
          { kind: "deferred" as const, occurredAt: null },
        ],
      },
    },
  ]),
) {
  server = createApp(authFor(role, active, id), {
    finance: { getApprovedExtraHours, getOwnExtraHoursHistory },
  }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const { port } = server.address() as { port: number };
  return { port, getApprovedExtraHours, getOwnExtraHoursHistory };
}

describe("Approved extra-hours view routes", () => {
  it("returns the authenticated Advising Student's approved itemization from session identity", async () => {
    const { port, getApprovedExtraHours, getOwnExtraHoursHistory } =
      await start("advising-student");
    const approved = await fetch(`http://127.0.0.1:${port}/api/finance/extra-hours/approved`);
    const history = await fetch(`http://127.0.0.1:${port}/api/finance/extra-hours/history`);

    expect(approved.status).toBe(200);
    expect(await approved.json()).toEqual([
      expect.objectContaining({
        id: "request-88",
        totalCost: 2400,
        courses: [
          expect.objectContaining({
            courseCode: "CSEN 401",
            creditHours: 3,
            pricePerHour: 800,
            subtotal: 2400,
          }),
        ],
      }),
    ]);
    expect(getApprovedExtraHours).toHaveBeenCalledWith("student-88");
    expect(history.status).toBe(200);
    expect(await history.json()).toEqual([
      expect.objectContaining({
        id: "request-88-deferred",
        approvedAt: "2026-11-01T10:00:00.000Z",
        courses: [
          expect.objectContaining({
            courseCode: "MATH 301",
            creditHours: 4,
            pricePerHour: 1000,
            subtotal: 4000,
          }),
        ],
        totalCost: 4000,
      }),
    ]);
    expect(getOwnExtraHoursHistory).toHaveBeenCalledWith("student-88");
  });

  it.each(["advisor", "coordinator", "administrator", "normal-student"])(
    "rejects %s from the student approved and history views",
    async (role) => {
      const { port, getApprovedExtraHours, getOwnExtraHoursHistory } = await start(role);
      expect(
        (await fetch(`http://127.0.0.1:${port}/api/finance/extra-hours/approved`)).status,
      ).toBe(403);
      expect((await fetch(`http://127.0.0.1:${port}/api/finance/extra-hours/history`)).status).toBe(
        403,
      );
      expect(getApprovedExtraHours).not.toHaveBeenCalled();
      expect(getOwnExtraHoursHistory).not.toHaveBeenCalled();
    },
  );

  it("rejects unauthenticated and inactive Advising Students", async () => {
    const anonymous = await start(null);
    expect(
      (await fetch(`http://127.0.0.1:${anonymous.port}/api/finance/extra-hours/approved`)).status,
    ).toBe(401);
    expect(anonymous.getApprovedExtraHours).not.toHaveBeenCalled();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;

    const inactive = await start("advising-student", false);
    expect(
      (await fetch(`http://127.0.0.1:${inactive.port}/api/finance/extra-hours/approved`)).status,
    ).toBe(401);
    expect(inactive.getApprovedExtraHours).not.toHaveBeenCalled();
  });

  it("does not accept a target student query parameter for the approved view", async () => {
    const { port, getApprovedExtraHours } = await start("advising-student");
    const response = await fetch(
      `http://127.0.0.1:${port}/api/finance/extra-hours/approved?studentId=64-99999&studentUserId=other`,
    );
    expect(response.status).toBe(200);
    expect(getApprovedExtraHours).toHaveBeenCalledWith("student-88");
    expect(getApprovedExtraHours).not.toHaveBeenCalledWith("other");
  });
});
