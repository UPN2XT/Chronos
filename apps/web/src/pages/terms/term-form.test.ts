import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../shared/api/client";
import { createTerm, updateTerm } from "./queries";
import {
  cairoLocalToInstant,
  canCreateTerms,
  createTermErrorMessage,
  deadlineFields,
  instantToCairoLocal,
  termPeriodFields,
  termToFormValues,
  toCreateTermBody,
  updateTermErrorMessage,
  type TermFormValues,
} from "./term-form";

const values: TermFormValues = {
  name: " Winter 2027 ",
  academicYear: "2027/2028",
  season: "winter",
  startsAt: "2027-09-19T00:00",
  endsAt: "2028-02-01T00:00",
  teachingStartsAt: "2027-09-26T00:00",
  teachingEndsAt: "2028-01-15T00:00",
  advisingDeadline: "2027-10-15T23:59",
  swapDeadline: "2027-10-10T23:59",
};
const body = {
  name: "Winter 2027",
  academicYear: "2027/2028",
  season: "winter",
  startsAt: "2027-09-18T21:00:00.000Z",
  endsAt: "2028-01-31T22:00:00.000Z",
  teachingStartsAt: "2027-09-25T21:00:00.000Z",
  teachingEndsAt: "2028-01-14T22:00:00.000Z",
  advisingDeadline: "2027-10-15T20:59:00.000Z",
  swapDeadline: "2027-10-10T20:59:00.000Z",
} as const;

afterEach(() => vi.restoreAllMocks());

describe("academic term form", () => {
  it("is offered to administrators only", () => {
    expect(canCreateTerms("administrator")).toBe(true);
    for (const role of ["normal-student", "advising-student", "advisor", "coordinator", undefined])
      expect(canCreateTerms(role)).toBe(false);
  });

  it("asks for all six dates", () => {
    expect([...termPeriodFields, ...deadlineFields].map((field) => field.name)).toEqual([
      "startsAt",
      "endsAt",
      "teachingStartsAt",
      "teachingEndsAt",
      "advisingDeadline",
      "swapDeadline",
    ]);
  });

  it("interprets entered times in Cairo across summer and winter offsets", () => {
    expect(cairoLocalToInstant("2027-10-15T23:59")).toBe("2027-10-15T20:59:00.000Z");
    expect(cairoLocalToInstant("2028-01-15T00:00")).toBe("2028-01-14T22:00:00.000Z");
    expect(cairoLocalToInstant("2027-02-30T10:00")).toBeNull();
    expect(cairoLocalToInstant("")).toBeNull();
  });

  it("builds the create request body", () => {
    expect(toCreateTermBody(values)).toEqual({ body });
  });

  it.each([
    [{ name: " " }, "Enter the term name, academic year and season."],
    [{ season: "autumn" }, "Enter the term name, academic year and season."],
    [{ swapDeadline: "" }, "Enter a valid normal-student whole-schedule swap deadline."],
    [{ endsAt: "2027-09-19T00:00" }, "The term must start before it ends."],
    [{ teachingEndsAt: "2027-09-26T00:00" }, "Teaching must start before it ends."],
    [{ teachingEndsAt: "2028-03-01T00:00" }, "Teaching dates must fall within the term."],
  ])("rejects incomplete or misordered input %o", (override, error) => {
    expect(toCreateTermBody({ ...values, ...override })).toEqual({ error });
  });

  it("explains rejected requests", () => {
    expect(createTermErrorMessage(403)).toBe("Only administrators can create academic terms.");
    expect(createTermErrorMessage(409, "A term already exists.")).toBe("A term already exists.");
    expect(createTermErrorMessage(400)).toBe("Check the term details and try again.");
    expect(createTermErrorMessage(500)).toBe(
      "Could not create the academic term. Please try again.",
    );
  });
});

describe("createTerm request", () => {
  it("posts the body to the typed terms endpoint", async () => {
    const created = { id: "term", timezone: "Africa/Cairo" as const, ...body };
    const post = vi.spyOn(apiClient, "POST").mockResolvedValue({
      data: created,
      response: new Response(null, { status: 201 }),
    } as never);
    await expect(createTerm(body)).resolves.toEqual(created);
    expect(post).toHaveBeenCalledWith("/api/terms", { body });
  });

  it("surfaces the server's validation or conflict message", async () => {
    vi.spyOn(apiClient, "POST").mockResolvedValue({
      error: { message: "A term already exists for this academic year and season." },
      response: new Response(null, { status: 409 }),
    } as never);
    await expect(createTerm(body)).rejects.toThrow(
      "A term already exists for this academic year and season.",
    );
  });
});

describe("editing an existing term", () => {
  const existing = { id: "c31000000000000000000001", timezone: "Africa/Cairo" as const, ...body };

  it("pre-fills the form with the stored values in Cairo time", () => {
    expect(instantToCairoLocal("2027-10-15T20:59:00.000Z")).toBe("2027-10-15T23:59");
    expect(instantToCairoLocal("2028-01-14T22:00:00.000Z")).toBe("2028-01-15T00:00");
    expect(termToFormValues(existing)).toEqual({ ...values, name: "Winter 2027" });
  });

  it("round-trips unchanged pre-filled values to the same instants", () => {
    expect(toCreateTermBody(termToFormValues(existing))).toEqual({ body });
  });

  it("sends edited values to the selected term only", async () => {
    const edited = toCreateTermBody({
      ...termToFormValues(existing),
      advisingDeadline: "2027-10-22T23:59",
    });
    if (!("body" in edited)) throw new Error(edited.error);
    const updated = { ...existing, advisingDeadline: "2027-10-22T20:59:00.000Z" };
    const patch = vi.spyOn(apiClient, "PATCH").mockResolvedValue({
      data: updated,
      response: new Response(null, { status: 200 }),
    } as never);
    const post = vi.spyOn(apiClient, "POST");
    await expect(updateTerm({ termId: existing.id, body: edited.body })).resolves.toEqual(updated);
    expect(patch).toHaveBeenCalledWith("/api/terms/{termId}", {
      params: { path: { termId: existing.id } },
      body: { ...body, advisingDeadline: "2027-10-22T20:59:00.000Z" },
    });
    expect(post).not.toHaveBeenCalled();
  });

  it.each([
    [404, undefined, "This academic term no longer exists. Reload the list and try again."],
    [409, "A term already exists for this academic year and season.", undefined],
    [400, "The term must start before it ends.", undefined],
    [403, undefined, "Only administrators can update academic terms."],
  ])("surfaces a readable %i update error", async (status, message, expected) => {
    vi.spyOn(apiClient, "PATCH").mockResolvedValue({
      error: message ? { message } : undefined,
      response: new Response(null, { status }),
    } as never);
    await expect(updateTerm({ termId: existing.id, body })).rejects.toThrow(expected ?? message!);
  });

  it("explains update failures without server details", () => {
    expect(updateTermErrorMessage(400)).toBe("Check the term details and try again.");
    expect(updateTermErrorMessage(500)).toBe(
      "Could not update the academic term. Please try again.",
    );
  });
});
