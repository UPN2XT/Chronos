import {
  deleteDemoSlotChangeRequests,
  provisionCampusSlotChangeHistory,
  provisionDemoSlotChangeRequests,
  provisionPresentationSwapHistory,
} from "../domains/requests/demo-requests.js";
import {
  deleteRetiredMarketplaceState,
  provisionDemoMarketplace,
} from "../domains/requests/demo-marketplace.js";
import type { Auth } from "./auth.js";
import { provisionDemoStudentNotice } from "../domains/notifications/demo-student-notifications.js";
import { getTaggedDemoIdentityIds, provisionDemoUsers } from "./demo-users.js";
import { demoSeedTag } from "./demo-fixtures.js";
import { provisionDemoProfiles } from "../domains/accounts/demo-profiles.js";
import { provisionDemoProbation } from "../domains/accounts/demo-probation.js";
import { getReferencedAcademicTermIds } from "../domains/accounts/service.js";
import {
  deleteDemoDeadlineReminderNotifications,
  provisionDemoNotifications,
} from "../domains/notifications/demo-notifications.js";
import {
  deleteDemoAdvisorNoticeNotifications,
  initDemoAdvisorNoticeNotifications,
} from "../domains/notifications/demo-advisor-notifications.js";
import { provisionDemoReminderTerm, provisionDemoTerm } from "../domains/terms/demo-terms.js";
import { AcademicTerm } from "../domains/terms/model.js";
import { deleteRetiredOfferingTermMutations } from "../domains/offerings/mutation.js";
import { provisionDemoCourses } from "../domains/courses/demo-courses.js";
import {
  provisionDemoOfferings,
  getRetainedOfferingCourseCodes,
  getRetainedOfferingTermIds,
} from "../domains/offerings/demo-offerings.js";
import {
  provisionDemoSchedules,
  getProtectedDemoReferences,
} from "../domains/schedules/demo-schedules.js";
import {
  provisionDemoTranscripts,
  deleteDemoTranscriptRecords,
  deleteDemoTranscriptTerms,
  getRetainedTranscriptReferences,
} from "../domains/transcripts/demo-transcripts.js";
import { provisionDemoWallets } from "../domains/finance/demo-wallet.js";
import {
  getRetainedAdvisingCourseCodes,
  provisionDemoAdvisingRecords,
} from "../domains/advising/demo-records.js";
import { provisionDemoCoordinatorNotice } from "../domains/notifications/demo-coordinator-notifications.js";
import { provisionCampusExitExamCases } from "../domains/graduation/demo-coordinator-notifications.js";
import { provisionDemoLectureHalls } from "../domains/rooms/demo-lecture-halls.js";
import {
  deletePresentationRoomActivity,
  deleteUnusedPresentationRooms,
  provisionPresentationRooms,
} from "../domains/rooms/presentation-rooms.js";
import { AiConversation } from "../domains/ai/model.js";
import { CalendarConnection } from "../domains/calendar/model.js";
import { InsightAnalysisCache, TermStudentRecommendation } from "../domains/insights/model.js";
import { Notification } from "../domains/notifications/model.js";
import { getTermOfferings } from "../domains/offerings/service.js";
import {
  previewDemoLocationChanges,
  applyDemoLocationChanges,
} from "../domains/rooms/demo-location-migration.js";
import {
  deleteTimetableBuilderDemoAccounts,
  deleteTimetableBuilderDemoTerm,
  provisionTimetableBuilderDemo,
} from "./demo-timetable-builder.js";
import {
  deleteDemoInsights,
  deleteDemoInsightsTerm,
  getRetainedInsightsTermIds,
  provisionDemoInsights,
} from "../domains/insights/demo-insights.js";

export async function provisionDemoSystem(
  auth: Auth,
  mode: "create" | "delete",
  password?: string,
  { includeTimetableBuilder = false, includeInsights = false, includeCampusCases = false } = {},
) {
  if (process.env.NODE_ENV === "production")
    throw new Error("Demo initialization cannot run in production.");
  const fixtureUserIds = mode === "delete" ? await getTaggedDemoIdentityIds(auth) : [];

  // Create identities first so profiles can reference the demo advisor.
  // Cleanup needs those same identities to locate only our tagged fixtures.
  if (mode === "create") await provisionDemoUsers(auth, mode, password);
  else await deleteDemoTranscriptRecords();
  if (mode === "delete") await deleteDemoAdvisorNoticeNotifications(auth);
  // Reminder notifications reference the demo reminder schedule, so they go first.
  if (mode === "delete") await deleteDemoDeadlineReminderNotifications();
  // Samples belong to a demo profile, so they are removed before profiles are deleted.
  if (mode === "delete") await deleteDemoSlotChangeRequests(auth);
  if (mode === "delete" && includeCampusCases) await provisionCampusExitExamCases(auth, mode);
  // Marketplace matches reference demo swap preferences and schedules.
  if (mode === "delete") await provisionDemoMarketplace(auth, mode);
  if (mode === "delete") await provisionPresentationSwapHistory(auth, mode);
  if (mode === "delete") await deletePresentationRoomActivity(fixtureUserIds);
  // History references demo terms, so it is removed before term cleanup below.
  if (mode === "delete") await provisionDemoProbation(auth, mode);
  // Cleanup reads demo profiles, so it runs before profiles are removed.
  if (mode === "delete") await provisionDemoStudentNotice(auth, mode);
  if (mode === "delete" && includeTimetableBuilder) await deleteTimetableBuilderDemoAccounts(auth);
  if (mode === "delete" && includeInsights) await deleteDemoInsights(auth);
  await provisionDemoAdvisingRecords(auth, mode);
  await provisionDemoProfiles(auth, mode);
  await provisionDemoNotifications(auth, mode);
  await provisionDemoWallets(auth, mode);
  if (mode === "create") {
    const term = await provisionDemoTerm(mode);
    // The reminder student's current term must be set before the timetable loop.
    await provisionDemoReminderTerm(mode);
    await provisionDemoCourses(mode);
    const initialOfferingIds: string[] = [];
    const seededOfferings = await provisionDemoOfferings(mode, term?._id.toString(), [], (id) =>
      initialOfferingIds.push(id),
    );
    await provisionDemoTranscripts(auth);
    // Finish physical locations before schedules, immutable requests and matches
    // snapshot them. Historical transcript teaching has now also been seeded.
    await provisionDemoLectureHalls();
    const locations = await previewDemoLocationChanges();
    await applyDemoLocationChanges(locations.fingerprint, [], initialOfferingIds);
    const offerings = term
      ? await getTermOfferings(
          term._id.toString(),
          seededOfferings.map((offering) => offering.courseCode),
        )
      : [];
    // Needs the historical terms that the transcript demo creates.
    await provisionDemoProbation(auth, mode);
    await provisionDemoSchedules(auth, mode, term?._id.toString(), offerings);
    await provisionDemoSlotChangeRequests(auth);
    await initDemoAdvisorNoticeNotifications(auth);
    await provisionDemoStudentNotice(auth, mode);
    await provisionDemoCoordinatorNotice(auth, mode);
    if (includeCampusCases) {
      await provisionCampusExitExamCases(auth, mode);
      await provisionCampusSlotChangeHistory(auth);
    }
    await provisionPresentationRooms(auth);
    // After schedules and open preferences exist, propose marketplace matches.
    await provisionDemoMarketplace(auth, mode);
    await provisionPresentationSwapHistory(auth, mode);
    if (includeTimetableBuilder) await provisionTimetableBuilderDemo(auth, password);
    if (includeInsights) await provisionDemoInsights(auth, "create", password);
  } else {
    const initialFixtureTerms = await AcademicTerm.find({ seedTag: demoSeedTag }).distinct("_id");
    await provisionDemoSchedules(auth, mode);
    const protectedReferences = await getProtectedDemoReferences();
    const transcriptReferences = await getRetainedTranscriptReferences();
    const retainedInsightsTermIds = includeInsights ? await getRetainedInsightsTermIds() : [];
    const termIds = [
      ...protectedReferences.termIds,
      ...transcriptReferences.termIds,
      ...retainedInsightsTermIds,
      ...(await getReferencedAcademicTermIds()),
      ...(await getRetainedOfferingTermIds()),
    ];
    const offeringCodes = await getRetainedOfferingCourseCodes(termIds);
    await provisionDemoOfferings(mode, undefined, termIds);
    await deleteDemoTranscriptTerms(termIds);
    await provisionDemoTerm(mode, termIds);
    await provisionDemoReminderTerm(mode, termIds);
    if (includeTimetableBuilder) await deleteTimetableBuilderDemoTerm(termIds);
    if (includeInsights) await deleteDemoInsightsTerm(termIds);
    const retainedTerms = new Set(
      (await AcademicTerm.find({ _id: { $in: initialFixtureTerms } }).distinct("_id")).map(String),
    );
    const retiredTermIds = initialFixtureTerms.map(String).filter((id) => !retainedTerms.has(id));
    await deleteUnusedPresentationRooms();
    await Promise.all([
      deleteRetiredOfferingTermMutations(retiredTermIds),
      deleteRetiredMarketplaceState(retiredTermIds, fixtureUserIds),
    ]);
    await provisionDemoCourses(mode, [
      ...protectedReferences.courseCodes,
      ...transcriptReferences.courseCodes,
      ...offeringCodes,
      ...(await getRetainedAdvisingCourseCodes()),
    ]);
  }
  if (mode === "delete") {
    await provisionDemoCoordinatorNotice(auth, mode);
    const owners = { $in: fixtureUserIds };
    await Promise.all([
      Notification.deleteMany({ recipientUserId: owners }),
      AiConversation.deleteMany({ userId: owners }),
      CalendarConnection.deleteMany({ _id: owners }),
      InsightAnalysisCache.deleteMany({
        $or: [{ ownerUserId: owners }, { studentUserId: owners }],
      }),
      TermStudentRecommendation.deleteMany({ studentUserId: owners }),
    ]);
    await provisionDemoUsers(auth, mode);
  }
}
