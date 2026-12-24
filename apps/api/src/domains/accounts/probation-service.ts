import { hasEmailDomain } from "../../infrastructure/config.js";
import { AcademicStandingHistory } from "./probation-model.js";
import { AcademicTerm } from "../terms/model.js";
import { probationWarningTermIds } from "./probation-policy.js";
import { AccountIdentity } from "./model.js";
import { ProbationWarningOutbox } from "./probation-notification-model.js";

export async function getStudentProbationHistory(studentUserId: string) {
  const history = await AcademicStandingHistory.find({
    studentUserId,
  }).lean();

  const termIds = history.map((record) => record.academicTermId);

  const terms = await AcademicTerm.find({
    _id: { $in: termIds },
  }).lean();

  const termById = new Map(terms.map((term) => [term._id.toString(), term]));

  return history
    .filter((record) => termById.has(record.academicTermId))
    .map((record) => ({
      academicTermId: record.academicTermId,
      standing: record.academicStanding,
      startsAt: termById.get(record.academicTermId)!.startsAt,
    }))
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
}

// Derives every warning term from the student's full recorded history, so the result does
// not depend on the order in which semesters were recorded. Pending warnings for terms that
// are no longer the second consecutive probation term are removed before the rest are queued.
// Each term has one outbox row (unique index), so repeated recordings never duplicate a warning.
async function queueProbationWarnings(studentUserId: string): Promise<boolean> {
  const history = await AcademicStandingHistory.find({
    studentUserId,
  }).lean();

  const terms = await AcademicTerm.find().lean();

  const warningTermIds = probationWarningTermIds(
    history.map((record) => ({
      academicTermId: record.academicTermId,
      standing: record.academicStanding,
    })),
    terms.map((term) => ({
      id: term._id.toString(),
      startsAt: term.startsAt,
      season: term.season,
    })),
  );

  const student = await AccountIdentity.findById(studentUserId).select("email name role").lean();

  if (
    !student ||
    student.role !== "advising-student" ||
    !student.email ||
    !hasEmailDomain(student.email, "student")
  ) {
    return false;
  }

  await ProbationWarningOutbox.deleteMany({
    studentUserId,
    status: "pending",
    academicTermId: { $nin: warningTermIds },
  });

  let queued = false;

  for (const academicTermId of warningTermIds) {
    try {
      const result = await ProbationWarningOutbox.updateOne(
        {
          studentUserId,
          academicTermId,
        },
        {
          $setOnInsert: {
            studentUserId,
            academicTermId,
            recipientEmail: student.email,
            fullName: student.name ?? "",
            status: "pending",
          },
        },
        { upsert: true },
      );

      if (result.upsertedCount === 1) queued = true;
    } catch (error) {
      // A concurrent recording inserted the same warning first; the unique index keeps one row.
      if ((error as { code?: number }).code !== 11000) throw error;
    }
  }

  return queued;
}

export async function recordSemesterAcademicStanding(
  studentUserId: string,
  academicTermId: string,
  academicStanding: "good-academic-standing" | "probation",
): Promise<boolean> {
  const term = await AcademicTerm.findById(academicTermId).lean();

  if (!term) {
    throw new Error("Academic term not found.");
  }

  if (term.season === "summer") {
    throw new Error("Academic standing cannot be recorded for summer terms.");
  }

  if (term.endsAt.getTime() > Date.now()) {
    throw new Error("Academic standing cannot be recorded before the term ends.");
  }

  const student = await AccountIdentity.findById(studentUserId).select("role").lean();

  if (!student || (student.role !== "advising-student" && student.role !== "normal-student")) {
    throw new Error("Student not found.");
  }

  const existingRecord = await AcademicStandingHistory.findOne({
    studentUserId,
    academicTermId,
  }).lean();

  if (existingRecord && existingRecord.academicStanding !== academicStanding) {
    throw new Error("Academic standing has already been recorded differently for this semester.");
  }

  await AcademicStandingHistory.updateOne(
    {
      studentUserId,
      academicTermId,
    },
    {
      $setOnInsert: {
        studentUserId,
        academicTermId,
        academicStanding,
      },
    },
    { upsert: true },
  );

  return queueProbationWarnings(studentUserId);
}
