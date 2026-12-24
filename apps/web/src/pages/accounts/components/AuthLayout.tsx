import type { ReactNode } from "react";
import { Outlet } from "react-router";
import { Icon } from "../../../shared/ui/Icon";
import { SwingDash, TimeOrbit } from "./TimeOrbit";

/*
 * The orbit is sized from the panel width (cqw) so the copy always starts between its
 * two outer rings: those sit at 192 and 238 of the orbit's 280-unit radius, so their
 * midpoint is 0.384 of the orbit's diameter from the panel's left edge.
 */

/**
 * The frame shared by sign-in and password reset. It stays mounted while the user
 * moves between the two, so the left panel keeps running and only the form changes.
 */
export function AuthShell() {
  return (
    <main className="grid min-h-svh bg-surface font-chronos text-ink lg:grid-cols-[minmax(0,0.74fr)_minmax(0,1.26fr)]">
      <aside className="@container relative hidden flex-col overflow-hidden border-r border-line bg-[#fafaf7] px-10 py-9 lg:flex xl:px-12">
        <div className="absolute top-1/2 left-0 size-[min(135cqw,130svh)] -translate-x-1/2 -translate-y-1/2">
          <TimeOrbit />
        </div>
        <div className="relative flex items-center gap-3 motion-safe:animate-fade-in">
          <span className="shrink-0 text-secondary">
            <svg
              viewBox="0 0 24 24"
              width="20"
              height="20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.65"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="10" />
              <path
                d="M12 6v6l4 2"
                className="[transform-origin:12px_12px] motion-safe:animate-clock-sweep motion-safe:[animation-delay:150ms]"
              />
            </svg>
          </span>
          <span className="font-editorial text-2xl tracking-tight text-ink">Chronos</span>
        </div>
        <div className="relative my-auto pl-[calc(min(135cqw,130svh)*0.384-40px)] xl:pl-[calc(min(135cqw,130svh)*0.384-48px)]">
          <div className="max-w-xs rounded-2xl bg-[#fafaf7]/90 shadow-[0_0_40px_36px_#fafaf7e6]">
            <SwingDash />
            <p className="font-editorial text-2xl leading-snug tracking-tight text-ink motion-safe:animate-rise motion-safe:[animation-delay:350ms] xl:text-[1.75rem]">
              University timetables, advising and academic records.
            </p>
            <p className="mt-4 text-sm leading-relaxed text-muted motion-safe:animate-rise motion-safe:[animation-delay:450ms]">
              Sign in with your university account to view your schedule, course groups and academic
              workflow.
            </p>
          </div>
        </div>
        <p className="relative text-xs text-muted motion-safe:animate-fade-in motion-safe:[animation-delay:600ms]">
          All schedule times in Cairo
        </p>
      </aside>
      <div className="flex min-h-svh min-w-0 flex-col justify-between px-5 py-7 motion-safe:animate-page-enter sm:px-10 sm:py-10 lg:px-16 xl:px-24">
        <div className="mx-auto flex w-full max-w-[440px] items-center gap-2.5 lg:hidden">
          <span className="shrink-0 text-secondary">
            <Icon name="clock" />
          </span>
          <span className="font-editorial text-2xl tracking-tight text-ink">Chronos</span>
        </div>
        <div className="my-auto w-full py-10 sm:py-14">
          <Outlet />
        </div>
        <p className="mx-auto w-full max-w-[440px] text-xs text-muted lg:hidden">
          All schedule times in Cairo
        </p>
      </div>
    </main>
  );
}

/** One auth form with its heading. Moving between forms animates as a view transition. */
export function AuthLayout({
  reset = false,
  sent = false,
  children,
}: {
  reset?: boolean;
  sent?: boolean;
  returnTo: string;
  children: ReactNode;
}) {
  const title = reset ? (sent ? "Check your email" : "Reset your password") : "Sign in";
  return (
    <section
      className="mx-auto w-full max-w-[440px] [view-transition-name:auth-panel] xl:max-w-[460px]"
      aria-labelledby="auth-title"
    >
      <div key={title} className="mb-7 border-b border-line pb-6 motion-safe:animate-fade-in">
        <h1
          className="text-3xl leading-tight font-semibold tracking-tight text-ink sm:text-[34px]"
          id="auth-title"
        >
          {title}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted sm:text-[15px]">
          {reset
            ? sent
              ? "Enter the verification code and choose a new password."
              : "We’ll send a verification code to your university email."
            : "Use your university email and password."}
        </p>
      </div>
      {children}
      <p className="mt-8 border-t border-line pt-5 text-xs leading-relaxed text-muted">
        Accounts are provided by the university. Contact the university if you need help with
        access.
      </p>
    </section>
  );
}
