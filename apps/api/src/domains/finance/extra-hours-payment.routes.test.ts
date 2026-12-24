import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import type { Auth } from "../../infrastructure/auth.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import { createApp } from "../../app.js";

let server: Server | undefined;
const requestId = "dddddddddddddddddddddddd";

afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});

function authFor(role: string | null, active = true) {
  const user = role
    ? {
        id: "bbbbbbbbbbbbbbbbbbbbbbbb",
        name: "Mohamed Salah",
        email: role.endsWith("student")
          ? "student@student.chronos.example"
          : "staff@chronos.example",
        role,
        active,
      }
    : null;
  return { api: { getSession: async () => (user ? { user } : null) } } as unknown as Auth;
}

async function start(role: string | null, active = true) {
  const confirmPaidExtraHours = vi.fn(
    async (_userId: string, _requestId: string, method: "wallet" | "gateway" = "wallet") =>
      method === "gateway"
        ? {
            requestId,
            checkoutSessionId: "cs_test_eeeeeeeeeeeeeeeeeeeeeeee",
            checkoutUrl: "https://checkout.stripe.com/c/pay/cs_test_demo",
          }
        : {
            requestId,
            paymentMethod: method,
            paymentTransactionId: "eeeeeeeeeeeeeeeeeeeeeeee",
            gatewayPaymentReference: null,
            amount: 1000,
            paidAt: "2026-11-07T10:00:00.000Z",
            resultingBalance: 0,
            activatedCourses: ["CSEN 501", "MATH 501"],
          },
  );
  server = createApp(authFor(role, active), { finance: { confirmPaidExtraHours } }).listen(
    0,
    "127.0.0.1",
  );
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const { port } = server.address() as { port: number };
  return { port, confirmPaidExtraHours };
}

function post(port: number, id = requestId, method: "wallet" | "gateway" = "wallet") {
  return fetch(`http://127.0.0.1:${port}/api/finance/extra-hours/${id}/pay`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ method }),
  });
}

describe("Pay-now route", () => {
  it("allows an advising student to pay only through their authenticated identity", async () => {
    const { port, confirmPaidExtraHours } = await start("advising-student");
    const response = await post(port);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      requestId,
      amount: 1000,
      resultingBalance: 0,
      activatedCourses: ["CSEN 501", "MATH 501"],
    });
    expect(confirmPaidExtraHours).toHaveBeenCalledWith(
      "bbbbbbbbbbbbbbbbbbbbbbbb",
      requestId,
      "wallet",
    );
  });

  it("allows the advising student to start Stripe test Checkout", async () => {
    const { port, confirmPaidExtraHours } = await start("advising-student");
    const response = await post(port, requestId, "gateway");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      checkoutSessionId: "cs_test_eeeeeeeeeeeeeeeeeeeeeeee",
      checkoutUrl: "https://checkout.stripe.com/c/pay/cs_test_demo",
    });
    expect(confirmPaidExtraHours).toHaveBeenCalledWith(
      "bbbbbbbbbbbbbbbbbbbbbbbb",
      requestId,
      "gateway",
    );
  });

  it.each(["advisor", "coordinator", "administrator", "normal-student"])(
    "rejects %s",
    async (role) => {
      const { port, confirmPaidExtraHours } = await start(role);
      expect((await post(port)).status).toBe(403);
      expect(confirmPaidExtraHours).not.toHaveBeenCalled();
    },
  );

  it("rejects unauthenticated and inactive students", async () => {
    const anonymous = await start(null);
    expect((await post(anonymous.port)).status).toBe(401);
    expect(anonymous.confirmPaidExtraHours).not.toHaveBeenCalled();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;

    const inactive = await start("advising-student", false);
    expect((await post(inactive.port)).status).toBe(401);
    expect(inactive.confirmPaidExtraHours).not.toHaveBeenCalled();
  });

  it("rejects malformed request IDs before calling the service", async () => {
    const { port, confirmPaidExtraHours } = await start("advising-student");
    expect((await post(port, "not-an-id")).status).toBe(400);
    expect(confirmPaidExtraHours).not.toHaveBeenCalled();
  });

  it.each([
    ["missing method", undefined],
    ["unsupported method", { method: "cash" }],
    [
      "gateway credentials",
      { method: "gateway", cardNumber: "4111111111111111", cvv: "123", gatewayPassword: "secret" },
    ],
  ])("rejects %s without calling the service", async (_name, body) => {
    const { port, confirmPaidExtraHours } = await start("advising-student");
    const response = await fetch(
      `http://127.0.0.1:${port}/api/finance/extra-hours/${requestId}/pay`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
    );
    expect(response.status).toBe(400);
    expect(confirmPaidExtraHours).not.toHaveBeenCalled();
  });
});
