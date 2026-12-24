import type { OpenAPIRegistry } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";

export const walletTransactionTypeSchema = z.enum(["refund-credit", "payment-debit"]);

export const walletTransactionSchema = z.object({
  id: z.string(),
  type: walletTransactionTypeSchema,
  amount: z.number().positive(),
  occurredAt: z.iso.datetime(),
  related: z.object({
    type: z.enum(["request", "payment"]),
    id: z.string(),
    label: z.string(),
  }),
  resultingBalance: z.number().nonnegative(),
});

export const walletSummarySchema = z.object({
  balance: z.number().nonnegative(),
  currency: z.literal("EGP"),
  transactions: z.array(walletTransactionSchema),
});
export type WalletSummary = z.infer<typeof walletSummarySchema>;

export const approvedExtraHoursRequestSchema = z.object({
  id: z.string(),
  academicTermId: z.string(),
  courses: z.array(
    z.object({
      courseCode: z.string(),
      courseName: z.string(),
      creditHours: z.number().positive(),
      pricePerHour: z.number().nonnegative(),
      subtotal: z.number().nonnegative(),
    }),
  ),
  totalCost: z.number().nonnegative(),
  approvedAt: z.iso.datetime(),
  nextInstallment: z.object({ id: z.string(), dueAt: z.iso.datetime() }).nullable(),
  gatewayPaymentStatus: z.enum(["failed", "cancelled"]).nullable(),
  gatewayCheckoutPending: z.boolean().optional(),
});
export const approvedExtraHoursRequestsSchema = z.array(approvedExtraHoursRequestSchema);
export const deferredExtraHoursSchema = z.object({
  requestId: z.string(),
  chargeId: z.string(),
  installmentId: z.string(),
  installmentDueAt: z.iso.datetime(),
  amount: z.number().nonnegative(),
  confirmedAt: z.iso.datetime(),
  activatedCourses: z.array(z.string()),
});
export const paidExtraHoursSchema = z.object({
  requestId: z.string(),
  paymentMethod: z.enum(["wallet", "gateway"]),
  paymentTransactionId: z.string().nullable(),
  gatewayPaymentReference: z.string().nullable(),
  amount: z.number().nonnegative(),
  paidAt: z.iso.datetime(),
  resultingBalance: z.number().nonnegative().nullable(),
  activatedCourses: z.array(z.string()),
});
export const stripeCheckoutSchema = z.object({
  requestId: z.string(),
  checkoutUrl: z.url(),
  checkoutSessionId: z.string().startsWith("cs_test_"),
});
export const stripeCheckoutStatusSchema = z.object({
  requestId: z.string(),
  checkoutStatus: z.enum(["open", "processing", "paid", "cancelled", "inactive", "unavailable"]),
});
const stripeCheckoutStatusesSchema = z.array(stripeCheckoutStatusSchema);
export const stripeCheckoutCancelSchema = stripeCheckoutStatusSchema.extend({
  cancelled: z.boolean(),
});
export const payExtraHoursResultSchema = z.union([
  paidExtraHoursSchema,
  stripeCheckoutSchema,
  stripeCheckoutStatusSchema,
]);
export const extraHoursPaymentReceiptSchema = z.object({
  type: z.literal("payment-receipt"),
  requestId: z.string(),
  amount: z.number().nonnegative(),
  paymentMethod: z.enum(["wallet", "gateway"]),
  transactionReference: z.string().min(1),
  paidAt: z.iso.datetime(),
  courses: z.array(z.object({ courseCode: z.string(), courseName: z.string() })),
});
export const extraHoursDeferredConfirmationSchema = z.object({
  type: z.literal("deferred-payment-confirmation"),
  requestId: z.string(),
  amountDue: z.number().nonnegative(),
  installmentId: z.string(),
  installmentDueAt: z.iso.datetime(),
  confirmationDate: z.iso.datetime(),
  courses: z.array(z.object({ courseCode: z.string(), courseName: z.string() })),
});
export const extraHoursReceiptSchema = z.discriminatedUnion("type", [
  extraHoursPaymentReceiptSchema,
  extraHoursDeferredConfirmationSchema,
]);
export const extraHoursReceiptParamsSchema = z.object({
  id: z.string().regex(/^[a-f\d]{24}$/i),
});
export const deferExtraHoursParamsSchema = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) });
export const payExtraHoursParamsSchema = deferExtraHoursParamsSchema;
export const payExtraHoursBodySchema = z.strictObject({
  method: z.enum(["wallet", "gateway"]),
});

export const extraCreditCourseQuoteSchema = z.object({
  courseCode: z.string(),
  courseName: z.string(),
  creditHours: z.number().int().positive(),
  classification: z.enum(["repeated", "new"]),
  pricePerHour: z.number().int().nonnegative(),
  subtotal: z.number().int().nonnegative(),
});

export const extraCreditHoursContextSchema = z.object({
  studentId: z.string(),
  academicStanding: z.enum(["good-academic-standing", "probation"]).nullable(),
  currentCreditHours: z.number().int().nonnegative(),
  standardAllowance: z.number().int().positive().nullable(),
  graduatingWithinOneYear: z.boolean(),
  maximumTotalHours: z.number().int().positive().nullable(),
  blockedReason: z.string().nullable(),
  courses: z.array(extraCreditCourseQuoteSchema),
});

export const createExtraCreditHoursRequestSchema = z
  .strictObject({
    studentId: z
      .string()
      .trim()
      .regex(/^[a-f\d]{24}$/i, "Select an advising student."),
    courseCodes: z.array(z.string().trim().min(1).max(32)).min(1),
    requestedHours: z.number().int().positive(),
  })
  .refine(
    (input) =>
      new Set(input.courseCodes.map((code) => code.toUpperCase())).size ===
      input.courseCodes.length,
    {
      message: "Selected courses must be unique.",
    },
  );

export const extraCreditHoursRequestSchema = z.object({
  id: z.string(),
  studentId: z.string(),
  advisorId: z.string(),
  academicTermId: z.string(),
  status: z.literal("pending"),
  requestedHours: z.number().int().positive(),
  courses: z.array(extraCreditCourseQuoteSchema),
  totalCost: z.number().int().nonnegative(),
  currentCreditHours: z.number().int().nonnegative(),
  maximumTotalHours: z.number().int().positive(),
  submittedAt: z.iso.datetime(),
});

const blankToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

export const extraHoursDecisionSchema = z.enum(["pending", "approved", "rejected"], {
  error: "Select a Coordinator decision.",
});
export const extraHoursDecisionActionSchema = z.enum(["approved", "rejected"], {
  error: "Select approve or reject.",
});
export const extraHoursResponseNoteSchema = z
  .string()
  .trim()
  .min(1, "Enter a response note.")
  .max(500, "Enter a response note of at most 500 characters.");
export const extraHoursDecisionParamsSchema = z.object({
  id: z.string().regex(/^[a-f\d]{24}$/i, "Invalid extra-hours request identifier."),
});
export const extraHoursDecisionBodySchema = z.strictObject({
  decision: extraHoursDecisionActionSchema,
  responseNote: extraHoursResponseNoteSchema,
});
export const extraHoursSettlementOptionSchema = z.enum(["pay-now", "next-installment"], {
  error: "Select a settlement option.",
});
export const extraHoursSettlementStatusSchema = z.enum(["outstanding", "settled", "cancelled"], {
  error: "Select a settlement status.",
});

export const extraHoursRequestHistorySchema = z.object({
  status: z.enum([
    "pending",
    "awaiting-payment-choice",
    "paid",
    "deferred",
    "failed",
    "cancelled",
    "refunded",
    "rejected",
    "withdrawn",
  ]),
  decision: z.object({
    result: z.enum(["pending", "approved", "rejected", "withdrawn"]),
    decidedAt: z.iso.datetime().nullable(),
    responseNote: z.string().nullable(),
  }),
  events: z.array(
    z.object({
      kind: z.enum([
        "withdrawn",
        "awaiting-payment-choice",
        "gateway-payment-failed",
        "gateway-payment-cancelled",
        "paid",
        "deferred",
        "cancelled",
        "refunded",
      ]),
      occurredAt: z.iso.datetime().nullable(),
    }),
  ),
});
export type ExtraHoursRequestHistory = z.infer<typeof extraHoursRequestHistorySchema>;

export const myExtraHoursHistoryRecordSchema = z.object({
  id: z.string(),
  academicTermId: z.string(),
  status: z.enum([
    "pending",
    "awaiting-payment-choice",
    "deferred",
    "paid",
    "rejected",
    "withdrawn",
    "cancelled",
  ]),
  settlementOption: extraHoursSettlementOptionSchema.nullable(),
  paymentMethod: z.enum(["wallet", "gateway"]).nullable(),
  settlementStatus: extraHoursSettlementStatusSchema.nullable(),
  courses: z.array(
    z.object({
      courseCode: z.string(),
      courseName: z.string(),
      creditHours: z.number().positive(),
      pricePerHour: z.number().nonnegative(),
      subtotal: z.number().nonnegative(),
    }),
  ),
  totalCost: z.number().nonnegative(),
  approvedAt: z.iso.datetime().nullable(),
  submittedAt: z.iso.datetime(),
  requestHistory: extraHoursRequestHistorySchema,
});
export const myExtraHoursHistorySchema = z.array(myExtraHoursHistoryRecordSchema);

const mongoObjectIdString = z
  .string()
  .trim()
  .regex(/^[a-f\d]{24}$/i, "Enter a valid reference identifier.");

export const extraHoursFinancialRecordCourseSchema = z.object({
  courseCode: z.string(),
  courseName: z.string(),
  creditHours: z.number().positive(),
  pricePerHour: z.number().nonnegative(),
  subtotal: z.number().nonnegative(),
});

export const extraHoursFinancialRecordSchema = z.object({
  requestId: z.string(),
  student: z.object({
    id: z.string(),
    fullName: z.string(),
    studentId: z.string(),
  }),
  amount: z.number().nonnegative(),
  status: z.enum(["deferred", "paid", "cancelled"]),
  settlementOption: extraHoursSettlementOptionSchema,
  paymentMethod: z.enum(["wallet", "gateway"]).nullable(),
  settlementStatus: extraHoursSettlementStatusSchema.nullable(),
  transactionReference: z.string().nullable(),
  deferredChargeReference: z.string().nullable(),
  recordedAt: z.iso.datetime(),
  // Present only when an Advisor has asked the Coordinator to reverse the request.
  reversalRequestedAt: z.iso.datetime().optional(),
});
export const extraHoursFinancialRecordsSchema = z.array(extraHoursFinancialRecordSchema);

export const financeSummaryAgingBucketIdSchema = z.enum([
  "overdue",
  "within-30-days",
  "days-31-60",
  "beyond-60-days",
]);

export const extraHoursFinanceSummaryAgingBucketSchema = z.object({
  bucket: financeSummaryAgingBucketIdSchema,
  students: z.number().int().nonnegative(),
  amount: z.number().nonnegative(),
});

export const extraHoursFinanceSummaryRepeatDeferrerSchema = z.object({
  studentId: z.string(),
  fullName: z.string(),
  outstandingCharges: z.number().int().positive(),
  outstandingAmount: z.number().nonnegative(),
});

export const extraHoursFinanceTermReferenceSchema = z.object({
  id: z.string(),
  name: z.string(),
  academicYear: z.string(),
  season: z.enum(["winter", "spring", "summer"]),
});

/**
 * Per-term extra-hours money movement. `billedTotal` is the disjoint sum of every bucket below,
 * so each term reconciles against its own financial records at any point in time (Q1 identity).
 */
export const extraHoursFinanceSummarySchema = z.object({
  termId: z.string(),
  billedTotal: z.number().nonnegative(),
  collected: z.object({
    wallet: z.number().nonnegative(),
    gateway: z.number().nonnegative(),
    viaInstallment: z.number().nonnegative(),
  }),
  outstandingDeferred: z.object({
    students: z.number().int().nonnegative(),
    amount: z.number().nonnegative(),
  }),
  refunded: z.object({
    count: z.number().int().nonnegative(),
    amount: z.number().nonnegative(),
  }),
  chargeCancelled: z.object({
    count: z.number().int().nonnegative(),
    amount: z.number().nonnegative(),
  }),
  failedGatewayAttempts: z.object({
    count: z.number().int().nonnegative(),
    attemptedAmount: z.number().nonnegative(),
  }),
  awaitingSettlement: z.object({
    requests: z.number().int().nonnegative(),
    amount: z.number().nonnegative(),
  }),
  aging: z.array(extraHoursFinanceSummaryAgingBucketSchema),
  repeatDeferrers: z.array(extraHoursFinanceSummaryRepeatDeferrerSchema),
});

export const extraHoursFinanceSummaryResponseSchema = z.object({
  terms: z.array(extraHoursFinanceTermReferenceSchema),
  selectedTermId: z.string(),
  summary: extraHoursFinanceSummarySchema,
});
export type ExtraHoursFinanceSummaryResponse = z.infer<
  typeof extraHoursFinanceSummaryResponseSchema
>;

export const extraHoursFinanceSummaryQuerySchema = z
  .object({
    termId: z.preprocess(blankToUndefined, mongoObjectIdString.optional()),
  })
  .strict();

export const extraHoursFinancialRecordDetailParamsSchema = z.object({
  requestId: z
    .string()
    .trim()
    .regex(/^[a-f\d]{24}$/i, "Invalid extra-hours financial record identifier."),
});

export const extraHoursFinancialRecordDetailSchema = extraHoursFinancialRecordSchema.extend({
  academicTermId: z.string(),
  approvedAt: z.iso.datetime().nullable(),
  decidedAt: z.iso.datetime().nullable(),
  responseNote: z.string().nullable(),
  courses: z.array(extraHoursFinancialRecordCourseSchema),
  payment: z
    .object({
      transactionReference: z.string(),
      amount: z.number().nonnegative(),
      occurredAt: z.iso.datetime(),
      type: z.enum(["payment-debit", "gateway-payment"]),
    })
    .nullable(),
  deferredCharge: z
    .object({
      deferredChargeReference: z.string(),
      amount: z.number().nonnegative(),
      status: extraHoursSettlementStatusSchema,
      confirmedAt: z.iso.datetime(),
      installmentId: z.string().nullable(),
      installmentDueAt: z.iso.datetime().nullable(),
    })
    .nullable(),
  reversal: z
    .object({
      type: z.enum(["refund", "deferred-charge-cancellation"]),
      cancelledAt: z.iso.datetime(),
      cancelledByUserId: z.string(),
      refundTransactionReference: z.string().nullable(),
    })
    .nullable(),
});

export const reverseExtraHoursParamsSchema = z.object({
  requestId: z.string().regex(/^[a-f\d]{24}$/i, "Invalid extra-hours financial record identifier."),
});
export const reverseExtraHoursResultSchema = z.object({
  requestId: z.string(),
  status: z.literal("cancelled"),
  type: z.enum(["refund", "deferred-charge-cancellation"]),
  amount: z.number().nonnegative(),
  reversalTransactionId: z.string().nullable(),
  resultingBalance: z.number().nonnegative().nullable(),
  cancelledAt: z.iso.datetime(),
});

const financialRecordDateSchema = z.iso.date();

export const extraHoursFinancialRecordSearchQuerySchema = z
  .object({
    studentId: z.preprocess(
      blankToUndefined,
      z
        .string()
        .trim()
        .regex(/^\d{2}-\d{4,5}$/, "Enter a student ID in the XX-XXXX format.")
        .optional(),
    ),
    requestId: z.preprocess(blankToUndefined, mongoObjectIdString.optional()),
    transactionReference: z.preprocess(
      blankToUndefined,
      z.string().trim().min(1).max(128).optional(),
    ),
    deferredChargeReference: z.preprocess(blankToUndefined, mongoObjectIdString.optional()),
    dateFrom: z.preprocess(blankToUndefined, financialRecordDateSchema.optional()),
    dateTo: z.preprocess(blankToUndefined, financialRecordDateSchema.optional()),
    settlementOption: z.preprocess(blankToUndefined, extraHoursSettlementOptionSchema.optional()),
    status: z.preprocess(blankToUndefined, extraHoursSettlementStatusSchema.optional()),
    paymentMethod: z.preprocess(blankToUndefined, z.enum(["wallet", "gateway"]).optional()),
    // Only requests with a Cancellation request the Coordinator has not yet reversed or declined.
    awaitingReversal: z.preprocess(blankToUndefined, z.enum(["true", "false"]).optional()),
  })
  .strict()
  .superRefine((query, context) => {
    const searchKeys = [
      query.studentId,
      query.requestId,
      query.transactionReference,
      query.deferredChargeReference,
    ].filter((value) => value !== undefined);
    if (searchKeys.length > 1) {
      context.addIssue({
        code: "custom",
        message:
          "Provide exactly one of student ID, request ID, transaction reference or deferred-charge reference.",
      });
    }
    if (query.dateFrom && query.dateTo && query.dateFrom > query.dateTo) {
      context.addIssue({
        code: "custom",
        message: "The from date must be on or before the to date.",
      });
    }
  });

export const extraCreditHoursSearchQuerySchema = z.object({
  studentId: z.preprocess(
    blankToUndefined,
    z
      .string()
      .trim()
      .max(20, "Enter a student ID in the XX-XXXX format.")
      .regex(/^\d{2}-\d{4,5}$/, "Enter a student ID in the XX-XXXX format.")
      .optional(),
  ),
  advisorId: z.preprocess(
    blankToUndefined,
    z
      .string()
      .trim()
      .regex(/^[a-f\d]{24}$/i, "Invalid advisor identifier.")
      .optional(),
  ),
  decision: z.preprocess(blankToUndefined, extraHoursDecisionSchema.optional()),
  settlementOption: z.preprocess(blankToUndefined, extraHoursSettlementOptionSchema.optional()),
  settlementStatus: z.preprocess(blankToUndefined, extraHoursSettlementStatusSchema.optional()),
});

export const extraHoursEligibilitySnapshotSchema = z.object({
  academicStanding: z.enum(["good-academic-standing", "probation"]).nullable(),
  currentCreditHours: z.number().int().nonnegative(),
  standardAllowance: z.number().int().positive().nullable(),
  graduatingWithinOneYear: z.boolean(),
  allowedExtraHours: z.number().int().nonnegative().nullable(),
  requestedHours: z.number().int().positive(),
  resultingTotalHours: z.number().int().nonnegative(),
  maximumTotalHours: z.number().int().positive(),
  absoluteMaximumHours: z.number().int().positive(),
  withinAbsoluteMaximum: z.boolean(),
  eligible: z.boolean(),
});

/** Complete submission-time evidence for current-schema requests. */
export const coordinatorExtraHoursEligibilityCompleteSchema =
  extraHoursEligibilitySnapshotSchema.extend({
    recorded: z.literal(true),
  });

/**
 * Historical / incomplete evidence. Null fields mean the academic value was
 * never persisted at submission time — not a computed current-state substitute.
 */
export const coordinatorExtraHoursEligibilityHistoricalSchema = z.object({
  recorded: z.literal(false),
  academicStanding: z.enum(["good-academic-standing", "probation"]).nullable(),
  currentCreditHours: z.number().int().nonnegative().nullable(),
  standardAllowance: z.number().int().positive().nullable(),
  graduatingWithinOneYear: z.boolean().nullable(),
  allowedExtraHours: z.number().int().nonnegative().nullable(),
  requestedHours: z.number().int().positive().nullable(),
  resultingTotalHours: z.number().int().nonnegative().nullable(),
  maximumTotalHours: z.number().int().positive().nullable(),
  absoluteMaximumHours: z.number().int().positive().nullable(),
  withinAbsoluteMaximum: z.boolean().nullable(),
  eligible: z.boolean().nullable(),
});

export const coordinatorExtraHoursEligibilitySchema = z.discriminatedUnion("recorded", [
  coordinatorExtraHoursEligibilityCompleteSchema,
  coordinatorExtraHoursEligibilityHistoricalSchema,
]);

export const coordinatorExtraHoursRequestSchema = z.object({
  id: z.string(),
  student: z.object({
    id: z.string(),
    fullName: z.string(),
    studentId: z.string(),
  }),
  advisor: z
    .object({
      id: z.string(),
      fullName: z.string().nullable(),
    })
    .nullable(),
  academicTermId: z.string(),
  status: z.enum([
    "pending",
    "awaiting-payment-choice",
    "deferred",
    "paid",
    "rejected",
    "withdrawn",
    "cancelled",
  ]),
  decision: z.enum(["pending", "approved", "rejected", "withdrawn"]),
  responseNote: z.string().nullable(),
  decidedAt: z.iso.datetime().nullable(),
  settlementOption: extraHoursSettlementOptionSchema.nullable(),
  settlementStatus: extraHoursSettlementStatusSchema.nullable(),
  requestedHours: z.number().int().positive(),
  courses: z.array(
    extraCreditCourseQuoteSchema.extend({
      classification: z.enum(["repeated", "new"]).optional(),
    }),
  ),
  eligibility: coordinatorExtraHoursEligibilitySchema,
  totalCost: z.number().nonnegative(),
  submittedAt: z.iso.datetime(),
  requestHistory: extraHoursRequestHistorySchema,
});
export const coordinatorExtraHoursRequestsSchema = z.array(coordinatorExtraHoursRequestSchema);

export const advisorExtraHoursRequestsQuerySchema = z.object({
  studentId: z.string().regex(/^[a-f\d]{24}$/i, "Select an advising student."),
});
export const advisorExtraHoursRequestSchema = z.object({
  id: z.string(),
  status: z.enum([
    "pending",
    "awaiting-payment-choice",
    "deferred",
    "paid",
    "rejected",
    "withdrawn",
    "cancelled",
  ]),
  requestedHours: z.number().int().positive(),
  courses: z.array(
    z.object({
      courseCode: z.string(),
      courseName: z.string(),
      creditHours: z.number().positive(),
      subtotal: z.number().nonnegative(),
    }),
  ),
  totalCost: z.number().nonnegative(),
  submittedAt: z.iso.datetime(),
  decidedAt: z.iso.datetime().nullable(),
  responseNote: z.string().nullable(),
  withdrawnAt: z.iso.datetime().nullable(),
  reversalRequestedAt: z.iso.datetime().nullable(),
  requestHistory: extraHoursRequestHistorySchema,
});
export const advisorExtraHoursRequestsSchema = z.array(advisorExtraHoursRequestSchema);
export const withdrawExtraHoursParamsSchema = deferExtraHoursParamsSchema;
export const withdrawExtraHoursResultSchema = z.object({
  id: z.string(),
  status: z.literal("withdrawn"),
  withdrawnAt: z.iso.datetime(),
});
export const requestExtraHoursReversalParamsSchema = deferExtraHoursParamsSchema;
export const declineExtraHoursReversalParamsSchema = z.object({
  requestId: z.string().regex(/^[a-f\d]{24}$/i),
});
export const declineExtraHoursReversalRequestResultSchema = z.object({
  id: z.string(),
  reversalDeclinedAt: z.iso.datetime(),
});
export const requestExtraHoursReversalResultSchema = z.object({
  id: z.string(),
  reversalType: z.enum(["refund", "deferred-charge-cancellation"]),
  amount: z.number().nonnegative(),
  reversalRequestedAt: z.iso.datetime(),
});

export const extraHoursDecisionResultSchema = z.object({
  id: z.string(),
  status: z.enum(["awaiting-payment-choice", "rejected"]),
  decision: extraHoursDecisionActionSchema,
  responseNote: z.string(),
  decidedAt: z.iso.datetime(),
  settlementOption: extraHoursSettlementOptionSchema.nullable(),
  settlementStatus: extraHoursSettlementStatusSchema.nullable(),
});

export const extraHoursRequestingAdvisorSchema = z.object({
  id: z.string(),
  fullName: z.string().nullable(),
});
export const extraHoursRequestingAdvisorsSchema = z.array(extraHoursRequestingAdvisorSchema);
export const extraHoursRequestingAdvisorsQuerySchema = extraCreditHoursSearchQuerySchema.pick({
  studentId: true,
});

export const extraCreditHoursContextQuerySchema = z.object({
  studentId: z
    .string()
    .trim()
    .regex(/^[a-f\d]{24}$/i, "Select an advising student."),
});

export function registerFinanceOpenApi(registry: OpenAPIRegistry) {
  const json = (schema: z.ZodType) => ({ "application/json": { schema } });
  const message = json(z.object({ message: z.string() }));
  registry.registerPath({
    method: "get",
    path: "/api/finance/wallet",
    summary: "Current advising student's wallet balance and transaction history",
    responses: {
      200: { description: "Own wallet ledger", content: json(walletSummarySchema) },
      401: { description: "Unauthenticated or inactive account" },
      403: { description: "Only advising students can view their wallet" },
      500: { description: "Service unavailable" },
    },
  });
  registry.registerPath({
    method: "get",
    path: "/api/finance/extra-hours/approved",
    summary:
      "List the authenticated advising student's Coordinator-approved extra-hours requests awaiting settlement, with itemized courses and prices",
    responses: {
      200: {
        description:
          "Own approved requests awaiting a payment choice, with courses, credit hours, price per hour, subtotals and total cost",
        content: json(approvedExtraHoursRequestsSchema),
      },
      401: { description: "Unauthenticated or inactive account" },
      403: { description: "Only advising students may view approved extra-hours requests" },
      500: { description: "Service unavailable" },
    },
  });
  registry.registerPath({
    method: "get",
    path: "/api/finance/extra-hours/mine",
    summary: "Advisor reads own extra-hours requests for a currently assigned advising student",
    request: { query: advisorExtraHoursRequestsQuerySchema },
    responses: {
      200: {
        description: "Own requests and their stored statuses",
        content: json(advisorExtraHoursRequestsSchema),
      },
      400: { description: "Invalid advising student identifier", content: message },
      401: { description: "Unauthenticated or inactive account" },
      403: { description: "Only Advisors may read their requests", content: message },
      404: { description: "Student is outside the Advisor's current assignment", content: message },
    },
  });
  registry.registerPath({
    method: "post",
    path: "/api/finance/extra-hours/{id}/withdraw",
    summary: "Advisor withdraws own pending extra-hours request before Coordinator decision",
    request: { params: withdrawExtraHoursParamsSchema },
    responses: {
      200: {
        description: "Request marked withdrawn with UTC actor timestamp",
        content: json(withdrawExtraHoursResultSchema),
      },
      400: { description: "Invalid request identifier", content: message },
      401: { description: "Unauthenticated or inactive account" },
      403: { description: "Only Advisors may withdraw requests", content: message },
      404: {
        description: "Request not found or outside current Advisor assignment",
        content: message,
      },
      409: { description: "Request is no longer pending", content: message },
    },
  });
  registry.registerPath({
    method: "post",
    path: "/api/finance/extra-hours/financial-records/{requestId}/reversal-request/decline",
    summary: "Coordinator declines an Advisor's pending cancellation request",
    request: { params: declineExtraHoursReversalParamsSchema },
    responses: {
      200: {
        description: "Pending cancellation request cleared; the Advisor may ask again",
        content: json(declineExtraHoursReversalRequestResultSchema),
      },
      400: { description: "Invalid financial record identifier", content: message },
      401: { description: "Unauthenticated or inactive account" },
      403: {
        description: "Only coordinators and administrators may decline",
        content: message,
      },
      409: { description: "No pending cancellation request to decline", content: message },
    },
  });
  registry.registerPath({
    method: "post",
    path: "/api/finance/extra-hours/{id}/request-reversal",
    summary:
      "Advisor asks the Coordinator to reverse an approved paid or unpaid deferred extra-hours request",
    request: { params: requestExtraHoursReversalParamsSchema },
    responses: {
      200: {
        description:
          "Reversal requested; the request stays approved until a Coordinator reverses it, and every active Coordinator is notified",
        content: json(requestExtraHoursReversalResultSchema),
      },
      400: { description: "Invalid request identifier", content: message },
      401: { description: "Unauthenticated or inactive account" },
      403: { description: "Only Advisors may request a reversal", content: message },
      404: {
        description: "Request not found or outside current Advisor assignment",
        content: message,
      },
      409: {
        description:
          "Request is not an approved paid or unpaid deferred request, is already cancelled, or already awaits reversal",
        content: message,
      },
    },
  });
  registry.registerPath({
    method: "get",
    path: "/api/finance/extra-hours/history",
    summary:
      "Authenticated advising student's extra-hours records with itemized cost and settlement history",
    responses: {
      200: {
        description:
          "The student's own extra-hours records with courses, credit hours, price per hour, subtotals, total cost, settlement option and status",
        content: json(myExtraHoursHistorySchema),
      },
      401: { description: "Unauthenticated or inactive account" },
      403: { description: "Only advising students can view their extra-hours history" },
      500: { description: "Service unavailable" },
    },
  });
  registry.registerPath({
    method: "get",
    path: "/api/finance/extra-hours/financial-records",
    summary:
      "Coordinator or Administrator list, search and filter of extra-hours financial records",
    request: { query: extraHoursFinancialRecordSearchQuerySchema },
    responses: {
      200: {
        description:
          "All paid, deferred and cancelled extra-hours financial records when no query is supplied, otherwise matching records; returns an empty list when there are no matches",
        content: json(extraHoursFinancialRecordsSchema),
      },
      400: {
        description: "Malformed, duplicated, or combined search identifiers or filters",
        content: message,
      },
      401: { description: "Unauthenticated or inactive account" },
      403: {
        description: "Only coordinators and administrators may view financial records",
        content: message,
      },
    },
  });
  registry.registerPath({
    method: "get",
    path: "/api/finance/extra-hours/finance-summary",
    summary:
      "Coordinator or Administrator aggregated extra-hours money movement for one academic term",
    request: { query: extraHoursFinanceSummaryQuerySchema },
    responses: {
      200: {
        description:
          "Per-term totals (billed, collected by wallet/gateway/installment, outstanding deferrals with due-date aging, refunds and cancellations), repeated deferrers, gateway attempt counts and the academic term list for selection",
        content: json(extraHoursFinanceSummaryResponseSchema),
      },
      400: { description: "Malformed academic term identifier", content: message },
      401: { description: "Unauthenticated or inactive account" },
      403: {
        description: "Only coordinators and administrators may view the finance summary",
        content: message,
      },
    },
  });
  registry.registerPath({
    method: "get",
    path: "/api/finance/extra-hours/financial-records/{requestId}",
    summary:
      "Coordinator or Administrator read of one paid or deferred extra-hours financial record",
    request: { params: extraHoursFinancialRecordDetailParamsSchema },
    responses: {
      200: {
        description:
          "Authoritative paid or deferred extra-hours financial record detail with course itemization",
        content: json(extraHoursFinancialRecordDetailSchema),
      },
      400: {
        description: "Malformed financial record identifier",
        content: message,
      },
      401: { description: "Unauthenticated or inactive account" },
      403: {
        description: "Only coordinators and administrators may view financial record details",
        content: message,
      },
      404: {
        description: "No matching paid or deferred extra-hours financial record",
        content: message,
      },
    },
  });
  registry.registerPath({
    method: "post",
    path: "/api/finance/extra-hours/financial-records/{requestId}/reversal",
    summary:
      "Cancel an eligible paid or unpaid deferred extra-hours request and reverse its charge",
    request: { params: reverseExtraHoursParamsSchema },
    responses: {
      200: {
        description: "Request cancelled and refund credited or outstanding deferred charge removed",
        content: json(reverseExtraHoursResultSchema),
      },
      400: { description: "Malformed financial record identifier", content: message },
      401: { description: "Unauthenticated or inactive account" },
      403: {
        description: "Only coordinators and administrators may reverse extra-hours charges",
        content: message,
      },
      409: {
        description: "Request is not eligible or its charge has already been settled or reversed",
        content: message,
      },
    },
  });
  registry.registerPath({
    method: "get",
    path: "/api/finance/extra-hours/context",
    summary: "Advisor eligibility and course prices for an extra credit hours request",
    request: { query: extraCreditHoursContextQuerySchema },
    responses: {
      200: {
        description: "Current load, allowance and catalogue course prices",
        content: json(extraCreditHoursContextSchema),
      },
      400: { description: "Invalid student or missing current term", content: message },
      401: { description: "Unauthenticated or inactive account" },
      403: { description: "Only advisors may request extra credit hours", content: message },
      404: { description: "Target is missing or is not an advising student", content: message },
    },
  });
  registry.registerPath({
    method: "get",
    path: "/api/finance/extra-hours/advisors",
    summary: "Requesting Advisors for extra-hours requests, optionally limited to one student",
    request: { query: extraHoursRequestingAdvisorsQuerySchema },
    responses: {
      200: {
        description: "Advisors who requested extra hours, including historical accounts",
        content: json(extraHoursRequestingAdvisorsSchema),
      },
      400: { description: "Malformed student ID", content: message },
      401: { description: "Unauthenticated or inactive account" },
      403: { description: "Only coordinators may view requesting Advisors", content: message },
    },
  });
  registry.registerPath({
    method: "get",
    path: "/api/finance/extra-hours",
    summary:
      "Coordinator list of all extra-hours requests, optionally narrowed by student ID and filters",
    request: { query: extraCreditHoursSearchQuerySchema },
    responses: {
      200: {
        description: "Extra-hours requests matching the optional student ID and filters",
        content: json(coordinatorExtraHoursRequestsSchema),
      },
      400: {
        description: "Malformed student ID or an unsupported filter value",
        content: message,
      },
      401: { description: "Unauthenticated or inactive account" },
      403: { description: "Only coordinators may view extra-hours requests", content: message },
    },
  });
  registry.registerPath({
    method: "post",
    path: "/api/finance/extra-hours/{id}/decision",
    summary: "Coordinator approves or rejects a pending extra-hours request",
    request: {
      params: extraHoursDecisionParamsSchema,
      body: { content: json(extraHoursDecisionBodySchema) },
    },
    responses: {
      200: {
        description:
          "Stored Coordinator decision. Approval does not settle or activate the request.",
        content: json(extraHoursDecisionResultSchema),
      },
      400: { description: "Invalid identifier or response note", content: message },
      401: { description: "Unauthenticated or inactive account" },
      403: { description: "Only coordinators may decide extra-hours requests", content: message },
      404: { description: "Extra-hours request not found", content: message },
      409: {
        description: "Request was already decided or is no longer eligible for approval",
        content: message,
      },
    },
  });
  registry.registerPath({
    method: "post",
    path: "/api/finance/extra-hours",
    summary: "Advisor requests extra credit hours for an advising student",
    request: {
      body: { content: json(createExtraCreditHoursRequestSchema) },
    },
    responses: {
      201: {
        description: "Pending extra credit hours request",
        content: json(extraCreditHoursRequestSchema),
      },
      400: { description: "Invalid request or credit-hour rule", content: message },
      401: { description: "Unauthenticated or inactive account" },
      403: { description: "Only advisors may request extra credit hours", content: message },
      404: { description: "Target is missing or is not an advising student", content: message },
    },
  });
  registry.registerPath({
    method: "post",
    path: "/api/finance/extra-hours/{id}/defer",
    summary:
      "Confirm that an approved extra-hours amount will be added to the next university installment",
    request: { params: deferExtraHoursParamsSchema },
    responses: {
      200: {
        description: "Outstanding deferred charge created and approved courses activated",
        content: json(deferredExtraHoursSchema),
      },
      400: { description: "Invalid extra-hours request identifier", content: message },
      401: { description: "Unauthenticated or inactive account" },
      403: { description: "Only advising students may confirm deferred payment", content: message },
      404: { description: "Approved request or next installment not found", content: message },
      409: { description: "Request is no longer awaiting settlement", content: message },
      500: { description: "Service unavailable" },
    },
  });
  registry.registerPath({
    method: "get",
    path: "/api/finance/extra-hours/{id}/receipt",
    summary: "View an advising student's own paid receipt or deferred-payment confirmation",
    request: { params: extraHoursReceiptParamsSchema },
    responses: {
      200: {
        description: "Paid receipt or deferred-payment confirmation",
        content: json(extraHoursReceiptSchema),
      },
      400: { description: "Invalid extra-hours request identifier", content: message },
      401: { description: "Unauthenticated or inactive account" },
      403: { description: "Only advising students may view payment documents", content: message },
      404: {
        description: "Own paid/deferred record or linked confirmation not found",
        content: message,
      },
    },
  });
  registry.registerPath({
    method: "get",
    path: "/api/finance/extra-hours/{id}/receipt.pdf",
    summary: "Download an advising student's own paid receipt or deferred-payment confirmation PDF",
    request: { params: extraHoursReceiptParamsSchema },
    responses: {
      200: {
        description: "PDF document for the own paid/deferred record",
        content: { "application/pdf": { schema: z.string() } },
      },
      400: { description: "Invalid extra-hours request identifier", content: message },
      401: { description: "Unauthenticated or inactive account" },
      403: {
        description: "Only advising students may download payment documents",
        content: message,
      },
      404: {
        description: "Own paid/deferred record or linked confirmation not found",
        content: message,
      },
    },
  });
  registry.registerPath({
    method: "post",
    path: "/api/finance/extra-hours/{id}/pay",
    summary: "Pay an approved extra-hours request with the wallet or Stripe test Checkout",
    request: {
      params: payExtraHoursParamsSchema,
      body: { content: json(payExtraHoursBodySchema) },
    },
    responses: {
      200: {
        description:
          "Wallet settlement, hosted Stripe test Checkout URL, or verified Checkout status",
        content: json(payExtraHoursResultSchema),
      },
      400: { description: "Invalid extra-hours request identifier", content: message },
      401: { description: "Unauthenticated or inactive account" },
      403: {
        description: "Only advising students may pay approved extra-hours requests",
        content: message,
      },
      404: { description: "Approved extra-hours request not found", content: message },
      409: {
        description: "Request is no longer awaiting settlement or wallet funds are insufficient",
        content: message,
      },
      502: { description: "Stripe test Checkout returned an invalid response", content: message },
      503: {
        description: "Stripe test-mode configuration or provider is unavailable",
        content: message,
      },
      500: { description: "Service unavailable" },
    },
  });
  registry.registerPath({
    method: "post",
    path: "/api/finance/extra-hours/sync-checkout",
    summary: "Verify and reconcile the signed-in student's active Stripe test Checkout Sessions",
    responses: {
      200: {
        description: "Status of owned Checkout Sessions",
        content: json(stripeCheckoutStatusesSchema),
      },
      401: { description: "Unauthenticated or inactive account" },
      403: {
        description: "Only advising students may synchronize their Stripe Checkout",
        content: message,
      },
    },
  });
  registry.registerPath({
    method: "post",
    path: "/api/finance/extra-hours/{id}/cancel-checkout",
    summary: "Cancel the signed-in student's active Stripe test Checkout Session",
    request: { params: payExtraHoursParamsSchema },
    responses: {
      200: {
        description: "Checkout cancelled or no longer active",
        content: json(stripeCheckoutCancelSchema),
      },
      400: { description: "Invalid extra-hours request identifier", content: message },
      401: { description: "Unauthenticated or inactive account" },
      403: {
        description: "Only advising students may cancel their Stripe Checkout",
        content: message,
      },
      404: { description: "Approved extra-hours request not found", content: message },
      409: {
        description: "Checkout cannot be cancelled or request is no longer awaiting choice",
        content: message,
      },
      503: {
        description: "Stripe test-mode configuration or provider is unavailable",
        content: message,
      },
    },
  });
}
