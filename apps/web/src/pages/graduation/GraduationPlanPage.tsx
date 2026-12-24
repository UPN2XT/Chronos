import { useState, useEffect, useMemo } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { useAccount } from "../accounts/session";
import {
  glassPanel,
  pageTitle,
  dangerButton,
  glassButton,
  pressable,
  primaryButton,
  fieldInput,
  iconLean,
  iconLeanBack,
  pulseDot,
  spinner,
} from "../../shared/ui/styles";
import { Icon } from "../../shared/ui/Icon";
import { humanize } from "../../shared/ui/labels";
import { notify } from "../../shared/ui/messages";
import { Dialog, DialogClose } from "../../shared/ui/Dialog";
import {
  useGraduationPlanContext,
  useCreateGraduationPlan,
  useUpdateGraduationPlan,
  useSubmitGraduationPlan,
  useDeleteGraduationPlan,
  useRequestExitExam,
  useDecideExitExam,
  useDecideGraduationPlan,
} from "./queries";
import { computePlanExitExamEligibility } from "./exit-exam-eligibility";

type TermDraft = {
  tempId: string;
  season: "winter" | "spring" | "summer";
  academicYear: string;
  courseCodes: string[];
};

export function GraduationPlanPage() {
  const account = useAccount();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const studentId = params.get("student")?.trim() || null;

  const role = account.data?.role;
  const isAdvisor = role === "advisor";
  const isCoordinator = role === "coordinator";
  const isStaff = isAdvisor || isCoordinator;

  const contextQuery = useGraduationPlanContext(studentId);
  const createMutation = useCreateGraduationPlan();
  const updateMutation = useUpdateGraduationPlan();
  const submitMutation = useSubmitGraduationPlan();
  const deleteMutation = useDeleteGraduationPlan();
  const requestExitExamMutation = useRequestExitExam();
  const decideExitExamMutation = useDecideExitExam();
  const decidePlanMutation = useDecideGraduationPlan();

  const [terms, setTerms] = useState<TermDraft[]>([]);
  const [approvedCreditLimit, setApprovedCreditLimit] = useState<number | "">("");
  const [selectedExitExamCourse, setSelectedExitExamCourse] = useState<string | null>(null);
  // Exit-exam request dialog state.
  const [exitExamDialogOpen, setExitExamDialogOpen] = useState(false);
  const [exitExamReason, setExitExamReason] = useState("");
  // Coordinator decision dialog state for a pending request.
  const [exitExamDecisionOpen, setExitExamDecisionOpen] = useState(false);
  const [exitExamDecision, setExitExamDecision] = useState<"approved" | "rejected">("approved");
  const [exitExamResponseNote, setExitExamResponseNote] = useState("");
  // Coordinator decision dialog state for a submitted plan.
  const [planDecisionOpen, setPlanDecisionOpen] = useState(false);
  const [planDecision, setPlanDecision] = useState<"accepted" | "rejected">("accepted");
  const [planResponseNote, setPlanResponseNote] = useState("");

  const context = contextQuery.data;
  const existingPlan = context?.existingPlan ?? null;
  // A rejected plan is back with its creating Advisor as a
  // private draft that can be corrected and resubmitted, so it edits like a
  // draft.
  const isDraft = existingPlan
    ? existingPlan.status === "draft" || existingPlan.status === "rejected"
    : true;
  const isSubmitted = existingPlan?.status === "submitted";
  const isCreator = existingPlan ? existingPlan.advisorUserId === account.data?.id : true;
  const canEdit = isAdvisor && (!existingPlan || (isDraft && isCreator));
  // A complete draft owned by this advisor can be submitted.
  const primaryIsSubmit = Boolean(existingPlan) && isDraft && isCreator;

  // Initialize terms once context loads
  useEffect(() => {
    if (!context) return;

    if (context.existingPlan && context.existingPlan.terms.length > 0) {
      setTerms(
        context.existingPlan.terms.map((t, idx) => ({
          tempId: `term-${idx}-${Date.now()}`,
          season: t.season,
          academicYear: t.academicYear,
          courseCodes: t.courses.map((c) => c.code),
        })),
      );
      if (context.existingPlan.exitExamCourseCode) {
        setSelectedExitExamCourse(context.existingPlan.exitExamCourseCode);
      }
    } else {
      // Default to the next Winter, Spring and Summer terms
      const available = context.availableTerms;
      if (available.length > 0) {
        const initial = available.slice(0, 3).map((t, idx) => ({
          tempId: `term-${idx}-${Date.now()}`,
          season: t.season,
          academicYear: t.academicYear,
          courseCodes: [] as string[],
        }));
        setTerms(initial);
      } else {
        const currentYear = "2026/2027";
        setTerms([
          { tempId: "term-1", season: "winter", academicYear: currentYear, courseCodes: [] },
          { tempId: "term-2", season: "spring", academicYear: currentYear, courseCodes: [] },
          { tempId: "term-3", season: "summer", academicYear: currentYear, courseCodes: [] },
        ]);
      }
    }

    if (context.approvedExitExam) {
      setSelectedExitExamCourse(context.approvedExitExam.courseCode);
    }
  }, [context]);

  const remainingMap = useMemo(() => {
    if (!context) return new Map();
    return new Map(context.remainingCourses.map((c) => [c.code.toUpperCase(), c]));
  }, [context]);

  const completedCodes = useMemo(() => {
    if (!context) return new Set<string>();
    return new Set(context.completedCourses.map((c) => c.code.toUpperCase()));
  }, [context]);

  const currentCodes = useMemo(() => {
    if (!context) return new Set<string>();
    return new Set(context.currentCourses.map((c) => c.code.toUpperCase()));
  }, [context]);

  // Assigned course codes across all terms
  const assignedCodes = useMemo(() => {
    const set = new Set<string>();
    for (const term of terms) {
      for (const code of term.courseCodes) {
        set.add(code.toUpperCase());
      }
    }
    return set;
  }, [terms]);

  // Effective credit-hour limit per term
  const effectiveLimit = useMemo(() => {
    if (typeof approvedCreditLimit === "number" && approvedCreditLimit > 0) {
      return approvedCreditLimit;
    }
    return context?.student.allowedCreditHours ?? 24;
  }, [approvedCreditLimit, context]);

  // Validation for separately approved credit-hour limit
  const creditLimitError = useMemo(() => {
    if (typeof approvedCreditLimit !== "number") return null;
    if (approvedCreditLimit > 34) {
      return "Approved credit limit cannot exceed 34 credit hours. Please enter an appropriate credit hour limit.";
    }
    if (approvedCreditLimit <= 0) {
      return "Please enter an appropriate credit hour limit (at least 1 credit hour).";
    }
    return null;
  }, [approvedCreditLimit]);

  // Validation checks per term and course.
  // `hardIssues` block both a complete plan and a private draft (offered season,
  // credit-hour limit, prerequisite ordering among assigned courses). `unassignedIssues`
  // only block a complete plan; a private draft may still be saved while unfinished
  //.
  const { hardIssues, unassignedIssues } = useMemo(() => {
    if (!context) return { hardIssues: [] as string[], unassignedIssues: [] as string[] };
    const hard: string[] = [];
    const unassigned: string[] = [];

    // Credit limit error
    if (creditLimitError) {
      hard.push(creditLimitError);
    }

    // 1. Unassigned remaining courses check (relaxed for a private draft)
    for (const [code, course] of remainingMap.entries()) {
      if (assignedCodes.has(code)) continue;
      if (selectedExitExamCourse && code === selectedExitExamCourse.toUpperCase()) continue;
      unassigned.push(`Remaining course ${code} (${course.name}) is not assigned to any term.`);
    }

    // 2. Term checks: seasons, credit limits, duplicate courses
    const termCourseIndex = new Map<number, Set<string>>();
    terms.forEach((term, idx) => {
      const termSet = new Set<string>();
      termCourseIndex.set(idx, termSet);

      let termHours = 0;
      for (const code of term.courseCodes) {
        termSet.add(code.toUpperCase());
        const course = remainingMap.get(code.toUpperCase());
        if (!course) {
          hard.push(`Course ${code} is not a valid remaining course.`);
          continue;
        }

        termHours += course.creditHours ?? 0;

        if (!course.offeringSeasons.includes(term.season)) {
          hard.push(
            `Course ${code} is not offered in ${term.season} (offered in: ${course.offeringSeasons.join(", ")}).`,
          );
        }
      }

      if (termHours > effectiveLimit) {
        hard.push(
          `Term ${humanize(term.season)} ${term.academicYear} exceeds the credit-hour limit (${termHours} hrs > ${effectiveLimit} hrs).`,
        );
      }
    });

    // 3. Prerequisite order check (only among assigned courses)
    terms.forEach((term, idx) => {
      for (const code of term.courseCodes) {
        const course = remainingMap.get(code.toUpperCase());
        if (!course) continue;

        for (const prereqRaw of course.prerequisites) {
          const prereq = prereqRaw.trim().toUpperCase();
          if (completedCodes.has(prereq) || currentCodes.has(prereq)) continue;

          // Check if scheduled in an earlier term
          let satisfiedEarlier = false;
          let inSameTerm = false;
          let inLaterTerm = false;

          for (let j = 0; j < terms.length; j++) {
            const earlierSet = termCourseIndex.get(j);
            if (earlierSet?.has(prereq)) {
              if (j < idx) satisfiedEarlier = true;
              else if (j === idx) inSameTerm = true;
              else inLaterTerm = true;
              break;
            }
          }

          if (satisfiedEarlier) continue;
          if (inSameTerm) {
            hard.push(
              `Prerequisite clash: ${code} and its prerequisite ${prereq} are assigned to the same term.`,
            );
          } else if (inLaterTerm) {
            hard.push(
              `Prerequisite violation: ${code} is scheduled before prerequisite ${prereq}.`,
            );
          }
          // A prerequisite that is not assigned yet does not block a private draft;
          // it can be scheduled in a later term before the plan is completed.
        }
      }
    });

    return { hardIssues: hard, unassignedIssues: unassigned };
  }, [
    context,
    remainingMap,
    assignedCodes,
    selectedExitExamCourse,
    terms,
    effectiveLimit,
    creditLimitError,
    completedCodes,
    currentCodes,
  ]);

  const validationIssues = [...hardIssues, ...unassignedIssues];

  // A complete draft owned by this advisor can be submitted.
  const canSubmit = primaryIsSubmit && validationIssues.length === 0 && !creditLimitError;

  if (!account.data) {
    return <Navigate to="/login" replace />;
  }
  if (!isStaff) {
    return <Navigate to="/" replace />;
  }
  if (!studentId) {
    return <Navigate to="/advising" replace />;
  }

  if (contextQuery.isPending) {
    return (
      <main className="mx-auto max-w-[1280px] p-6">
        <p className="text-muted font-medium">Loading graduation plan context…</p>
      </main>
    );
  }

  if (contextQuery.isError || !context) {
    return (
      <main className="mx-auto max-w-[1280px] p-6">
        <div className="rounded-xl bg-red-50 p-5 text-sm font-medium text-red-700">
          {contextQuery.error?.message ?? "Could not load graduation plan context."}
          <button
            type="button"
            className={`${pressable} ml-3 font-semibold underline cursor-pointer`}
            onClick={() => contextQuery.refetch()}
          >
            Retry
          </button>
        </div>
      </main>
    );
  }

  const { student, remainingCourses, approvedExitExam } = context;

  // An Advisor may request an exit exam for the student's
  // single failed remaining course when it cannot be placed in the next Winter,
  // Spring or Summer term. The request stays pending until the Coordinator decides.
  const failedRemainingCourses = context.failedRemainingCourses;
  // Eligibility follows the advisor's current plan term rows, so removing a
  // season from the plan (e.g. Spring) unlocks the exit exam for a failed
  // course that can only be taken in that season. Until the rows are
  // initialized, fall back to the server-computed view.
  // NOTE: plain computation on purpose — no hooks may run after the early
  // returns above, or the pending → loaded transition would crash React.
  const planExitExamEligibility = computePlanExitExamEligibility({
    planTerms: terms.map((t) => ({ season: t.season, academicYear: t.academicYear })),
    failedRemainingCourses,
    remainingCourses: context.remainingCourses,
    completedCourseCodes: context.completedCourses.map((c) => c.code),
    currentCourseCodes: context.currentCourses.map((c) => c.code),
    allowedHours: context.student.allowedCreditHours,
  });
  const exitExamEligibility =
    terms.length > 0 ? planExitExamEligibility : context.exitExamEligibility;
  const latestExitExamRequest = context.exitExamRequest;
  const showExitExamPanel = failedRemainingCourses.length > 0 || Boolean(latestExitExamRequest);
  const canRequestExitExam =
    isAdvisor && exitExamEligibility.eligible && latestExitExamRequest?.status !== "pending";
  // Only a Coordinator can decide a pending exit-exam request.
  const canDecideExitExam = isCoordinator && latestExitExamRequest?.status === "pending";
  const exitExamCourse = failedRemainingCourses[0] ?? null;
  const exitExamReasonError =
    exitExamReason.trim().length === 0
      ? null
      : exitExamReason.trim().length < 10
        ? "Explain why the course cannot be placed (at least 10 characters)."
        : null;

  const handleRequestExitExam = () => {
    if (!exitExamCourse) return;
    if (exitExamReason.trim().length < 10) {
      notify.error("Explain why the course cannot be placed (at least 10 characters).");
      return;
    }
    requestExitExamMutation.mutate(
      {
        studentUserId: student.id,
        input: {
          courseCode: exitExamCourse.code,
          reason: exitExamReason.trim(),
          // The plan rows the advisor is working with define the placement
          // window the server validates the request against.
          planTerms: terms.map((t) => ({ season: t.season, academicYear: t.academicYear })),
        },
      },
      {
        onSuccess: () => {
          notify.success(
            "Exit-exam request submitted. It is now pending the Coordinator's decision.",
          );
          setExitExamDialogOpen(false);
          setExitExamReason("");
        },
        onError: (err) => {
          notify.error(err.message);
        },
      },
    );
  };

  const exitExamResponseNoteError =
    exitExamResponseNote.trim().length > 500
      ? "Keep the response note under 500 characters."
      : null;

  const openExitExamDecisionDialog = (decision: "approved" | "rejected") => {
    setExitExamDecision(decision);
    setExitExamResponseNote("");
    setExitExamDecisionOpen(true);
  };

  const closeExitExamDecisionDialog = () => {
    setExitExamDecisionOpen(false);
    setExitExamResponseNote("");
  };

  const handleDecideExitExam = () => {
    if (!latestExitExamRequest) return;
    const note = exitExamResponseNote.trim();
    if (note.length === 0 || note.length > 500) {
      notify.error("Enter a response note of at most 500 characters.");
      return;
    }
    decideExitExamMutation.mutate(
      {
        studentUserId: student.id,
        requestId: latestExitExamRequest.id,
        input: { decision: exitExamDecision, responseNote: note },
      },
      {
        onSuccess: () => {
          notify.success(
            exitExamDecision === "approved"
              ? "Exit exam approved. The course can now be represented by an exit exam in the graduation plan."
              : "Exit exam rejected. The Advisor must place the course in a valid term before submitting the plan.",
          );
          closeExitExamDecisionDialog();
        },
        onError: (err) => {
          notify.error(err.message);
        },
      },
    );
  };

  // A Coordinator accepts or rejects a submitted graduation
  // plan with a response note.
  const openPlanDecisionDialog = (decision: "accepted" | "rejected") => {
    setPlanDecision(decision);
    setPlanResponseNote("");
    setPlanDecisionOpen(true);
  };

  const closePlanDecisionDialog = () => {
    setPlanDecisionOpen(false);
    setPlanResponseNote("");
  };

  const planResponseNoteError =
    planResponseNote.trim().length > 500 ? "Keep the response note under 500 characters." : null;

  const handleDecidePlan = () => {
    if (!existingPlan) return;
    const note = planResponseNote.trim();
    if (note.length === 0 || note.length > 500) {
      notify.error("Enter a response note of at most 500 characters.");
      return;
    }
    decidePlanMutation.mutate(
      { planId: existingPlan.id, input: { decision: planDecision, responseNote: note } },
      {
        onSuccess: () => {
          notify.success(
            planDecision === "accepted"
              ? "Graduation plan accepted. The student can complete the remaining graduation requirements within one year."
              : "Graduation plan rejected. It was returned to the Advisor as a private draft to correct and resubmit.",
          );
          closePlanDecisionDialog();
        },
        onError: (err) => {
          notify.error(err.message);
        },
      },
    );
  };

  const addCourseToTerm = (termIndex: number, courseCode: string) => {
    if (!courseCode) return;
    setTerms((prev) =>
      prev.map((t, i) => {
        if (i !== termIndex) return t;
        if (t.courseCodes.includes(courseCode)) return t;
        return { ...t, courseCodes: [...t.courseCodes, courseCode] };
      }),
    );
  };

  const removeCourseFromTerm = (termIndex: number, courseCode: string) => {
    setTerms((prev) =>
      prev.map((t, i) => {
        if (i !== termIndex) return t;
        return { ...t, courseCodes: t.courseCodes.filter((c) => c !== courseCode) };
      }),
    );
  };

  const addTerm = () => {
    if (terms.length >= 3) {
      notify.error("A graduation plan can contain at most three terms.");
      return;
    }
    const seasonsOrder: ("winter" | "spring" | "summer")[] = ["winter", "spring", "summer"];
    const lastTerm = terms[terms.length - 1];
    let nextSeason: "winter" | "spring" | "summer" = "winter";
    let nextYear = lastTerm?.academicYear ?? "2026/2027";

    if (lastTerm) {
      const lastIndex = seasonsOrder.indexOf(lastTerm.season);
      if (lastIndex === 0) nextSeason = "spring";
      else if (lastIndex === 1) nextSeason = "summer";
      else {
        nextSeason = "winter";
        const [y1, y2] = nextYear.split("/").map(Number);
        if (y1 && y2) nextYear = `${y1 + 1}/${y2 + 1}`;
      }
    }

    setTerms((prev) => [
      ...prev,
      {
        tempId: `term-${Date.now()}`,
        season: nextSeason,
        academicYear: nextYear,
        courseCodes: [],
      },
    ]);
  };

  const removeTerm = (termIndex: number) => {
    if (terms.length <= 1) {
      notify.error("A graduation plan must have at least one term.");
      return;
    }
    setTerms((prev) => prev.filter((_, i) => i !== termIndex));
  };

  const isSaving = createMutation.isPending || updateMutation.isPending;
  const isSubmitting = submitMutation.isPending;
  const isBusy = isSaving || isSubmitting;
  const isDeleting = deleteMutation.isPending;

  const handleDeletePlan = () => {
    if (!existingPlan) return;
    if (!isDraft) {
      notify.error("A submitted plan cannot be deleted.");
      return;
    }
    if (!isCreator) {
      notify.error("You can only delete graduation plans that you created.");
      return;
    }

    if (
      !window.confirm(
        "Are you sure you want to delete this draft graduation plan? This action cannot be undone.",
      )
    ) {
      return;
    }

    deleteMutation.mutate(
      {
        planId: existingPlan.id,
        studentUserId: student.id,
      },
      {
        onSuccess: () => {
          notify.success("Draft graduation plan deleted successfully.");
          navigate("/advising");
        },
        onError: (err) => {
          notify.error(err.message);
        },
      },
    );
  };

  const buildPayload = () => {
    const activeTerms = terms.filter((t) => t.courseCodes.length > 0);
    return {
      terms: activeTerms.map((t) => ({
        season: t.season,
        academicYear: t.academicYear,
        courseCodes: t.courseCodes,
      })),
      exitExamCourseCode: selectedExitExamCourse || null,
      approvedCreditHourLimit:
        typeof approvedCreditLimit === "number" && approvedCreditLimit > 0
          ? approvedCreditLimit
          : null,
    };
  };

  const handleSavePlan = () => {
    if (creditLimitError) {
      notify.error(creditLimitError);
      return;
    }

    if (existingPlan && !isDraft) {
      notify.error("A submitted plan cannot be updated.");
      return;
    }

    if (existingPlan && isDraft && !isCreator) {
      notify.error("You can only update graduation plans that you created.");
      return;
    }

    const activeTerms = terms.filter((t) => t.courseCodes.length > 0);
    if (activeTerms.length === 0) {
      notify.error("Please assign courses to at least one term.");
      return;
    }

    const payload = buildPayload();

    if (existingPlan) {
      updateMutation.mutate(
        {
          planId: existingPlan.id,
          input: payload,
        },
        {
          onSuccess: () => {
            notify.success("Graduation plan updated successfully.");
            navigate("/advising");
          },
          onError: (err) => {
            notify.error(err.message);
          },
        },
      );
    } else {
      createMutation.mutate(
        {
          studentUserId: student.id,
          ...payload,
        },
        {
          onSuccess: () => {
            notify.success("Graduation plan created successfully as draft.");
            navigate("/advising");
          },
          onError: (err) => {
            notify.error(err.message);
          },
        },
      );
    }
  };

  // Save an unfinished graduation plan as a private draft.
  const handleSaveDraft = () => {
    if (creditLimitError) {
      notify.error(creditLimitError);
      return;
    }

    if (existingPlan && !isDraft) {
      notify.error("A submitted plan cannot be updated.");
      return;
    }

    if (existingPlan && isDraft && !isCreator) {
      notify.error("You can only update graduation plans that you created.");
      return;
    }

    if (hardIssues.length > 0) {
      notify.error(hardIssues[0]!);
      return;
    }

    const activeTerms = terms.filter((t) => t.courseCodes.length > 0);
    if (activeTerms.length === 0) {
      notify.error("Please assign courses to at least one term before saving a draft.");
      return;
    }

    const payload = buildPayload();

    if (existingPlan) {
      updateMutation.mutate(
        {
          planId: existingPlan.id,
          input: { ...payload, isDraft: true },
        },
        {
          onSuccess: () => {
            notify.success("Saved as a private draft. You can continue editing later.");
            navigate("/advising");
          },
          onError: (err) => {
            notify.error(err.message);
          },
        },
      );
    } else {
      createMutation.mutate(
        {
          studentUserId: student.id,
          ...payload,
          isDraft: true,
        },
        {
          onSuccess: () => {
            notify.success("Saved as a private draft. You can continue editing later.");
            navigate("/advising");
          },
          onError: (err) => {
            notify.error(err.message);
          },
        },
      );
    }
  };

  // Submit a finalized graduation plan for the Coordinator's
  // decision. Only the creating advisor may submit, and only while the plan is a
  // complete draft (every remaining course assigned, or the only unassigned failed
  // course covered by an approved exit exam). The plan becomes read-only after.
  const handleSubmitPlan = () => {
    if (!existingPlan) return;
    if (!isDraft) {
      notify.error("A submitted plan is awaiting the Coordinator's decision.");
      return;
    }
    if (!isCreator) {
      notify.error("You can only submit graduation plans that you created.");
      return;
    }
    if (creditLimitError) {
      notify.error(creditLimitError);
      return;
    }
    if (validationIssues.length > 0) {
      notify.error(validationIssues[0]!);
      return;
    }

    submitMutation.mutate(
      { planId: existingPlan.id, studentUserId: student.id },
      {
        onSuccess: () => {
          notify.success("Graduation plan submitted for the Coordinator's review.");
          navigate("/advising");
        },
        onError: (err) => {
          notify.error(err.message);
        },
      },
    );
  };

  const unassignedCourses = remainingCourses.filter(
    (c) =>
      !assignedCodes.has(c.code.toUpperCase()) &&
      (!selectedExitExamCourse || c.code.toUpperCase() !== selectedExitExamCourse.toUpperCase()),
  );

  return (
    <div className="mx-auto flex max-w-[1280px] flex-col gap-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className={pageTitle}>Graduation plan</h1>
        </div>
        <div className="flex gap-2">
          <Link
            className={glassButton}
            to={`/academic-history?student=${encodeURIComponent(student.id)}`}
          >
            Academic history
            <Icon name="arrow" className={iconLean} />
          </Link>
          <Link className={glassButton} to="/advising">
            <Icon name="arrow" className={`${iconLeanBack} rotate-180`} />
            Back to advising
          </Link>
        </div>
      </div>

      {/* Student Overview Card */}
      <section className={`${glassPanel} grid gap-5 p-6 md:grid-cols-5`}>
        <div className="md:col-span-2">
          <h2 className="text-xl font-bold text-ink">{student.fullName}</h2>
          <p className="mt-1 text-sm text-muted">Student ID: {student.studentId}</p>
          <p className="mt-2 text-sm text-muted">
            Major: <strong className="text-ink">{student.major ?? "Undeclared"}</strong> · Sem{" "}
            {student.currentSemester}
          </p>
          <p className="text-sm text-muted">
            Standing:{" "}
            <span
              className={`font-semibold ${
                student.academicStanding === "probation" ? "text-amber-800" : "text-emerald-800"
              }`}
            >
              {humanize(student.academicStanding ?? "good-academic-standing")}
            </span>
          </p>
        </div>

        <div>
          <p className="text-xs font-medium text-muted">GPA</p>
          <p className="mt-1 text-lg font-semibold text-ink">{student.gpa?.toFixed(2) ?? "—"}</p>
          <p className="mt-1 text-xs text-muted">{student.completedHours} hrs completed</p>
        </div>

        <div>
          <p className="text-xs font-medium text-muted">Standard allowance</p>
          <p className="mt-1 text-lg font-semibold text-ink">
            {student.allowedCreditHours} hrs / term
          </p>
          {student.reductionPercent > 0 && (
            <p className="text-xs text-amber-700 font-medium">
              {student.reductionPercent}% probation reduction
            </p>
          )}
        </div>

        <div>
          <label htmlFor="approved-limit-input" className="text-xs font-medium text-muted block">
            Approved credit limit
          </label>
          <input
            id="approved-limit-input"
            type="number"
            min={1}
            max={34}
            value={approvedCreditLimit}
            onChange={(e) =>
              setApprovedCreditLimit(e.target.value === "" ? "" : Number(e.target.value))
            }
            placeholder={`${student.allowedCreditHours}`}
            className={`${fieldInput} mt-1 ${
              creditLimitError
                ? "border-red-500 focus:border-red-500 focus:ring-red-500 bg-red-50/20"
                : ""
            }`}
            disabled={!canEdit}
            aria-invalid={Boolean(creditLimitError)}
            aria-describedby={creditLimitError ? "approved-limit-error" : undefined}
          />
          {creditLimitError ? (
            <p
              id="approved-limit-error"
              className="mt-1 text-xs font-semibold text-red-600"
              role="alert"
            >
              {creditLimitError}
            </p>
          ) : (
            <span className="text-[11px] text-muted">Max 34 hrs per policy</span>
          )}
        </div>
      </section>

      {/* Exit Exam Banner if Approved */}
      {approvedExitExam && (
        <section
          aria-label="Approved exit exam notice"
          className="rounded-xl border border-teal-200 bg-teal-50/80 p-4 text-sm text-teal-950 motion-safe:animate-fade-in"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="font-semibold text-teal-900">
                Approved Exit Exam: {approvedExitExam.courseCode}
              </p>
              <p className="mt-1 text-xs text-teal-800">
                Reason: {approvedExitExam.reason}. An approved exit exam replaces this single failed
                course and exempts it from term scheduling.
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs font-medium cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={selectedExitExamCourse === approvedExitExam.courseCode}
                onChange={(e) =>
                  setSelectedExitExamCourse(e.target.checked ? approvedExitExam.courseCode : null)
                }
                disabled={!canEdit}
                className="size-4 rounded text-accent"
              />
              Replace with Exit Exam
            </label>
          </div>
        </section>
      )}

      {/* Existing Plan Status Notice */}
      {existingPlan && (
        <section
          className={`${glassPanel} flex flex-col gap-4 bg-surface/50 p-4 motion-safe:animate-fade-in md:flex-row md:items-center md:justify-between`}
        >
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted">Current Plan Status</p>
            <p className="text-sm font-semibold text-ink">
              Status:{" "}
              <span className="capitalize font-bold">
                {isSubmitted && <span className={`${pulseDot} mr-1.5 align-middle`} />}
                {existingPlan.status}
              </span>{" "}
              · {existingPlan.totalCreditHours} total credit hours
            </p>
            {isSubmitted && (
              <p className="mt-1 text-xs text-amber-800 font-semibold">
                {isCoordinator
                  ? "Awaiting your decision. Acceptance confirms the student can complete the remaining graduation requirements within one year; rejection returns the plan to the Advisor as a private draft."
                  : "A submitted plan cannot be updated."}
              </p>
            )}
            {existingPlan.status === "rejected" && (
              <div className="mt-2 rounded-lg bg-red-50 p-3 text-xs text-red-900">
                <p className="font-semibold">
                  Rejected by the Coordinator
                  {existingPlan.decidedAt
                    ? ` on ${new Date(existingPlan.decidedAt).toLocaleDateString()}`
                    : ""}
                  . The plan was returned to you as a private draft — correct it and resubmit.
                </p>
                {existingPlan.responseNote && (
                  <p className="mt-1">Coordinator's response: {existingPlan.responseNote}</p>
                )}
              </div>
            )}
            {existingPlan.status === "accepted" && (
              <div className="mt-2 rounded-lg bg-emerald-50 p-3 text-xs text-emerald-900">
                <p className="font-semibold">
                  Accepted by the Coordinator
                  {existingPlan.decidedAt
                    ? ` on ${new Date(existingPlan.decidedAt).toLocaleDateString()}`
                    : ""}
                  . The student can complete the remaining graduation requirements within one year.
                </p>
                {existingPlan.responseNote && (
                  <p className="mt-1">Coordinator's response: {existingPlan.responseNote}</p>
                )}
              </div>
            )}
            {isDraft && !isCreator && (
              <p className="mt-1 text-xs text-amber-800 font-semibold">
                This draft plan was created by another advisor and cannot be updated.
              </p>
            )}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-3">
            {isCoordinator && isSubmitted && (
              <>
                <button
                  type="button"
                  onClick={() => openPlanDecisionDialog("accepted")}
                  disabled={decidePlanMutation.isPending}
                  className={primaryButton}
                >
                  Accept plan
                </button>
                <button
                  type="button"
                  onClick={() => openPlanDecisionDialog("rejected")}
                  disabled={decidePlanMutation.isPending}
                  className={dangerButton}
                >
                  Reject plan
                </button>
              </>
            )}
            <span className="text-xs text-muted">
              Created: {new Date(existingPlan.createdAt).toLocaleDateString()}
            </span>
          </div>
        </section>
      )}

      {/* Exit Exam Request */}
      {showExitExamPanel && (
        <section
          aria-label="Exit exam"
          className={`${glassPanel} flex flex-col gap-4 p-5 motion-safe:animate-fade-in`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
            <div>
              <h2 className="text-base font-bold text-ink">Exit exam</h2>
              <p className="text-xs text-muted">
                An exit exam can replace the student's single failed course when it cannot be
                repeated before graduation.
              </p>
            </div>
            {canRequestExitExam && (
              <button
                type="button"
                onClick={() => setExitExamDialogOpen(true)}
                className={primaryButton}
              >
                Request exit exam
              </button>
            )}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <p className="text-xs font-medium text-muted">Failed remaining course</p>
              {failedRemainingCourses.length > 0 ? (
                <ul className="mt-1 flex flex-col gap-1">
                  {failedRemainingCourses.map((course) => (
                    <li
                      key={course.code}
                      className="rounded-lg border border-line bg-white px-3 py-2 text-sm"
                    >
                      <strong className="text-ink">{course.code}</strong>
                      <span className="text-muted text-xs"> {course.name}</span>
                      <span className="ml-2 rounded bg-neutral-100 px-1.5 py-0.5 text-[11px] font-medium text-ink">
                        {course.creditHours} hrs
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-sm text-muted">None recorded.</p>
              )}
              {exitExamEligibility.eligible ? (
                <div className="mt-2 rounded-lg bg-teal-50 p-3">
                  <p className="text-xs font-semibold text-teal-900">Why it cannot be placed:</p>
                  <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-teal-900">
                    {exitExamEligibility.unplaceableReasons.map((reason) => (
                      <li key={reason}>{reason}</li>
                    ))}
                  </ul>
                </div>
              ) : (
                exitExamEligibility.blockedReason && (
                  <p className="mt-2 text-xs font-medium text-amber-800">
                    {exitExamEligibility.blockedReason}
                  </p>
                )
              )}
            </div>

            <div>
              <p className="text-xs font-medium text-muted">Latest exit-exam request</p>
              {latestExitExamRequest ? (
                <div className="mt-1 rounded-lg border border-line bg-white p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong className="text-ink">{latestExitExamRequest.courseCode}</strong>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        latestExitExamRequest.status === "pending"
                          ? "bg-amber-100 text-amber-800"
                          : latestExitExamRequest.status === "approved"
                            ? "bg-teal-100 text-teal-800"
                            : "bg-red-100 text-red-800"
                      }`}
                    >
                      {humanize(latestExitExamRequest.status)}
                    </span>
                  </div>
                  <p className="mt-2 text-xs text-muted">Reason: {latestExitExamRequest.reason}</p>
                  {latestExitExamRequest.responseNote && (
                    <p className="mt-1 text-xs text-muted">
                      Coordinator response: {latestExitExamRequest.responseNote}
                    </p>
                  )}
                  <p className="mt-2 text-[11px] text-muted">
                    Requested {new Date(latestExitExamRequest.createdAt).toLocaleDateString()}
                    {latestExitExamRequest.decidedAt
                      ? ` · Decided ${new Date(latestExitExamRequest.decidedAt).toLocaleDateString()}`
                      : " · Awaiting the Coordinator's decision"}
                  </p>
                  {canDecideExitExam && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => openExitExamDecisionDialog("approved")}
                        className={primaryButton}
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => openExitExamDecisionDialog("rejected")}
                        className={glassButton}
                      >
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <p className="mt-1 text-sm text-muted">No exit-exam request has been submitted.</p>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Main Planning Area */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Remaining Courses Pool */}
        <section className={`${glassPanel} flex flex-col gap-4 p-5 lg:col-span-1`}>
          <div className="flex items-center justify-between border-b border-line pb-3">
            <div>
              <h2 className="text-base font-bold text-ink">Remaining courses</h2>
              <p className="text-xs text-muted">
                {unassignedCourses.length === 0
                  ? "All courses assigned"
                  : `${unassignedCourses.length} course(s) unassigned`}
              </p>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                unassignedCourses.length === 0
                  ? "bg-emerald-100 text-emerald-800"
                  : "bg-amber-100 text-amber-800"
              }`}
            >
              {unassignedCourses.length > 0 && (
                <span className={`${pulseDot} mr-1.5 align-middle`} />
              )}
              {unassignedCourses.length === 0 ? "Complete" : "Pending assignment"}
            </span>
          </div>

          <div className="flex flex-col gap-3 overflow-y-auto max-h-[600px] pr-1">
            {remainingCourses.length === 0 ? (
              <p className="text-sm text-muted py-4">No remaining courses for this student.</p>
            ) : (
              remainingCourses.map((course) => {
                const isAssigned = assignedCodes.has(course.code.toUpperCase());
                const isCoveredByExitExam =
                  selectedExitExamCourse?.toUpperCase() === course.code.toUpperCase();

                return (
                  <div
                    key={course.code}
                    className={`rounded-lg border p-3 text-sm transition-colors duration-150 ${
                      isCoveredByExitExam
                        ? "border-teal-300 bg-teal-50/50"
                        : isAssigned
                          ? "border-line bg-surface/60 opacity-75"
                          : "border-line bg-white"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <strong className="text-ink font-semibold">{course.code}</strong>
                        <p className="text-xs text-muted line-clamp-1">{course.name}</p>
                      </div>
                      <span className="text-xs font-semibold text-ink shrink-0">
                        {course.creditHours} hrs
                      </span>
                    </div>

                    <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                      <span className="rounded bg-wash px-1.5 py-0.5 font-medium text-secondary">
                        {course.offeringSeasons.map(humanize).join(", ")}
                      </span>
                      {course.prerequisites.length > 0 && (
                        <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-muted">
                          Req: {course.prerequisites.join(", ")}
                        </span>
                      )}
                      {isCoveredByExitExam && (
                        <span className="rounded bg-teal-100 px-1.5 py-0.5 font-semibold text-teal-800">
                          Exit exam
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Planned Terms Columns */}
        <section className={`flex flex-col gap-4 lg:col-span-2`}>
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-ink">Planned terms</h2>
            {isAdvisor && canEdit && terms.length < 3 && (
              <button type="button" onClick={addTerm} className={glassButton}>
                + Add term
              </button>
            )}
          </div>

          <div className="flex flex-col gap-4">
            {terms.map((term, termIdx) => {
              const termHours = term.courseCodes.reduce((sum, cCode) => {
                const course = remainingMap.get(cCode.toUpperCase());
                return sum + (course?.creditHours ?? 0);
              }, 0);
              const isOverLimit = termHours > effectiveLimit;

              // Available remaining courses that can be assigned to this term:
              // 1. Only courses offered in this term's season (e.g. Winter)
              // 2. Only courses that have NOT already been assigned to any term
              // 3. Not covered by an approved exit exam
              const candidateCourses = remainingCourses.filter((c) => {
                const code = c.code.toUpperCase();
                if (!c.offeringSeasons.includes(term.season)) return false;
                if (assignedCodes.has(code)) return false;
                if (selectedExitExamCourse && code === selectedExitExamCourse.toUpperCase()) {
                  return false;
                }
                return true;
              });

              return (
                <div
                  key={term.tempId}
                  className={`${glassPanel} flex flex-col gap-4 p-5 motion-safe:animate-rise`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
                    <div className="flex items-center gap-3">
                      <select
                        value={term.season}
                        onChange={(e) =>
                          setTerms((prev) =>
                            prev.map((t, i) =>
                              i === termIdx
                                ? { ...t, season: e.target.value as "winter" | "spring" | "summer" }
                                : t,
                            ),
                          )
                        }
                        className="rounded-lg border border-line bg-white px-2.5 py-1 text-sm font-semibold capitalize text-ink transition-[border-color,box-shadow] duration-200 hover:border-accent/45 focus:border-accent focus:shadow-[0_0_0_4px_#17675f1f] focus-visible:outline-none disabled:opacity-60"
                        disabled={!canEdit}
                      >
                        <option value="winter">Winter</option>
                        <option value="spring">Spring</option>
                        <option value="summer">Summer</option>
                      </select>

                      <input
                        type="text"
                        value={term.academicYear}
                        onChange={(e) =>
                          setTerms((prev) =>
                            prev.map((t, i) =>
                              i === termIdx ? { ...t, academicYear: e.target.value } : t,
                            ),
                          )
                        }
                        className="w-28 rounded-lg border border-line bg-white px-2.5 py-1 text-sm font-semibold text-ink transition-[border-color,box-shadow] duration-200 hover:border-accent/45 focus:border-accent focus:shadow-[0_0_0_4px_#17675f1f] focus-visible:outline-none disabled:opacity-60"
                        placeholder="2026/2027"
                        disabled={!canEdit}
                      />
                    </div>

                    <div className="flex items-center gap-3">
                      <span
                        className={`text-xs font-semibold px-2 py-1 rounded-md ${
                          isOverLimit
                            ? "bg-red-100 text-red-800"
                            : "bg-surface text-ink border border-line"
                        }`}
                      >
                        {termHours} / {effectiveLimit} credit hrs
                      </span>

                      {isAdvisor && canEdit && terms.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeTerm(termIdx)}
                          className={`${pressable} min-h-8 rounded px-1 text-xs text-red-700 hover:underline cursor-pointer`}
                        >
                          Remove term
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Course Assignment Dropdown */}
                  {isAdvisor && canEdit && (
                    <div className="flex gap-2">
                      <select
                        id={`select-course-term-${termIdx}`}
                        aria-label={`Select course to assign to ${humanize(term.season)} ${term.academicYear}`}
                        className={`${fieldInput} text-sm`}
                        defaultValue=""
                        disabled={!canEdit || candidateCourses.length === 0}
                        onChange={(e) => {
                          if (e.target.value) {
                            addCourseToTerm(termIdx, e.target.value);
                            e.target.value = "";
                          }
                        }}
                      >
                        <option value="">
                          {candidateCourses.length === 0
                            ? `No unassigned ${term.season} courses available`
                            : `+ Assign remaining course to this term…`}
                        </option>
                        {candidateCourses.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.code} - {c.name} ({c.creditHours} hrs)
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {/* Assigned Courses List in Term */}
                  <div className="flex flex-col gap-2">
                    {term.courseCodes.length === 0 ? (
                      <p className="text-xs text-muted italic py-2">
                        No courses assigned to this term yet.
                      </p>
                    ) : (
                      term.courseCodes.map((code) => {
                        const course = remainingMap.get(code.toUpperCase());
                        const seasonOk = course?.offeringSeasons.includes(term.season);

                        return (
                          <div
                            key={code}
                            className="flex items-center justify-between rounded-lg border border-line bg-white px-3 py-2 text-sm"
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <strong className="text-ink">{code}</strong>
                              <span className="text-muted text-xs">{course?.name}</span>
                              <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[11px] font-medium text-ink">
                                {course?.creditHours ?? 0} hrs
                              </span>

                              {!seasonOk && (
                                <span className="rounded bg-red-100 px-1.5 py-0.5 text-[11px] font-semibold text-red-800">
                                  Not offered in {term.season}
                                </span>
                              )}
                            </div>

                            {isAdvisor && canEdit && (
                              <button
                                type="button"
                                onClick={() => removeCourseFromTerm(termIdx, code)}
                                className={`${pressable} ml-2 min-h-8 shrink-0 rounded px-1 text-xs text-red-700 hover:underline cursor-pointer`}
                              >
                                Remove
                              </button>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Real-time Validation Summary */}
      {validationIssues.length > 0 && (
        <section
          aria-label="Validation issues"
          className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 motion-safe:animate-fade-in"
        >
          <h3 className="font-bold mb-1">Academic plan requirements</h3>
          <ul className="list-disc pl-5 space-y-1 text-xs">
            {validationIssues.map((issue, idx) => (
              <li key={idx}>{issue}</li>
            ))}
          </ul>
        </section>
      )}

      {/* Action Footer */}
      {isAdvisor && (
        <div className="flex items-center justify-between gap-4 border-t border-line pt-4">
          <div>
            {existingPlan && isDraft && isCreator && (
              <button
                type="button"
                onClick={handleDeletePlan}
                disabled={isDeleting || isBusy}
                className={`${pressable} min-h-11 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50 cursor-pointer`}
              >
                {isDeleting && <span aria-hidden="true" className={spinner} />}
                {isDeleting ? "Deleting plan…" : "Delete draft plan"}
              </button>
            )}
          </div>
          <div className="flex items-center gap-3">
            <Link className={glassButton} to="/advising">
              Cancel
            </Link>
            {canEdit && (
              <button
                type="button"
                onClick={handleSaveDraft}
                disabled={
                  isBusy || isDeleting || hardIssues.length > 0 || Boolean(creditLimitError)
                }
                className={glassButton}
              >
                {isSaving && <span aria-hidden="true" className={spinner} />}
                {isSaving
                  ? existingPlan
                    ? "Updating draft…"
                    : "Saving draft…"
                  : existingPlan
                    ? "Save as draft"
                    : "Save as draft"}
              </button>
            )}
            <button
              type="button"
              onClick={canSubmit ? handleSubmitPlan : handleSavePlan}
              disabled={
                !canEdit ||
                isBusy ||
                isDeleting ||
                validationIssues.length > 0 ||
                Boolean(creditLimitError)
              }
              className={primaryButton}
            >
              {isBusy && <span aria-hidden="true" className={spinner} />}
              {isSubmitting
                ? "Submitting plan…"
                : isSaving
                  ? existingPlan
                    ? "Updating plan…"
                    : "Creating plan…"
                  : !isDraft
                    ? "Plan submitted"
                    : existingPlan && !isCreator
                      ? "Created by another advisor"
                      : canSubmit
                        ? "Submit plan"
                        : existingPlan
                          ? "Update graduation plan"
                          : "Create graduation plan"}
            </button>
          </div>
        </div>
      )}

      {/* Exit Exam Request Dialog */}
      {exitExamDialogOpen && exitExamCourse && (
        <Dialog
          labelledBy="exit-exam-request-title"
          onClose={() => setExitExamDialogOpen(false)}
          className="max-w-xl"
        >
          <header className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold text-secondary">Exit exam request</p>
              <h2
                id="exit-exam-request-title"
                tabIndex={-1}
                className="mt-1 text-xl font-semibold text-ink"
              >
                Request an exit exam
              </h2>
            </div>
            <DialogClose className={glassButton} data-dialog-initial-focus>
              Close
            </DialogClose>
          </header>

          <div className="mt-4 flex flex-col gap-4">
            <div className="rounded-lg border border-line bg-surface/60 p-3 text-sm">
              <strong className="text-ink">{exitExamCourse.code}</strong>
              <span className="text-muted">
                {" "}
                — {exitExamCourse.name} ({exitExamCourse.creditHours} hrs)
              </span>
              {exitExamEligibility.unplaceableReasons.length > 0 && (
                <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-muted">
                  {exitExamEligibility.unplaceableReasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <label htmlFor="exit-exam-reason" className="text-sm font-semibold text-ink">
                Why cannot this course be placed in the next Winter, Spring or Summer term?
              </label>
              <textarea
                id="exit-exam-reason"
                rows={4}
                value={exitExamReason}
                onChange={(e) => setExitExamReason(e.target.value)}
                placeholder="e.g. The course is not offered in any of the remaining terms."
                className={`${fieldInput} mt-1 text-sm`}
                aria-invalid={Boolean(exitExamReasonError)}
                aria-describedby={exitExamReasonError ? "exit-exam-reason-error" : undefined}
              />
              {exitExamReasonError ? (
                <p
                  id="exit-exam-reason-error"
                  className="mt-1 text-xs font-semibold text-red-600"
                  role="alert"
                >
                  {exitExamReasonError}
                </p>
              ) : (
                <p className="mt-1 text-[11px] text-muted">
                  At least 10 characters. The Coordinator sees this explanation with the request.
                </p>
              )}
            </div>

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setExitExamDialogOpen(false)}
                disabled={requestExitExamMutation.isPending}
                className={glassButton}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleRequestExitExam}
                disabled={requestExitExamMutation.isPending || exitExamReason.trim().length < 10}
                className={primaryButton}
              >
                {requestExitExamMutation.isPending && (
                  <span aria-hidden="true" className={spinner} />
                )}
                {requestExitExamMutation.isPending
                  ? "Submitting request…"
                  : "Submit exit-exam request"}
              </button>
            </div>
          </div>
        </Dialog>
      )}

      {/* Exit Exam Decision Dialog */}
      {exitExamDecisionOpen && latestExitExamRequest && (
        <Dialog
          labelledBy="exit-exam-decision-title"
          onClose={closeExitExamDecisionDialog}
          className="max-w-xl"
        >
          <header className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold text-secondary">Exit exam decision</p>
              <h2
                id="exit-exam-decision-title"
                tabIndex={-1}
                className="mt-1 text-xl font-semibold text-ink"
              >
                {exitExamDecision === "approved" ? "Approve exit exam" : "Reject exit exam"}
              </h2>
            </div>
            <DialogClose className={glassButton} data-dialog-initial-focus>
              Close
            </DialogClose>
          </header>

          <div className="mt-4 flex flex-col gap-4">
            <div className="rounded-lg border border-line bg-surface/60 p-3 text-sm">
              <strong className="text-ink">{latestExitExamRequest.courseCode}</strong>
              {latestExitExamRequest.course && (
                <span className="text-muted">
                  {" "}
                  — {latestExitExamRequest.course.name}
                  {typeof latestExitExamRequest.course.creditHours === "number"
                    ? ` (${latestExitExamRequest.course.creditHours} hrs)`
                    : ""}
                </span>
              )}
              <p className="mt-2 text-xs text-muted">
                Advisor's reason: {latestExitExamRequest.reason}
              </p>
            </div>

            <div>
              <label htmlFor="exit-exam-response-note" className="text-sm font-semibold text-ink">
                Response note
              </label>
              <textarea
                id="exit-exam-response-note"
                rows={4}
                maxLength={500}
                value={exitExamResponseNote}
                onChange={(e) => setExitExamResponseNote(e.target.value)}
                placeholder="Explain your decision to the Advisor."
                className={`${fieldInput} mt-1 text-sm`}
                aria-invalid={Boolean(exitExamResponseNoteError)}
                aria-describedby={
                  exitExamResponseNoteError
                    ? "exit-exam-response-note-error"
                    : "exit-exam-response-note-help"
                }
              />
              {exitExamResponseNoteError ? (
                <p
                  id="exit-exam-response-note-error"
                  className="mt-1 text-xs font-semibold text-red-600"
                  role="alert"
                >
                  {exitExamResponseNoteError}
                </p>
              ) : (
                <p id="exit-exam-response-note-help" className="mt-1 text-[11px] text-muted">
                  Explain your decision to the Advisor (at most 500 characters).
                </p>
              )}
            </div>

            <p
              className={`rounded-lg border p-3 text-xs font-medium ${
                exitExamDecision === "approved"
                  ? "border-teal-200 bg-teal-50/60 text-teal-900"
                  : "border-red-200 bg-red-50/60 text-red-900"
              }`}
            >
              {exitExamDecision === "approved"
                ? "On approval, the course can be represented in the graduation plan by an exit exam."
                : "On rejection, the Advisor must place the course in a valid term before submitting the plan."}
            </p>

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={closeExitExamDecisionDialog}
                disabled={decideExitExamMutation.isPending}
                className={glassButton}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDecideExitExam}
                disabled={
                  decideExitExamMutation.isPending ||
                  exitExamResponseNote.trim().length === 0 ||
                  exitExamResponseNote.trim().length > 500
                }
                className={
                  exitExamDecision === "approved"
                    ? primaryButton
                    : "inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-red-800 bg-red-800 px-4 py-2.5 text-sm font-semibold text-white transition-colors duration-150 hover:border-red-900 hover:bg-red-900 disabled:cursor-wait disabled:opacity-55"
                }
              >
                {decideExitExamMutation.isPending && (
                  <span aria-hidden="true" className={spinner} />
                )}
                {decideExitExamMutation.isPending
                  ? "Saving decision…"
                  : exitExamDecision === "approved"
                    ? "Approve exit exam"
                    : "Reject exit exam"}
              </button>
            </div>
          </div>
        </Dialog>
      )}

      {/* Plan Decision Dialog */}
      {planDecisionOpen && existingPlan && isSubmitted && (
        <Dialog
          labelledBy="plan-decision-title"
          onClose={closePlanDecisionDialog}
          className="max-w-xl"
        >
          <header className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold text-secondary">Graduation plan decision</p>
              <h2
                id="plan-decision-title"
                tabIndex={-1}
                className="mt-1 text-xl font-semibold text-ink"
              >
                {planDecision === "accepted" ? "Accept graduation plan" : "Reject graduation plan"}
              </h2>
            </div>
            <DialogClose className={glassButton} data-dialog-initial-focus>
              Close
            </DialogClose>
          </header>

          <div className="mt-4 flex flex-col gap-4">
            <div className="rounded-lg border border-line bg-surface/60 p-3 text-sm">
              <strong className="text-ink">{student.fullName}</strong>
              <span className="text-muted">
                {" "}
                — {existingPlan.totalCreditHours} total credit hours across{" "}
                {existingPlan.terms.length} term(s)
              </span>
              <p className="mt-2 text-xs text-muted">
                Submitted{" "}
                {existingPlan.submittedAt
                  ? new Date(existingPlan.submittedAt).toLocaleDateString()
                  : ""}
                .
              </p>
            </div>

            <div>
              <label htmlFor="plan-response-note" className="text-sm font-semibold text-ink">
                Response note
              </label>
              <textarea
                id="plan-response-note"
                rows={4}
                maxLength={500}
                value={planResponseNote}
                onChange={(e) => setPlanResponseNote(e.target.value)}
                placeholder="Explain your decision to the Advisor."
                className={`${fieldInput} mt-1 text-sm`}
                aria-invalid={Boolean(planResponseNoteError)}
                aria-describedby={
                  planResponseNoteError ? "plan-response-note-error" : "plan-response-note-help"
                }
              />
              {planResponseNoteError ? (
                <p
                  id="plan-response-note-error"
                  className="mt-1 text-xs font-semibold text-red-600"
                  role="alert"
                >
                  {planResponseNoteError}
                </p>
              ) : (
                <p id="plan-response-note-help" className="mt-1 text-[11px] text-muted">
                  Explain your decision to the Advisor (at most 500 characters).
                </p>
              )}
            </div>

            <p
              className={`rounded-lg border p-3 text-xs font-medium ${
                planDecision === "accepted"
                  ? "border-teal-200 bg-teal-50/60 text-teal-900"
                  : "border-red-200 bg-red-50/60 text-red-900"
              }`}
            >
              {planDecision === "accepted"
                ? "Acceptance confirms that the student can complete the remaining graduation requirements within one year. The plan becomes read-only."
                : "Rejection returns the plan to its creating Advisor as a private draft that can be corrected and resubmitted."}
            </p>

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={closePlanDecisionDialog}
                disabled={decidePlanMutation.isPending}
                className={glassButton}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDecidePlan}
                disabled={
                  decidePlanMutation.isPending ||
                  planResponseNote.trim().length === 0 ||
                  planResponseNote.trim().length > 500
                }
                className={
                  planDecision === "accepted"
                    ? primaryButton
                    : "inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-red-800 bg-red-800 px-4 py-2.5 text-sm font-semibold text-white transition-colors duration-150 hover:border-red-900 hover:bg-red-900 disabled:cursor-wait disabled:opacity-55"
                }
              >
                {decidePlanMutation.isPending && <span aria-hidden="true" className={spinner} />}
                {decidePlanMutation.isPending
                  ? "Saving decision…"
                  : planDecision === "accepted"
                    ? "Accept graduation plan"
                    : "Reject graduation plan"}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
