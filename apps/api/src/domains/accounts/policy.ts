import { hasEmailDomain } from "../../infrastructure/config.js";
export const roles = [
  "normal-student",
  "advising-student",
  "advisor",
  "coordinator",
  "administrator",
] as const;

export function canViewStudentRoster(role: unknown) {
  return role === "administrator" || role === "coordinator" || role === "advisor";
}

export function canManageAdvisors(role: unknown) {
  return role === "coordinator";
}

export function canManageAccountStatus(role: unknown) {
  return role === "administrator";
}

export function canRecordAcademicStanding(role: unknown) {
  return role === "administrator";
}

export function canAuthenticate(user: {
  email: string;
  role?: unknown;
  active?: unknown;
  advisorMembershipActive?: unknown;
}) {
  if (user.active !== true || !roles.includes(user.role as (typeof roles)[number])) return false;
  if (user.role === "advisor" && user.advisorMembershipActive === false) return false;
  const student = user.role === "normal-student" || user.role === "advising-student";
  return hasEmailDomain(user.email, student ? "student" : "staff");
}
