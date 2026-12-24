import { Router } from "express";
import type { Auth } from "../../infrastructure/auth.js";
import { requireAuth } from "../../infrastructure/auth-middleware.js";
import {
  createGraduationPlanSchema,
  updateGraduationPlanSchema,
  graduationPlansQuerySchema,
  createExitExamRequestSchema,
  decideExitExamRequestSchema,
  decideGraduationPlanSchema,
} from "./contract.js";
import {
  graduationPlanService,
  GraduationPlanValidationError,
  GraduationPlanNotFoundError,
  GraduationPlanForbiddenError,
} from "./service.js";

export function graduationRouter(
  auth: Auth,
  service: typeof graduationPlanService = graduationPlanService,
) {
  const router = Router();

  router.get("/graduation/plans", requireAuth(auth), async (req, res) => {
    const actor = res.locals.user;
    if (actor.role !== "advisor" && actor.role !== "coordinator") {
      res.status(403).json({
        message: "Only advisors and coordinators can view graduation plans.",
      });
      return;
    }

    // Optional status / Advisor / submission-date filters;
    // Optional search by student ID, Advisor name or university email.
    const parsed = graduationPlansQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        message: parsed.error.issues[0]?.message ?? "Invalid graduation plan filters.",
      });
      return;
    }

    try {
      const plans = await service.listPlans({ role: actor.role, id: actor.id }, parsed.data);
      res.status(200).json(plans);
    } catch (error) {
      if (error instanceof GraduationPlanForbiddenError) {
        res.status(403).json({ message: error.message });
        return;
      }
      throw error;
    }
  });

  router.post("/graduation/plans", requireAuth(auth), async (req, res) => {
    const actor = res.locals.user;
    if (actor.role !== "advisor") {
      res.status(403).json({ message: "Only advisors can create graduation plans." });
      return;
    }

    const parsed = createGraduationPlanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        message: parsed.error.issues[0]?.message ?? "Invalid graduation plan data.",
      });
      return;
    }

    try {
      const plan = await service.createPlan(actor.id, parsed.data);
      res.status(201).json(plan);
    } catch (error) {
      if (error instanceof GraduationPlanValidationError) {
        res.status(400).json({ message: error.message });
        return;
      }
      if (error instanceof GraduationPlanNotFoundError) {
        res.status(404).json({ message: error.message });
        return;
      }
      throw error;
    }
  });

  router.put("/graduation/plans/:planId", requireAuth(auth), async (req, res) => {
    const actor = res.locals.user;
    if (actor.role !== "advisor") {
      res.status(403).json({ message: "Only advisors can update graduation plans." });
      return;
    }

    const planId = typeof req.params.planId === "string" ? req.params.planId : "";
    if (!planId) {
      res.status(400).json({ message: "Plan ID is required." });
      return;
    }

    const parsed = updateGraduationPlanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        message: parsed.error.issues[0]?.message ?? "Invalid graduation plan data.",
      });
      return;
    }

    try {
      const plan = await service.updatePlan(actor.id, planId, parsed.data);
      res.status(200).json(plan);
    } catch (error) {
      if (error instanceof GraduationPlanValidationError) {
        res.status(400).json({ message: error.message });
        return;
      }
      if (error instanceof GraduationPlanNotFoundError) {
        res.status(404).json({ message: error.message });
        return;
      }
      if (error instanceof GraduationPlanForbiddenError) {
        res.status(403).json({ message: error.message });
        return;
      }
      throw error;
    }
  });

  router.post("/graduation/plans/:planId/submit", requireAuth(auth), async (req, res) => {
    const actor = res.locals.user;
    if (actor.role !== "advisor") {
      res.status(403).json({ message: "Only advisors can submit graduation plans." });
      return;
    }

    const planId = typeof req.params.planId === "string" ? req.params.planId : "";
    if (!planId) {
      res.status(400).json({ message: "Plan ID is required." });
      return;
    }

    try {
      const plan = await service.submitPlan(actor.id, planId);
      res.status(200).json(plan);
    } catch (error) {
      if (error instanceof GraduationPlanValidationError) {
        res.status(400).json({ message: error.message });
        return;
      }
      if (error instanceof GraduationPlanNotFoundError) {
        res.status(404).json({ message: error.message });
        return;
      }
      if (error instanceof GraduationPlanForbiddenError) {
        res.status(403).json({ message: error.message });
        return;
      }
      throw error;
    }
  });

  router.delete("/graduation/plans/:planId", requireAuth(auth), async (req, res) => {
    const actor = res.locals.user;
    if (actor.role !== "advisor") {
      res.status(403).json({ message: "Only advisors can delete graduation plans." });
      return;
    }

    const planId = typeof req.params.planId === "string" ? req.params.planId : "";
    if (!planId) {
      res.status(400).json({ message: "Plan ID is required." });
      return;
    }

    try {
      const result = await service.deletePlan(actor.id, planId);
      res.status(200).json(result);
    } catch (error) {
      if (error instanceof GraduationPlanValidationError) {
        res.status(400).json({ message: error.message });
        return;
      }
      if (error instanceof GraduationPlanNotFoundError) {
        res.status(404).json({ message: error.message });
        return;
      }
      if (error instanceof GraduationPlanForbiddenError) {
        res.status(403).json({ message: error.message });
        return;
      }
      throw error;
    }
  });

  // A Coordinator accepts or rejects a submitted graduation
  // plan and provides a response note. Acceptance confirms that the student can
  // complete the remaining graduation requirements within one year; rejection
  // returns the plan to its creating Advisor as a private draft that can be
  // corrected and resubmitted.
  router.post("/graduation/plans/:planId/decision", requireAuth(auth), async (req, res) => {
    const actor = res.locals.user;
    if (actor.role !== "coordinator") {
      res.status(403).json({ message: "Only coordinators can decide graduation plans." });
      return;
    }

    const planId = typeof req.params.planId === "string" ? req.params.planId : "";
    if (!planId) {
      res.status(400).json({ message: "Plan ID is required." });
      return;
    }

    const parsed = decideGraduationPlanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        message: parsed.error.issues[0]?.message ?? "Invalid graduation plan decision data.",
      });
      return;
    }

    try {
      const plan = await service.decidePlan(actor.id, planId, parsed.data);
      res.status(200).json(plan);
    } catch (error) {
      if (error instanceof GraduationPlanValidationError) {
        res.status(400).json({ message: error.message });
        return;
      }
      if (error instanceof GraduationPlanNotFoundError) {
        res.status(404).json({ message: error.message });
        return;
      }
      if (error instanceof GraduationPlanForbiddenError) {
        res.status(403).json({ message: error.message });
        return;
      }
      throw error;
    }
  });

  // An Advisor requests an exit exam for an advising student
  // who has exactly one remaining failed course that cannot be repeated before
  // graduation. The request identifies the course and explains why it cannot be
  // placed in the next Winter, Spring or Summer term.
  router.post(
    "/graduation/students/:studentUserId/exit-exam-requests",
    requireAuth(auth),
    async (req, res) => {
      const actor = res.locals.user;
      if (actor.role !== "advisor") {
        res.status(403).json({ message: "Only advisors can request an exit exam." });
        return;
      }

      const studentUserId =
        typeof req.params.studentUserId === "string" ? req.params.studentUserId : "";
      if (!studentUserId) {
        res.status(400).json({ message: "Student ID is required." });
        return;
      }

      const parsed = createExitExamRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          message: parsed.error.issues[0]?.message ?? "Invalid exit-exam request data.",
        });
        return;
      }

      try {
        const request = await service.requestExitExam(actor.id, studentUserId, parsed.data);
        res.status(201).json(request);
      } catch (error) {
        if (error instanceof GraduationPlanValidationError) {
          res.status(400).json({ message: error.message });
          return;
        }
        if (error instanceof GraduationPlanNotFoundError) {
          res.status(404).json({ message: error.message });
          return;
        }
        if (error instanceof GraduationPlanForbiddenError) {
          res.status(403).json({ message: error.message });
          return;
        }
        throw error;
      }
    },
  );

  // A Coordinator approves or rejects a pending exit-exam
  // request and provides a response note for the Advisor.
  router.post(
    "/graduation/students/:studentUserId/exit-exam-requests/:requestId/decision",
    requireAuth(auth),
    async (req, res) => {
      const actor = res.locals.user;
      if (actor.role !== "coordinator") {
        res.status(403).json({ message: "Only coordinators can decide exit-exam requests." });
        return;
      }

      const studentUserId =
        typeof req.params.studentUserId === "string" ? req.params.studentUserId : "";
      const requestId = typeof req.params.requestId === "string" ? req.params.requestId : "";
      if (!studentUserId) {
        res.status(400).json({ message: "Student ID is required." });
        return;
      }
      if (!requestId) {
        res.status(400).json({ message: "Exit-exam request ID is required." });
        return;
      }

      const parsed = decideExitExamRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          message: parsed.error.issues[0]?.message ?? "Invalid exit-exam decision data.",
        });
        return;
      }

      try {
        const request = await service.decideExitExam(
          actor.id,
          studentUserId,
          requestId,
          parsed.data,
        );
        res.status(200).json(request);
      } catch (error) {
        if (error instanceof GraduationPlanValidationError) {
          res.status(400).json({ message: error.message });
          return;
        }
        if (error instanceof GraduationPlanNotFoundError) {
          res.status(404).json({ message: error.message });
          return;
        }
        if (error instanceof GraduationPlanForbiddenError) {
          res.status(403).json({ message: error.message });
          return;
        }
        throw error;
      }
    },
  );

  router.get(
    "/graduation/students/:studentUserId/exit-exam-requests",
    requireAuth(auth),
    async (req, res) => {
      const actor = res.locals.user;
      const studentUserId =
        typeof req.params.studentUserId === "string" ? req.params.studentUserId : "";

      if (!studentUserId) {
        res.status(400).json({ message: "Student ID is required." });
        return;
      }

      const isSelf = actor.role === "advising-student" && actor.id === studentUserId;
      if (actor.role !== "advisor" && actor.role !== "coordinator" && !isSelf) {
        res.status(403).json({
          message:
            "Only advisors, coordinators and the student themself can view exit-exam requests.",
        });
        return;
      }

      try {
        const requests = await service.listExitExamRequests(studentUserId, {
          role: actor.role,
          id: actor.id,
        });
        res.status(200).json(requests);
      } catch (error) {
        if (error instanceof GraduationPlanValidationError) {
          res.status(400).json({ message: error.message });
          return;
        }
        if (error instanceof GraduationPlanNotFoundError) {
          res.status(404).json({ message: error.message });
          return;
        }
        if (error instanceof GraduationPlanForbiddenError) {
          res.status(403).json({ message: error.message });
          return;
        }
        throw error;
      }
    },
  );

  router.get(
    "/graduation/students/:studentUserId/plan-context",
    requireAuth(auth),
    async (req, res) => {
      const actor = res.locals.user;
      const studentUserId =
        typeof req.params.studentUserId === "string" ? req.params.studentUserId : "";

      if (!studentUserId) {
        res.status(400).json({ message: "Student ID is required." });
        return;
      }

      if (
        actor.role !== "advisor" &&
        actor.role !== "coordinator" &&
        !(actor.role === "advising-student" && actor.id === studentUserId)
      ) {
        res.status(403).json({ message: "Forbidden" });
        return;
      }

      try {
        const context = await service.getPlanContext(studentUserId, {
          role: actor.role,
          id: actor.id,
        });
        res.status(200).json(context);
      } catch (error) {
        if (error instanceof GraduationPlanValidationError) {
          res.status(400).json({ message: error.message });
          return;
        }
        if (error instanceof GraduationPlanNotFoundError) {
          res.status(404).json({ message: error.message });
          return;
        }
        throw error;
      }
    },
  );

  router.get("/graduation/students/:studentUserId/plan", requireAuth(auth), async (req, res) => {
    const actor = res.locals.user;
    const studentUserId =
      typeof req.params.studentUserId === "string" ? req.params.studentUserId : "";

    if (!studentUserId) {
      res.status(400).json({ message: "Student ID is required." });
      return;
    }

    if (
      actor.role !== "advisor" &&
      actor.role !== "coordinator" &&
      !(actor.role === "advising-student" && actor.id === studentUserId)
    ) {
      res.status(403).json({ message: "Forbidden" });
      return;
    }

    try {
      const plan = await service.getPlan(studentUserId, { role: actor.role, id: actor.id });
      res.status(200).json(plan);
    } catch (error) {
      if (error instanceof GraduationPlanValidationError) {
        res.status(400).json({ message: error.message });
        return;
      }
      if (error instanceof GraduationPlanNotFoundError) {
        res.status(404).json({ message: error.message });
        return;
      }
      throw error;
    }
  });

  return router;
}
