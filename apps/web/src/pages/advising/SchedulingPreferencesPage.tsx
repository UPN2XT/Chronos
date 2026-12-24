import { Icon } from "../../shared/ui/Icon";
import { QueryState } from "../../shared/ui/QueryState";
import { useState } from "react";
import { Link, Navigate } from "react-router";
import { useAccount } from "../accounts/session";
import { useSchedulingPreferences, useSaveSchedulingPreferences } from "./preferences-queries";
import { SchedulingPreferencesForm } from "./components/SchedulingPreferencesForm";
import {
  glassButton,
  glassPanel,
  iconLeanBack,
  pageIntro,
  pageSubtitle,
  pageTitle,
} from "../../shared/ui/styles";
export function SchedulingPreferencesPage() {
  const [reloadVersion, setReloadVersion] = useState(0);
  const account = useAccount();
  const query = useSchedulingPreferences(account.data?.role === "advising-student");
  const save = useSaveSchedulingPreferences();
  if (account.isPending || account.isError)
    return (
      <QueryState
        pending={account.isPending}
        error={account.isError}
        retry={() => account.refetch()}
      />
    );
  if (account.data && account.data.role !== "advising-student") return <Navigate to="/" replace />;
  return (
    <div className="mx-auto max-w-[1280px]">
      <header className={pageIntro}>
        <div>
          <h1 className={pageTitle}>Scheduling preferences</h1>
          <p className={pageSubtitle}>Tell your advisor what works for you this term.</p>
        </div>
        <Link className={glassButton} to="/schedule">
          <Icon name="chevronLeft" className={iconLeanBack} />
          Back to schedule
        </Link>
      </header>
      {query.isPending && <p role="status">Loading scheduling preferences…</p>}
      {query.isError && (
        <section className={`${glassPanel} p-6`}>
          <p role="alert">{query.error.message}</p>
          <button className={`${glassButton} mt-4`} onClick={() => query.refetch()}>
            Retry
          </button>
        </section>
      )}
      {query.data && (
        <>
          <section
            className={`${glassPanel} mb-6 flex flex-wrap items-center justify-between gap-3 p-5`}
          >
            <div>
              <h2 className="font-semibold">{query.data.academicTerm.name}</h2>
              <p className="mt-1 text-xs text-muted">
                Advising deadline:{" "}
                {new Intl.DateTimeFormat("en-GB", {
                  dateStyle: "medium",
                  timeStyle: "short",
                  timeZone: "Africa/Cairo",
                }).format(new Date(query.data.academicTerm.advisingDeadline))}{" "}
                (Africa/Cairo)
              </p>
            </div>
            <span className="rounded-md bg-wash px-3 py-2 text-xs font-semibold">
              {query.data.canEdit ? "Open for preferences" : "Deadline passed · View only"}
            </span>
            {query.data.updatedAt && (
              <p className="w-full text-xs text-muted">
                Last saved:{" "}
                {new Intl.DateTimeFormat("en-GB", {
                  dateStyle: "medium",
                  timeStyle: "short",
                  timeZone: "Africa/Cairo",
                }).format(new Date(query.data.updatedAt))}{" "}
                (Cairo)
              </p>
            )}
          </section>
          {save.isSuccess && (
            <p
              role="status"
              className="mb-4 rounded-md border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900 motion-safe:animate-rise"
            >
              Your preferences have been saved.
            </p>
          )}
          <SchedulingPreferencesForm
            key={`${query.data.academicTerm.id}-${query.data.revision}-${reloadVersion}`}
            view={query.data}
            onSave={(body) => save.mutate(body)}
            onReload={() => {
              void query.refetch().then((result) => {
                if (!result.isError) {
                  save.reset();
                  setReloadVersion((version) => version + 1);
                }
              });
            }}
            saving={save.isPending}
            error={save.error?.message}
          />
        </>
      )}
    </div>
  );
}
