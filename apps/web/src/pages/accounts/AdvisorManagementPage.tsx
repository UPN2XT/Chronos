import { useState } from "react";
import { ConfirmDialog } from "../../shared/ui/Dialog";
import { Navigate } from "react-router";
import {
  eyebrow,
  fieldInput,
  glassButton,
  glassPanel,
  pageSubtitle,
  pageTitle,
  primaryButton,
  spinner,
} from "../../shared/ui/styles";
import { useAccount } from "./session";
import { useAddAdvisor, useAdvisorCandidate, useAdvisorOptions, useRemoveAdvisor } from "./queries";

export function AdvisorManagementPage() {
  const account = useAccount();
  const [email, setEmail] = useState("");
  const [lookupRequested, setLookupRequested] = useState(false);
  const [pendingRemoval, setPendingRemoval] = useState<{ email: string; fullName: string } | null>(
    null,
  );
  const [message, setMessage] = useState("");
  const candidate = useAdvisorCandidate(email, lookupRequested);
  const advisors = useAdvisorOptions(account.data?.role === "coordinator");
  const addAdvisor = useAddAdvisor();
  const removeAdvisor = useRemoveAdvisor();

  if (account.isPending) return null;
  if (account.data?.role !== "coordinator") return <Navigate to="/" replace />;

  const lookup = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setMessage("");
    setLookupRequested(true);
    void candidate.refetch();
  };

  const add = async () => {
    try {
      const added = await addAdvisor.mutateAsync(email);
      setMessage(`${added.fullName} was added to the advising system.`);
      setLookupRequested(false);
      setEmail("");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not add this advisor.");
    }
  };

  const remove = async (advisorEmail: string, fullName: string) => {
    try {
      await removeAdvisor.mutateAsync(advisorEmail);
      setPendingRemoval(null);
      setMessage(`${fullName} was removed from the advising system.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not remove this advisor.");
    }
  };

  return (
    <div className="mx-auto w-full max-w-[1280px] space-y-7">
      <header>
        <p className={eyebrow}>Coordinator workspace</p>
        <h1 className={pageTitle}>Advisor management</h1>
        <p className={pageSubtitle}>
          Add advisors by their university email or remove an active advisor.
        </p>
      </header>

      {message && (
        <p
          role="status"
          className="rounded-xl border border-line bg-white px-4 py-3 text-sm text-ink motion-safe:animate-rise"
        >
          {message}
        </p>
      )}

      <section className={`${glassPanel} grid gap-7 p-6 md:grid-cols-[1fr_1fr]`}>
        <div>
          <h2 className="text-lg font-bold text-ink">Add an advisor</h2>
          <p className="mt-1 text-sm text-muted">
            Look up the account first to confirm the person’s name.
          </p>
          <form onSubmit={lookup} className="mt-5 space-y-3">
            <label htmlFor="advisor-email" className="block text-sm font-semibold text-ink">
              University email
            </label>
            <input
              id="advisor-email"
              type="email"
              required
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                setLookupRequested(false);
              }}
              placeholder="name@university.edu"
              className={fieldInput}
            />
            <button
              type="submit"
              disabled={candidate.isFetching || !email.trim()}
              className={primaryButton}
            >
              {candidate.isFetching && <span aria-hidden="true" className={spinner} />}
              {candidate.isFetching ? "Looking up…" : "Look up account"}
            </button>
          </form>
          {lookupRequested && candidate.isError && (
            <p role="alert" className="mt-4 text-sm text-red-700 motion-safe:animate-rise">
              {candidate.error.message}
            </p>
          )}
          {lookupRequested && candidate.data && (
            <div className="mt-5 border-t border-line pt-4 motion-safe:animate-rise">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                Account found
              </p>
              <p className="mt-1 font-bold text-ink">{candidate.data.fullName}</p>
              <p className="text-sm text-muted">{email.trim().toLowerCase()}</p>
              <button
                type="button"
                onClick={() => void add()}
                disabled={addAdvisor.isPending}
                className={`${primaryButton} mt-4`}
              >
                {addAdvisor.isPending && <span aria-hidden="true" className={spinner} />}
                {addAdvisor.isPending ? "Adding…" : "Add advisor"}
              </button>
            </div>
          )}
        </div>

        <div>
          <h2 className="text-lg font-bold text-ink">Active advisors</h2>
          <p className="mt-1 text-sm text-muted">
            Removing an advisor preserves their past schedule activity.
          </p>
          {advisors.isPending ? (
            <p className="mt-5 text-sm text-muted">Loading advisors…</p>
          ) : advisors.isError ? (
            <p role="alert" className="mt-5 text-sm text-red-700">
              Could not load active advisors.
            </p>
          ) : advisors.data?.length ? (
            <ul className="mt-4 divide-y divide-line">
              {advisors.data.map((advisor) => (
                <li key={advisor.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-ink">{advisor.fullName}</p>
                    <p className="truncate text-xs text-muted">{advisor.email}</p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove ${advisor.fullName}`}
                    onClick={() =>
                      setPendingRemoval({ email: advisor.email, fullName: advisor.fullName })
                    }
                    disabled={removeAdvisor.isPending}
                    className={`${glassButton} shrink-0`}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-5 text-sm text-muted">There are no active advisors.</p>
          )}
        </div>
      </section>
      {pendingRemoval && (
        <ConfirmDialog
          title={`Remove ${pendingRemoval.fullName}?`}
          description={
            <>
              <p>
                Remove {pendingRemoval.fullName} ({pendingRemoval.email}) from the advising system?
                Their past schedule activity will be preserved.
              </p>
              {removeAdvisor.isError && (
                <p role="alert" className="mt-3 text-red-800">
                  {removeAdvisor.error.message}
                </p>
              )}
            </>
          }
          onCancel={() => setPendingRemoval(null)}
          onConfirm={() => void remove(pendingRemoval.email, pendingRemoval.fullName)}
          pending={removeAdvisor.isPending}
          confirmLabel="Remove advisor"
          danger
        />
      )}
    </div>
  );
}
