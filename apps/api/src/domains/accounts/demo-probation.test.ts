import { describe, expect, it } from "vitest";
import {
  demoProbationScenarios,
  demoProbationTermIdentities,
  demoProbationTermKeys,
  type DemoProbationTermKey,
} from "./demo-probation.js";
import { probationWarningTermIds } from "./probation-policy.js";

// Start dates of the historical terms that the transcript demo seeds.
const demoTermStarts: Record<DemoProbationTermKey, Date> = {
  "winter-2024": new Date("2024-09-01T00:00:00Z"),
  "winter-2025": new Date("2025-09-01T00:00:00Z"),
  "spring-2026": new Date("2026-02-01T00:00:00Z"),
};

const demoTerms = demoProbationTermKeys.map((key) => ({
  id: key,
  season: demoProbationTermIdentities[key].season,
  startsAt: demoTermStarts[key],
}));

describe("Demo probation warning examples", () => {
  it.each(demoProbationScenarios.map((scenario) => [scenario.studentKey, scenario] as const))(
    "%s queues warnings only for the second consecutive probation term",
    (_studentKey, scenario) => {
      const history = scenario.recordings.map((recording) => ({
        academicTermId: recording.term,
        standing: recording.standing,
      }));

      expect(probationWarningTermIds(history, demoTerms)).toEqual(scenario.expectedWarningTerms);
    },
  );

  it("records the pair of students out of order and the third student's run of three", () => {
    const [outOfOrderLater, outOfOrderEarlier, thirdTerm] = demoProbationScenarios;

    expect(outOfOrderLater?.recordings.map((recording) => recording.term)).toEqual([
      "spring-2026",
      "winter-2025",
    ]);
    expect(outOfOrderEarlier?.recordings.map((recording) => recording.term)).toEqual([
      "winter-2025",
      "winter-2024",
    ]);
    expect(thirdTerm?.recordings).toHaveLength(3);
    expect(thirdTerm?.expectedWarningTerms).toEqual(["winter-2025"]);
  });
});
