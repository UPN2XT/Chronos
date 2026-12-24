import type { Server } from "node:http";
import { Types } from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import type { Auth } from "../../infrastructure/auth.js";
import { SwapRequest } from "./model.js";
import { createRequestsService } from "./service.js";
import type { CurrentAccount } from "../accounts/service.js";

const normalStudent: CurrentAccount = {
  id: "normal-student-account",
  name: "Normal Student",
  email: "normal@student.chronos.example",
  role: "normal-student",
};

const requestId = "507f1f77bcf86cd799439011";
const profileId = new Types.ObjectId("507f1f77bcf86cd799439012");

function queryResult<T>(value: T) {
  const query = {
    select: vi.fn(),
    lean: vi.fn(async () => value),
  };
  query.select.mockReturnValue(query);
  return query;
}

function marketplaceDeps() {
  return {
    startSession: vi.fn(async () => ({
      startTransaction: vi.fn(),
      commitTransaction: vi.fn(async () => undefined),
      abortTransaction: vi.fn(async () => undefined),
      endSession: vi.fn(async () => undefined),
      inTransaction: vi.fn(() => false),
    })) as never,
    invalidateMarketplaceMatchesForRequests: vi.fn(async () => ({
      academicTermIds: [],
      matchIds: [],
    })),
    enqueueMarketplaceRematch: vi.fn(async () => undefined),
  };
}

describe("Withdraw own open whole-schedule swap request", () => {
  let server: Server | undefined;

  afterEach(async () => {
    vi.restoreAllMocks();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  it("atomically changes only the owned open request to Withdrawn", async () => {
    const findOne = vi
      .spyOn(SwapRequest, "findOne")
      .mockReturnValue(
        queryResult({ status: "Open", academicTermId: "507f1f77bcf86cd799439099" }) as never,
      );
    const updatedId = new Types.ObjectId(requestId);
    const findOneAndUpdate = vi
      .spyOn(SwapRequest, "findOneAndUpdate")
      .mockReturnValue(queryResult({ _id: updatedId, status: "Withdrawn" }) as never);
    const marketplace = marketplaceDeps();
    const service = createRequestsService({
      getStudentProfile: vi.fn(async () => ({ _id: profileId }) as never),
      ...marketplace,
    });

    await expect(service.withdrawSwapRequest(normalStudent, requestId)).resolves.toEqual({
      id: requestId,
      status: "Withdrawn",
    });
    expect(marketplace.enqueueMarketplaceRematch).toHaveBeenCalledWith("507f1f77bcf86cd799439099");

    const ownedFilter = { _id: new Types.ObjectId(requestId), requester: profileId };
    expect(findOne).toHaveBeenCalledWith(ownedFilter);
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      { ...ownedFilter, status: "Open" },
      { $set: { status: "Withdrawn" } },
      { returnDocument: "after", runValidators: true },
    );
  });

  it.each(["Completed", "Withdrawn", "Expired"])(
    "rejects a request already in %s status without updating it",
    async (status) => {
      vi.spyOn(SwapRequest, "findOne").mockReturnValue(queryResult({ status }) as never);
      const update = vi.spyOn(SwapRequest, "findOneAndUpdate");
      const service = createRequestsService({
        getStudentProfile: vi.fn(async () => ({ _id: profileId }) as never),
        ...marketplaceDeps(),
      });

      await expect(service.withdrawSwapRequest(normalStudent, requestId)).rejects.toMatchObject({
        status: 409,
        message: "Only open swap requests can be withdrawn.",
      });
      expect(update).not.toHaveBeenCalled();
    },
  );

  it("returns not found for a request that does not belong to this student", async () => {
    vi.spyOn(SwapRequest, "findOne").mockReturnValue(queryResult(null) as never);
    const update = vi.spyOn(SwapRequest, "findOneAndUpdate");
    const service = createRequestsService({
      getStudentProfile: vi.fn(async () => ({ _id: profileId }) as never),
    });

    await expect(service.withdrawSwapRequest(normalStudent, requestId)).rejects.toMatchObject({
      status: 404,
      message: "Swap request not found.",
    });
    expect(update).not.toHaveBeenCalled();
  });

  it("rejects a status change that races with another update", async () => {
    vi.spyOn(SwapRequest, "findOne").mockReturnValue(queryResult({ status: "Open" }) as never);
    vi.spyOn(SwapRequest, "findOneAndUpdate").mockReturnValue(queryResult(null) as never);
    const service = createRequestsService({
      getStudentProfile: vi.fn(async () => ({ _id: profileId }) as never),
    });

    await expect(service.withdrawSwapRequest(normalStudent, requestId)).rejects.toMatchObject({
      status: 409,
      message: "Only open swap requests can be withdrawn.",
    });
  });

  it("rejects non-Normal-Student roles and malformed ids before querying", async () => {
    const findOne = vi.spyOn(SwapRequest, "findOne");
    const service = createRequestsService();

    await expect(
      service.withdrawSwapRequest({ ...normalStudent, role: "advisor" }, requestId),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.withdrawSwapRequest(normalStudent, "not-an-object-id"),
    ).rejects.toMatchObject({ status: 400 });
    expect(findOne).not.toHaveBeenCalled();
  });

  it("exposes the PATCH endpoint only to authenticated Normal Students", async () => {
    const user = { ...normalStudent, active: true };
    const auth = { api: { getSession: async () => ({ user }) } } as unknown as Auth;
    const requests = {
      getSwapDestinations: vi.fn(),
      getMySwapRequests: vi.fn(),
      createSwapRequest: vi.fn(),
      withdrawSwapRequest: vi.fn(async (_caller: CurrentAccount, id: string) => ({
        id,
        status: "Withdrawn" as const,
      })),
    };
    server = createApp(auth, { requests: requests as never }).listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server!.once("listening", resolve));
    const port = (server.address() as { port: number }).port;

    const response = await fetch(
      `http://127.0.0.1:${port}/api/requests/swap-requests/${requestId}/withdraw`,
      { method: "PATCH" },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: requestId, status: "Withdrawn" });
    expect(requests.withdrawSwapRequest).toHaveBeenCalledWith(user, requestId);
  });

  it("rejects other authenticated roles at the PATCH route", async () => {
    const auth = {
      api: {
        getSession: async () => ({
          user: {
            id: "advisor-account",
            name: "Advisor",
            email: "advisor@chronos.example",
            role: "advisor",
            active: true,
          },
        }),
      },
    } as unknown as Auth;
    const requests = {
      getSwapDestinations: vi.fn(),
      getMySwapRequests: vi.fn(),
      createSwapRequest: vi.fn(),
      withdrawSwapRequest: vi.fn(),
    };
    server = createApp(auth, { requests: requests as never }).listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server!.once("listening", resolve));
    const port = (server.address() as { port: number }).port;

    const response = await fetch(
      `http://127.0.0.1:${port}/api/requests/swap-requests/${requestId}/withdraw`,
      { method: "PATCH" },
    );

    expect(response.status).toBe(403);
    expect(requests.withdrawSwapRequest).not.toHaveBeenCalled();
  });
});
