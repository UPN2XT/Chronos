import { demoInstallmentDates } from "./demo-installments.js";
import { createHash } from "node:crypto";
import type { Auth } from "../../infrastructure/auth.js";
import { demoSeedTag } from "../../infrastructure/demo-fixtures.js";
import { getTaggedDemoUsers } from "../../infrastructure/demo-users.js";
import { getStudentProfile } from "../accounts/service.js";
import { curriculumFixtures } from "../courses/curriculum-fixtures.js";
import { eligibilitySnapshotFromEvaluation } from "./extra-credit-hours.js";
import {
  DeferredCharge,
  ExtraHoursRequest,
  UniversityInstallment,
  WalletAccount,
  WalletTransaction,
} from "./model.js";
import { demoTermId } from "../terms/demo-terms.js";

/** Current-schema demo evidence from the canonical snapshot helper. */
function demoEligibilitySnapshot(requestedHours: number) {
  return eligibilitySnapshotFromEvaluation({
    academicStanding: "good-academic-standing",
    currentCreditHours: 20,
    standardAllowance: 30,
    graduatingWithinOneYear: false,
    maximumTotalHours: 33,
    requestedHours,
  });
}

const financeDemoStudentPrefix = "finance-demo-student-";
const financeCourseCodesByHours: readonly (readonly string[])[] = [
  ["CHEMp 102"],
  ["EDPT 201"],
  ["CSEN 503"],
  ["PHYS 101"],
  ["CSEN 501"],
  ["EDPT 201", "DMET 501"],
  ["MATH 203"],
  ["CSEN 601", "EDPT 201"],
  ["CSEN 501", "CSEN 503"],
];

function financeDemoNumber(key: string) {
  return Number(key.slice(financeDemoStudentPrefix.length));
}

function seedPaymentReference(key: string) {
  return `sandbox_${createHash("sha256").update(key).digest("hex").slice(0, 24)}`;
}

async function provisionBulkFinanceDemoRecord(
  studentUserId: string,
  studentKey: string,
  advisorUserId: string | undefined,
) {
  const index = financeDemoNumber(studentKey);
  const requestedHours = 2 + (index % 9);
  const pricePerHour = [75, 100, 125, 150][index % 4]!;
  const recordKind = index % 8;
  const status = (recordKind < 4 ? "paid" : recordKind < 6 ? "deferred" : "cancelled") as
    | "paid"
    | "deferred"
    | "cancelled";
  const paymentMethod = (index % 3 === 0 ? "gateway" : "wallet") as "wallet" | "gateway";
  const reversalType =
    status === "cancelled" ? (recordKind === 6 ? "refund" : "deferred-charge-cancellation") : null;
  const totalCost = requestedHours * pricePerHour;
  const legacyCourseCode = `DEMO ${500 + (index % 6)}`;
  const courses = financeCourseCodesByHours[index % financeCourseCodesByHours.length]!.map(
    (code) => {
      const course = curriculumFixtures.find((entry) => entry.code === code)!;
      return {
        courseCode: code,
        courseName: course.name,
        creditHours: course.creditHours,
        pricePerHour,
        subtotal: course.creditHours * pricePerHour,
      };
    },
  );
  const activeCourseCodes = courses.map((course) => course.courseCode);
  const demoKey = `bulk-finance-${index}`;
  const query = { studentUserId, seedTag: demoSeedTag, demoKey };
  const gatewayPaymentReference = seedPaymentReference(`bulk-payment:${index}`);
  const request = {
    ...query,
    advisorUserId: advisorUserId ?? null,
    academicTermId: demoTermId,
    status,
    courses,
    requestedHours,
    totalCost,
    eligibilitySnapshot: demoEligibilitySnapshot(requestedHours),
    approvedAt: new Date(`2026-${String(1 + (index % 11)).padStart(2, "0")}-15T09:00:00.000Z`),
    createdAt: new Date(`2026-${String(1 + (index % 11)).padStart(2, "0")}-14T09:00:00.000Z`),
    ...(status === "paid"
      ? {
          activatedAt: new Date(
            `2026-${String(1 + (index % 11)).padStart(2, "0")}-16T09:00:00.000Z`,
          ),
          activatedCreditHours: requestedHours,
          activeCourseCodes,
          paymentMethod,
          ...(paymentMethod === "gateway" ? { gatewayPaymentReference } : {}),
        }
      : status === "deferred"
        ? {}
        : {
            reversalType,
            cancelledAt: new Date(
              `2026-${String(1 + (index % 11)).padStart(2, "0")}-20T09:00:00.000Z`,
            ),
          }),
  };

  const savedRequest = await ExtraHoursRequest.findOneAndUpdate(
    query,
    { $setOnInsert: request },
    { upsert: true, returnDocument: "after", runValidators: true },
  );
  if (!savedRequest) throw new Error(`Bulk finance demo request ${demoKey} was not created.`);
  await ExtraHoursRequest.updateOne(
    { ...query, gatewayPaymentReference: `chronos-demo-bulk-gateway-${index}` },
    { $set: { gatewayPaymentReference } },
    { timestamps: false },
  );
  await ExtraHoursRequest.updateOne(
    { ...query, _id: savedRequest._id, "courses.courseCode": legacyCourseCode },
    {
      $set: {
        courses,
        ...(savedRequest.activeCourseCodes?.includes(legacyCourseCode)
          ? { activeCourseCodes }
          : {}),
      },
    },
    { runValidators: true, timestamps: false, overwriteImmutable: true },
  );
  await ExtraHoursRequest.updateOne(
    { _id: savedRequest._id, studentUserId },
    { $set: { status, reversalType } },
    { runValidators: true },
  );
  if (status === "paid" && paymentMethod === "wallet") {
    const transaction = await WalletTransaction.findOneAndUpdate(
      {
        userId: studentUserId,
        seedTag: demoSeedTag,
        type: "payment-debit",
        "related.id": savedRequest._id.toString(),
      },
      {
        $setOnInsert: {
          userId: studentUserId,
          seedTag: demoSeedTag,
          type: "payment-debit",
          amount: totalCost,
          occurredAt: savedRequest.activatedAt ?? new Date(),
          related: {
            type: "request",
            id: savedRequest._id.toString(),
            label: "Wallet payment for approved extra hours",
          },
          resultingBalance: 1000,
        },
      },
      { upsert: true, returnDocument: "after", runValidators: true },
    );
    if (!transaction) throw new Error(`Bulk finance demo payment ${demoKey} was not created.`);
    await ExtraHoursRequest.updateOne(
      { _id: savedRequest._id, studentUserId },
      { $set: { paymentTransactionId: transaction._id } },
    );
  }
  if (status === "cancelled" && reversalType === "refund" && paymentMethod === "wallet") {
    const transaction = await WalletTransaction.findOneAndUpdate(
      {
        userId: studentUserId,
        seedTag: demoSeedTag,
        type: "payment-debit",
        "related.id": savedRequest._id.toString(),
      },
      {
        $setOnInsert: {
          userId: studentUserId,
          seedTag: demoSeedTag,
          type: "payment-debit",
          amount: totalCost,
          occurredAt: savedRequest.createdAt ?? new Date(),
          related: {
            type: "request",
            id: savedRequest._id.toString(),
            label: "Wallet payment later refunded",
          },
          resultingBalance: 1000,
        },
      },
      { upsert: true, returnDocument: "after", runValidators: true },
    );
    if (!transaction) throw new Error(`Bulk finance demo refund ${demoKey} was not created.`);
    await ExtraHoursRequest.updateOne(
      { _id: savedRequest._id, studentUserId },
      { $set: { paymentTransactionId: transaction._id, paymentMethod: "wallet" } },
    );
  }
  if (status === "cancelled" && reversalType === "refund" && paymentMethod === "gateway") {
    await ExtraHoursRequest.updateOne(
      { _id: savedRequest._id, studentUserId },
      {
        $set: {
          paymentMethod: "gateway",
          gatewayPaymentReference: seedPaymentReference(`bulk-reversal:${index}`),
          activatedAt: savedRequest.activatedAt ?? savedRequest.createdAt ?? new Date(),
        },
      },
    );
  }
  if (status === "deferred" || reversalType === "deferred-charge-cancellation") {
    const dueOffsets = [-20, 15, 45, 90];
    const dueAt = new Date(Date.now() + dueOffsets[index % dueOffsets.length]! * 86_400_000);
    const installment = await UniversityInstallment.findOneAndUpdate(
      { studentUserId, seedTag: demoSeedTag, demoKey: `bulk-installment-${index}` },
      {
        $setOnInsert: {
          studentUserId,
          seedTag: demoSeedTag,
          demoKey: `bulk-installment-${index}`,
          dueAt,
          status: "upcoming",
        },
      },
      { upsert: true, returnDocument: "after", runValidators: true },
    );
    if (!installment) throw new Error(`Bulk finance installment ${demoKey} was not created.`);
    const charge = await DeferredCharge.findOneAndUpdate(
      { studentUserId, seedTag: demoSeedTag, requestId: savedRequest._id },
      {
        $setOnInsert: {
          studentUserId,
          seedTag: demoSeedTag,
          requestId: savedRequest._id,
          installmentId: installment._id,
          amount: totalCost,
          status: reversalType === "deferred-charge-cancellation" ? "cancelled" : "outstanding",
          confirmedAt: savedRequest.createdAt ?? new Date(),
        },
      },
      { upsert: true, returnDocument: "after", runValidators: true },
    );
    if (!charge) throw new Error(`Bulk finance charge ${demoKey} was not created.`);
    await ExtraHoursRequest.updateOne(
      { _id: savedRequest._id, studentUserId },
      { $set: { deferredChargeId: charge._id } },
    );
  }
}

/**
 * Idempotently attach the fixture eligibility snapshot to a known tagged demo
 * ExtraHoursRequest. Does not touch untagged/unknown legacy records.
 */
async function ensureTaggedDemoEligibilitySnapshot(
  query: { studentUserId: string; seedTag: string; demoKey: string },
  requestedHours: number,
) {
  await ExtraHoursRequest.updateOne(
    {
      ...query,
      $or: [{ eligibilitySnapshot: null }, { eligibilitySnapshot: { $exists: false } }],
    },
    {
      $set: {
        requestedHours,
        eligibilitySnapshot: demoEligibilitySnapshot(requestedHours),
      },
    },
    { overwriteImmutable: true, runValidators: true },
  );
}

/**
 * Approved requests that the demo Advisor requested, so the Advisor's
 * "Request cancellation" action can be performed live. One gateway-paid request and one
 * unpaid deferred request. The gateway payment leaves the wallet ledger unchanged.
 * Cleanup is covered by the seedTag deletes in provisionDemoWallets.
 */
const reversalDemoStudentKey = "advising-student-16";

async function provisionReversalDemoRequests(studentUserId: string, advisorUserId: string) {
  const profile = await getStudentProfile(studentUserId);
  if (profile?.assignedAdvisorId !== advisorUserId) {
    throw new Error("Demo student must be assigned to the demo Advisor.");
  }

  const paidQuery = {
    studentUserId,
    seedTag: demoSeedTag,
    demoKey: "reversal-paid-gateway",
  };
  const gatewayPaymentReference = seedPaymentReference(`reversal-payment:${studentUserId}`);
  await ExtraHoursRequest.updateOne(
    paidQuery,
    {
      $setOnInsert: {
        ...paidQuery,
        advisorUserId,
        academicTermId: demoTermId,
        status: "paid",
        courses: [
          {
            courseCode: "CSEN 503",
            courseName: "Operating Systems",
            creditHours: 6,
            pricePerHour: 100,
            subtotal: 600,
          },
        ],
        requestedHours: 6,
        totalCost: 600,
        eligibilitySnapshot: demoEligibilitySnapshot(6),
        approvedAt: new Date("2026-11-02T09:00:00.000Z"),
        paymentMethod: "gateway",
        gatewayPaymentReference,
        activatedAt: new Date("2026-11-03T10:00:00.000Z"),
        activatedCreditHours: 6,
        activeCourseCodes: ["CSEN 503"],
        createdAt: new Date("2026-11-02T08:30:00.000Z"),
      },
    },
    { upsert: true, runValidators: true },
  );
  await ExtraHoursRequest.updateOne(
    { ...paidQuery, gatewayPaymentReference: `chronos-demo-reversal-paid-${studentUserId}` },
    { $set: { gatewayPaymentReference } },
    { timestamps: false },
  );

  const installmentQuery = {
    studentUserId,
    seedTag: demoSeedTag,
    demoKey: "reversal-next",
  };
  await UniversityInstallment.updateOne(
    installmentQuery,
    {
      $setOnInsert: {
        ...installmentQuery,
        dueAt: demoInstallmentDates().next,
        status: "upcoming",
      },
    },
    { upsert: true, runValidators: true },
  );
  const installment = await UniversityInstallment.findOne(installmentQuery).lean();
  if (!installment) throw new Error("Demo deferred request requires an installment.");

  const deferredQuery = {
    studentUserId,
    seedTag: demoSeedTag,
    demoKey: "reversal-deferred",
  };
  const deferredRequest = await ExtraHoursRequest.findOneAndUpdate(
    deferredQuery,
    {
      $setOnInsert: {
        ...deferredQuery,
        advisorUserId,
        academicTermId: demoTermId,
        status: "deferred",
        courses: [
          {
            courseCode: "MATH 502",
            courseName: "Probability and Statistics",
            creditHours: 4,
            pricePerHour: 100,
            subtotal: 400,
          },
        ],
        requestedHours: 4,
        totalCost: 400,
        eligibilitySnapshot: demoEligibilitySnapshot(4),
        approvedAt: new Date("2026-11-04T09:00:00.000Z"),
        activatedAt: new Date("2026-11-05T09:00:00.000Z"),
        activatedCreditHours: 4,
        activeCourseCodes: ["MATH 502"],
        createdAt: new Date("2026-11-04T08:30:00.000Z"),
      },
    },
    { upsert: true, returnDocument: "after", runValidators: true },
  );
  if (!deferredRequest) throw new Error("Demo deferred request was not created.");
  await DeferredCharge.updateOne(
    { studentUserId, seedTag: demoSeedTag, requestId: deferredRequest._id },
    {
      $setOnInsert: {
        studentUserId,
        seedTag: demoSeedTag,
        requestId: deferredRequest._id,
        installmentId: installment._id,
        amount: deferredRequest.totalCost,
        status: "outstanding",
        confirmedAt: new Date("2026-11-05T09:00:00.000Z"),
      },
    },
    { upsert: true, runValidators: true },
  );
  const deferredCharge = await DeferredCharge.findOne({
    studentUserId,
    seedTag: demoSeedTag,
    requestId: deferredRequest._id,
  }).lean();
  if (!deferredCharge) throw new Error("Demo deferred charge was not found.");
  await ExtraHoursRequest.updateOne(
    { _id: deferredRequest._id, studentUserId },
    { $set: { deferredChargeId: deferredCharge._id } },
  );
}

export async function provisionDemoWallets(auth: Auth, mode: "create" | "delete") {
  if (mode === "create")
    await Promise.all([
      ExtraHoursRequest.init(),
      UniversityInstallment.init(),
      DeferredCharge.init(),
    ]);
  const demoUsers = await getTaggedDemoUsers(auth);
  const demoAdvisorId = demoUsers.find(({ fixture }) => fixture.key === "advisor")?.user.id;
  for (const { fixture, user } of demoUsers) {
    if (fixture.role !== "advising-student") continue;

    if (mode === "delete") {
      await WalletTransaction.deleteMany({ userId: user.id, seedTag: demoSeedTag });
      await WalletAccount.deleteMany({ userId: user.id, seedTag: demoSeedTag });
      await DeferredCharge.deleteMany({ studentUserId: user.id, seedTag: demoSeedTag });
      await ExtraHoursRequest.deleteMany({ studentUserId: user.id, seedTag: demoSeedTag });
      await UniversityInstallment.deleteMany({ studentUserId: user.id, seedTag: demoSeedTag });
      continue;
    }

    if (fixture.key.startsWith(financeDemoStudentPrefix)) {
      await provisionBulkFinanceDemoRecord(user.id, fixture.key, demoAdvisorId);
      continue;
    }

    const gatewayStudent = fixture.key === "advising-student-12";
    const startingCredit = fixture.key === "advising-student" ? 1750 : gatewayStudent ? 250 : 1200;
    const endingBalance = fixture.key === "advising-student" ? 1000 : gatewayStudent ? 250 : 450;
    const accountExists = await WalletAccount.exists({ userId: user.id });
    const transactions = gatewayStudent
      ? ([
          {
            userId: user.id,
            seedTag: demoSeedTag,
            type: "refund-credit",
            amount: startingCredit,
            occurredAt: new Date("2026-11-07T08:30:00.000Z"),
            related: {
              type: "payment",
              id: "GATEWAY-WALLET-CREDIT",
              label: "Refund credit",
            },
            resultingBalance: startingCredit,
          },
        ] as const)
      : ([
          {
            userId: user.id,
            seedTag: demoSeedTag,
            type: "refund-credit",
            amount: startingCredit,
            occurredAt: new Date("2026-09-29T08:30:00.000Z"),
            related: {
              type: "request",
              id: `REQ-EH-${fixture.key.toUpperCase()}`,
              label: "Cancelled extra-hours request refund",
            },
            resultingBalance: startingCredit,
          },
          {
            userId: user.id,
            seedTag: demoSeedTag,
            type: "payment-debit",
            amount: 750,
            occurredAt: new Date("2026-10-02T11:15:00.000Z"),
            related: {
              type: "payment",
              id: `PAY-${fixture.key.toUpperCase()}`,
              label: "Wallet payment for approved extra hours",
            },
            resultingBalance: endingBalance,
          },
        ] as const);
    for (const transaction of transactions) {
      await WalletTransaction.updateOne(
        {
          userId: user.id,
          seedTag: demoSeedTag,
          type: transaction.type,
        },
        accountExists ? { $setOnInsert: transaction } : { $set: transaction },
        { upsert: true, runValidators: true },
      );
    }
    await WalletAccount.updateOne(
      { userId: user.id },
      {
        $setOnInsert: {
          userId: user.id,
          seedTag: demoSeedTag,
          balance: endingBalance,
        },
      },
      { upsert: true, runValidators: true },
    );

    if (fixture.key === "advising-student") {
      const installments = [
        { demoKey: "next", dueAt: demoInstallmentDates().next },
        { demoKey: "following", dueAt: demoInstallmentDates().following },
      ];
      for (const installment of installments) {
        await UniversityInstallment.updateOne(
          { studentUserId: user.id, seedTag: demoSeedTag, demoKey: installment.demoKey },
          { $setOnInsert: { ...installment, studentUserId: user.id, seedTag: demoSeedTag } },
          { upsert: true, runValidators: true },
        );
      }
      const deferredChoiceQuery = {
        studentUserId: user.id,
        seedTag: demoSeedTag,
        demoKey: "approved-deferred-choice",
      };
      await ExtraHoursRequest.updateOne(
        deferredChoiceQuery,
        {
          $setOnInsert: {
            ...deferredChoiceQuery,
            academicTermId: demoTermId,
            status: "awaiting-payment-choice",
            courses: [
              {
                courseCode: "CSEN 501",
                courseName: "Data Base I",
                creditHours: 6,
                pricePerHour: 100,
                subtotal: 600,
              },
              {
                courseCode: "MATH 501",
                courseName: "Mathematics V (Discrete Math)",
                creditHours: 4,
                pricePerHour: 100,
                subtotal: 400,
              },
            ],
            requestedHours: 10,
            totalCost: 1000,
            eligibilitySnapshot: demoEligibilitySnapshot(10),
            approvedAt: new Date("2026-10-30T10:00:00.000Z"),
          },
        },
        { upsert: true, runValidators: true },
      );
      await ensureTaggedDemoEligibilitySnapshot(deferredChoiceQuery, 10);

      const stripeRetryQuery = {
        studentUserId: user.id,
        seedTag: demoSeedTag,
        demoKey: "approved-stripe-retry",
      };
      await ExtraHoursRequest.updateOne(
        stripeRetryQuery,
        {
          $setOnInsert: {
            ...stripeRetryQuery,
            academicTermId: demoTermId,
            status: "awaiting-payment-choice",
            courses: [
              {
                courseCode: "CSEN 503",
                courseName: "Operating Systems",
                creditHours: 6,
                pricePerHour: 100,
                subtotal: 600,
              },
            ],
            requestedHours: 6,
            totalCost: 600,
            eligibilitySnapshot: demoEligibilitySnapshot(6),
            approvedAt: new Date("2026-11-06T11:00:00.000Z"),
            gatewayPaymentStatus: "cancelled",
            gatewayPaymentAttempts: 1,
          },
        },
        { upsert: true, runValidators: true },
      );
      await ensureTaggedDemoEligibilitySnapshot(stripeRetryQuery, 6);

      const installmentChoiceQuery = {
        studentUserId: user.id,
        seedTag: demoSeedTag,
        demoKey: "approved-installment-choice",
      };
      await ExtraHoursRequest.updateOne(
        installmentChoiceQuery,
        {
          $setOnInsert: {
            ...installmentChoiceQuery,
            academicTermId: demoTermId,
            status: "awaiting-payment-choice",
            courses: [
              {
                courseCode: "MATH 502",
                courseName: "Probability and Statistics",
                creditHours: 4,
                pricePerHour: 100,
                subtotal: 400,
              },
            ],
            requestedHours: 4,
            totalCost: 400,
            eligibilitySnapshot: demoEligibilitySnapshot(4),
            approvedAt: new Date("2026-11-06T12:00:00.000Z"),
          },
        },
        { upsert: true, runValidators: true },
      );
      await ensureTaggedDemoEligibilitySnapshot(installmentChoiceQuery, 4);

      const paidTransaction = await WalletTransaction.findOne({
        userId: user.id,
        seedTag: demoSeedTag,
        type: "payment-debit",
      }).lean();
      if (!paidTransaction)
        throw new Error("Demo paid request requires its linked wallet transaction.");
      const historyPaidQuery = {
        studentUserId: user.id,
        seedTag: demoSeedTag,
        demoKey: "history-paid",
      };
      const paidRequest = await ExtraHoursRequest.findOneAndUpdate(
        historyPaidQuery,
        {
          $setOnInsert: {
            ...historyPaidQuery,
            academicTermId: demoTermId,
            status: "paid",
            courses: [
              {
                courseCode: "CSEN 502",
                courseName: "Theory of Computation",
                creditHours: 5,
                pricePerHour: 150,
                subtotal: 750,
              },
            ],
            requestedHours: 5,
            totalCost: 750,
            eligibilitySnapshot: demoEligibilitySnapshot(5),
            approvedAt: new Date("2026-09-30T09:00:00.000Z"),
            activatedAt: new Date("2026-10-02T11:15:00.000Z"),
            activatedCreditHours: 5,
            activeCourseCodes: ["CSEN 502"],
            paymentMethod: "wallet",
            paymentTransactionId: paidTransaction._id,
            createdAt: new Date("2026-09-29T09:00:00.000Z"),
          },
        },
        { upsert: true, returnDocument: "after", runValidators: true },
      );
      if (!paidRequest) throw new Error("Paid demo request was not created.");
      await ensureTaggedDemoEligibilitySnapshot(historyPaidQuery, 5);
      await WalletTransaction.updateOne(
        { _id: paidTransaction._id, userId: user.id, seedTag: demoSeedTag },
        {
          $set: {
            "related.type": "request",
            "related.id": paidRequest._id.toString(),
          },
        },
      );
      const nextInstallment = await UniversityInstallment.findOne({
        studentUserId: user.id,
        seedTag: demoSeedTag,
        demoKey: "next",
      }).lean();
      if (!nextInstallment)
        throw new Error("Deferred demo request requires an upcoming installment.");

      const historyDeferredQuery = {
        studentUserId: user.id,
        seedTag: demoSeedTag,
        demoKey: "history-deferred",
      };
      const deferredRequest = await ExtraHoursRequest.findOneAndUpdate(
        historyDeferredQuery,
        {
          $setOnInsert: {
            ...historyDeferredQuery,
            academicTermId: demoTermId,
            status: "deferred",
            courses: [
              {
                courseCode: "MATH 501",
                courseName: "Mathematics V (Discrete Math)",
                creditHours: 6,
                pricePerHour: 100,
                subtotal: 600,
              },
            ],
            requestedHours: 6,
            totalCost: 600,
            eligibilitySnapshot: demoEligibilitySnapshot(6),
            approvedAt: new Date("2026-10-04T09:00:00.000Z"),
            activatedAt: new Date("2026-10-05T09:00:00.000Z"),
            activatedCreditHours: 6,
            activeCourseCodes: ["MATH 501"],
            createdAt: new Date("2026-10-03T09:00:00.000Z"),
          },
        },
        { upsert: true, returnDocument: "after", runValidators: true },
      );
      if (!deferredRequest) throw new Error("Deferred demo request was not created.");
      await ensureTaggedDemoEligibilitySnapshot(historyDeferredQuery, 6);
      await DeferredCharge.updateOne(
        { studentUserId: user.id, seedTag: demoSeedTag, requestId: deferredRequest._id },
        {
          $setOnInsert: {
            studentUserId: user.id,
            seedTag: demoSeedTag,
            requestId: deferredRequest._id,
            installmentId: nextInstallment._id,
            amount: deferredRequest.totalCost,
            status: "outstanding",
            confirmedAt: new Date("2026-10-05T09:00:00.000Z"),
          },
        },
        { upsert: true, runValidators: true },
      );
      const deferredCharge = await DeferredCharge.findOne({
        studentUserId: user.id,
        seedTag: demoSeedTag,
        requestId: deferredRequest._id,
      }).lean();
      if (!deferredCharge) throw new Error("Deferred demo charge was not found.");
      await ExtraHoursRequest.updateOne(
        { _id: deferredRequest._id, studentUserId: user.id },
        { $set: { deferredChargeId: deferredCharge._id } },
      );
    }

    if (gatewayStudent) {
      await UniversityInstallment.updateOne(
        { studentUserId: user.id, seedTag: demoSeedTag, demoKey: "gateway-next" },
        {
          $setOnInsert: {
            studentUserId: user.id,
            seedTag: demoSeedTag,
            demoKey: "gateway-next",
            dueAt: demoInstallmentDates().next,
            status: "upcoming",
          },
        },
        { upsert: true, runValidators: true },
      );
      const gatewayChoiceQuery = {
        studentUserId: user.id,
        seedTag: demoSeedTag,
        demoKey: "gateway-gateway-choice",
      };
      await ExtraHoursRequest.updateOne(
        gatewayChoiceQuery,
        {
          $setOnInsert: {
            ...gatewayChoiceQuery,
            academicTermId: demoTermId,
            status: "awaiting-payment-choice",
            courses: [
              {
                courseCode: "CSEN 502",
                courseName: "Theory of Computation",
                creditHours: 6,
                pricePerHour: 100,
                subtotal: 600,
              },
            ],
            requestedHours: 6,
            totalCost: 600,
            eligibilitySnapshot: demoEligibilitySnapshot(6),
            approvedAt: new Date("2026-11-06T10:00:00.000Z"),
            gatewayPaymentStatus: "cancelled",
            gatewayPaymentAttempts: 1,
          },
        },
        { upsert: true, runValidators: true },
      );
      await ensureTaggedDemoEligibilitySnapshot(gatewayChoiceQuery, 6);
      await ExtraHoursRequest.updateOne(
        {
          ...gatewayChoiceQuery,
          gatewayPaymentAttempts: { $exists: false },
          gatewayPaymentStatus: null,
        },
        { $set: { gatewayPaymentStatus: "cancelled", gatewayPaymentAttempts: 1 } },
        { runValidators: true },
      );

      const failedGatewayQuery = {
        studentUserId: user.id,
        seedTag: demoSeedTag,
        demoKey: "gateway-gateway-failed-attempt",
      };
      await ExtraHoursRequest.updateOne(
        failedGatewayQuery,
        {
          $setOnInsert: {
            ...failedGatewayQuery,
            academicTermId: demoTermId,
            status: "awaiting-payment-choice",
            courses: [
              {
                courseCode: "CSEN 502",
                courseName: "Theory of Computation",
                creditHours: 6,
                pricePerHour: 100,
                subtotal: 600,
              },
            ],
            requestedHours: 6,
            totalCost: 600,
            eligibilitySnapshot: demoEligibilitySnapshot(6),
            approvedAt: new Date("2026-11-07T10:00:00.000Z"),
            gatewayPaymentStatus: "failed",
            gatewayPaymentAttempts: 1,
          },
        },
        { upsert: true, runValidators: true },
      );
      await ensureTaggedDemoEligibilitySnapshot(failedGatewayQuery, 6);
    }

    // Without a tagged demo Advisor (for example, an occupied untagged email), the reversal
    // example is skipped, as the other demo helpers do, instead of failing the whole seed.
    if (fixture.key === reversalDemoStudentKey && demoAdvisorId) {
      await provisionReversalDemoRequests(user.id, demoAdvisorId);
    }
  }
}
