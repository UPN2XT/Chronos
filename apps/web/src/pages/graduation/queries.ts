import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../../shared/api/client";
import type { paths } from "../../shared/api/schema";

export type GraduationPlanContext =
  paths["/api/graduation/students/{studentUserId}/plan-context"]["get"]["responses"][200]["content"]["application/json"];

export type GraduationPlanView =
  paths["/api/graduation/plans"]["post"]["responses"][201]["content"]["application/json"];

export function graduationPlanContextQueryKey(studentUserId: string | null) {
  return ["graduation-plan-context", studentUserId] as const;
}

export function graduationPlanQueryKey(studentUserId: string | null) {
  return ["graduation-plan", studentUserId] as const;
}

export type GraduationPlanListItem =
  paths["/api/graduation/plans"]["get"]["responses"][200]["content"]["application/json"][number];

// Optional filters for the graduation plan list. A Coordinator
// can narrow the submitted plans by status, Advisor and submission date range.
export type GraduationPlanFilters = NonNullable<
  paths["/api/graduation/plans"]["get"]["parameters"]["query"]
>;

export function graduationPlansQueryKey(filters: GraduationPlanFilters = {}) {
  return ["graduation-plans", filters] as const;
}

// Advisors see the plans they created (private drafts included);
// Coordinators see every submitted, accepted or rejected plan from all advisors.
// The optional `filters` are applied server-side.
export function useGraduationPlans(enabled = true, filters: GraduationPlanFilters = {}) {
  const hasFilters = Object.values(filters).some((value) => value !== undefined && value !== "");
  return useQuery({
    queryKey: graduationPlansQueryKey(filters),
    enabled,
    queryFn: async () => {
      // Date inputs arrive as YYYY-MM-DD; widen them to an inclusive UTC range.
      const query: GraduationPlanFilters = {
        ...filters,
        ...(filters.submittedFrom
          ? { submittedFrom: `${filters.submittedFrom}T00:00:00.000Z` }
          : {}),
        ...(filters.submittedTo ? { submittedTo: `${filters.submittedTo}T23:59:59.999Z` } : {}),
      };
      const { data, error, response } = hasFilters
        ? await apiClient.GET("/api/graduation/plans", { params: { query } })
        : await apiClient.GET("/api/graduation/plans");
      if (!response.ok || !data) {
        throw new Error(
          (error as { message?: string })?.message ?? "Could not load graduation plans.",
        );
      }
      return data;
    },
  });
}

// Advisors a Coordinator can filter submitted plans by.
export function useGraduationAdvisorOptions(enabled = true) {
  return useQuery({
    queryKey: ["graduation-advisor-options"],
    enabled,
    queryFn: async () => {
      const { data, error, response } = await apiClient.GET("/api/accounts/advisors/options");
      if (!response.ok || !data) {
        throw new Error(
          (error as { message?: string })?.message ?? "Could not load Advisor options.",
        );
      }
      return data;
    },
  });
}

export function useGraduationPlanContext(studentUserId: string | null) {
  return useQuery({
    queryKey: graduationPlanContextQueryKey(studentUserId),
    enabled: Boolean(studentUserId),
    queryFn: async () => {
      if (!studentUserId) return null;
      const { data, error, response } = await apiClient.GET(
        "/api/graduation/students/{studentUserId}/plan-context",
        {
          params: { path: { studentUserId } },
        },
      );
      if (!response.ok || !data) {
        throw new Error(
          (error as { message?: string })?.message ?? "Could not load graduation plan context.",
        );
      }
      return data;
    },
  });
}

export function useGraduationPlan(studentUserId: string | null) {
  return useQuery({
    queryKey: graduationPlanQueryKey(studentUserId),
    enabled: Boolean(studentUserId),
    queryFn: async () => {
      if (!studentUserId) return null;
      const { data, error, response } = await apiClient.GET(
        "/api/graduation/students/{studentUserId}/plan",
        {
          params: { path: { studentUserId } },
        },
      );
      if (!response.ok) {
        throw new Error(
          (error as { message?: string })?.message ?? "Could not load graduation plan.",
        );
      }
      return data ?? null;
    },
  });
}

export function useCreateGraduationPlan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      studentUserId: string;
      terms: Array<{
        termId?: string | null;
        season: "winter" | "spring" | "summer";
        academicYear: string;
        courseCodes: string[];
      }>;
      exitExamCourseCode?: string | null;
      approvedCreditHourLimit?: number | null;
      isDraft?: boolean;
    }) => {
      const { data, error, response } = await apiClient.POST("/api/graduation/plans", {
        body: input,
      });
      if (!response.ok || !data) {
        throw new Error(
          (error as { message?: string })?.message ?? "Could not create graduation plan.",
        );
      }
      return data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({
        queryKey: graduationPlanContextQueryKey(data.studentUserId),
      });
      queryClient.invalidateQueries({
        queryKey: graduationPlanQueryKey(data.studentUserId),
      });
      queryClient.invalidateQueries({ queryKey: ["graduation-plans"] });
    },
  });
}

export function useUpdateGraduationPlan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      planId,
      input,
    }: {
      planId: string;
      input: {
        terms: Array<{
          termId?: string | null;
          season: "winter" | "spring" | "summer";
          academicYear: string;
          courseCodes: string[];
        }>;
        exitExamCourseCode?: string | null;
        approvedCreditHourLimit?: number | null;
        isDraft?: boolean;
      };
    }) => {
      const { data, error, response } = await apiClient.PUT("/api/graduation/plans/{planId}", {
        params: { path: { planId } },
        body: input,
      });
      if (!response.ok || !data) {
        throw new Error(
          (error as { message?: string })?.message ?? "Could not update graduation plan.",
        );
      }
      return data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({
        queryKey: graduationPlanContextQueryKey(data.studentUserId),
      });
      queryClient.invalidateQueries({
        queryKey: graduationPlanQueryKey(data.studentUserId),
      });
      queryClient.invalidateQueries({ queryKey: ["graduation-plans"] });
    },
  });
}

export function useSubmitGraduationPlan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ planId, studentUserId }: { planId: string; studentUserId: string }) => {
      const { data, error, response } = await apiClient.POST(
        "/api/graduation/plans/{planId}/submit",
        {
          params: { path: { planId } },
        },
      );
      if (!response.ok || !data) {
        throw new Error(
          (error as { message?: string })?.message ?? "Could not submit graduation plan.",
        );
      }
      return { ...data, studentUserId };
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({
        queryKey: graduationPlanContextQueryKey(data.studentUserId),
      });
      queryClient.invalidateQueries({
        queryKey: graduationPlanQueryKey(data.studentUserId),
      });
      queryClient.invalidateQueries({ queryKey: ["graduation-plans"] });
    },
  });
}

// A Coordinator accepts or rejects a submitted graduation
// plan and provides a response note. Acceptance confirms that the student can
// complete the remaining graduation requirements within one year; rejection
// returns the plan to its creating Advisor as a private draft that can be
// corrected and resubmitted.
export function useDecideGraduationPlan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      planId,
      input,
    }: {
      planId: string;
      input: { decision: "accepted" | "rejected"; responseNote: string };
    }) => {
      const { data, error, response } = await apiClient.POST(
        "/api/graduation/plans/{planId}/decision",
        { params: { path: { planId } }, body: input },
      );
      if (!response.ok || !data) {
        throw new Error(
          (error as { message?: string })?.message ?? "Could not decide the graduation plan.",
        );
      }
      return data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({
        queryKey: graduationPlanContextQueryKey(data.studentUserId),
      });
      queryClient.invalidateQueries({
        queryKey: graduationPlanQueryKey(data.studentUserId),
      });
      queryClient.invalidateQueries({ queryKey: ["graduation-plans"] });
    },
  });
}

// An Advisor requests an exit exam for the student's single
// failed remaining course that cannot be placed in the next Winter, Spring or
// Summer term. The request stays pending until the Coordinator decides.
export type ExitExamRequestView =
  paths["/api/graduation/students/{studentUserId}/exit-exam-requests"]["get"]["responses"][200]["content"]["application/json"][number];

export function exitExamRequestsQueryKey(studentUserId: string | null) {
  return ["graduation-exit-exam-requests", studentUserId] as const;
}

export function useExitExamRequests(studentUserId: string | null) {
  return useQuery({
    queryKey: exitExamRequestsQueryKey(studentUserId),
    enabled: Boolean(studentUserId),
    queryFn: async () => {
      if (!studentUserId) return [];
      const { data, error, response } = await apiClient.GET(
        "/api/graduation/students/{studentUserId}/exit-exam-requests",
        { params: { path: { studentUserId } } },
      );
      if (!response.ok || !data) {
        throw new Error(
          (error as { message?: string })?.message ?? "Could not load exit-exam requests.",
        );
      }
      return data;
    },
  });
}

export function useRequestExitExam() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      studentUserId,
      input,
    }: {
      studentUserId: string;
      input: {
        courseCode: string;
        reason: string;
        planTerms?: Array<{ season: "winter" | "spring" | "summer"; academicYear: string }>;
      };
    }) => {
      const { data, error, response } = await apiClient.POST(
        "/api/graduation/students/{studentUserId}/exit-exam-requests",
        { params: { path: { studentUserId } }, body: input },
      );
      if (!response.ok || !data) {
        throw new Error(
          (error as { message?: string })?.message ?? "Could not request an exit exam.",
        );
      }
      return data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({
        queryKey: graduationPlanContextQueryKey(data.studentUserId),
      });
      queryClient.invalidateQueries({
        queryKey: exitExamRequestsQueryKey(data.studentUserId),
      });
    },
  });
}

// A Coordinator approves or rejects a pending exit-exam request
// and provides a response note for the Advisor. Approval allows the course to be
// represented by an exit exam in the graduation plan; rejection requires the
// Advisor to place the course in a valid term before submitting the plan.
export function useDecideExitExam() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      studentUserId,
      requestId,
      input,
    }: {
      studentUserId: string;
      requestId: string;
      input: { decision: "approved" | "rejected"; responseNote: string };
    }) => {
      const { data, error, response } = await apiClient.POST(
        "/api/graduation/students/{studentUserId}/exit-exam-requests/{requestId}/decision",
        { params: { path: { studentUserId, requestId } }, body: input },
      );
      if (!response.ok || !data) {
        throw new Error(
          (error as { message?: string })?.message ?? "Could not decide the exit-exam request.",
        );
      }
      return data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({
        queryKey: graduationPlanContextQueryKey(data.studentUserId),
      });
      queryClient.invalidateQueries({
        queryKey: exitExamRequestsQueryKey(data.studentUserId),
      });
    },
  });
}

export function useDeleteGraduationPlan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ planId, studentUserId }: { planId: string; studentUserId: string }) => {
      const { data, error, response } = await apiClient.DELETE("/api/graduation/plans/{planId}", {
        params: { path: { planId } },
      });
      if (!response.ok || !data) {
        throw new Error(
          (error as { message?: string })?.message ?? "Could not delete graduation plan.",
        );
      }
      return { ...data, studentUserId };
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({
        queryKey: graduationPlanContextQueryKey(data.studentUserId),
      });
      queryClient.invalidateQueries({
        queryKey: graduationPlanQueryKey(data.studentUserId),
      });
      queryClient.invalidateQueries({ queryKey: ["graduation-plans"] });
    },
  });
}
