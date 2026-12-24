import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import type { Auth } from "../../infrastructure/auth.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import { createApp } from "../../app.js";
import type { getOwnExtraHoursHistory } from "./service.js";

type OwnExtraHoursHistory = Awaited<ReturnType<typeof getOwnExtraHoursHistory>>;

let server: Server | undefined;

afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});

async function start(
  role: string | null,
  getOwnExtraHoursHistory: (userId: string) => Promise<OwnExtraHoursHistory> = vi.fn(
    async () => [],
  ),
  active = true,
) {
  const user = role
    ? {
        id: "student-97",
        name: "Student",
        email: role.endsWith("student")
          ? "student@student.chronos.example"
          : "staff@chronos.example",
        role,
        active,
      }
    : null;
  const auth = { api: { getSession: async () => (user ? { user } : null) } } as unknown as Auth;
  server = createApp(auth, { finance: { getOwnExtraHoursHistory } }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const { port } = server.address() as { port: number };
  return { port, getOwnExtraHoursHistory };
}

describe("Personal extra-hours history route", () => {
  it("returns the authenticated Advising Student's records using their account ID", async () => {
    const records = [
      {
        id: "request-97",
        academicTermId: "winter-2026",
        status: "deferred" as const,
        settlementOption: "next-installment" as const,
        paymentMethod: null,
        settlementStatus: "outstanding" as const,
        courses: [
          {
            courseCode: "CSEN 502",
            courseName: "Theory of Computation",
            creditHours: 6,
            pricePerHour: 100,
            subtotal: 600,
          },
        ],
        totalCost: 600,
        approvedAt: "2026-11-05T10:00:00.000Z",
        submittedAt: "2026-11-06T10:00:00.000Z",
        requestHistory: {
          status: "deferred" as const,
          decision: {
            result: "approved" as const,
            decidedAt: "2026-11-05T10:00:00.000Z",
            responseNote: null,
          },
          events: [
            {
              kind: "awaiting-payment-choice" as const,
              occurredAt: "2026-11-05T10:00:00.000Z",
            },
            { kind: "deferred" as const, occurredAt: null },
          ],
        },
      },
    ];
    const { port, getOwnExtraHoursHistory } = await start(
      "advising-student",
      vi.fn(async () => records),
    );

    const response = await fetch(`http://127.0.0.1:${port}/api/finance/extra-hours/history`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(records);
    expect(getOwnExtraHoursHistory).toHaveBeenCalledWith("student-97");
  });

  it.each(["normal-student", "advisor", "coordinator", "administrator"])(
    "rejects %s without reading personal financial records",
    async (role) => {
      const getOwnExtraHoursHistory = vi.fn();
      const { port } = await start(role, getOwnExtraHoursHistory);

      const response = await fetch(`http://127.0.0.1:${port}/api/finance/extra-hours/history`);

      expect(response.status).toBe(403);
      expect(getOwnExtraHoursHistory).not.toHaveBeenCalled();
    },
  );

  it("requires an active authenticated account", async () => {
    const getOwnExtraHoursHistory = vi.fn();
    const { port } = await start(null, getOwnExtraHoursHistory);

    const response = await fetch(`http://127.0.0.1:${port}/api/finance/extra-hours/history`);

    expect(response.status).toBe(401);
    expect(getOwnExtraHoursHistory).not.toHaveBeenCalled();
  });

  it("rejects an inactive Advising Student before reading financial records", async () => {
    const getOwnExtraHoursHistory = vi.fn();
    const { port } = await start("advising-student", getOwnExtraHoursHistory, false);

    const response = await fetch(`http://127.0.0.1:${port}/api/finance/extra-hours/history`);

    expect(response.status).toBe(401);
    expect(getOwnExtraHoursHistory).not.toHaveBeenCalled();
  });
});
