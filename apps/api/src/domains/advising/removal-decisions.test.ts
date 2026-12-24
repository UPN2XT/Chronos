import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import type { Auth } from "../../infrastructure/auth.js";
import { requestLocal as fetch } from "../../test-utils/local-http.js";
import { createApp } from "../../app.js";
import { MandatoryCourseRemovalDecisionError } from "./service.js";

let server: Server | undefined;

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
  }
});

function mockAuth(role: string) {
  return {
    api: {
      getSession: async () => ({
        user: {
          id: "staff-1",
          name: "Staff",
          email: "staff@chronos.example",
          role,
          active: true,
        },
      }),
    },
  } as unknown as Auth;
}

async function startServer(role: string, advising: Record<string, unknown> = {}) {
  server = createApp(mockAuth(role), { advising }).listen(0, "127.0.0.1");

  await new Promise<void>((resolve) => server!.once("listening", resolve));

  const address = server.address() as { port: number };
  return `http://127.0.0.1:${address.port}`;
}

const basePath = "/api/advising/mandatory-course-removal-requests";

const sampleRequest = {
  id: "request-1",
  studentUserId: "student-1",
  advisorUserId: "advisor-1",
  courseCode: "CSEN 301",
  reason: "first-makeup",
  status: "pending",
  responseNote: null,
  submittedAt: "2026-11-01T10:00:00.000Z",
};

describe("Search mandatory-course removal requests", () => {
  it("allows a coordinator to list requests", async () => {
    const searchMandatoryCourseRemovalRequests = vi.fn(async () => [sampleRequest]);

    const url = await startServer("coordinator", {
      searchMandatoryCourseRemovalRequests,
    });

    const response = await fetch(`${url}${basePath}`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([sampleRequest]);
    expect(searchMandatoryCourseRemovalRequests).toHaveBeenCalledOnce();
  });

  it("passes the search query to the service", async () => {
    const searchMandatoryCourseRemovalRequests = vi.fn(async () => [sampleRequest]);

    const url = await startServer("coordinator", {
      searchMandatoryCourseRemovalRequests,
    });

    const response = await fetch(`${url}${basePath}?q=CSEN%20301`);

    expect(response.status).toBe(200);
    expect(searchMandatoryCourseRemovalRequests).toHaveBeenCalledWith(
      expect.objectContaining({ q: "CSEN 301" }),
    );
  });

  it.each(["student-1", "CSEN 301", "Dr. Nadia Hassan", "advisor@chronos.example"])(
    "accepts search text %s",
    async (query) => {
      const searchMandatoryCourseRemovalRequests = vi.fn(async () => [sampleRequest]);

      const url = await startServer("coordinator", {
        searchMandatoryCourseRemovalRequests,
      });

      const response = await fetch(`${url}${basePath}?q=${encodeURIComponent(query)}`);

      expect(response.status).toBe(200);
      expect(searchMandatoryCourseRemovalRequests).toHaveBeenCalledWith(
        expect.objectContaining({ q: query }),
      );
    },
  );

  it("returns an empty list when no requests match", async () => {
    const searchMandatoryCourseRemovalRequests = vi.fn(async () => []);

    const url = await startServer("coordinator", {
      searchMandatoryCourseRemovalRequests,
    });

    const response = await fetch(`${url}${basePath}?q=NOTFOUND`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([]);
  });

  it.each(["advisor", "normal-student", "advising-student", "administrator"])(
    "forbids role %s from searching requests",
    async (role) => {
      const searchMandatoryCourseRemovalRequests = vi.fn();

      const url = await startServer(role, {
        searchMandatoryCourseRemovalRequests,
      });

      const response = await fetch(`${url}${basePath}`);

      expect(response.status).toBe(
        role === "normal-student" || role === "advising-student" ? 401 : 403,
      );
      expect(searchMandatoryCourseRemovalRequests).not.toHaveBeenCalled();
    },
  );
});

describe("Filter mandatory-course removal requests", () => {
  it("filters by advisor", async () => {
    const searchMandatoryCourseRemovalRequests = vi.fn(async () => []);

    const url = await startServer("coordinator", {
      searchMandatoryCourseRemovalRequests,
    });

    const response = await fetch(`${url}${basePath}?advisorUserId=advisor-1`);

    expect(response.status).toBe(200);
    expect(searchMandatoryCourseRemovalRequests).toHaveBeenCalledWith(
      expect.objectContaining({ advisorUserId: "advisor-1" }),
    );
  });

  it.each(["pending", "approved", "rejected"])("filters by status %s", async (status) => {
    const searchMandatoryCourseRemovalRequests = vi.fn(async () => []);

    const url = await startServer("coordinator", {
      searchMandatoryCourseRemovalRequests,
    });

    const response = await fetch(`${url}${basePath}?status=${status}`);

    expect(response.status).toBe(200);
    expect(searchMandatoryCourseRemovalRequests).toHaveBeenCalledWith(
      expect.objectContaining({ status }),
    );
  });

  it("filters by submission date range", async () => {
    const searchMandatoryCourseRemovalRequests = vi.fn(async () => []);

    const url = await startServer("coordinator", {
      searchMandatoryCourseRemovalRequests,
    });

    const response = await fetch(
      `${url}${basePath}?submittedFrom=2026-11-01&submittedTo=2026-11-10`,
    );

    expect(response.status).toBe(200);
    expect(searchMandatoryCourseRemovalRequests).toHaveBeenCalledWith(
      expect.objectContaining({
        submittedFrom: "2026-11-01",
        submittedTo: "2026-11-10",
      }),
    );
  });

  it("combines search and multiple filters", async () => {
    const searchMandatoryCourseRemovalRequests = vi.fn(async () => []);

    const url = await startServer("coordinator", {
      searchMandatoryCourseRemovalRequests,
    });

    const response = await fetch(
      `${url}${basePath}?q=CSEN&advisorUserId=advisor-1&status=pending&submittedFrom=2026-11-01&submittedTo=2026-11-10`,
    );

    expect(response.status).toBe(200);
    expect(searchMandatoryCourseRemovalRequests).toHaveBeenCalledWith({
      q: "CSEN",
      advisorUserId: "advisor-1",
      status: "pending",
      submittedFrom: "2026-11-01",
      submittedTo: "2026-11-10",
    });
  });

  it("rejects a reversed submission date range", async () => {
    const searchMandatoryCourseRemovalRequests = vi.fn();

    const url = await startServer("coordinator", {
      searchMandatoryCourseRemovalRequests,
    });

    const response = await fetch(
      `${url}${basePath}?submittedFrom=2026-11-10&submittedTo=2026-11-01`,
    );

    expect(response.status).toBe(400);
    expect(searchMandatoryCourseRemovalRequests).not.toHaveBeenCalled();
  });

  it("rejects invalid status values", async () => {
    const searchMandatoryCourseRemovalRequests = vi.fn();

    const url = await startServer("coordinator", {
      searchMandatoryCourseRemovalRequests,
    });

    const response = await fetch(`${url}${basePath}?status=unknown`);

    expect(response.status).toBe(400);
    expect(searchMandatoryCourseRemovalRequests).not.toHaveBeenCalled();
  });
});

describe("View mandatory-course removal request details", () => {
  it("allows a coordinator to view request details", async () => {
    const getMandatoryCourseRemovalRequestDetails = vi.fn(async () => sampleRequest);

    const url = await startServer("coordinator", {
      getMandatoryCourseRemovalRequestDetails,
    });

    const response = await fetch(`${url}${basePath}/request-1`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(sampleRequest);
    expect(getMandatoryCourseRemovalRequestDetails).toHaveBeenCalledWith("request-1");
  });

  it("returns 404 for a nonexistent request", async () => {
    const getMandatoryCourseRemovalRequestDetails = vi.fn(async () => null);

    const url = await startServer("coordinator", {
      getMandatoryCourseRemovalRequestDetails,
    });

    const response = await fetch(`${url}${basePath}/missing-request`);

    expect(response.status).toBe(404);
  });

  it.each(["advisor", "normal-student", "advising-student", "administrator"])(
    "forbids role %s from viewing details",
    async (role) => {
      const getMandatoryCourseRemovalRequestDetails = vi.fn();

      const url = await startServer(role, {
        getMandatoryCourseRemovalRequestDetails,
      });

      const response = await fetch(`${url}${basePath}/request-1`);

      expect(response.status).toBe(
        role === "normal-student" || role === "advising-student" ? 401 : 403,
      );
      expect(getMandatoryCourseRemovalRequestDetails).not.toHaveBeenCalled();
    },
  );
});

describe("Approve or reject mandatory-course removal requests", () => {
  async function sendDecision(
    url: string,
    decision: string,
    responseNote: unknown,
    requestId = "request-1",
  ) {
    return fetch(`${url}${basePath}/${requestId}/decision`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision, responseNote }),
    });
  }

  it("allows a coordinator to approve a request", async () => {
    const decideMandatoryCourseRemovalRequest = vi.fn(async () => ({
      ...sampleRequest,
      status: "approved",
      responseNote: "Approved after review.",
    }));

    const url = await startServer("coordinator", {
      decideMandatoryCourseRemovalRequest,
    });

    const response = await sendDecision(url, "approved", "Approved after review.");

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: "approved",
      responseNote: "Approved after review.",
    });
    expect(decideMandatoryCourseRemovalRequest).toHaveBeenCalledWith(
      "request-1",
      "approved",
      "Approved after review.",
      "staff-1",
    );
  });

  it("allows a coordinator to reject a request", async () => {
    const decideMandatoryCourseRemovalRequest = vi.fn(async () => ({
      ...sampleRequest,
      status: "rejected",
      responseNote: "Insufficient justification.",
    }));

    const url = await startServer("coordinator", {
      decideMandatoryCourseRemovalRequest,
    });

    const response = await sendDecision(url, "rejected", "Insufficient justification.");

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: "rejected",
      responseNote: "Insufficient justification.",
    });
    expect(decideMandatoryCourseRemovalRequest).toHaveBeenCalledWith(
      "request-1",
      "rejected",
      "Insufficient justification.",
      "staff-1",
    );
  });

  it.each(["invalid", "pending", ""])("rejects invalid decision %s", async (decision) => {
    const decideMandatoryCourseRemovalRequest = vi.fn();

    const url = await startServer("coordinator", {
      decideMandatoryCourseRemovalRequest,
    });

    const response = await sendDecision(url, decision, "Test note");

    expect(response.status).toBe(400);
    expect(decideMandatoryCourseRemovalRequest).not.toHaveBeenCalled();
  });

  it.each(["", "   ", null, 123])("rejects invalid response note %s", async (responseNote) => {
    const decideMandatoryCourseRemovalRequest = vi.fn();

    const url = await startServer("coordinator", {
      decideMandatoryCourseRemovalRequest,
    });

    const response = await sendDecision(url, "approved", responseNote);

    expect(response.status).toBe(400);
    expect(decideMandatoryCourseRemovalRequest).not.toHaveBeenCalled();
  });

  it.each(["advisor", "normal-student", "advising-student", "administrator"])(
    "forbids role %s from making decisions",
    async (role) => {
      const decideMandatoryCourseRemovalRequest = vi.fn();

      const url = await startServer(role, {
        decideMandatoryCourseRemovalRequest,
      });

      const response = await sendDecision(url, "approved", "Approved after review.");

      expect(response.status).toBe(
        role === "normal-student" || role === "advising-student" ? 401 : 403,
      );
      expect(decideMandatoryCourseRemovalRequest).not.toHaveBeenCalled();
    },
  );

  it("returns a conflict when the service rejects an invalid transition", async () => {
    const decideMandatoryCourseRemovalRequest = vi.fn(async () => {
      throw new MandatoryCourseRemovalDecisionError("Request has already been decided.", 409);
    });

    const url = await startServer("coordinator", {
      decideMandatoryCourseRemovalRequest,
    });

    const response = await sendDecision(url, "approved", "Approved after review.");

    expect(response.status).toBe(409);
    expect(decideMandatoryCourseRemovalRequest).toHaveBeenCalledOnce();
  });

  it("returns 404 when the request does not exist", async () => {
    const decideMandatoryCourseRemovalRequest = vi.fn(async () => {
      throw new MandatoryCourseRemovalDecisionError("Removal request not found.", 404);
    });

    const url = await startServer("coordinator", {
      decideMandatoryCourseRemovalRequest,
    });

    const response = await sendDecision(
      url,
      "approved",
      "Approved after review.",
      "missing-request",
    );

    expect(response.status).toBe(404);
  });
});
