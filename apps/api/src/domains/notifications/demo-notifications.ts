import type { Auth } from "../../infrastructure/auth.js";
import { demoSeedTag } from "../../infrastructure/demo-fixtures.js";
import { getTaggedDemoUsers } from "../../infrastructure/demo-users.js";
import { StudentSchedule } from "../schedules/model.js";
import { demoReminderTermId } from "../terms/demo-terms.js";
import { Notification } from "./model.js";
import { notifications } from "./service.js";

export const demoPaginationEventIds = Array.from(
  { length: 24 },
  (_, index) => `chronos-demo-pagination-v1-${String(index + 1).padStart(2, "0")}`,
);

const advisingInbox = [
  {
    title: "Check your registered courses",
    body: "Review your academic history and speak with your advisor about planned course repeats.",
    actionUrl: "/academic-history",
  },
  {
    title: "Review your timetable preferences",
    body: "Keep your preferred days and times up to date before the advising deadline.",
    actionUrl: "/scheduling-preferences",
  },
  {
    title: "Transcript available",
    body: "Select an attended academic year to review your transcript and download a copy.",
    actionUrl: "/transcript",
  },
  {
    title: "Check your student profile",
    body: "Review the student ID, major and advisor listed in your profile.",
    actionUrl: "/profile",
  },
] as const;

// Reminders for the demo reminder schedule are produced live by the worker, so cleanup
// removes them by their schedule source. Call it before the tagged schedules are deleted.
export async function deleteDemoDeadlineReminderNotifications() {
  const schedules = await StudentSchedule.find(
    { academicTermId: demoReminderTermId, seedTag: demoSeedTag },
    { _id: 1 },
  ).lean();
  await Notification.deleteMany({
    type: "advising.deadline-reminder",
    "source.entityId": { $in: schedules.map((schedule) => schedule._id.toString()) },
  });
}

export async function provisionDemoNotifications(auth: Auth, mode: "create" | "delete") {
  for (const { fixture, user } of await getTaggedDemoUsers(auth)) {
    if (mode === "delete") {
      await Notification.deleteMany({
        recipientUserId: user.id,
        eventId: { $in: ["chronos-demo-welcome-v1", ...demoPaginationEventIds] },
      });
      continue;
    }
    await notifications.publish({
      eventId: "chronos-demo-welcome-v1",
      recipientUserId: user.id,
      type: "account.demo-welcome",
      title: "Welcome to your Chronos workspace",
      body: "Your university profile and notifications are now together. Open your profile to review your account details.",
      occurredAt: new Date().toISOString(),
      actionUrl: "/profile",
      source: { area: "accounts", entityId: user.id },
    });
    if (fixture.key === "advising-student-2") {
      const createdAt = new Date();
      for (const [index, eventId] of demoPaginationEventIds.entries()) {
        const message = advisingInbox[index % advisingInbox.length]!;
        await Notification.updateOne(
          { recipientUserId: user.id, eventId, title: `Demo inbox example ${index + 1}` },
          { $set: message },
          { timestamps: false },
        );
        // Seed mixed read state only on insertion; reruns preserve user interactions.
        await Notification.updateOne(
          { recipientUserId: user.id, eventId },
          {
            $setOnInsert: {
              recipientUserId: user.id,
              eventId,
              type: "account.demo-pagination",
              ...message,
              occurredAt: new Date("2026-10-01T09:00:00.000Z"),
              source: { area: "accounts", entityId: user.id },
              readAt: index < 12 ? new Date("2026-10-02T09:00:00.000Z") : null,
              createdAt: new Date(createdAt.getTime() + index),
              updatedAt: createdAt,
            },
          },
          { upsert: true, runValidators: true, timestamps: false },
        );
      }
    }
  }
}
