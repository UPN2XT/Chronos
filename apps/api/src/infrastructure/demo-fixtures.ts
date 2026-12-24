import { emailDomain } from "./config.js";
import type { roles } from "../domains/accounts/policy.js";

export const demoSeedTag = "chronos-auth-demo-v1";
export type DemoUser = {
  key: string;
  role: (typeof roles)[number];
  name: string;
  /** Optional public login handle; internal fixture keys remain stable for seed ownership. */
  loginAlias?: string;
  /** Tagged legacy addresses that can be migrated in place to the current login. */
  legacyLoginAliases?: readonly string[];
  scheduleScenario?: "review-ready" | "draft" | "slot-assignment" | "deadline-reminder";
};

export const comparisonDemoStudent: DemoUser = {
  key: "advising-student-11",
  role: "advising-student",
  name: "Salma Nasser",
  scheduleScenario: "review-ready",
};

const financeStudentGivenNames = [
  "Yasmine",
  "Omar",
  "Nourhan",
  "Tarek",
  "Salma",
  "Karim",
  "Farah",
  "Amr",
  "Dina",
  "Hany",
  "Mariam",
  "Seif",
  "Laila",
  "Hossam",
  "Nada",
  "Malak",
  "Fady",
  "Rania",
  "Bassem",
  "Jana",
  "Youssef",
  "Reem",
  "Mina",
  "Habiba",
  "Khaled",
];
const financeStudentFamilyNames = ["Khalil", "El-Sayed", "Fathy", "Hassan"];

export const financeStudentFixtures: DemoUser[] = Array.from({ length: 100 }, (_, i) => {
  const number = i + 1;
  const suffix = String(number).padStart(3, "0");
  return {
    key: `finance-demo-student-${number}`,
    role: "advising-student",
    name: `${financeStudentGivenNames[i % financeStudentGivenNames.length]} ${financeStudentFamilyNames[Math.floor(i / financeStudentGivenNames.length)]}`,
    loginAlias: `finance-student-${suffix}`,
    legacyLoginAliases: [`finance-demo-student-${number}`],
  };
});

export const demoUsers: DemoUser[] = [
  { key: "normal-student", role: "normal-student", name: "Omar Ahmed" },
  ...(process.env.CHRONOS_DEMO_SWAP_FIXTURES === "true"
    ? [{ key: "normal-student-2", role: "normal-student" as const, name: "Mina Youssef" }]
    : []),
  ...(process.env.CHRONOS_DEMO_NONMATCHING_SWAP_FIXTURE === "true"
    ? [{ key: "normal-student-3", role: "normal-student" as const, name: "Hana Adel" }]
    : []),
  ...(process.env.CHRONOS_DEMO_MARKETPLACE_FIXTURES === "true"
    ? [
        {
          key: "marketplace-student-a",
          role: "normal-student" as const,
          name: "Layla Farouk",
        },
        {
          key: "marketplace-student-b",
          role: "normal-student" as const,
          name: "Youssef Mansour",
        },
        {
          key: "marketplace-student-c",
          role: "normal-student" as const,
          name: "Nour El-Din",
        },
      ]
    : []),
  { key: "advising-student", role: "advising-student", name: "Mohamed Salah" },
  { key: "advisor", role: "advisor", name: "Dr. Nadia Hassan" },
  { key: "coordinator", role: "coordinator", name: "Dr. Karim Mostafa" },
  { key: "administrator", role: "administrator", name: "Salma Adel" },
  ...[
    "Mariam El-Sayed",
    "Youssef Ali",
    "Nour Ibrahim",
    "Laila Samir",
    "Ahmed Tarek",
    "Farida Mahmoud",
    "Hana Khaled",
    "Adam Sherif",
    "Dina Hossam",
  ].map((name, i) => ({
    key: `advising-student-${i + 2}`,
    role: "advising-student" as const,
    name,
  })),
  { key: "advising-student-12", role: "advising-student", name: "Yara Hassan" },
  comparisonDemoStudent,
  {
    key: "advising-student-13",
    role: "advising-student",
    name: "Mariam Samir",
    scheduleScenario: "draft",
  },
  {
    key: "advising-student-14",
    role: "advising-student",
    name: "Rana Nabil",
    scheduleScenario: "slot-assignment",
  },
  // Probation warning examples; see accounts/demo-probation.ts.
  { key: "advising-student-15", role: "advising-student", name: "Rania Sobhy" },
  { key: "advising-student-16", role: "advising-student", name: "Karim Fawzy" },
  { key: "advising-student-17", role: "advising-student", name: "Dalia Fathy" },
  // Advising deadline reminder example; see provisionDemoDeadlineReminder.
  {
    key: "advising-student-18",
    role: "advising-student",
    name: "Hossam Reda",
    scheduleScenario: "deadline-reminder",
  },
  ...["Dr. Amr Farouk", "Dr. Manal Youssef", "Dr. Hany Adel", "Dr. Tamer Ibrahim"].map(
    (name, i) => ({ key: `advisor-${i + 2}`, role: "advisor" as const, name }),
  ),
  ...(process.env.VITEST || process.env.NODE_ENV === "test" ? [] : financeStudentFixtures),
];

export function demoEmail(fixture: Pick<DemoUser, "key" | "role">) {
  const alias = "loginAlias" in fixture ? fixture.loginAlias : undefined;
  return `${alias ?? fixture.key}@${emailDomain(fixture.role.endsWith("student") ? "student" : "staff")}`;
}

export function legacyDemoEmails(fixture: Pick<DemoUser, "legacyLoginAliases" | "role">) {
  const domain = emailDomain(fixture.role.endsWith("student") ? "student" : "staff");
  return (fixture.legacyLoginAliases ?? []).map((alias) => `${alias}@${domain}`);
}
