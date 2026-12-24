import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { StudentProfile } from "../accounts/model.js";
import { getOpenExtraHoursRequests } from "../finance/activity-service.js";
import { ExtraHoursRequest } from "../finance/model.js";
import { getPendingSlotChangeRequests } from "../requests/activity-service.js";
import { SlotChangeRequest } from "../requests/model.js";

describe.skipIf(!process.env.MONGODB_TEST_URI)(
  "Pending-work request sources",
  { timeout: 30000 },
  () => {
    const db = `chronos_pending_work_${randomUUID().replaceAll("-", "")}`;
    const studentUserId = "pending-work-student";
    const otherUserId = "pending-work-other";
    beforeAll(async () => {
      const uri = new URL(process.env.MONGODB_TEST_URI!);
      uri.pathname = `/${db}`;
      await mongoose.connect(uri.toString());
    });
    afterAll(async () => {
      try {
        if (mongoose.connection.readyState === 1) {
          if (mongoose.connection.name !== db || !/^chronos_pending_work_[a-f\d]{32}$/.test(db))
            throw new Error("Unsafe database");
          await mongoose.connection.dropDatabase();
        }
      } finally {
        await mongoose.disconnect();
      }
    });

    const profile = (userId: string, studentId: string) =>
      StudentProfile.create({
        userId,
        studentId,
        faculty: "MET",
        currentSemester: 5,
        academicStanding: "good-academic-standing",
      });
    const slotChange = (
      requester: mongoose.Types.ObjectId,
      academicTermId: string,
      status: "Pending" | "Approved" | "Rejected" | "Withdrawn",
    ) =>
      SlotChangeRequest.create({
        requester,
        academicTermId,
        scheduleId: "schedule",
        scheduleRevision: 1,
        courseCode: "CSEN 401",
        componentType: "tutorial",
        currentSlot: {
          id: "slot",
          courseCode: "CSEN 401",
          courseName: "Computer Programming Lab",
          component: "tutorial",
          groupNumber: "3",
          sessionNumber: 1,
          day: 1,
          startTime: "08:30",
          endTime: "10:00",
          room: "C7.201",
        },
        ...(status === "Approved"
          ? {
              replacementSlot: {
                id: "slot-2",
                courseCode: "CSEN 401",
                courseName: "Computer Programming Lab",
                component: "tutorial",
                groupNumber: "4",
                sessionNumber: 1,
                day: 2,
                startTime: "08:30",
                endTime: "10:00",
                room: "C7.202",
              },
            }
          : {}),
        status,
      });
    const extraHours = (
      userId: string,
      academicTermId: string,
      status: "pending" | "awaiting-payment-choice" | "deferred" | "paid" | "rejected",
    ) =>
      ExtraHoursRequest.create({
        studentUserId: userId,
        academicTermId,
        status,
        courses: [
          {
            courseCode: "MATH 203",
            courseName: "Mathematics III",
            creditHours: 3,
            pricePerHour: 800,
            subtotal: 2400,
          },
          {
            courseCode: "CSEN 102",
            courseName: "Introduction to Computer Science",
            creditHours: 2,
            pricePerHour: 1000,
            subtotal: 2000,
          },
        ],
        totalCost: 4400,
        ...(status === "pending" || status === "rejected" ? {} : { approvedAt: new Date() }),
      });

    it("returns only the student's current-term pending slot-change requests", async () => {
      const student = await profile(studentUserId, "61-1001");
      const other = await profile(otherUserId, "61-1002");
      await slotChange(student._id, "term", "Pending");
      await slotChange(student._id, "term", "Approved");
      await slotChange(student._id, "term", "Withdrawn");
      await slotChange(student._id, "old-term", "Pending");
      await slotChange(other._id, "term", "Pending");

      const requests = await getPendingSlotChangeRequests(studentUserId, "term");
      expect(requests).toEqual([
        {
          type: "Slot change",
          status: "Pending",
          detail: "CSEN 401 tutorial group 3",
          updatedAt: expect.any(String),
        },
      ]);
      expect(await getPendingSlotChangeRequests(studentUserId, null)).toEqual([]);
      expect(await getPendingSlotChangeRequests("missing-profile", "term")).toEqual([]);
    });

    it("returns only current-term extra-hours requests awaiting approval or a payment choice", async () => {
      await extraHours(studentUserId, "term", "pending");
      await extraHours(studentUserId, "term", "awaiting-payment-choice");
      for (const status of ["deferred", "paid", "rejected"] as const)
        await extraHours(studentUserId, "term", status);
      await extraHours(studentUserId, "old-term", "pending");
      await extraHours(otherUserId, "term", "pending");

      const requests = await getOpenExtraHoursRequests(studentUserId, "term");
      expect(requests.map(({ type, status, detail }) => ({ type, status, detail }))).toEqual(
        expect.arrayContaining([
          {
            type: "Extra hours approval",
            status: "pending",
            detail: "MATH 203, CSEN 102 · 5 credit hours",
          },
          {
            type: "Extra hours payment choice",
            status: "awaiting-payment-choice",
            detail: "MATH 203, CSEN 102 · 5 credit hours",
          },
        ]),
      );
      expect(requests).toHaveLength(2);
      expect(await getOpenExtraHoursRequests(studentUserId, null)).toEqual([]);
    });
  },
);
