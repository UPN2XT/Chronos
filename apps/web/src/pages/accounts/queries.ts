import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../../shared/api/client";
import { buildRosterQueryParams, type RosterFilterParams } from "./roster-filter";

export { type RosterFilterParams, buildRosterQueryParams } from "./roster-filter";

export function useRoster(filters?: string | RosterFilterParams, enabled = true) {
  const queryParams = buildRosterQueryParams(filters);

  return useQuery({
    queryKey: ["roster", queryParams],
    enabled,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const { data, response } = await apiClient.GET("/api/accounts/students", {
        signal,
        params: {
          query: queryParams,
        },
      });
      if (!data || !response.ok) throw new Error("Could not load students.");
      return data;
    },
  });
}

export function useStudentDetails(id: string | null) {
  return useQuery({
    queryKey: ["student-details", id],
    queryFn: async () => {
      if (!id) return null;
      const { data, response } = await apiClient.GET("/api/accounts/students/{id}", {
        params: {
          path: { id },
        },
      });
      if (!data || !response.ok) throw new Error("Could not fetch student details.");
      return data;
    },
    enabled: Boolean(id),
  });
}

export function useSetAccountStatus() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, active }: { id: string; active: boolean }) => {
      const { data, response } = await apiClient.PATCH("/api/accounts/users/{id}/status", {
        params: { path: { id } },
        body: { active },
      });
      if (!data || !response.ok) throw new Error("Could not update account status.");
      return data;
    },
    onSuccess: async (_data, variables) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["roster"] }),
        queryClient.invalidateQueries({ queryKey: ["student-details", variables.id] }),
      ]);
    },
  });
}

export function useAdvisorOptions(enabled = true) {
  return useQuery({
    queryKey: ["advisor-options"],
    enabled,
    queryFn: async () => {
      const { data, response } = await apiClient.GET("/api/accounts/advisors/options");
      if (!data || !response.ok) throw new Error("Could not load active advisors.");
      return data;
    },
  });
}

export function useAdvisorCandidate(email: string, enabled = false) {
  const normalizedEmail = email.trim().toLowerCase();
  return useQuery({
    queryKey: ["advisor-candidate", normalizedEmail],
    enabled: enabled && Boolean(normalizedEmail),
    queryFn: async () => {
      const { data, response } = await apiClient.GET("/api/accounts/advisors/lookup", {
        params: { query: { email: normalizedEmail } },
      });
      if (!data || !response.ok)
        throw new Error("Could not find an account with that university email.");
      return data;
    },
  });
}

export function useAddAdvisor() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (email: string) => {
      const { data, response } = await apiClient.POST("/api/accounts/advisors", {
        body: { email: email.trim().toLowerCase() },
      });
      if (!data || !response.ok) throw new Error("Could not add this advisor.");
      return data;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["advisor-options"] });
    },
  });
}

export function useRemoveAdvisor() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (email: string) => {
      const { data, response } = await apiClient.DELETE("/api/accounts/advisors", {
        body: { email: email.trim().toLowerCase() },
      });
      if (!data || !response.ok) throw new Error("Could not remove this advisor.");
      return data;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["advisor-options"] });
    },
  });
}

export function useAssignAdvisor() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ studentId, advisorId }: { studentId: string; advisorId: string }) => {
      const { data, response } = await apiClient.PATCH("/api/accounts/students/{id}/advisor", {
        params: { path: { id: studentId } },
        body: { advisorId },
      });
      if (!data || !response.ok) throw new Error("Could not update the student's advisor.");
      return data;
    },
    onSuccess: async (_data, variables) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["roster"] }),
        queryClient.invalidateQueries({ queryKey: ["student-details", variables.studentId] }),
      ]);
    },
  });
}
