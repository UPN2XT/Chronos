import { SlotChangeReviewError } from "./slot-change-review-service.js";
import { Router } from "express";
import type { Auth } from "../../infrastructure/auth.js";
import { requireAuth } from "../../infrastructure/auth-middleware.js";
import {
  requestsService,
  SlotChangeRequestError,
  SwapDestinationError,
  SwapRequestError,
  type createRequestsService,
} from "./service.js";
import {
  createSlotChangeRequestSchema,
  createSwapRequestSchema,
  staffSlotChangeRequestQuerySchema,
  withdrawSlotChangeRequestParamsSchema,
  reviewSlotChangeRequestSchema,
  withdrawSwapRequestParamsSchema,
} from "./contract.js";
import { getStudentProfile } from "../accounts/service.js";
import {
  coordinatorMarketplaceQuerySchema,
  marketplaceConfirmBodySchema,
  marketplaceDeclineBodySchema,
  marketplaceMatchParamsSchema,
} from "./match-contract.js";
import { consumeStudentMarketplaceScanSlot } from "./match-throttle.js";
import {
  MarketplaceMatchError,
  marketplaceMatchService,
  type createMarketplaceMatchService,
} from "./match-service.js";

export function requestsRouter(
  auth: Auth,
  service: ReturnType<typeof createRequestsService> = requestsService,
  marketplace: ReturnType<typeof createMarketplaceMatchService> = marketplaceMatchService,
) {
  const router = Router();
  router.use("/requests", requireAuth(auth));

  router.post("/requests/slot-change-requests", async (req, res) => {
    if (res.locals.user.role !== "advising-student") {
      res.status(403).json({ message: "Only advising students may request a slot change." });
      return;
    }

    const parsed = createSlotChangeRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        message: parsed.error.issues[0]?.message ?? "Invalid slot-change request.",
      });
      return;
    }

    res.status(201).json(await service.createSlotChangeRequest(res.locals.user, parsed.data));
  });

  router.get("/requests/slot-change-requests", async (req, res) => {
    if (res.locals.user.role !== "advisor" && res.locals.user.role !== "coordinator") {
      res.status(403).json({
        message: "Only Advisors and Coordinators may view advising-student slot-change requests.",
      });
      return;
    }

    const parsed = staffSlotChangeRequestQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        message: parsed.error.issues[0]?.message ?? "Invalid search or filter parameters.",
      });
      return;
    }

    const hasFilters = Object.values(parsed.data).some((value) => value !== undefined);
    res.json(
      hasFilters
        ? await service.getSlotChangeRequestsForStaff(res.locals.user, parsed.data)
        : await service.getSlotChangeRequestsForStaff(res.locals.user),
    );
  });

  router.get("/requests/slot-change-requests/mine", async (_req, res) => {
    if (res.locals.user.role !== "advising-student") {
      res
        .status(403)
        .json({ message: "Only advising students may view their slot-change requests." });
      return;
    }

    res.json(await service.getMySlotChangeRequests(res.locals.user));
  });

  router.get("/requests/slot-change-requests/:id/comparison", async (req, res) => {
    const parsed = withdrawSlotChangeRequestParamsSchema.safeParse(req.params);
    // This service shares the role and assignment checks.
    if (res.locals.user.role !== "advisor" && res.locals.user.role !== "coordinator") {
      res
        .status(403)
        .json({ message: "Only Advisors and Coordinators may compare slot-change requests." });
      return;
    }
    if (!parsed.success) {
      res.status(400).json({ message: "Invalid slot-change request identifier." });
      return;
    }
    res.set("Cache-Control", "no-store");
    res.json(await service.getSlotChangeComparison(res.locals.user, parsed.data.id));
  });

  router.get("/requests/slot-change-requests/:id", async (req, res) => {
    if (res.locals.user.role !== "advisor" && res.locals.user.role !== "coordinator") {
      res.status(403).json({
        message:
          "Only Advisors and Coordinators may view advising-student slot-change request details.",
      });
      return;
    }

    const parsed = withdrawSlotChangeRequestParamsSchema.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({ message: "Invalid slot-change request identifier." });
      return;
    }

    // Both names are retained for callers of the public service interfaces.
    const getDetails = service.getSlotChangeRequestDetails ?? service.getStaffSlotChangeRequestById;
    res.set("Cache-Control", "no-store");
    res.json(await getDetails(res.locals.user, parsed.data.id));
  });

  router.patch("/requests/slot-change-requests/:id/review", async (req, res) => {
    if (res.locals.user.role !== "advisor" && res.locals.user.role !== "coordinator") {
      res
        .status(403)
        .json({ message: "Only Advisors and Coordinators may review slot-change requests." });
      return;
    }
    const params = withdrawSlotChangeRequestParamsSchema.safeParse(req.params);
    const body = reviewSlotChangeRequestSchema.safeParse(req.body);
    if (!params.success || !body.success) {
      res.status(400).json({
        message: !params.success
          ? "Invalid slot-change request identifier."
          : !body.success
            ? body.error.issues[0]?.message
            : "Invalid review.",
      });
      return;
    }
    res.json(await service.reviewSlotChangeRequest(res.locals.user, params.data.id, body.data));
  });

  router.patch("/requests/slot-change-requests/:id/withdraw", async (req, res) => {
    if (res.locals.user.role !== "advising-student") {
      res
        .status(403)
        .json({ message: "Only advising students may withdraw slot-change requests." });
      return;
    }

    const parsed = withdrawSlotChangeRequestParamsSchema.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({ message: "Invalid slot-change request identifier." });
      return;
    }

    res.json(await service.withdrawSlotChangeRequest(res.locals.user, parsed.data.id));
  });

  router.get("/requests/swap-destinations", async (req, res) => {
    const studentId = typeof req.query.studentId === "string" ? req.query.studentId : undefined;
    res.json(await service.getSwapDestinations(res.locals.user, studentId));
  });

  router.get("/requests/eligible-groups", async (req, res) => {
    const studentId = typeof req.query.studentId === "string" ? req.query.studentId : undefined;
    res.json(await service.getSwapDestinations(res.locals.user, studentId));
  });

  router.post("/requests/swap-requests", async (req, res) => {
    if (res.locals.user.role !== "normal-student") {
      res
        .status(403)
        .json({ message: "Only normal students may submit whole-schedule swap requests." });
      return;
    }

    const parsed = createSwapRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: parsed.error.issues[0]?.message ?? "Invalid swap request." });
      return;
    }

    const request = await service.createSwapRequest(res.locals.user, parsed.data);
    res.status(201).json(request);
  });

  router.get("/requests/swap-requests/mine", async (_req, res) => {
    if (res.locals.user.role !== "normal-student") {
      res.status(403).json({ message: "Only normal students may view their swap requests." });
      return;
    }

    res.json(await service.getMySwapRequests(res.locals.user));
  });

  router.get("/requests/swap-requests/eligible", async (_req, res) => {
    if (res.locals.user.role !== "normal-student") {
      res
        .status(403)
        .json({ message: "Only normal students may view eligible open swap requests." });
      return;
    }

    res.json(await service.getEligibleSwapRequests(res.locals.user));
  });

  router.post("/requests/swap-requests/:id/complete", async (req, res) => {
    if (res.locals.user.role !== "normal-student") {
      res.status(403).json({ message: "Only normal students may complete swap requests." });
      return;
    }

    const parsed = withdrawSwapRequestParamsSchema.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({ message: "Invalid swap request identifier." });
      return;
    }

    res.json(await service.completeSwapRequest(res.locals.user, parsed.data.id));
  });

  router.patch("/requests/swap-requests/:id/withdraw", async (req, res) => {
    if (res.locals.user.role !== "normal-student") {
      res.status(403).json({ message: "Only normal students may withdraw their swap requests." });
      return;
    }

    const parsed = withdrawSwapRequestParamsSchema.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({ message: "Invalid swap request identifier." });
      return;
    }

    res.json(await service.withdrawSwapRequest(res.locals.user, parsed.data.id));
  });

  router.get("/requests/marketplace/matches/mine", async (_req, res) => {
    if (res.locals.user.role !== "normal-student") {
      res.status(403).json({ message: "Only normal students may view marketplace matches." });
      return;
    }
    res.set("Cache-Control", "no-store");
    res.json(await marketplace.getMyMatches(res.locals.user));
  });

  router.get("/requests/marketplace/matches/:id", async (req, res) => {
    const parsed = marketplaceMatchParamsSchema.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({ message: "Invalid marketplace match identifier." });
      return;
    }
    res.set("Cache-Control", "no-store");
    res.json(await marketplace.getMatch(res.locals.user, parsed.data.id));
  });

  router.post("/requests/marketplace/matches/:id/confirm", async (req, res) => {
    if (res.locals.user.role !== "normal-student") {
      res.status(403).json({ message: "Only normal students may confirm marketplace matches." });
      return;
    }
    const parsed = marketplaceMatchParamsSchema.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({ message: "Invalid marketplace match identifier." });
      return;
    }
    if (!marketplaceConfirmBodySchema.safeParse(req.body ?? {}).success) {
      res.status(400).json({ message: "Confirming a marketplace match takes no request body." });
      return;
    }
    res.json(await marketplace.confirmMatch(res.locals.user, parsed.data.id));
  });

  router.post("/requests/marketplace/matches/:id/decline", async (req, res) => {
    if (res.locals.user.role !== "normal-student") {
      res.status(403).json({ message: "Only normal students may decline marketplace matches." });
      return;
    }
    const parsed = marketplaceMatchParamsSchema.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({ message: "Invalid marketplace match identifier." });
      return;
    }
    if (!marketplaceDeclineBodySchema.safeParse(req.body ?? {}).success) {
      res.status(400).json({ message: "Declining a marketplace match takes no request body." });
      return;
    }
    res.json(await marketplace.declineMatch(res.locals.user, parsed.data.id));
  });

  router.post("/requests/marketplace/scan", async (req, res) => {
    // Coordinator oversight is read-only; only Normal Students can trigger matching.
    if (res.locals.user.role !== "normal-student") {
      res.status(403).json({ message: "Only normal students may refresh marketplace matching." });
      return;
    }
    if (
      req.body !== undefined &&
      !(typeof req.body === "object" && Object.keys(req.body as object).length === 0)
    ) {
      res.status(400).json({ message: "Refreshing marketplace matching takes no request body." });
      return;
    }

    // Prefer the service's own term-scoped, throttled student scan when it exists.
    const scoped = (
      marketplace as {
        scanForStudent?: (user: typeof res.locals.user) => Promise<{ createdMatchIds: string[] }>;
      }
    ).scanForStudent;
    if (typeof scoped === "function") {
      res.json(await scoped.call(marketplace, res.locals.user));
      return;
    }

    const slot = await consumeStudentMarketplaceScanSlot(res.locals.user.id);
    if (!slot.ok) {
      res.set("Retry-After", String(Math.ceil(slot.retryAfterMs / 1000)));
      res.status(429).json({ message: "Matching was refreshed too recently. Try again shortly." });
      return;
    }
    const profile = await getStudentProfile(res.locals.user.id);
    if (!profile?.currentAcademicTermId) {
      res.status(409).json({ message: "Your profile has no current academic term." });
      return;
    }
    res.json(await marketplace.scanAndProposeMatches(profile.currentAcademicTermId));
  });

  router.get("/requests/marketplace/oversight", async (req, res) => {
    if (res.locals.user.role !== "coordinator") {
      res.status(403).json({
        message: "Only Coordinators may oversee the schedule swap marketplace.",
      });
      return;
    }
    const parsed = coordinatorMarketplaceQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        message: parsed.error.issues[0]?.message ?? "Invalid marketplace filters.",
      });
      return;
    }
    res.set("Cache-Control", "no-store");
    const filters = {
      ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
      ...(parsed.data.matchType !== undefined ? { matchType: parsed.data.matchType } : {}),
      ...(parsed.data.academicTermId !== undefined
        ? { academicTermId: parsed.data.academicTermId }
        : {}),
      ...(parsed.data.proposedFrom !== undefined ? { proposedFrom: parsed.data.proposedFrom } : {}),
      ...(parsed.data.proposedTo !== undefined ? { proposedTo: parsed.data.proposedTo } : {}),
      page: parsed.data.page,
      pageSize: parsed.data.pageSize,
    };
    res.json(await marketplace.getCoordinatorMatches(res.locals.user, filters));
  });

  router.use(
    (
      error: unknown,
      _req: import("express").Request,
      res: import("express").Response,
      next: import("express").NextFunction,
    ) => {
      if (error instanceof SwapDestinationError) {
        res.status(error.status).json({ message: error.message });
        return;
      }
      if (error instanceof SwapRequestError) {
        res.status(error.status).json({ message: error.message });
        return;
      }
      if (error instanceof MarketplaceMatchError) {
        const retryAfter = (error as { retryAfterSeconds?: number }).retryAfterSeconds;
        if ((error.status as number) === 429 && retryAfter !== undefined) {
          res.set("Retry-After", String(Math.max(1, Math.ceil(retryAfter))));
        }
        res.status(error.status).json({ message: error.message });
        return;
      }
      if (error instanceof SlotChangeRequestError || error instanceof SlotChangeReviewError) {
        res.status(error.status).json({ message: error.message });
        return;
      }
      next(error);
    },
  );
  return router;
}
