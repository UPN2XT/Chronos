import type { z } from "zod";
import type { ClientSession } from "mongoose";
import { getAcademicTerm, termService } from "../terms/service.js";
import { getCoursesByCodes } from "../courses/service.js";
import {
  getTermOfferings,
  getPublishedScheduleOfferings,
  withOfferingMutation,
} from "../offerings/service.js";
import { StandardScheduleTemplate } from "./model.js";
import { templateView, type StandardScheduleTemplateView } from "./standard-template-service.js";
import { inspectAssignments, type CalendarCourse, type CalendarOffering } from "./validation.js";
import type {
  createStandardScheduleTemplateSchema,
  templateCreationOptionsSchema,
  templateCreationOptionsQuerySchema,
} from "./contract.js";

export type StandardTemplateCreation = z.infer<typeof createStandardScheduleTemplateSchema>;
export class StandardTemplateCreationError extends Error {
  constructor(
    message: string,
    public readonly status: 400 | 409,
  ) {
    super(message);
  }
}
const duplicateMessage =
  "A standard template already exists for this academic term, major, semester and study group.";
type TemplateKey = Pick<
  StandardTemplateCreation,
  "academicTermId" | "major" | "semester" | "groupNumber"
>;
type Dependencies = {
  transaction: (
    termId: string,
    operation: (session: ClientSession) => Promise<StandardScheduleTemplateView>,
  ) => Promise<StandardScheduleTemplateView>;
  term: (termId: string, session: ClientSession) => Promise<unknown | null>;
  exists: (key: TemplateKey, session: ClientSession) => Promise<boolean>;
  courses: (codes: string[], session: ClientSession) => Promise<CalendarCourse[]>;
  offerings: (
    termId: string,
    codes: string[],
    session: ClientSession,
  ) => Promise<
    (CalendarOffering & { eligibleGroups: { major?: string | null; semester?: number | null }[] })[]
  >;
  insert: (
    input: StandardTemplateCreation,
    session: ClientSession,
  ) => Promise<StandardScheduleTemplateView>;
};

export function createStandardTemplateCreator(
  deps: Dependencies = {
    transaction: withOfferingMutation,
    term: getAcademicTerm,
    exists: async (key, session) =>
      Boolean(await StandardScheduleTemplate.exists(key).session(session)),
    courses: getCoursesByCodes,
    offerings: getTermOfferings,
    insert: async (input, session) => {
      // Consumes published templates; a valid new template is immediately usable.
      // This does not assign students or reserve course seats.
      const [created] = await StandardScheduleTemplate.create([{ ...input, published: true }], {
        session,
      });
      if (!created) throw new Error("Could not create the standard schedule template.");
      return templateView(created.toObject());
    },
  },
) {
  return async (input: StandardTemplateCreation): Promise<StandardScheduleTemplateView> => {
    const { academicTermId, major, semester, groupNumber } = input;
    const key = { academicTermId, major, semester, groupNumber };
    try {
      return await deps.transaction(academicTermId, async (session) => {
        if (!(await deps.term(academicTermId, session)))
          throw new StandardTemplateCreationError(
            "The selected academic term does not exist.",
            400,
          );
        if (await deps.exists(key, session))
          throw new StandardTemplateCreationError(duplicateMessage, 409);
        const codes = input.assignments.map((assignment) => assignment.courseCode);
        const courses = await deps.courses(codes, session);
        const offerings = await deps.offerings(academicTermId, codes, session);
        const issues = inspectAssignments(
          academicTermId,
          [],
          input.assignments,
          courses,
          offerings,
        ).issues;
        for (const offering of offerings) {
          if (
            !offering.eligibleGroups.some(
              (group) => group.major === major && group.semester === semester,
            )
          )
            issues.push(
              `${offering.courseCode}: offering is not eligible for this major and semester.`,
            );
        }
        if (issues.length) throw new StandardTemplateCreationError(issues.join(" "), 400);
        return deps.insert(input, session);
      });
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error && error.code === 11000)
        throw new StandardTemplateCreationError(duplicateMessage, 409);
      throw error;
    }
  };
}
export const createStandardScheduleTemplate = createStandardTemplateCreator();

export async function getTemplateCreationOptions(
  query: z.infer<typeof templateCreationOptionsQuerySchema>,
): Promise<z.infer<typeof templateCreationOptionsSchema>> {
  const terms = await termService.listTerms();
  const { academicTermId, major, semester } = query;
  if (!academicTermId || !major || semester === undefined) return { terms, offerings: [] };
  if (!terms.some((term) => term.id === academicTermId))
    throw new StandardTemplateCreationError("The selected academic term does not exist.", 400);
  return { terms, offerings: await getPublishedScheduleOfferings(academicTermId, major, semester) };
}
