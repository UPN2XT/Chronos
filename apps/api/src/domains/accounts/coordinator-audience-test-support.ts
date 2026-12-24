import { AccountIdentity } from "./model.js";
import { createAdvisorFixture, createStudentFixture } from "./test-support.js";

/**
 * Test fixture only: the notification audience. Two active coordinators must each be
 * notified; the inactive coordinator, advisors, students and administrator must not.
 */
export async function createCoordinatorNoticeAudienceFixture(label: string) {
  const coordinatorIds = [
    await createAdvisorFixture(`${label} Coordinator A`, { role: "coordinator" }),
    await createAdvisorFixture(`${label} Coordinator B`, { role: "coordinator" }),
  ];
  const inactiveCoordinatorId = await createAdvisorFixture(`${label} Inactive Coordinator`, {
    role: "coordinator",
    active: false,
  });
  const advisorUserId = await createAdvisorFixture(`${label} Advisor`);
  const otherAdvisorUserId = await createAdvisorFixture(`${label} Other Advisor`);
  const administrator = await AccountIdentity.create({
    name: `${label} Administrator`,
    email: `admin.${label.toLowerCase().replaceAll(/[^a-z\d]/g, "")}@chronos.example`,
    role: "administrator",
    active: true,
  });
  const studentUserId = await createStudentFixture({
    name: `${label} Student`,
    assignedAdvisorId: advisorUserId,
  });
  return {
    coordinatorIds,
    inactiveCoordinatorId,
    advisorUserId,
    otherAdvisorUserId,
    administratorId: administrator._id.toString(),
    studentUserId,
  };
}
