import { randomUUID } from "node:crypto";
import type { AdvisingReason } from "./contract.js";
import { AccountIdentity, StudentProfile } from "./model.js";

let nextStudentNumber = 10000;

/** Test fixture only: an advisor account. Defaults to an active Advisor. */
export async function createAdvisorFixture(
  name: string,
  options: { active?: boolean; role?: "advisor" | "coordinator" } = {},
) {
  const advisor = await AccountIdentity.create({
    name,
    email: `advisor.${randomUUID().slice(0, 8)}@chronos.example`,
    role: options.role ?? "advisor",
    active: options.active ?? true,
  });
  return advisor._id.toString();
}

/** Test fixture only: an active student account with its academic profile. */
export async function createStudentFixture(input: {
  name: string;
  role?: "advising-student" | "normal-student";
  major?: string | null;
  assignedAdvisorId?: string | null;
  advisingReasons?: AdvisingReason[];
  currentAcademicTermId?: string | null;
  academicStanding?: "good-academic-standing" | "probation";
  currentSemester?: number;
}) {
  const role = input.role ?? "advising-student";
  const user = await AccountIdentity.create({
    name: input.name,
    email: `student.${randomUUID().slice(0, 8)}@student.chronos.example`,
    role,
    active: true,
  });
  const userId = user._id.toString();
  await StudentProfile.create({
    userId,
    studentId: `64-${nextStudentNumber++}`,
    faculty: "MET",
    major: input.major ?? null,
    currentSemester: input.currentSemester ?? 5,
    academicStanding: input.academicStanding ?? "good-academic-standing",
    assignedAdvisorId: input.assignedAdvisorId ?? null,
    advisingReasons: input.advisingReasons ?? [],
    currentAcademicTermId: input.currentAcademicTermId ?? null,
  });
  return userId;
}
