import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Auth } from "../../infrastructure/auth.js";
import { createApp } from "../../app.js";
import { StandardTemplateCreationError } from "./standard-template-creation.js";
let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});
const input = {
  academicTermId: "c31000000000000000000001",
  major: "CS" as const,
  semester: 6,
  groupNumber: "2",
  assignments: [{ courseCode: "CSEN 601", offeringRevision: 3, slotIds: ["lecture-1-1"] }],
};
const template = { ...input, id: "template-1", published: true };
function authFor(role: string | null = "coordinator", active = true) {
  const user = {
    id: "staff-1",
    name: "Staff",
    email: role?.endsWith("student") ? "student@student.chronos.example" : "staff@chronos.example",
    role,
    active,
  };
  return { api: { getSession: async () => (role ? { user } : null) } } as unknown as Auth;
}
async function start(
  auth: Auth,
  standardTemplates: NonNullable<NonNullable<Parameters<typeof createApp>[1]>["standardTemplates"]>,
) {
  server = createApp(auth, { standardTemplates }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}
function post(
  url: string,
  body: unknown = input,
  origin: string | null = process.env.WEB_ORIGIN ?? "http://localhost:5173",
) {
  return fetch(`${url}/api/schedules/standard-templates`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) },
    body: JSON.stringify(body),
  });
}
describe("Creation HTTP authorization and validation", () => {
  it("allows an active Coordinator to create a template with 201 and load choices", async () => {
    const create = vi.fn(async () => template);
    const creationOptions = vi.fn(async () => ({ terms: [], offerings: [] }));
    const url = await start(authFor(), { create, creationOptions });
    const response = await post(url, { ...input, groupNumber: " 2 " });
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual(template);
    expect(create).toHaveBeenCalledWith(input);
    expect((await fetch(`${url}/api/schedules/standard-templates/creation-options`)).status).toBe(
      200,
    );
    expect(creationOptions).toHaveBeenCalledWith({});
    expect(
      (
        await fetch(
          `${url}/api/schedules/standard-templates/creation-options?academicTermId=${input.academicTermId}&major=CS&semester=6`,
        )
      ).status,
    ).toBe(200);
    expect(creationOptions).toHaveBeenCalledWith({
      academicTermId: input.academicTermId,
      major: "CS",
      semester: 6,
    });
  });
  it.each(["administrator", "advisor", "normal-student", "advising-student"])(
    "denies %s before creation/options",
    async (role) => {
      const create = vi.fn(async () => template);
      const creationOptions = vi.fn(async () => ({ terms: [], offerings: [] }));
      const url = await start(authFor(role), { create, creationOptions });
      expect((await post(url)).status).toBe(403);
      expect((await fetch(`${url}/api/schedules/standard-templates/creation-options`)).status).toBe(
        403,
      );
      expect(create).not.toHaveBeenCalled();
      expect(creationOptions).not.toHaveBeenCalled();
    },
  );
  it.each([
    [null, true],
    ["coordinator", false],
  ] as const)("requires authenticated active accounts", async (role, active) => {
    const create = vi.fn(async () => template);
    const url = await start(authFor(role, active), { create });
    expect((await post(url)).status).toBe(401);
    expect(create).not.toHaveBeenCalled();
  });
  it.each([null, "https://evil.example"])("rejects missing/untrusted origin %s", async (origin) => {
    const create = vi.fn(async () => template);
    const url = await start(authFor(), { create });
    expect((await post(url, input, origin)).status).toBe(403);
    expect(create).not.toHaveBeenCalled();
  });
  it.each([
    { ...input, academicTermId: "invalid" },
    { ...input, major: "INVALID" },
    { ...input, semester: 11 },
    { ...input, groupNumber: " " },
    { ...input, assignments: [] },
    { ...input, assignments: [{ courseCode: "", offeringRevision: 0, slotIds: [] }] },
    { ...input, published: false },
  ])("rejects invalid data before calling the service", async (body) => {
    const create = vi.fn(async () => template);
    const url = await start(authFor(), { create });
    expect((await post(url, body)).status).toBe(400);
    expect(create).not.toHaveBeenCalled();
  });
  it.each([400, 409] as const)("maps academic and duplicate errors to %s", async (status) => {
    const url = await start(authFor(), {
      create: async () => {
        throw new StandardTemplateCreationError("Creation rejected", status);
      },
    });
    const response = await post(url);
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ message: "Creation rejected" });
  });
  it.each([
    "academicTermId=invalid&major=CS&semester=6",
    `academicTermId=${input.academicTermId}`,
    `academicTermId=${input.academicTermId}&major=CS&semester=invalid`,
  ])("rejects invalid or partial choices query %s", async (query) => {
    const creationOptions = vi.fn(async () => ({ terms: [], offerings: [] }));
    const url = await start(authFor(), { creationOptions });
    expect(
      (await fetch(`${url}/api/schedules/standard-templates/creation-options?${query}`)).status,
    ).toBe(400);
    expect(creationOptions).not.toHaveBeenCalled();
  });
});
