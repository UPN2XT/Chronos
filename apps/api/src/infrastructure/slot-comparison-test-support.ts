import type { Auth } from "./auth.js";
import { demoUsers, demoEmail, demoSeedTag, comparisonDemoStudent } from "./demo-fixtures.js";
import { getTaggedDemoUsers, provisionDemoUsers } from "./demo-users.js";
import { provisionDemoProfiles } from "../domains/accounts/demo-profiles.js";
import { getStudentProfile, getAccountIdentity } from "../domains/accounts/service.js";
import { getCoursesByCodes } from "../domains/courses/service.js";
import { getTermOfferings } from "../domains/offerings/service.js";
import { demoCourseCodes } from "../domains/offerings/demo-offerings.js";
import { demoTermId } from "../domains/terms/demo-terms.js";
import { getAcademicTerm, isBeforeTermDeadline } from "../domains/terms/service.js";
import { provisionDemoSchedules } from "../domains/schedules/demo-schedules.js";
import { calendarService } from "../domains/schedules/calendar-service.js";
import { inspectAssignments } from "../domains/schedules/validation.js";

export { comparisonDemoStudent as slotComparisonDemoStudent } from "./demo-fixtures.js";

/** Isolated regression fixture; the normal initializer uses standard provisioning. */
export async function prepareSlotComparisonTestFixture(
  auth: Auth,
  apply = false,
  password?: string,
) {
  if (process.env.NODE_ENV !== "test")
    throw new Error("Fixture setup is restricted to automated tests.");
  const staffFixtures = demoUsers.filter((f) => f.key === "advisor" || f.key === "coordinator");
  const staff = await getTaggedDemoUsers(auth, staffFixtures);
  const staffIdentities = await Promise.all(staff.map((s) => getAccountIdentity(s.user.id)));
  if (
    staff.length !== 2 ||
    staffIdentities.some(
      (identity, index) => !identity?.active || identity.role !== staff[index]!.fixture.role,
    )
  )
    throw new Error(
      "Active tagged demo Advisor and Coordinator are required. Inspect the existing demo:init setup first.",
    );
  const coordinator = staff.find((s) => s.fixture.role === "coordinator")!.user;
  const advisor = staff.find((s) => s.fixture.role === "advisor")!.user;
  const term = await getAcademicTerm(demoTermId);
  if (!term || term.seedTag !== demoSeedTag || !isBeforeTermDeadline(term, "advising", new Date()))
    throw new Error(
      "The tagged Winter 2026 term needs an open advising deadline. No term/deadline was changed.",
    );
  const offerings = await getTermOfferings(demoTermId, demoCourseCodes);
  const codes = ["MATH 501", "DMET 501", "CSEN 501", "CSEN 503", "CSEN 605", "DMET 502"];
  const courses = await getCoursesByCodes(codes);
  const selected = codes.map((code) => offerings.find((o) => o.courseCode === code));
  if (selected.some((o) => !o || o.seedTag !== demoSeedTag))
    throw new Error(
      "All six tagged demo offerings are required. No offerings were created or edited.",
    );
  const assignments = selected.map((o) => ({
    courseCode: o!.courseCode,
    offeringRevision: o!.revision,
    slotIds: o!.slots.filter((s) => s.groupNumber === "1").map((s) => s.id),
  }));
  const inspected = inspectAssignments(demoTermId, codes, assignments, courses, offerings);
  if (inspected.issues.length)
    throw new Error(`Demo Group 1 is invalid: ${inspected.issues.join(" ")}`);
  const context = await auth.$context;
  const email = demoEmail(comparisonDemoStudent);
  const existing = await context.internalAdapter.findUserByEmail(email);
  const existingIdentity = existing ? await getAccountIdentity(existing.user.id) : null;
  if (
    existing &&
    ((existing.user as { seedTag?: string }).seedTag !== demoSeedTag ||
      existingIdentity?.role !== "advising-student" ||
      !existingIdentity?.active)
  )
    throw new Error(
      "The dedicated demo email is already used by an untagged/ineligible account; refusing to modify it.",
    );
  let hasSchedule = false;
  if (existing) {
    const profile = await getStudentProfile(existing.user.id);
    if (
      profile &&
      (profile.seedTag !== demoSeedTag ||
        (profile.currentAcademicTermId && profile.currentAcademicTermId !== demoTermId) ||
        profile.assignedAdvisorId !== advisor.id)
    )
      throw new Error(
        "The existing dedicated student's profile has changed. Inspect it manually; preparation will not reset it.",
      );
    const weekly = await calendarService.getWeeklySchedule(
      {
        id: existing.user.id,
        role: "coordinator",
        name: coordinator.name,
        email: coordinator.email,
      },
      existing.user.id,
    );
    hasSchedule = Boolean(weekly.schedule);
    if (
      weekly.schedule &&
      (weekly.schedule.stage !== "review-ready" ||
        weekly.schedule.workflow.status !== "ready-for-student-review" ||
        weekly.schedule.blockingIssues.length)
    )
      throw new Error(
        "The dedicated schedule has changed or become stale. It was preserved; no automatic repair was attempted.",
      );
  }
  if (
    !hasSchedule &&
    selected.some((o) =>
      o!.slots.some((s) => s.groupNumber === "1" && s.assignedStudentCount >= s.maximumCapacity),
    )
  )
    throw new Error("A required Group 1 meeting is full. No account or schedule was created.");
  const report = {
    mode: apply ? "apply" : "preview",
    student: { email, fullName: comparisonDemoStudent.name, studentId: "64-10012" },
    advisor: advisor.email,
    coordinator: coordinator.email,
    term: term.name,
    advisingDeadline: term.advisingDeadline.toISOString(),
    courses: codes,
    sessions: inspected.sessions.length,
    effects:
      "Create only the dedicated tagged student/profile and validated schedule when absent. Existing schedules/workflow history and offering definitions are preserved. Existing provisioning derives counters from persisted assignments inside its transaction. No slot-change request is submitted.",
  };
  if (!apply) return report;
  if (!password || password.length < 8 || password.length > 128)
    throw new Error(
      "Set SEED_USER_PASSWORD to 8–128 characters. Existing passwords are never reset.",
    );
  await provisionDemoUsers(auth, "create", password, [comparisonDemoStudent]);
  const fixtures = [...staffFixtures, comparisonDemoStudent];
  await provisionDemoProfiles(auth, "create", fixtures);
  await provisionDemoSchedules(auth, "create", demoTermId, offerings, fixtures);
  const [entry] = await getTaggedDemoUsers(auth, [comparisonDemoStudent]);
  if (!entry) throw new Error("Dedicated demo identity could not be resolved.");
  const weekly = await calendarService.getWeeklySchedule(
    { id: entry.user.id, role: "advising-student", name: entry.user.name, email },
    entry.user.id,
  );
  if (
    weekly.availability !== "available" ||
    weekly.schedule?.stage !== "review-ready" ||
    weekly.schedule.workflow.status !== "ready-for-student-review" ||
    weekly.schedule.blockingIssues.length
  )
    throw new Error(
      "The dedicated fixture is not review-ready. Existing records were preserved; inspect the timetable.",
    );
  return {
    ...report,
    verified: {
      availability: weekly.availability,
      stage: weekly.schedule.stage,
      workflow: weekly.schedule.workflow.status,
      revision: weekly.schedule.revision,
      sessions: weekly.schedule.sessions.length,
      blockingIssues: weekly.schedule.blockingIssues,
    },
  };
}
