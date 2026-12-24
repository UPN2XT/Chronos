import { Router } from "express";
import type { Auth } from "../../infrastructure/auth.js";
import { requireAuth } from "../../infrastructure/auth-middleware.js";
import {
  getOwnProfile,
  getAllStudents,
  getStudentDetails,
  getAdvisorCandidate,
  addAdvisor,
  setAccountStatus,
  type RosterFilter,
  removeAdvisor,
  AdvisorAssignmentError,
  assignAdvisorToAdvisingStudent,
  listActiveAdvisors,
  AdvisorServiceError,
  getEligibleCourses,
} from "./service.js";
import {
  accountStatusUpdateSchema,
  advisorAssignmentRequestSchema,
  rosterQuerySchema,
  advisorEmailSchema,
  recordAcademicStandingSchema,
} from "./contract.js";
import {
  canManageAccountStatus,
  canViewStudentRoster,
  canManageAdvisors,
  canRecordAcademicStanding,
} from "./policy.js";
import { recordSemesterAcademicStanding } from "./probation-service.js";

export function accountsRouter(
  auth: Auth,
  profiles: {
    getOwnProfile?: typeof getOwnProfile;
    getAllStudents?: typeof getAllStudents;
    getStudentDetails?: typeof getStudentDetails;
    getAdvisorCandidate?: typeof getAdvisorCandidate;
    addAdvisor?: typeof addAdvisor;
    setAccountStatus?: typeof setAccountStatus;
    removeAdvisor?: typeof removeAdvisor;
    listActiveAdvisors?: typeof listActiveAdvisors;
    assignAdvisorToAdvisingStudent?: typeof assignAdvisorToAdvisingStudent;
    recordSemesterAcademicStanding?: typeof recordSemesterAcademicStanding;
  } = {},
) {
  const resolvedProfiles = {
    getOwnProfile: profiles.getOwnProfile ?? getOwnProfile,
    getAllStudents: profiles.getAllStudents ?? getAllStudents,
    getStudentDetails: profiles.getStudentDetails ?? getStudentDetails,
    getAdvisorCandidate: profiles.getAdvisorCandidate ?? getAdvisorCandidate,
    addAdvisor: profiles.addAdvisor ?? addAdvisor,
    setAccountStatus: profiles.setAccountStatus ?? setAccountStatus,
    removeAdvisor: profiles.removeAdvisor ?? removeAdvisor,
    listActiveAdvisors: profiles.listActiveAdvisors ?? listActiveAdvisors,
    assignAdvisorToAdvisingStudent:
      profiles.assignAdvisorToAdvisingStudent ?? assignAdvisorToAdvisingStudent,
    recordSemesterAcademicStanding:
      profiles.recordSemesterAcademicStanding ?? recordSemesterAcademicStanding,
  };

  const router = Router();

  router.use("/accounts/advisors", requireAuth(auth), (_req, res, next) => {
    if (!canManageAdvisors(res.locals.user.role)) {
      res.status(403).json({ message: "Forbidden" });
      return;
    }

    next();
  });

  router.use("/accounts/students", requireAuth(auth), (_req, res, next) => {
    if (!canViewStudentRoster(res.locals.user.role)) {
      res.status(403).json({ message: "Forbidden" });
      return;
    }
    next();
  });

  router.get("/accounts/advisors/lookup", async (req, res, next) => {
    const parsed = advisorEmailSchema.safeParse(req.query);

    if (!parsed.success) {
      res.status(400).json({ message: "Invalid advisor university email" });
      return;
    }

    const email = parsed.data.email;

    try {
      const candidate = await resolvedProfiles.getAdvisorCandidate(email);
      res.json(candidate);
    } catch (error) {
      if (error instanceof AdvisorServiceError) {
        res.status(error.statusCode).json({ message: error.message });
        return;
      }
      next(error);
    }
  });

  router.get("/accounts/advisors/options", async (_req, res) => {
    res.json(await resolvedProfiles.listActiveAdvisors());
  });

  router.post("/accounts/advisors", async (req, res, next) => {
    const parsed = advisorEmailSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ message: "Invalid advisor university email" });
      return;
    }

    const email = parsed.data.email;

    try {
      const advisor = await resolvedProfiles.addAdvisor(auth, email);
      res.status(201).json(advisor);
    } catch (error) {
      if (error instanceof AdvisorServiceError) {
        res.status(error.statusCode).json({ message: error.message });
        return;
      }
      next(error);
    }
  });

  router.delete("/accounts/advisors", async (req, res, next) => {
    const parsed = advisorEmailSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ message: "Invalid advisor university email" });
      return;
    }

    const email = parsed.data.email;

    try {
      const advisor = await resolvedProfiles.removeAdvisor(auth, email);
      res.status(200).json(advisor);
    } catch (error) {
      if (error instanceof AdvisorServiceError) {
        res.status(error.statusCode).json({ message: error.message });
        return;
      }
      next(error);
    }
  });

  router.get("/accounts/session", requireAuth(auth), (_req, res) => {
    const { id, name, email, role, clubHeadClubId, clubHeadClubName } = res.locals.user;
    res.json({
      user: {
        id,
        name,
        email,
        role,
        clubHead:
          clubHeadClubId && clubHeadClubName
            ? { clubName: clubHeadClubName, clubId: clubHeadClubId }
            : null,
      },
    });
  });

  router.get("/accounts/profile", requireAuth(auth), async (_req, res) => {
    res.json(await resolvedProfiles.getOwnProfile(res.locals.user));
  });

  router.patch("/accounts/users/:id/status", requireAuth(auth), async (req, res) => {
    if (!canManageAccountStatus(res.locals.user.role)) {
      res.status(403).json({ message: "Forbidden" });
      return;
    }

    const id = req.params.id;

    if (typeof id !== "string" || !id.trim()) {
      res.status(400).json({ message: "User ID parameter is required" });
      return;
    }

    const parsed = accountStatusUpdateSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        message: parsed.error.issues[0]?.message ?? "Invalid request",
      });
      return;
    }

    const updated = await resolvedProfiles.setAccountStatus(id, parsed.data);

    if (!updated) {
      res.status(404).json({ message: "User not found" });
      return;
    }

    res.json(updated);
  });

  router.get("/accounts/students", async (req, res) => {
    const parsed = rosterQuerySchema.safeParse(req.query);

    if (!parsed.success) {
      res.status(400).json({
        message: parsed.error.issues[0]?.message ?? "Invalid query",
      });
      return;
    }

    const search = parsed.data.search ?? parsed.data.q;
    const filter: RosterFilter = {};

    if (search) filter.search = search;
    if (res.locals.user.role === "advisor") filter.studentType = "advising-student";
    else if (parsed.data.studentType) filter.studentType = parsed.data.studentType;
    if (parsed.data.assignedAdvisor) filter.assignedAdvisor = parsed.data.assignedAdvisor;
    if (parsed.data.major) filter.major = parsed.data.major;

    if (parsed.data.currentSemester !== undefined) {
      filter.currentSemester = parsed.data.currentSemester;
    }

    if (parsed.data.academicStanding) filter.academicStanding = parsed.data.academicStanding;
    if (parsed.data.workflowStatus) filter.workflowStatus = parsed.data.workflowStatus;
    if (parsed.data.blockingStep) filter.blockingStep = parsed.data.blockingStep;
    if (parsed.data.accountStatus) filter.accountStatus = parsed.data.accountStatus;

    const hasFilters = Object.keys(filter).length > 0;

    const students = await resolvedProfiles.getAllStudents(hasFilters ? filter : undefined);
    res.json(
      res.locals.user.role === "advisor"
        ? students.filter((student) => student.studentType === "advising-student")
        : students,
    );
  });

  router.get("/accounts/students/:id", async (req, res) => {
    const id = req.params.id;

    if (typeof id !== "string" || !id.trim()) {
      res.status(400).json({ message: "Student ID parameter is required" });
      return;
    }

    const student = await resolvedProfiles.getStudentDetails(id);

    if (!student) {
      res.status(404).json({ message: "Student not found" });
      return;
    }

    if (res.locals.user.role === "advisor" && student.studentType !== "advising-student") {
      res.status(403).json({ message: "Forbidden" });
      return;
    }

    res.json(student);
  });

  router.get(
    "/accounts/students/:id/eligible-courses",
    requireAuth(auth),
    async (req, res, next) => {
      const studentId = req.params.id;
      const termIdQuery = req.query.termId;

      if (typeof termIdQuery !== "string" || !termIdQuery) {
        res.status(400).json({ message: "termId query parameter is required" });
        return;
      }

      try {
        const eligible = await getEligibleCourses(studentId as string, termIdQuery as string);
        res.json(eligible);
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch("/accounts/students/:id/advisor", async (req, res) => {
    if (!canManageAdvisors(res.locals.user.role)) {
      res.status(403).json({ message: "Forbidden" });
      return;
    }

    const studentId = req.params.id;
    if (typeof studentId !== "string" || !studentId.trim()) {
      res.status(400).json({ message: "Student ID parameter is required" });
      return;
    }

    const parsed = advisorAssignmentRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        message: parsed.error.issues[0]?.message ?? "Invalid advisor assignment",
      });
      return;
    }

    try {
      res.json(
        await resolvedProfiles.assignAdvisorToAdvisingStudent(studentId, parsed.data.advisorId),
      );
    } catch (error) {
      res.status(error instanceof AdvisorAssignmentError ? error.statusCode : 400).json({
        message: error instanceof Error ? error.message : "Unable to assign advisor",
      });
    }
  });

  // Record finalized academic standing and queue probation warnings.
  router.post("/accounts/academic-standing", requireAuth(auth), async (req, res, next) => {
    if (!canRecordAcademicStanding(res.locals.user.role)) {
      res.status(403).json({ message: "Forbidden" });
      return;
    }

    const parsed = recordAcademicStandingSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        message: parsed.error.issues[0]?.message ?? "Invalid academic standing data",
      });
      return;
    }

    try {
      const { studentUserId, academicTermId, academicStanding } = parsed.data;

      const warningQueued = await resolvedProfiles.recordSemesterAcademicStanding(
        studentUserId,
        academicTermId,
        academicStanding,
      );

      res.json({ warningQueued });
    } catch (error) {
      if (error instanceof Error) {
        if (
          error.message ===
          "Academic standing has already been recorded differently for this semester."
        ) {
          res.status(409).json({ message: error.message });
          return;
        }

        if (
          error.message === "Academic term not found." ||
          error.message === "Student not found."
        ) {
          res.status(404).json({ message: error.message });
          return;
        }

        if (
          error.message === "Academic standing cannot be recorded for summer terms." ||
          error.message === "Academic standing cannot be recorded before the term ends."
        ) {
          res.status(400).json({ message: error.message });
          return;
        }
      }

      next(error);
    }
  });

  return router;
}
