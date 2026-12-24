import { describe, expect, it } from "vitest";
import { getChronosOperationCatalog, findAllowedOperation } from "../ai/tools/operation-catalog.js";

describe("room endpoint AI catalogue compatibility", () => {
  it("maps room catalogue setup operations to staff without making unreviewed chatbot workflows executable", () => {
    const catalogueSetup = new Set([
      "GET /api/rooms",
      "POST /api/rooms",
      "GET /api/rooms/discovery",
      "GET /api/rooms/policy",
      "PUT /api/rooms/policy",
      "GET /api/rooms/{roomId}",
      "PATCH /api/rooms/{roomId}",
      "POST /api/rooms/{roomId}/review",
    ]);
    const operations = getChronosOperationCatalog().filter((operation) =>
      catalogueSetup.has(`${operation.method} ${operation.path}`),
    );
    expect(operations).toHaveLength(8);
    for (const operation of operations) {
      expect(operation.allowedRoles).toEqual(["coordinator", "administrator"]);
      expect(operation.workflowIds).toEqual([]);
      expect(operation.chatExecutable).toBe(false);
      const path = operation.path.replace("{roomId}", "c31000000000000000000099");
      for (const role of [
        "normal-student",
        "advising-student",
        "advisor",
        "coordinator",
        "administrator",
      ] as const)
        expect(findAllowedOperation(role, operation.method, path)).toBeNull();
    }
  });

  it("lets each role reach only its own booking, hall and oversight workflows", () => {
    const id = "c31000000000000000000099";
    const allowed = (
      role: Parameters<typeof findAllowedOperation>[0],
      method: string,
      path: string,
    ) => findAllowedOperation(role, method, path) !== null;

    for (const role of ["normal-student", "advising-student", "advisor"] as const) {
      expect(allowed(role, "GET", "/api/rooms/availability")).toBe(true);
      expect(allowed(role, "POST", "/api/rooms/reservations")).toBe(true);
      expect(allowed(role, "POST", `/api/rooms/reservations/${id}/cancel`)).toBe(true);
      expect(allowed(role, "POST", "/api/rooms/hall-requests")).toBe(true);
      expect(allowed(role, "POST", `/api/rooms/hall-requests/${id}/decision`)).toBe(false);
      expect(allowed(role, "GET", "/api/rooms/staff/reservations")).toBe(false);
      expect(allowed(role, "POST", "/api/rooms/staff/blocks")).toBe(false);
    }
    for (const role of ["coordinator", "administrator"] as const) {
      expect(allowed(role, "POST", "/api/rooms/reservations")).toBe(false);
      expect(allowed(role, "POST", `/api/rooms/hall-requests/${id}/decision`)).toBe(true);
      expect(allowed(role, "GET", "/api/rooms/staff/reservations")).toBe(true);
      expect(allowed(role, "POST", `/api/rooms/staff/blocks/${id}/remove`)).toBe(true);
      expect(allowed(role, "PUT", `/api/rooms/${id}/permissions`)).toBe(false);
    }
    expect(allowed("advisor", "POST", "/api/events")).toBe(true);
    expect(allowed("normal-student", "POST", "/api/events")).toBe(false);
    expect(allowed("normal-student", "GET", "/api/clubs/my")).toBe(true);
    expect(allowed("normal-student", "POST", "/api/clubs")).toBe(false);
    expect(allowed("administrator", "PUT", `/api/clubs/${id}/head`)).toBe(true);
    // The specific "pending" route wins over the {requestId} template.
    expect(
      findAllowedOperation(
        "coordinator",
        "GET",
        "/api/advising/mandatory-course-removal-requests/pending",
      )?.workflowIds,
    ).toEqual([65]);
    expect(
      allowed("advisor", "POST", `/api/advising/students/${id}/mandatory-course-removal-requests`),
    ).toBe(true);
  });
});
