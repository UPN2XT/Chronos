import { Link, Navigate, useLocation, useParams } from "react-router";
import { useAccount } from "../accounts/session";
import {
  useDeclineExtraHoursReversalRequest,
  useExtraHoursFinancialRecordDetail,
  useReverseExtraHoursRequest,
} from "../../shared/api/finance";
import { formatInstant, humanize } from "../../shared/ui/labels";
import { Icon } from "../../shared/ui/Icon";
import {
  glassButton,
  glassPanel,
  iconLeanBack,
  pageIntro,
  pageTitle,
  spinner,
} from "../../shared/ui/styles";

const money = new Intl.NumberFormat("en-EG", {
  style: "currency",
  currency: "EGP",
  maximumFractionDigits: 0,
});

const objectIdPattern = /^[a-f\d]{24}$/i;

export function ExtraHoursFinancialRecordDetailPage() {
  const account = useAccount();
  const { requestId = "" } = useParams();
  const location = useLocation();
  const validId = objectIdPattern.test(requestId) ? requestId : null;
  const detail = useExtraHoursFinancialRecordDetail(validId);
  const reversal = useReverseExtraHoursRequest(validId ?? "");
  const decline = useDeclineExtraHoursReversalRequest(validId ?? "");
  const backState = location.state;

  if (
    account.data &&
    account.data.role !== "coordinator" &&
    account.data.role !== "administrator"
  ) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="mx-auto w-full max-w-[1280px]">
      <div className={pageIntro}>
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
          <h1 className={pageTitle}>Extra-hours financial record</h1>
          <Link
            className={glassButton}
            to="/extra-hours/financial-records"
            state={backState}
            replace={false}
          >
            <Icon name="chevronLeft" className={iconLeanBack} />
            Back to results
          </Link>
        </div>
      </div>

      {!validId && (
        <p className={`${glassPanel} p-4 text-sm text-red-800`} role="alert">
          Invalid extra-hours financial record identifier.
        </p>
      )}

      {validId && detail.isPending && (
        <p className="text-sm text-muted" role="status">
          Loading extra-hours financial record…
        </p>
      )}

      {validId && detail.isError && (
        <div className={`${glassPanel} space-y-3 p-4`} role="alert">
          <p className="text-sm text-red-800">
            {detail.error instanceof Error
              ? detail.error.message
              : "Could not load this extra-hours financial record."}
          </p>
          <button className={glassButton} type="button" onClick={() => void detail.refetch()}>
            Try again
          </button>
        </div>
      )}

      {validId && detail.isSuccess && detail.data && (
        <article
          className={`${glassPanel} space-y-6 p-5`}
          aria-labelledby="financial-record-detail"
        >
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <div className="min-w-0">
              <h2
                id="financial-record-detail"
                className="break-words text-lg font-semibold text-ink"
              >
                {detail.data.student.fullName} · {detail.data.student.studentId}
              </h2>
              <p className="mt-1 text-sm text-muted">Request {detail.data.requestId}</p>
            </div>
            <p className="font-semibold tabular-nums text-ink">
              {money.format(detail.data.amount)}
            </p>
          </div>

          <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <div className="min-w-0">
              <dt className="text-xs font-medium text-muted">Status</dt>
              <dd className="mt-1 text-ink">{humanize(detail.data.status)}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs font-medium text-muted">
                {detail.data.paymentMethod ? "Payment method" : "Settlement option"}
              </dt>
              <dd className="mt-1 text-ink">
                {detail.data.paymentMethod === "gateway"
                  ? "Gateway sandbox"
                  : detail.data.paymentMethod === "wallet"
                    ? "Wallet"
                    : humanize(detail.data.settlementOption)}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs font-medium text-muted">Settlement status</dt>
              <dd className="mt-1 text-ink">
                {detail.data.settlementStatus ? humanize(detail.data.settlementStatus) : "—"}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs font-medium text-muted">Recorded</dt>
              <dd className="mt-1 text-ink">{formatInstant(detail.data.recordedAt)}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs font-medium text-muted">Academic term</dt>
              <dd className="mt-1 break-all text-ink">{detail.data.academicTermId}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs font-medium text-muted">Approved</dt>
              <dd className="mt-1 text-ink">
                {detail.data.approvedAt ? formatInstant(detail.data.approvedAt) : "—"}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs font-medium text-muted">Decided</dt>
              <dd className="mt-1 text-ink">
                {detail.data.decidedAt ? formatInstant(detail.data.decidedAt) : "—"}
              </dd>
            </div>
            <div className="min-w-0 sm:col-span-2 lg:col-span-3">
              <dt className="text-xs font-medium text-muted">Coordinator response note</dt>
              <dd className="mt-1 whitespace-pre-wrap text-ink">
                {detail.data.responseNote?.trim() ? detail.data.responseNote : "—"}
              </dd>
            </div>
          </dl>

          <section aria-labelledby="financial-record-courses">
            <h3 id="financial-record-courses" className="text-sm font-semibold text-ink">
              Course itemization
            </h3>
            <ul className="mt-3 space-y-2 text-sm">
              {detail.data.courses.map((course) => (
                <li
                  key={course.courseCode}
                  className="flex flex-wrap justify-between gap-x-4 gap-y-1 border-t border-line/70 pt-2 first:border-t-0 first:pt-0"
                >
                  <span className="min-w-0">
                    <strong>{course.courseCode}</strong> · {course.courseName} ({course.creditHours}{" "}
                    credit hours)
                  </span>
                  <span className="text-muted tabular-nums">
                    {course.creditHours} hours × {money.format(course.pricePerHour)} ={" "}
                    {money.format(course.subtotal)}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-sm font-semibold tabular-nums text-ink">
              Total {money.format(detail.data.amount)}
            </p>
          </section>

          {detail.data.payment && (
            <section aria-labelledby="financial-record-payment">
              <h3 id="financial-record-payment" className="text-sm font-semibold text-ink">
                {detail.data.payment.type === "gateway-payment"
                  ? "Gateway sandbox payment"
                  : "Wallet payment"}
              </h3>
              <dl className="mt-3 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                <div className="min-w-0">
                  <dt className="text-xs font-medium text-muted">Transaction reference</dt>
                  <dd className="mt-1 break-all text-ink">
                    {detail.data.payment.transactionReference}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-xs font-medium text-muted">Amount</dt>
                  <dd className="mt-1 tabular-nums text-ink">
                    {money.format(detail.data.payment.amount)}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-xs font-medium text-muted">Occurred</dt>
                  <dd className="mt-1 text-ink">{formatInstant(detail.data.payment.occurredAt)}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-xs font-medium text-muted">Type</dt>
                  <dd className="mt-1 text-ink">{humanize(detail.data.payment.type)}</dd>
                </div>
              </dl>
            </section>
          )}

          {detail.data.deferredCharge && (
            <section aria-labelledby="financial-record-deferred">
              <h3 id="financial-record-deferred" className="text-sm font-semibold text-ink">
                Deferred charge
              </h3>
              <dl className="mt-3 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                <div className="min-w-0">
                  <dt className="text-xs font-medium text-muted">Deferred-charge reference</dt>
                  <dd className="mt-1 break-all text-ink">
                    {detail.data.deferredCharge.deferredChargeReference}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-xs font-medium text-muted">Amount</dt>
                  <dd className="mt-1 tabular-nums text-ink">
                    {money.format(detail.data.deferredCharge.amount)}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-xs font-medium text-muted">Status</dt>
                  <dd className="mt-1 text-ink">{humanize(detail.data.deferredCharge.status)}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-xs font-medium text-muted">Confirmed</dt>
                  <dd className="mt-1 text-ink">
                    {formatInstant(detail.data.deferredCharge.confirmedAt)}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-xs font-medium text-muted">Installment reference</dt>
                  <dd className="mt-1 break-all text-ink">
                    {detail.data.deferredCharge.installmentId ?? "—"}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-xs font-medium text-muted">Installment due</dt>
                  <dd className="mt-1 text-ink">
                    {detail.data.deferredCharge.installmentDueAt
                      ? formatInstant(detail.data.deferredCharge.installmentDueAt)
                      : "—"}
                  </dd>
                </div>
              </dl>
            </section>
          )}

          {detail.data.reversal && (
            <section
              aria-labelledby="financial-record-reversal"
              className="border-t border-line pt-4"
            >
              <h3 id="financial-record-reversal" className="text-sm font-semibold text-ink">
                Reversal history
              </h3>
              <dl className="mt-3 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs font-medium text-muted">Action</dt>
                  <dd className="mt-1 text-ink">{humanize(detail.data.reversal.type)}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-muted">Cancelled</dt>
                  <dd className="mt-1 text-ink">
                    {formatInstant(detail.data.reversal.cancelledAt)}
                  </dd>
                </div>
                {detail.data.reversalRequestedAt && (
                  <div>
                    <dt className="text-xs font-medium text-muted">Advisor requested</dt>
                    <dd className="mt-1 text-ink">
                      {formatInstant(detail.data.reversalRequestedAt)}
                    </dd>
                  </div>
                )}
                {detail.data.reversal.refundTransactionReference && (
                  <div className="min-w-0 sm:col-span-2">
                    <dt className="text-xs font-medium text-muted">Refund transaction</dt>
                    <dd className="mt-1 break-all text-ink">
                      {detail.data.reversal.refundTransactionReference}
                    </dd>
                  </div>
                )}
              </dl>
            </section>
          )}

          {!detail.data.reversal && detail.data.status !== "cancelled" && (
            <section
              className="space-y-3 border-t border-line pt-4"
              aria-label="Reverse financial record"
            >
              {detail.data.reversalRequestedAt && (
                <p className="flex items-start gap-2 text-sm font-medium text-ink">
                  <Icon name="clock" className="mt-0.5 size-4 shrink-0 text-secondary" />
                  <span>
                    The Advisor requested this cancellation on{" "}
                    {formatInstant(detail.data.reversalRequestedAt)}. Reverse it below to complete
                    the cancellation.
                  </span>
                </p>
              )}
              <p className="text-sm text-muted">
                {detail.data.status === "paid"
                  ? "Cancelling this request refunds the full amount to the student's wallet and removes its active extra hours."
                  : "Cancelling this request removes the outstanding amount from the next installment without a wallet credit."}
              </p>
              {reversal.isError && (
                <p role="alert" className="text-sm text-red-800 motion-safe:animate-rise">
                  {reversal.error.message}
                </p>
              )}
              <button
                type="button"
                className={glassButton}
                disabled={
                  reversal.isPending ||
                  (detail.data.status === "deferred" &&
                    detail.data.settlementStatus !== "outstanding")
                }
                onClick={() => {
                  const action =
                    detail.data.status === "paid"
                      ? "refund this payment to the student's wallet"
                      : "remove this unpaid charge from the next installment";
                  if (
                    window.confirm(
                      `Cancel this extra-hours request and ${action}? Related active extra hours will be removed.`,
                    )
                  ) {
                    reversal.mutate();
                  }
                }}
              >
                {reversal.isPending ? (
                  <>
                    <span aria-hidden="true" className={spinner} />
                    Reversing…
                  </>
                ) : detail.data.status === "paid" ? (
                  "Refund and cancel request"
                ) : (
                  "Cancel deferred charge and request"
                )}
              </button>
              {detail.data.reversalRequestedAt && decline.isError && (
                <p role="alert" className="text-sm text-red-800 motion-safe:animate-rise">
                  {decline.error.message}
                </p>
              )}
              {detail.data.reversalRequestedAt && (
                <button
                  type="button"
                  className={glassButton}
                  disabled={decline.isPending || reversal.isPending}
                  onClick={() => {
                    if (
                      window.confirm(
                        "Decline the Advisor's cancellation request? The Advisor can ask again later.",
                      )
                    ) {
                      decline.mutate();
                    }
                  }}
                >
                  {decline.isPending ? "Declining…" : "Decline cancellation request"}
                </button>
              )}
            </section>
          )}
        </article>
      )}
    </div>
  );
}
