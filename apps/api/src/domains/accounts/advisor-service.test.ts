import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Auth } from "../../infrastructure/auth.js";
import {
  AdvisorServiceError,
  addAdvisor,
  getAdvisorCandidate,
  removeAdvisor,
} from "./advisor-service.js";

const models = vi.hoisted(() => ({
  findOne: vi.fn(),
  session: {
    withTransaction: vi.fn(async (callback: () => Promise<void>) => callback()),
    endSession: vi.fn(async () => {}),
  },
}));

vi.mock("./model.js", () => ({
  AccountIdentity: {
    findOne: models.findOne,
    db: { startSession: vi.fn(async () => models.session) },
  },
  AdvisorNotificationOutbox: {},
}));

const auth = {} as Auth;

beforeEach(() => {
  vi.clearAllMocks();
  models.findOne.mockImplementation(() => {
    const query = { session: vi.fn(), select: vi.fn(), lean: vi.fn(async () => null) };
    query.session.mockReturnValue(query);
    query.select.mockReturnValue(query);
    return query;
  });
});

describe("advisor service errors", () => {
  it("validates the university email before querying or starting a lifecycle transaction", async () => {
    await expect(getAdvisorCandidate("advisor@gmail.com")).rejects.toMatchObject({
      name: "AdvisorServiceError",
      statusCode: 400,
    });
    await expect(addAdvisor(auth, "advisor@gmail.com")).rejects.toBeInstanceOf(AdvisorServiceError);
    await expect(removeAdvisor(auth, "advisor@gmail.com")).rejects.toBeInstanceOf(
      AdvisorServiceError,
    );
    expect(models.findOne).not.toHaveBeenCalled();
  });

  it("reports missing candidate and advisor accounts as expected 404 domain errors", async () => {
    await expect(getAdvisorCandidate("missing@chronos.example")).rejects.toMatchObject({
      name: "AdvisorServiceError",
      statusCode: 404,
    });
    await expect(addAdvisor(auth, "missing@chronos.example")).rejects.toMatchObject({
      name: "AdvisorServiceError",
      statusCode: 404,
    });
    await expect(removeAdvisor(auth, "missing@chronos.example")).rejects.toMatchObject({
      name: "AdvisorServiceError",
      statusCode: 404,
    });
  });
});
