import { useState } from "react";
import { Navigate } from "react-router";
import { useAccount } from "../accounts/session";
import {
  useApprovedExtraHours,
  useConfirmDeferredExtraHours,
  useConfirmPaidExtraHours,
  useCancelStripeCheckout,
  useStripeCheckoutStatuses,
  useMyExtraHoursHistory,
  useExtraHoursReceipt,
  useWallet,
} from "../../shared/api/finance";
import { CountUp } from "../../shared/ui/CountUp";
import { Icon } from "../../shared/ui/Icon";
import { QueryState } from "../../shared/ui/QueryState";
import { formatCairoDate } from "../../shared/ui/labels";
import { ExtraHoursRequestHistory, ExtraHoursStatus } from "./ExtraHoursRequestHistory";
import {
  cellSecondary,
  glassButton,
  glassPanel,
  pageIntro,
  iconLean,
  iconLift,
  pageTitle,
  primaryButton,
  spinner,
  table,
  tableBody,
  tableCell,
  tableHead,
  tableNumeric,
  tableRow,
  tableWrap,
} from "../../shared/ui/styles";

const money = new Intl.NumberFormat("en-EG", {
  style: "currency",
  currency: "EGP",
  maximumFractionDigits: 2,
});

function formatKind(type: "refund-credit" | "payment-debit") {
  return type === "refund-credit" ? "Refund credit" : "Payment debit";
}

function formatSettlementOption(
  option: "pay-now" | "next-installment" | null,
  method: "wallet" | "gateway" | null,
) {
  if (option === "pay-now" && method === "gateway") return "Paid through Stripe test mode";
  if (option === "pay-now") return "Paid from wallet";
  if (option === "next-installment") return "Next university installment";
  return "Not selected";
}

function formatSettlementStatus(status: "outstanding" | "settled" | "cancelled" | null) {
  if (status === "outstanding") return "Outstanding";
  if (status === "settled") return "Settled";
  if (status === "cancelled") return "Cancelled";
  return "Not applicable";
}

export function WalletPage() {
  const account = useAccount();
  const wallet = useWallet();
  const approvedExtraHours = useApprovedExtraHours(account.data?.id ?? null);
  const extraHoursHistory = useMyExtraHoursHistory(account.data?.id ?? null);
  const [receiptRequestId, setReceiptRequestId] = useState<string | null>(null);
  const receipt = useExtraHoursReceipt(receiptRequestId);
  const confirmDeferred = useConfirmDeferredExtraHours();
  const confirmPaid = useConfirmPaidExtraHours();
  const cancelStripeCheckout = useCancelStripeCheckout();
  const stripeStatuses = useStripeCheckoutStatuses(
    account.data?.role === "advising-student" ? account.data.id : null,
    approvedExtraHours.data?.some((request) => request.gatewayCheckoutPending) ?? false,
  );
  const stripeActionStatus =
    confirmPaid.data && "checkoutStatus" in confirmPaid.data ? confirmPaid.data : undefined;
  const stripePaymentConfirmed =
    stripeStatuses.data?.some((row) => row.checkoutStatus === "paid") ||
    stripeActionStatus?.checkoutStatus === "paid" ||
    cancelStripeCheckout.data?.checkoutStatus === "paid";

  const approvedRequests = approvedExtraHours.data?.map((request) => {
    const checkoutStatus =
      (stripeActionStatus?.requestId === request.id
        ? stripeActionStatus.checkoutStatus
        : undefined) ??
      (cancelStripeCheckout.data?.requestId === request.id
        ? cancelStripeCheckout.data.checkoutStatus
        : undefined) ??
      stripeStatuses.data?.find((row) => row.requestId === request.id)?.checkoutStatus;
    return {
      ...request,
      checkoutStatus,
      checkoutOpen: checkoutStatus === "open" && !stripeStatuses.isError,
    };
  });

  function startStripeCheckout(id: string) {
    confirmPaid.mutate(
      { id, method: "gateway" },
      {
        onSuccess: (result) => {
          if ("checkoutUrl" in result) window.location.assign(result.checkoutUrl);
        },
      },
    );
  }

  if (account.data?.role !== "advising-student") return <Navigate to="/" replace />;

  return (
    <div className="mx-auto w-full max-w-[1280px]">
      <div className={pageIntro}>
        <div>
          <h1 className={pageTitle}>Wallet</h1>
        </div>
      </div>

      <QueryState
        pending={wallet.isPending}
        error={wallet.isError}
        retry={() => wallet.refetch()}
      />

      <div className="space-y-5">
        {stripePaymentConfirmed && (
          <p
            role="status"
            className="rounded-md border border-line bg-surface p-3 text-sm text-ink motion-safe:animate-rise"
          >
            Stripe payment confirmed. Your receipt is available in Extra-hours history.
          </p>
        )}
        <section className={`${glassPanel} p-5`} aria-labelledby="approved-extra-hours">
          <h2 id="approved-extra-hours" className="text-base font-semibold text-ink">
            Approved extra hours
          </h2>
          <p className="mt-1 text-sm text-muted">
            Pay from your wallet or through Stripe, or add the amount to your next university
            installment. Courses activate only after payment succeeds or installment confirmation
            completes.
          </p>
          <QueryState
            pending={approvedExtraHours.isPending}
            error={approvedExtraHours.isError}
            retry={() => approvedExtraHours.refetch()}
          />
          {approvedExtraHours.data?.length === 0 && (
            <p className="py-5 text-sm text-muted">
              There are no approved extra-hours requests awaiting your choice.
            </p>
          )}
          <ul className="mt-4 divide-y divide-line">
            {approvedRequests?.map((request) => (
              <li key={request.id} className="py-4 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="font-semibold text-ink">{money.format(request.totalCost)}</h3>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
                    <span>Awaiting Payment Choice</span>
                    <span>
                      Approved{" "}
                      {formatCairoDate(request.approvedAt, { dateStyle: "medium" }, "en-EG")}
                    </span>
                  </div>
                </div>
                {request.nextInstallment ? (
                  <p className="mt-2 text-sm text-muted">
                    Next installment due{" "}
                    {formatCairoDate(request.nextInstallment.dueAt, { dateStyle: "long" }, "en-EG")}
                  </p>
                ) : (
                  <p className="mt-2 text-sm text-amber-900">
                    No upcoming installment is available for this charge yet.
                  </p>
                )}
                <ul className="mt-3 space-y-2 text-sm">
                  {request.courses.map((course) => (
                    <li
                      key={course.courseCode}
                      className="flex flex-wrap justify-between gap-x-4 gap-y-1"
                    >
                      <span>
                        <strong>{course.courseCode}</strong> · {course.courseName} (
                        {course.creditHours} credit hours)
                      </span>
                      <span className="text-muted">
                        {course.creditHours} hours × {money.format(course.pricePerHour)} ={" "}
                        {money.format(course.subtotal)}
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
                  <button
                    type="button"
                    className={primaryButton}
                    disabled={
                      confirmPaid.isPending ||
                      confirmDeferred.isPending ||
                      cancelStripeCheckout.isPending ||
                      request.gatewayCheckoutPending ||
                      !wallet.data ||
                      wallet.data.balance < request.totalCost
                    }
                    onClick={() => confirmPaid.mutate({ id: request.id, method: "wallet" })}
                  >
                    {confirmPaid.isPending &&
                    confirmPaid.variables?.id === request.id &&
                    confirmPaid.variables.method === "wallet" ? (
                      <>
                        <span aria-hidden="true" className={spinner} />
                        Paying…
                      </>
                    ) : (
                      <>
                        Pay now from wallet
                        <Icon name="arrow" className={iconLean} />
                      </>
                    )}
                  </button>
                  {(!request.gatewayCheckoutPending || request.checkoutOpen) && (
                    <button
                      type="button"
                      className={glassButton}
                      disabled={
                        confirmPaid.isPending ||
                        confirmDeferred.isPending ||
                        cancelStripeCheckout.isPending
                      }
                      onClick={() => startStripeCheckout(request.id)}
                    >
                      {confirmPaid.isPending &&
                      confirmPaid.variables?.id === request.id &&
                      confirmPaid.variables.method === "gateway" ? (
                        <>
                          <span aria-hidden="true" className={spinner} />
                          Opening Stripe…
                        </>
                      ) : (
                        <>
                          {request.gatewayCheckoutPending
                            ? "Continue Stripe checkout"
                            : request.gatewayPaymentStatus
                              ? "Retry Stripe payment"
                              : "Pay through Stripe Checkout"}
                          <Icon name="arrow" className={iconLean} />
                        </>
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    className={glassButton}
                    disabled={
                      confirmDeferred.isPending ||
                      confirmPaid.isPending ||
                      cancelStripeCheckout.isPending ||
                      request.gatewayCheckoutPending ||
                      !request.nextInstallment
                    }
                    onClick={() => confirmDeferred.mutate(request.id)}
                  >
                    {confirmDeferred.isPending && confirmDeferred.variables === request.id ? (
                      <>
                        <span aria-hidden="true" className={spinner} />
                        Confirming…
                      </>
                    ) : (
                      "Add to next installment"
                    )}
                  </button>
                  {request.gatewayCheckoutPending && request.checkoutOpen && (
                    <button
                      type="button"
                      className={glassButton}
                      disabled={
                        confirmPaid.isPending ||
                        confirmDeferred.isPending ||
                        cancelStripeCheckout.isPending
                      }
                      onClick={() => cancelStripeCheckout.mutate(request.id)}
                    >
                      {cancelStripeCheckout.isPending &&
                      cancelStripeCheckout.variables === request.id
                        ? "Cancelling checkout…"
                        : "Cancel Stripe checkout"}
                    </button>
                  )}
                </div>
                {wallet.data && wallet.data.balance < request.totalCost && (
                  <p className="mt-2 text-sm text-muted">
                    Wallet payment needs {money.format(request.totalCost)}; your balance is{" "}
                    {money.format(wallet.data.balance)}.
                  </p>
                )}
                {request.gatewayCheckoutPending && !request.checkoutOpen ? (
                  <div className="mt-2 space-y-2">
                    <p role="status" className="text-sm text-muted">
                      {stripeStatuses.isError || request.checkoutStatus === "unavailable"
                        ? "Stripe payment status is unavailable. Check it again before choosing another payment option."
                        : request.checkoutStatus === "processing"
                          ? "Stripe is processing your payment."
                          : "Checking Stripe payment status…"}
                    </p>
                    {(stripeStatuses.isError ||
                      request.checkoutStatus === "unavailable" ||
                      request.checkoutStatus === "processing") && (
                      <button
                        type="button"
                        className={glassButton}
                        disabled={stripeStatuses.isFetching}
                        onClick={() => void stripeStatuses.refetch()}
                      >
                        Check Stripe payment status
                      </button>
                    )}
                  </div>
                ) : (
                  <p className="mt-2 text-sm text-muted">
                    {request.checkoutOpen
                      ? "Finish or cancel Stripe Checkout before choosing another payment option."
                      : "Stripe opens a test checkout. Chronos does not collect or store card details."}
                  </p>
                )}
                {request.gatewayPaymentStatus && (
                  <p role="status" className="mt-2 text-sm text-amber-900">
                    The previous gateway payment was {request.gatewayPaymentStatus}. You can retry
                    it or choose another payment option.
                  </p>
                )}
                {confirmPaid.isError && confirmPaid.variables?.id === request.id && (
                  <p role="alert" className="mt-3 text-sm text-red-800">
                    {confirmPaid.error.message}
                  </p>
                )}
                {cancelStripeCheckout.isError && cancelStripeCheckout.variables === request.id && (
                  <p role="alert" className="mt-3 text-sm text-red-800">
                    {cancelStripeCheckout.error.message}
                  </p>
                )}
                {confirmDeferred.isError && confirmDeferred.variables === request.id && (
                  <p role="alert" className="mt-3 text-sm text-red-800">
                    {confirmDeferred.error.message}
                  </p>
                )}
              </li>
            ))}
          </ul>
          {confirmPaid.data && !("checkoutStatus" in confirmPaid.data) && (
            <p role="status" className="mt-3 text-sm text-teal motion-safe:animate-rise">
              {"paymentMethod" in confirmPaid.data &&
              confirmPaid.data.paymentMethod === "wallet" ? (
                <>
                  {money.format(confirmPaid.data.amount)} was paid from your wallet. Your balance is
                  now {money.format(confirmPaid.data.resultingBalance ?? 0)}.
                </>
              ) : "paymentMethod" in confirmPaid.data ? (
                <>
                  {money.format(confirmPaid.data.amount)} was confirmed by Stripe test mode. Ref:{" "}
                  {confirmPaid.data.gatewayPaymentReference}
                </>
              ) : (
                "Opening Stripe Checkout…"
              )}{" "}
              {"activatedCourses" in confirmPaid.data &&
                `${confirmPaid.data.activatedCourses.join(", ")} are active.`}
            </p>
          )}
          {confirmDeferred.data && (
            <p role="status" className="mt-3 text-sm text-teal motion-safe:animate-rise">
              {money.format(confirmDeferred.data.amount)} was added as an outstanding charge to the
              installment due{" "}
              {formatCairoDate(
                confirmDeferred.data.installmentDueAt,
                { dateStyle: "long" },
                "en-EG",
              )}
              . {confirmDeferred.data.activatedCourses.join(", ")} are active.
            </p>
          )}
        </section>
        <section className={`${glassPanel} overflow-hidden`} aria-labelledby="extra-hours-history">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
            <h2 id="extra-hours-history" className="text-base font-semibold text-ink">
              Extra-hours history
            </h2>
            {extraHoursHistory.data && (
              <span className="text-xs font-semibold text-muted">
                {extraHoursHistory.data.length === 1
                  ? "1 record"
                  : `${extraHoursHistory.data.length} records`}
              </span>
            )}
          </div>
          <div className="px-5">
            <QueryState
              pending={extraHoursHistory.isPending}
              error={extraHoursHistory.isError}
              retry={() => extraHoursHistory.refetch()}
              variant="compact"
              pendingMessage="Loading your extra-hours history…"
              errorMessage="Your extra-hours history could not be loaded. Your wallet remains available."
            />
          </div>
          {extraHoursHistory.data?.length === 0 && (
            <p className="px-5 py-8 text-sm text-muted">
              No extra-hours requests have been recorded.
            </p>
          )}
          {extraHoursHistory.data && extraHoursHistory.data.length > 0 && (
            <ul className="divide-y divide-line" aria-label="Extra-hours request history">
              {extraHoursHistory.data.map((record) => (
                <li key={record.id} className="min-w-0 space-y-3 p-5">
                  <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
                    <div className="min-w-0">
                      <h3 className="break-words font-semibold text-ink">
                        {record.courses.map((course) => course.courseCode).join(", ") ||
                          "Extra hours"}
                      </h3>
                      <p className="mt-1 text-sm text-muted">
                        Submitted{" "}
                        {formatCairoDate(record.submittedAt, { dateStyle: "medium" }, "en-EG")}
                      </p>
                    </div>
                    <p className="font-semibold tabular-nums text-ink">
                      {money.format(record.totalCost)}
                    </p>
                  </div>
                  <ul className="space-y-2 text-sm">
                    {record.courses.map((course) => (
                      <li
                        key={course.courseCode}
                        className="flex min-w-0 flex-wrap justify-between gap-x-4 gap-y-1"
                      >
                        <span className="min-w-0 break-words text-ink">
                          <strong>{course.courseCode}</strong> · {course.courseName} (
                          {course.creditHours} credit hours)
                        </span>
                        <span className="text-muted tabular-nums">
                          {course.creditHours} hours × {money.format(course.pricePerHour)} ={" "}
                          {money.format(course.subtotal)}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
                    <div className="min-w-0">
                      <dt className="text-xs font-medium text-muted">Status</dt>
                      <dd className="mt-1">
                        <ExtraHoursStatus status={record.requestHistory.status} />
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs font-medium text-muted">Settlement option</dt>
                      <dd className="mt-1 break-words text-ink">
                        {formatSettlementOption(record.settlementOption, record.paymentMethod)}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs font-medium text-muted">Settlement status</dt>
                      <dd className="mt-1 break-words text-ink">
                        {formatSettlementStatus(record.settlementStatus)}
                      </dd>
                    </div>
                  </dl>
                  <ExtraHoursRequestHistory history={record.requestHistory} />
                  {(record.status === "paid" || record.status === "deferred") && (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        className={glassButton}
                        aria-expanded={receiptRequestId === record.id}
                        onClick={() =>
                          setReceiptRequestId((current) =>
                            current === record.id ? null : record.id,
                          )
                        }
                      >
                        {record.status === "paid"
                          ? "View payment receipt"
                          : "View deferred confirmation"}
                      </button>
                      <a
                        className={glassButton}
                        href={`/api/finance/extra-hours/${record.id}/receipt.pdf`}
                        download
                      >
                        <Icon name="download" className={iconLift} />
                        {record.status === "paid" ? "Download receipt" : "Download confirmation"}
                      </a>
                    </div>
                  )}
                  {receiptRequestId === record.id && (
                    <section
                      className="rounded-lg border border-line bg-wash p-4 motion-safe:animate-fade-in"
                      aria-live="polite"
                    >
                      <QueryState
                        pending={receipt.isPending}
                        error={receipt.isError}
                        retry={() => receipt.refetch()}
                        variant="compact"
                        pendingMessage="Loading payment document…"
                        errorMessage="This document could not be loaded. You can retry or download it."
                      />
                      {receipt.data && receipt.data.type === "payment-receipt" && (
                        <div>
                          <h4 className="font-semibold text-ink">Payment receipt</h4>
                          <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                            <div>
                              <dt className="text-xs font-medium text-muted">Payment method</dt>
                              <dd className="mt-1 text-ink">
                                {receipt.data.paymentMethod === "wallet"
                                  ? "Chronos wallet"
                                  : "Gateway sandbox"}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-xs font-medium text-muted">
                                Transaction reference
                              </dt>
                              <dd className="mt-1 break-all text-ink">
                                {receipt.data.transactionReference}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-xs font-medium text-muted">Amount paid</dt>
                              <dd className="mt-1 text-ink">{money.format(receipt.data.amount)}</dd>
                            </div>
                            <div>
                              <dt className="text-xs font-medium text-muted">Payment date</dt>
                              <dd className="mt-1 text-ink">
                                {formatCairoDate(
                                  receipt.data.paidAt,
                                  { dateStyle: "medium", timeStyle: "short" },
                                  "en-EG",
                                )}
                              </dd>
                            </div>
                          </dl>
                        </div>
                      )}
                      {receipt.data && receipt.data.type === "deferred-payment-confirmation" && (
                        <div>
                          <h4 className="font-semibold text-ink">Deferred-payment confirmation</h4>
                          <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                            <div>
                              <dt className="text-xs font-medium text-muted">
                                Related installment
                              </dt>
                              <dd className="mt-1 break-all text-ink">
                                {receipt.data.installmentId}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-xs font-medium text-muted">Installment due</dt>
                              <dd className="mt-1 text-ink">
                                {formatCairoDate(
                                  receipt.data.installmentDueAt,
                                  { dateStyle: "medium" },
                                  "en-EG",
                                )}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-xs font-medium text-muted">Amount due</dt>
                              <dd className="mt-1 text-ink">
                                {money.format(receipt.data.amountDue)}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-xs font-medium text-muted">Confirmation date</dt>
                              <dd className="mt-1 text-ink">
                                {formatCairoDate(
                                  receipt.data.confirmationDate,
                                  { dateStyle: "medium", timeStyle: "short" },
                                  "en-EG",
                                )}
                              </dd>
                            </div>
                          </dl>
                        </div>
                      )}
                    </section>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
        {wallet.data && (
          <div className="grid gap-5 lg:grid-cols-[340px_minmax(0,1fr)]">
            <section className={`${glassPanel} p-6`}>
              <p className="text-xs font-semibold text-muted">Current balance</p>
              <p className="mt-1 text-2xl font-semibold text-ink">
                <CountUp value={wallet.data.balance} format={(n) => money.format(n)} />
              </p>
              <p className="mt-4 border-t border-line pt-4 text-sm text-muted">
                Refunds increase this wallet balance. Approved extra-hours payments made by wallet
                appear as debits.
              </p>
            </section>

            <section className={`${glassPanel} overflow-hidden`} aria-labelledby="wallet-history">
              <div className="flex items-center justify-between gap-4 border-b border-line px-5 py-4">
                <h2 id="wallet-history" className="text-sm font-semibold text-ink">
                  Transaction history
                </h2>
                <span className="text-xs font-semibold text-muted">
                  {wallet.data.transactions.length === 1
                    ? "1 transaction"
                    : `${wallet.data.transactions.length} transactions`}
                </span>
              </div>

              {wallet.data.transactions.length === 0 ? (
                <p className="px-5 py-12 text-center text-sm text-muted">
                  No wallet transactions have been recorded yet.
                </p>
              ) : (
                <>
                  <ul className="divide-y divide-line/70 md:hidden" aria-label="Transactions">
                    {wallet.data.transactions.map((transaction) => (
                      <li key={transaction.id} className="px-4 py-3 text-sm">
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="font-medium text-ink">
                            {formatKind(transaction.type)}
                          </span>
                          <span
                            className={`font-semibold tabular-nums ${
                              transaction.type === "refund-credit" ? "text-teal" : "text-ink"
                            }`}
                          >
                            {transaction.type === "refund-credit" ? "+" : "-"}
                            {money.format(transaction.amount)}
                          </span>
                        </div>
                        <p className={`${cellSecondary} break-words`}>
                          {transaction.related.label} ·{" "}
                          {transaction.related.type === "request" ? "Request" : "Payment"}{" "}
                          {transaction.related.id}
                        </p>
                        <div className="mt-1 flex items-baseline justify-between gap-3 text-xs text-muted">
                          <span>
                            {formatCairoDate(
                              transaction.occurredAt,
                              { dateStyle: "medium", timeStyle: "short" },
                              "en-EG",
                            )}
                          </span>
                          <span className="tabular-nums">
                            Balance {money.format(transaction.resultingBalance)}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                  <div
                    className={`hidden md:block ${tableWrap}`}
                    role="region"
                    aria-label="Transaction history table, scroll horizontally for all columns"
                    tabIndex={0}
                  >
                    <table className={table}>
                      <thead className={tableHead}>
                        <tr>
                          <th scope="col">Type and related record</th>
                          <th scope="col">Date</th>
                          <th scope="col" className="text-right">
                            Amount
                          </th>
                          <th scope="col" className="text-right">
                            Resulting balance
                          </th>
                        </tr>
                      </thead>
                      <tbody className={tableBody}>
                        {wallet.data.transactions.map((transaction) => (
                          <tr key={transaction.id} className={tableRow}>
                            <td className={tableCell}>
                              <span className="font-medium text-ink">
                                {formatKind(transaction.type)}
                              </span>
                              <span className={`${cellSecondary} break-words`}>
                                {transaction.related.label} ·{" "}
                                {transaction.related.type === "request" ? "Request" : "Payment"}{" "}
                                {transaction.related.id}
                              </span>
                            </td>
                            <td className={`${tableCell} whitespace-nowrap text-muted`}>
                              {formatCairoDate(
                                transaction.occurredAt,
                                { dateStyle: "medium", timeStyle: "short" },
                                "en-EG",
                              )}
                            </td>
                            <td
                              className={`${tableCell} ${tableNumeric} font-semibold ${
                                transaction.type === "refund-credit" ? "text-teal" : "text-ink"
                              }`}
                            >
                              {transaction.type === "refund-credit" ? "+" : "-"}
                              {money.format(transaction.amount)}
                            </td>
                            <td className={`${tableCell} ${tableNumeric} text-ink`}>
                              {money.format(transaction.resultingBalance)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
