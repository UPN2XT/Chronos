import {
  assignAdvisingDraftCourseSlots,
  changeAdvisingDraftCourseSlots,
  removeAdvisingDraftCourseSlot,
  DraftCourseAssignmentError,
} from "./draft-course-assignment.js";
import { assignDraftCourseSlotsBodySchema } from "./calendar-contract.js";
import { historyQuerySchema } from "./activity-contract.js";
import { getPendingWork } from "./activity-service.js";
import { filteredHistory, historyCsv } from "./activity-filter.js";
import { Router } from "express";
import type { Auth } from "../../infrastructure/auth.js";
import { requireAuth } from "../../infrastructure/auth-middleware.js";
import {
  calendarService,
  ScheduleAccessError,
  type createCalendarService,
} from "./calendar-service.js";
import { studentParameterSchema } from "./calendar-contract.js";
import { getProcessedScheduleExport, ScheduleExportError } from "./export-service.js";
import {
  requestsService,
  SwapDestinationError,
  type createRequestsService,
} from "../requests/service.js";
import { assignStandardScheduleGroupSchema } from "./contract.js";
import {
  assignStandardScheduleGroup,
  ScheduleAssignmentError,
  getStudentSchedule,
  getRegisteredCourseDetails,
  DraftNotReadyError,
} from "./service.js";
import {
  listStandardScheduleTemplates,
  StandardTemplateUpdateError,
  updateStandardScheduleTemplate,
} from "./standard-template-service.js";
import { updateStandardScheduleTemplateSchema } from "./contract.js";
import {
  createStandardScheduleTemplateSchema,
  templateCreationOptionsQuerySchema,
} from "./contract.js";
import {
  createStandardScheduleTemplate,
  getTemplateCreationOptions,
  StandardTemplateCreationError,
} from "./standard-template-creation.js";
import { removeDraftCourseBodySchema, removeDraftCourseParamsSchema } from "./calendar-contract.js";
import { DraftCourseRemovalError, removeAdvisingDraftCourse } from "./draft-course-removal.js";
import {
  addDraftCourseBodySchema,
  draftCourseSlotsParamsSchema,
  removeDraftCourseSlotBodySchema,
  removeDraftCourseSlotParamsSchema,
  saveDraftScheduleBodySchema,
  markScheduleReadyBodySchema,
  processScheduleBodySchema,
  reopenScheduleBodySchema,
} from "./calendar-contract.js";
import {
  DraftCourseAdditionError,
  addAdvisingDraftCourse,
  addMandatoryAdvisingDraftCourse,
  getAdvisingDraftCourseSlots,
  listEligibleAdvisingDraftCourses,
} from "./draft-course-addition.js";
import {
  DraftScheduleCreationError,
  createAdvisingDraftSchedule,
} from "./draft-schedule-creation.js";
import { DraftScheduleSaveError, saveAdvisingDraftSchedule } from "./draft-schedule-save.js";
import { isTrustedRequestOrigin } from "../../infrastructure/request-origin.js";
import { addBachelorProjectToAdvisingSchedule, BachelorProjectError } from "./bachelor-project.js";
import { markAdvisingScheduleReady, ScheduleReviewReadyError } from "./review-ready.js";
import { processAdvisingSchedule, ScheduleProcessingError } from "./process-advising-schedule.js";
import { reopenAdvisingSchedule, ScheduleReopeningError } from "./reopen-advising-schedule.js";
import { applyTimetableBuilderSchema } from "./timetable-builder-contract.js";
import {
  applyAdvisingTimetable,
  previewAdvisingTimetable,
  TimetableBuilderError,
} from "./timetable-builder-service.js";

export function schedulesRouter(
  auth: Auth,
  service: ReturnType<typeof createCalendarService> = calendarService,
  reqService: ReturnType<typeof createRequestsService> = requestsService,
  assignGroup = assignStandardScheduleGroup,
  templates: {
    list?: typeof listStandardScheduleTemplates;
    update?: typeof updateStandardScheduleTemplate;
    create?: typeof createStandardScheduleTemplate;
    creationOptions?: typeof getTemplateCreationOptions;
  } = {},
  scheduleHelpers: {
    getStudentSchedule?: typeof getStudentSchedule;
    getRegisteredCourseDetails?: typeof getRegisteredCourseDetails;
    removeAdvisingDraftCourse?: typeof removeAdvisingDraftCourse;
    createAdvisingDraftSchedule?: typeof createAdvisingDraftSchedule;
    saveAdvisingDraftSchedule?: typeof saveAdvisingDraftSchedule;
    addAdvisingDraftCourse?: typeof addAdvisingDraftCourse;
    addMandatoryAdvisingDraftCourse?: typeof addMandatoryAdvisingDraftCourse;
    listEligibleAdvisingDraftCourses?: typeof listEligibleAdvisingDraftCourses;
    assignAdvisingDraftCourseSlots?: typeof assignAdvisingDraftCourseSlots;
    changeAdvisingDraftCourseSlots?: typeof changeAdvisingDraftCourseSlots;
    removeAdvisingDraftCourseSlot?: typeof removeAdvisingDraftCourseSlot;
    getAdvisingDraftCourseSlots?: typeof getAdvisingDraftCourseSlots;
    markAdvisingScheduleReady?: typeof markAdvisingScheduleReady;
    processAdvisingSchedule?: typeof processAdvisingSchedule;
    reopenAdvisingSchedule?: typeof reopenAdvisingSchedule;
    previewAdvisingTimetable?: typeof previewAdvisingTimetable;
    applyAdvisingTimetable?: typeof applyAdvisingTimetable;
  } = {},
) {
  const resolvedTemplates = {
    list: templates.list ?? listStandardScheduleTemplates,
    update: templates.update ?? updateStandardScheduleTemplate,
    create: templates.create ?? createStandardScheduleTemplate,
    creationOptions: templates.creationOptions ?? getTemplateCreationOptions,
  };

  const resolvedSchedule = {
    assignAdvisingDraftCourseSlots:
      scheduleHelpers.assignAdvisingDraftCourseSlots ?? assignAdvisingDraftCourseSlots,
    changeAdvisingDraftCourseSlots:
      scheduleHelpers.changeAdvisingDraftCourseSlots ?? changeAdvisingDraftCourseSlots,
    removeAdvisingDraftCourseSlot:
      scheduleHelpers.removeAdvisingDraftCourseSlot ?? removeAdvisingDraftCourseSlot,
    getStudentSchedule: scheduleHelpers.getStudentSchedule ?? getStudentSchedule,
    getRegisteredCourseDetails:
      scheduleHelpers.getRegisteredCourseDetails ?? getRegisteredCourseDetails,
    removeAdvisingDraftCourse:
      scheduleHelpers.removeAdvisingDraftCourse ?? removeAdvisingDraftCourse,
    createAdvisingDraftSchedule:
      scheduleHelpers.createAdvisingDraftSchedule ?? createAdvisingDraftSchedule,
    saveAdvisingDraftSchedule:
      scheduleHelpers.saveAdvisingDraftSchedule ?? saveAdvisingDraftSchedule,
    addAdvisingDraftCourse: scheduleHelpers.addAdvisingDraftCourse ?? addAdvisingDraftCourse,
    addMandatoryAdvisingDraftCourse:
      scheduleHelpers.addMandatoryAdvisingDraftCourse ?? addMandatoryAdvisingDraftCourse,
    listEligibleAdvisingDraftCourses:
      scheduleHelpers.listEligibleAdvisingDraftCourses ?? listEligibleAdvisingDraftCourses,
    getAdvisingDraftCourseSlots:
      scheduleHelpers.getAdvisingDraftCourseSlots ?? getAdvisingDraftCourseSlots,
    markAdvisingScheduleReady:
      scheduleHelpers.markAdvisingScheduleReady ?? markAdvisingScheduleReady,
    processAdvisingSchedule: scheduleHelpers.processAdvisingSchedule ?? processAdvisingSchedule,
    reopenAdvisingSchedule: scheduleHelpers.reopenAdvisingSchedule ?? reopenAdvisingSchedule,
  };

  const router = Router();
  router.use("/schedules", requireAuth(auth));

  router
    .route("/schedules/students/:studentId/draft-timetable-builder")
    .all((req, res, next) => {
      if (res.locals.user.role !== "advisor" && res.locals.user.role !== "coordinator") {
        res.status(403).json({ message: "Advisor or Coordinator access required." });
        return;
      }
      const params = studentParameterSchema.safeParse(req.params);
      if (!params.success) {
        res.status(400).json({ message: "Invalid student identifier." });
        return;
      }
      res.locals.builderStudentId = params.data.studentId;
      next();
    })
    .get(async (_req, res) => {
      const preview = scheduleHelpers.previewAdvisingTimetable ?? previewAdvisingTimetable;
      res.set("Cache-Control", "no-store");
      res.json(await preview(res.locals.user, res.locals.builderStudentId));
    })
    .post(async (req, res) => {
      if (!isTrustedRequestOrigin(req.get("origin"))) {
        res.status(403).json({ message: "Untrusted request origin." });
        return;
      }
      const input = applyTimetableBuilderSchema.safeParse(req.body);
      if (!input.success) {
        res.status(400).json({ message: "A complete timetable preview is required." });
        return;
      }
      const apply = scheduleHelpers.applyAdvisingTimetable ?? applyAdvisingTimetable;
      res.json(await apply(res.locals.user, res.locals.builderStudentId, input.data));
    });

  router.get("/schedules/pending-work", async (_req, res) => {
    if (res.locals.user.role !== "coordinator") {
      res.status(403).json({ message: "Coordinator access required." });
      return;
    }
    res.json(await getPendingWork());
  });
  router.get(["/schedules/history", "/schedules/history/export"], async (req, res) => {
    if (!["coordinator", "administrator"].includes(res.locals.user.role)) {
      res.status(403).json({ message: "Coordinator or administrator access required." });
      return;
    }
    const parsed = historyQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ message: "Invalid history filters." });
      return;
    }
    const entries = await filteredHistory(parsed.data);
    res.set("Cache-Control", "no-store");
    if (req.path.endsWith("/export")) {
      res.set("Content-Disposition", 'attachment; filename="schedule-history.csv"');
      res.type("text/csv").send(historyCsv(entries));
      return;
    }
    res.json(entries);
  });
  router.get("/schedules/my-schedule", async (_req, res) => {
    if (res.locals.user.role !== "normal-student" && res.locals.user.role !== "advising-student") {
      res.status(403).json({ message: "Only students have access to their registered schedule." });
      return;
    }

    try {
      const schedule = await resolvedSchedule.getStudentSchedule(res.locals.user);
      res.json(schedule);
    } catch (error: unknown) {
      if (error instanceof DraftNotReadyError) {
        res.status(403).json({ message: error.message, code: error.code });
        return;
      }

      throw error;
    }
  });

  router.get("/schedules/my-schedule/courses/:courseCode", async (req, res) => {
    if (res.locals.user.role !== "normal-student" && res.locals.user.role !== "advising-student") {
      res.status(403).json({ message: "Only students have access to their registered schedule." });
      return;
    }

    const { courseCode } = req.params;

    if (!courseCode) {
      res.status(400).json({ message: "Course code is required." });
      return;
    }

    try {
      const details = await resolvedSchedule.getRegisteredCourseDetails(
        res.locals.user,
        courseCode,
      );

      if (!details) {
        res.status(404).json({ message: `Registered course "${courseCode}" not found.` });
        return;
      }

      res.json(details);
    } catch (error: unknown) {
      if (error instanceof DraftNotReadyError) {
        res.status(403).json({ message: error.message, code: error.code });
        return;
      }

      throw error;
    }
  });

  router.get("/schedules/me", async (_req, res) => {
    res.json(await service.getWeeklySchedule(res.locals.user, res.locals.user.id));
  });

  router.get("/schedules/me/export", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    res.json(await getProcessedScheduleExport(res.locals.user, service.getWeeklySchedule));
  });

  router.get("/schedules/students", async (_req, res) => {
    res.json(await service.listStudents(res.locals.user));
  });

  router.get("/schedules/students/:studentId/validation", async (req, res) => {
    if (res.locals.user.role !== "advisor" && res.locals.user.role !== "coordinator") {
      res.status(403).json({ message: "Advisor or Coordinator access required." });
      return;
    }

    const parsed = studentParameterSchema.safeParse(req.params);

    if (!parsed.success) {
      res.status(400).json({ message: "Invalid student identifier." });
      return;
    }

    const schedule = await service.getWeeklySchedule(res.locals.user, parsed.data.studentId);
    if (schedule.availability !== "available" || !schedule.schedule) {
      res.status(404).json({ message: "Draft schedule not found." });
      return;
    }

    if (
      schedule.student.studentType !== "advising-student" ||
      schedule.schedule.kind !== "advising"
    ) {
      res.status(400).json({ message: "Only an advising student's schedule can be validated." });
      return;
    }

    if (schedule.schedule.stage !== "draft") {
      res.status(409).json({ message: "Only a draft schedule can be validated." });
      return;
    }

    res.json({
      studentId: parsed.data.studentId,
      stage: schedule.schedule.stage,
      valid: schedule.schedule.blockingIssues.length === 0,
      blockingIssues: schedule.schedule.blockingIssues,
    });
  });

  router.post("/schedules/students/:studentId/review-ready", async (req, res) => {
    if (res.locals.user.role !== "advisor" && res.locals.user.role !== "coordinator") {
      res.status(403).json({ message: "Advisor or Coordinator access required." });
      return;
    }
    if (!isTrustedRequestOrigin(req.get("origin"))) {
      res.status(403).json({ message: "Untrusted request origin." });
      return;
    }

    const params = studentParameterSchema.safeParse(req.params);
    const body = markScheduleReadyBodySchema.safeParse(req.body);
    if (!params.success || !body.success) {
      const message = !params.success
        ? params.error.issues[0]?.message
        : !body.success
          ? body.error.issues[0]?.message
          : undefined;
      res.status(400).json({ message: message ?? "Invalid student or schedule revision." });
      return;
    }

    try {
      res.json(
        await resolvedSchedule.markAdvisingScheduleReady(
          res.locals.user,
          params.data.studentId,
          body.data.expectedRevision,
        ),
      );
    } catch (error) {
      if (error instanceof ScheduleReviewReadyError) {
        res.status(error.status).json({ message: error.message });
        return;
      }
      throw error;
    }
  });

  router.post("/schedules/students/:studentId/process", async (req, res) => {
    if (res.locals.user.role !== "advisor" && res.locals.user.role !== "coordinator") {
      res.status(403).json({ message: "Advisor or Coordinator access required." });
      return;
    }
    if (!isTrustedRequestOrigin(req.get("origin"))) {
      res.status(403).json({ message: "Untrusted request origin." });
      return;
    }

    const params = studentParameterSchema.safeParse(req.params);
    const body = processScheduleBodySchema.safeParse(req.body);
    if (!params.success || !body.success) {
      const message = !params.success
        ? params.error.issues[0]?.message
        : !body.success
          ? body.error.issues[0]?.message
          : undefined;
      res.status(400).json({ message: message ?? "Invalid student or schedule revision." });
      return;
    }

    try {
      res.json(
        await resolvedSchedule.processAdvisingSchedule(
          res.locals.user,
          params.data.studentId,
          body.data.expectedRevision,
        ),
      );
    } catch (error) {
      if (error instanceof ScheduleProcessingError) {
        res.status(error.status).json({ message: error.message });
        return;
      }
      throw error;
    }
  });

  router.post("/schedules/students/:studentId/reopen", async (req, res) => {
    if (res.locals.user.role !== "advisor" && res.locals.user.role !== "coordinator") {
      res.status(403).json({ message: "Advisor or Coordinator access required." });
      return;
    }
    if (!isTrustedRequestOrigin(req.get("origin"))) {
      res.status(403).json({ message: "Untrusted request origin." });
      return;
    }

    const params = studentParameterSchema.safeParse(req.params);
    const body = reopenScheduleBodySchema.safeParse(req.body);
    if (!params.success || !body.success) {
      const message = !params.success
        ? params.error.issues[0]?.message
        : !body.success
          ? body.error.issues[0]?.message
          : undefined;
      res.status(400).json({ message: message ?? "Invalid student or schedule details." });
      return;
    }

    try {
      res.json(
        await resolvedSchedule.reopenAdvisingSchedule(
          res.locals.user,
          params.data.studentId,
          body.data.expectedRevision,
          body.data.reason,
        ),
      );
    } catch (error) {
      if (error instanceof ScheduleReopeningError) {
        res.status(error.status).json({ message: error.message });
        return;
      }
      throw error;
    }
  });

  router.get("/schedules/students/:studentId", async (req, res) => {
    const parsed = studentParameterSchema.safeParse(req.params);

    if (!parsed.success) {
      res.status(400).json({ message: "Invalid student identifier." });
      return;
    }

    res.json(await service.getWeeklySchedule(res.locals.user, parsed.data.studentId));
  });

  router.delete("/schedules/students/:studentId/draft-courses/:courseCode", async (req, res) => {
    if (res.locals.user.role !== "advisor" && res.locals.user.role !== "coordinator") {
      res.status(403).json({ message: "Advisor or Coordinator access required." });
      return;
    }

    if (!isTrustedRequestOrigin(req.get("origin"))) {
      res.status(403).json({ message: "Untrusted request origin." });
      return;
    }

    const params = removeDraftCourseParamsSchema.safeParse(req.params);
    const body = removeDraftCourseBodySchema.safeParse(req.body);

    if (!params.success) {
      res.status(400).json({
        message: params.error.issues[0]?.message ?? "Invalid draft course removal.",
      });
      return;
    }

    if (!body.success) {
      res.status(400).json({ message: "A positive schedule revision is required." });
      return;
    }

    const schedule = await resolvedSchedule.removeAdvisingDraftCourse(
      res.locals.user,
      params.data.studentId,
      params.data.courseCode,
      body.data.expectedRevision,
    );

    res.json(schedule);
  });

  router.post("/schedules/students/:studentId/draft", async (req, res) => {
    if (res.locals.user.role !== "advisor" && res.locals.user.role !== "coordinator") {
      res.status(403).json({ message: "Advisor or Coordinator access required." });
      return;
    }

    if (!isTrustedRequestOrigin(req.get("origin"))) {
      res.status(403).json({ message: "Untrusted request origin." });
      return;
    }

    const params = studentParameterSchema.safeParse(req.params);

    if (!params.success) {
      res.status(400).json({
        message: params.error.issues[0]?.message ?? "Invalid student identifier.",
      });
      return;
    }

    const schedule = await resolvedSchedule.createAdvisingDraftSchedule(
      res.locals.user,
      params.data.studentId,
    );

    res.status(201).json(schedule);
  });

  router.put("/schedules/students/:studentId/draft", async (req, res) => {
    if (res.locals.user.role !== "advisor" && res.locals.user.role !== "coordinator") {
      res.status(403).json({ message: "Advisor or Coordinator access required." });
      return;
    }

    if (!isTrustedRequestOrigin(req.get("origin"))) {
      res.status(403).json({ message: "Untrusted request origin." });
      return;
    }

    const params = studentParameterSchema.safeParse(req.params);

    if (!params.success) {
      res.status(400).json({
        message: params.error.issues[0]?.message ?? "Invalid student identifier.",
      });
      return;
    }

    const body = saveDraftScheduleBodySchema.safeParse(req.body ?? {});

    if (!body.success) {
      res.status(400).json({
        message: body.error.issues[0]?.message ?? "Invalid draft schedule payload.",
      });
      return;
    }

    const schedule = await resolvedSchedule.saveAdvisingDraftSchedule(
      res.locals.user,
      params.data.studentId,
      body.data,
    );

    res.json(schedule);
  });

  router.get("/schedules/students/:studentId/eligible-draft-courses", async (req, res) => {
    const params = studentParameterSchema.safeParse(req.params);

    if (!params.success) {
      res.status(400).json({ message: "Invalid student identifier." });
      return;
    }

    res.json(
      await resolvedSchedule.listEligibleAdvisingDraftCourses(
        res.locals.user,
        params.data.studentId,
      ),
    );
  });

  router.post(
    "/schedules/students/:studentId/draft-courses/:courseCode/slots",
    async (req, res) => {
      if (res.locals.user.role !== "advisor" && res.locals.user.role !== "coordinator") {
        res.status(403).json({ message: "Advisor or Coordinator access required." });
        return;
      }
      if (!isTrustedRequestOrigin(req.get("origin"))) {
        res.status(403).json({ message: "Untrusted request origin." });
        return;
      }
      const params = draftCourseSlotsParamsSchema.safeParse(req.params);
      const body = assignDraftCourseSlotsBodySchema.safeParse(req.body);
      if (!params.success || !body.success) {
        res.status(400).json({ message: "Invalid student, course, revision or slot selection." });
        return;
      }
      try {
        res.json(
          await resolvedSchedule.assignAdvisingDraftCourseSlots(
            res.locals.user,
            params.data.studentId,
            params.data.courseCode,
            body.data,
          ),
        );
      } catch (error) {
        if (error instanceof DraftCourseAssignmentError) {
          res.status(error.status).json({ message: error.message });
          return;
        }
        throw error;
      }
    },
  );

  // Replace assigned course groups while the advising schedule is an open draft.
  router.put("/schedules/students/:studentId/draft-courses/:courseCode/slots", async (req, res) => {
    if (res.locals.user.role !== "advisor" && res.locals.user.role !== "coordinator") {
      res.status(403).json({ message: "Advisor or Coordinator access required." });
      return;
    }
    if (!isTrustedRequestOrigin(req.get("origin"))) {
      res.status(403).json({ message: "Untrusted request origin." });
      return;
    }
    const params = draftCourseSlotsParamsSchema.safeParse(req.params);
    const body = assignDraftCourseSlotsBodySchema.safeParse(req.body);
    if (!params.success || !body.success) {
      res.status(400).json({ message: "Invalid student, course, revision or slot selection." });
      return;
    }
    try {
      res.json(
        await resolvedSchedule.changeAdvisingDraftCourseSlots(
          res.locals.user,
          params.data.studentId,
          params.data.courseCode,
          body.data,
        ),
      );
    } catch (error) {
      if (error instanceof DraftCourseAssignmentError) {
        res.status(error.status).json({ message: error.message });
        return;
      }
      throw error;
    }
  });

  // Remove one assigned component group while retaining the course and other groups.
  router.delete(
    "/schedules/students/:studentId/draft-courses/:courseCode/slots/:component",
    async (req, res) => {
      if (res.locals.user.role !== "advisor" && res.locals.user.role !== "coordinator") {
        res.status(403).json({ message: "Advisor or Coordinator access required." });
        return;
      }
      if (!isTrustedRequestOrigin(req.get("origin"))) {
        res.status(403).json({ message: "Untrusted request origin." });
        return;
      }
      const params = removeDraftCourseSlotParamsSchema.safeParse(req.params);
      const body = removeDraftCourseSlotBodySchema.safeParse(req.body);
      if (!params.success || !body.success) {
        res.status(400).json({ message: "Invalid student, course, component or revision." });
        return;
      }
      try {
        res.json(
          await resolvedSchedule.removeAdvisingDraftCourseSlot(
            res.locals.user,
            params.data.studentId,
            params.data.courseCode,
            params.data.component,
            body.data,
          ),
        );
      } catch (error) {
        if (error instanceof DraftCourseAssignmentError) {
          res.status(error.status).json({ message: error.message });
          return;
        }
        throw error;
      }
    },
  );

  router.get("/schedules/students/:studentId/draft-courses/:courseCode/slots", async (req, res) => {
    if (res.locals.user.role !== "advisor" && res.locals.user.role !== "coordinator") {
      res.status(403).json({ message: "Advisor or Coordinator access required." });
      return;
    }
    const params = draftCourseSlotsParamsSchema.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ message: params.error.issues[0]?.message ?? "Invalid course." });
      return;
    }
    try {
      res.json(
        await resolvedSchedule.getAdvisingDraftCourseSlots(
          res.locals.user,
          params.data.studentId,
          params.data.courseCode,
        ),
      );
    } catch (error) {
      if (error instanceof DraftCourseAdditionError) {
        res.status(error.status).json({ message: error.message });
        return;
      }
      throw error;
    }
  });

  router.post("/schedules/students/:studentId/draft-courses", async (req, res) => {
    if (res.locals.user.role !== "advisor" && res.locals.user.role !== "coordinator") {
      res.status(403).json({ message: "Advisor or Coordinator access required." });
      return;
    }

    if (!isTrustedRequestOrigin(req.get("origin"))) {
      res.status(403).json({ message: "Untrusted request origin." });
      return;
    }

    const params = studentParameterSchema.safeParse(req.params);
    const body = addDraftCourseBodySchema.safeParse(req.body);

    if (!params.success || !body.success) {
      res.status(400).json({
        message:
          (!params.success && params.error.issues[0]?.message) ||
          (!body.success && body.error.issues[0]?.message) ||
          "Invalid draft course addition.",
      });
      return;
    }

    const schedule = await resolvedSchedule.addAdvisingDraftCourse(
      res.locals.user,
      params.data.studentId,
      body.data.courseCode,
      body.data.expectedRevision,
    );

    res.json(schedule);
  });

  router.post("/schedules/students/:studentId/mandatory-draft-courses", async (req, res) => {
    if (res.locals.user.role !== "advisor" && res.locals.user.role !== "coordinator") {
      res.status(403).json({ message: "Advisor or Coordinator access required." });
      return;
    }

    if (!isTrustedRequestOrigin(req.get("origin"))) {
      res.status(403).json({ message: "Untrusted request origin." });
      return;
    }

    const params = studentParameterSchema.safeParse(req.params);
    const body = addDraftCourseBodySchema.safeParse(req.body);

    if (!params.success || !body.success) {
      res.status(400).json({
        message:
          (!params.success && params.error.issues[0]?.message) ||
          (!body.success && body.error.issues[0]?.message) ||
          "Invalid mandatory draft course addition.",
      });
      return;
    }

    const schedule = await resolvedSchedule.addMandatoryAdvisingDraftCourse(
      res.locals.user,
      params.data.studentId,
      body.data.courseCode,
      body.data.expectedRevision,
    );

    res.json(schedule);
  });

  // Add the bachelor project to an eligible advising student's schedule.
  router.post("/schedules/students/:studentId/bachelor-project", async (req, res) => {
    if (res.locals.user.role !== "advisor" && res.locals.user.role !== "coordinator") {
      res.status(403).json({ message: "Advisor or Coordinator access required." });
      return;
    }

    if (!isTrustedRequestOrigin(req.get("origin"))) {
      res.status(403).json({ message: "Untrusted request origin." });
      return;
    }

    const params = studentParameterSchema.safeParse(req.params);
    const selectedTerm = req.body?.selectedTerm;
    const expectedRevision = req.body?.expectedRevision;

    if (
      !params.success ||
      (selectedTerm !== "winter" && selectedTerm !== "spring") ||
      !Number.isInteger(expectedRevision) ||
      expectedRevision < 1
    ) {
      res.status(400).json({
        message: "Valid student ID, Winter/Spring term, and schedule revision are required.",
      });
      return;
    }

    const schedule = await addBachelorProjectToAdvisingSchedule(
      res.locals.user,
      params.data.studentId,
      selectedTerm,
      expectedRevision,
    );

    res.json(schedule);
  });

  router.get("/schedules/swap-destinations", async (req, res) => {
    const studentId = typeof req.query.studentId === "string" ? req.query.studentId : undefined;
    res.json(await reqService.getSwapDestinations(res.locals.user, studentId));
  });

  router.put("/schedules/standard-group", async (req, res) => {
    if (res.locals.user.role !== "coordinator") {
      res.status(403).json({ message: "Coordinator access required." });
      return;
    }

    const parsed = assignStandardScheduleGroupSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ message: "Invalid schedule group assignment." });
      return;
    }

    const schedule = await assignGroup(
      parsed.data.studentUserId,
      parsed.data.academicTermId,
      parsed.data.groupNumber,
      res.locals.user.id,
    );

    res.status(200).json(schedule);
  });

  router.get("/schedules/standard-templates", async (_req, res) => {
    if (res.locals.user.role !== "coordinator") {
      res.status(403).json({ message: "Coordinator access required." });
      return;
    }

    res.json(await resolvedTemplates.list());
  });

  router.put("/schedules/standard-templates", async (req, res) => {
    if (res.locals.user.role !== "coordinator") {
      res.status(403).json({ message: "Coordinator access required." });
      return;
    }

    const parsed = updateStandardScheduleTemplateSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ message: "Invalid standard schedule template." });
      return;
    }

    const updated = await resolvedTemplates.update(parsed.data);

    if (!updated) {
      res.status(404).json({ message: "Standard schedule template not found." });
      return;
    }

    res.json(updated);
  });

  router.post("/schedules/standard-templates", async (req, res) => {
    if (res.locals.user.role !== "coordinator") {
      res.status(403).json({ message: "Coordinator access required." });
      return;
    }

    if (!isTrustedRequestOrigin(req.get("origin"))) {
      res.status(403).json({ message: "Untrusted request origin." });
      return;
    }

    const parsed = createStandardScheduleTemplateSchema.safeParse(req.body);

    if (!parsed.success) {
      res
        .status(400)
        .json({ message: parsed.error.issues[0]?.message ?? "Invalid standard template data." });
      return;
    }

    res.status(201).json(await resolvedTemplates.create(parsed.data));
  });

  router.get("/schedules/standard-templates/creation-options", async (req, res) => {
    if (res.locals.user.role !== "coordinator") {
      res.status(403).json({ message: "Coordinator access required." });
      return;
    }

    const parsed = templateCreationOptionsQuerySchema.safeParse(req.query);

    if (!parsed.success) {
      res.status(400).json({ message: "Select a valid academic term, major and semester." });
      return;
    }

    res.json(await resolvedTemplates.creationOptions(parsed.data));
  });

  router.use(
    (
      error: unknown,
      _req: import("express").Request,
      res: import("express").Response,
      next: import("express").NextFunction,
    ) => {
      if (
        error instanceof ScheduleAccessError ||
        error instanceof ScheduleAssignmentError ||
        error instanceof StandardTemplateUpdateError ||
        error instanceof ScheduleExportError ||
        error instanceof StandardTemplateCreationError ||
        error instanceof DraftCourseRemovalError ||
        error instanceof DraftScheduleCreationError ||
        error instanceof DraftScheduleSaveError ||
        error instanceof DraftCourseAdditionError ||
        error instanceof BachelorProjectError ||
        error instanceof TimetableBuilderError
      ) {
        res.status(error.status).json({ message: error.message });
        return;
      }

      if (error instanceof SwapDestinationError) {
        res.status(error.status).json({ message: error.message });
        return;
      }

      next(error);
    },
  );

  return router;
}
