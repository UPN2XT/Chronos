import mongoose, { Schema } from "mongoose";

const relatedSchema = new Schema(
  {
    type: { type: String, required: true, enum: ["request", "payment"] },
    id: { type: String, required: true, trim: true },
    label: { type: String, required: true, trim: true },
  },
  { _id: false },
);

const walletTransactionSchema = new Schema(
  {
    userId: { type: String, required: true, immutable: true },
    seedTag: { type: String, default: null },
    type: { type: String, required: true, enum: ["refund-credit", "payment-debit"] },
    amount: { type: Number, required: true, min: 0 },
    occurredAt: { type: Date, required: true },
    related: { type: relatedSchema, required: true },
    resultingBalance: { type: Number, required: true, min: 0 },
  },
  { timestamps: true },
);

walletTransactionSchema.index({ userId: 1, occurredAt: -1, _id: -1 });
walletTransactionSchema.index({ userId: 1, seedTag: 1 });

export const WalletTransaction = mongoose.model("WalletTransaction", walletTransactionSchema);

const walletAccountSchema = new Schema(
  {
    userId: { type: String, required: true, immutable: true, unique: true },
    seedTag: { type: String, default: null },
    balance: { type: Number, required: true, min: 0 },
  },
  { timestamps: true },
);
export const WalletAccount = mongoose.model("WalletAccount", walletAccountSchema);

const extraHoursCourseSchema = new Schema(
  {
    courseCode: { type: String, required: true, trim: true },
    courseName: { type: String, required: true, trim: true },
    creditHours: { type: Number, required: true, min: 1 },
    classification: { type: String, enum: ["repeated", "new"], default: null },
    pricePerHour: { type: Number, required: true, min: 0 },
    subtotal: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);

/** Immutable academic eligibility evidence captured at submission. */
const extraHoursEligibilitySnapshotSchema = new Schema(
  {
    academicStanding: {
      type: String,
      enum: ["good-academic-standing", "probation"],
      default: null,
    },
    currentCreditHours: { type: Number, required: true, min: 0 },
    standardAllowance: { type: Number, default: null, min: 1 },
    graduatingWithinOneYear: { type: Boolean, required: true },
    allowedExtraHours: { type: Number, default: null, min: 0 },
    requestedHours: { type: Number, required: true, min: 1 },
    resultingTotalHours: { type: Number, required: true, min: 0 },
    maximumTotalHours: { type: Number, required: true, min: 1 },
    absoluteMaximumHours: { type: Number, required: true, min: 1 },
    withinAbsoluteMaximum: { type: Boolean, required: true },
    eligible: { type: Boolean, required: true },
  },
  { _id: false },
);

const extraHoursRequestSchema = new Schema(
  {
    studentUserId: { type: String, required: true, immutable: true },
    seedTag: { type: String, default: null },
    demoKey: { type: String, default: null },
    advisorUserId: { type: String, default: null, immutable: true },
    academicTermId: { type: String, required: true, immutable: true },
    status: {
      type: String,
      enum: [
        "pending",
        "awaiting-payment-choice",
        "deferred",
        "paid",
        "rejected",
        "withdrawn",
        "cancelled",
      ],
      required: true,
      default: "awaiting-payment-choice",
    },
    courses: { type: [extraHoursCourseSchema], required: true, immutable: true },
    requestedHours: { type: Number, min: 1, default: null, immutable: true },
    totalCost: { type: Number, required: true, min: 0, immutable: true },
    // Optional in persistence so historical pre-snapshot documents remain readable.
    // Current creation always supplies a complete immutable snapshot.
    eligibilitySnapshot: {
      type: extraHoursEligibilitySnapshotSchema,
      required: false,
      default: undefined,
      immutable: true,
    },
    approvedAt: {
      type: Date,
      immutable: true,
      required: function (this: { status?: string }) {
        return (
          this.status === "awaiting-payment-choice" ||
          this.status === "deferred" ||
          this.status === "paid"
        );
      },
    },
    decidedAt: { type: Date, default: null, immutable: true },
    withdrawnAt: { type: Date, default: null, immutable: true },
    withdrawnByUserId: { type: String, default: null, immutable: true },
    cancelledAt: { type: Date, default: null },
    cancelledByUserId: { type: String, default: null },
    // An Advisor's request that a paid or unpaid-deferred request be
    // reversed. It does not change `status`; the Coordinator's reversal still moves
    // the request to `cancelled`. Set once, by the requesting Advisor, in one transaction.
    reversalRequestedAt: { type: Date, default: null },
    reversalRequestedByUserId: { type: String, default: null },
    // Set when a Coordinator declines a reversal request. The request is then cleared, so the
    // Advisor may ask again; the decline is kept as history.
    reversalDeclinedAt: { type: Date, default: null },
    reversalDeclinedByUserId: { type: String, default: null },
    reversalType: {
      type: String,
      enum: ["refund", "deferred-charge-cancellation"],
      default: null,
    },
    refundTransactionId: { type: Schema.Types.ObjectId, default: null },
    responseNote: { type: String, default: null, maxlength: 500, immutable: true },
    activatedAt: { type: Date, default: null },
    activatedCreditHours: { type: Number, min: 0, default: 0 },
    activeCourseCodes: { type: [String], default: [] },
    paymentMethod: { type: String, enum: ["wallet", "gateway"], default: null },
    gatewayPaymentReference: { type: String, trim: true, default: null },
    gatewayCheckoutSessionId: { type: String, trim: true, default: null },
    gatewayPaymentStatus: { type: String, enum: ["failed", "cancelled"], default: null },
    gatewayPaymentHistory: {
      type: [
        new Schema(
          {
            status: { type: String, enum: ["failed", "cancelled"], required: true },
            occurredAt: { type: Date, default: null },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    gatewayPaymentAttempts: { type: Number, min: 0, default: 0 },
    deferredChargeId: { type: Schema.Types.ObjectId, default: null },
    paymentTransactionId: { type: Schema.Types.ObjectId, default: null },
  },
  { timestamps: true },
);
extraHoursRequestSchema.index({ studentUserId: 1, status: 1, approvedAt: -1 });
extraHoursRequestSchema.index(
  { gatewayPaymentReference: 1 },
  { unique: true, partialFilterExpression: { gatewayPaymentReference: { $type: "string" } } },
);
extraHoursRequestSchema.index(
  { gatewayCheckoutSessionId: 1 },
  { unique: true, partialFilterExpression: { gatewayCheckoutSessionId: { $type: "string" } } },
);
export const ExtraHoursRequest = mongoose.model("ExtraHoursRequest", extraHoursRequestSchema);

const universityInstallmentSchema = new Schema(
  {
    studentUserId: { type: String, required: true, immutable: true },
    seedTag: { type: String, default: null },
    demoKey: { type: String, default: null },
    dueAt: { type: Date, required: true },
    status: { type: String, enum: ["upcoming", "paid", "cancelled"], default: "upcoming" },
  },
  { timestamps: true },
);
universityInstallmentSchema.index({ studentUserId: 1, status: 1, dueAt: 1 });
export const UniversityInstallment = mongoose.model(
  "UniversityInstallment",
  universityInstallmentSchema,
);

const deferredChargeSchema = new Schema(
  {
    // An older database can still enforce uniqueness on this field.
    reference: {
      type: String,
      default: () => new mongoose.Types.ObjectId().toHexString(),
      immutable: true,
    },
    studentUserId: { type: String, required: true, immutable: true },
    seedTag: { type: String, default: null },
    requestId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    installmentId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    amount: { type: Number, required: true, min: 0, immutable: true },
    status: { type: String, enum: ["outstanding", "settled", "cancelled"], default: "outstanding" },
    confirmedAt: { type: Date, required: true, immutable: true },
  },
  { timestamps: true },
);
// Older finance rows may not have a request reference. Keep those legacy rows
// outside the uniqueness constraint while enforcing one charge per real request.
deferredChargeSchema.index(
  { requestId: 1 },
  { unique: true, partialFilterExpression: { requestId: { $type: "objectId" } } },
);
deferredChargeSchema.index({ studentUserId: 1, installmentId: 1, status: 1 });
export const DeferredCharge = mongoose.model("DeferredCharge", deferredChargeSchema);
