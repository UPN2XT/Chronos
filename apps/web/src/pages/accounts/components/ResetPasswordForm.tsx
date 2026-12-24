import { useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { SymbolIcon as Icon } from "./SymbolIcon";
import {
  inputClasses,
  returnArrowClasses,
  returnClasses,
  submitArrowClasses,
  submitClasses,
  submitSpinnerClasses,
} from "./auth-styles";
import { useAuthTransition } from "./auth-transition";
import { AuthLayout } from "./AuthLayout";
import { UniversityEmailField } from "./UniversityEmailField";
import { useRequestResetCode, useResetPassword } from "../auth-mutations";
import { validateAuthForm } from "../form-validation";

export function ResetPasswordForm({
  returnTo,
  sessionPending,
}: {
  returnTo: string;
  sessionPending: boolean;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [sent, setSent] = useState(false);
  const [mismatch, setMismatch] = useState(false);
  const confirmRef = useRef<HTMLInputElement>(null);
  const requestCode = useRequestResetCode();
  const resetPassword = useResetPassword(returnTo);
  const busy = requestCode.isPending || resetPassword.isPending;
  const loginUrl = "/login?returnTo=" + encodeURIComponent(returnTo);
  const toLogin = useAuthTransition(loginUrl, "back");
  function submit(event: FormEvent<HTMLFormElement>) {
    if (!validateAuthForm(event) || busy) return;
    if (!sent) requestCode.mutate(email, { onSuccess: () => setSent(true) });
    else if (password !== confirmPassword) {
      setMismatch(true);
      confirmRef.current?.focus();
    } else {
      setMismatch(false);
      resetPassword.mutate({ email, otp, password });
    }
  }
  return (
    <AuthLayout reset sent={sent} returnTo={returnTo}>
      <form onSubmit={submit} className="grid gap-6" noValidate>
        <UniversityEmailField email={email} setEmail={setEmail} disabled={busy || sent} reset />
        {sent && (
          <div className="grid gap-6 motion-safe:animate-rise">
            <p
              role="status"
              className="rounded-lg border border-line bg-wash p-3 text-sm leading-relaxed text-secondary"
            >
              If an active account matches this email, a code has been sent. It expires in 5
              minutes.
            </p>
            <div className="grid gap-2">
              <label className="text-sm font-semibold text-ink" htmlFor="auth-otp">
                6-digit verification code
              </label>
              <input
                className={inputClasses + " px-4 text-center font-mono text-xl tracking-[0.45em]"}
                id="auth-otp"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                value={otp}
                disabled={busy}
                onChange={(event) => setOtp(event.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="000000"
                aria-describedby="otp-help"
                autoFocus
              />
              <p id="otp-help" className="text-xs leading-relaxed text-muted">
                Paste the full six-digit code from your university email.
              </p>
            </div>
            <div className="grid gap-2">
              <label className="text-sm font-semibold text-ink" htmlFor="auth-new-password">
                New Password
              </label>
              <input
                className={inputClasses + " px-4"}
                id="auth-new-password"
                type="password"
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                required
                value={password}
                disabled={busy}
                onChange={(event) => {
                  setPassword(event.target.value);
                  setMismatch(false);
                }}
                aria-describedby="password-help"
              />
              <p id="password-help" className="text-xs text-muted">
                Use 8–128 characters.
              </p>
            </div>
            <div className="grid gap-2">
              <label className="text-sm font-semibold text-ink" htmlFor="auth-confirm-password">
                Confirm Password
              </label>
              <input
                ref={confirmRef}
                className={inputClasses + " px-4"}
                id="auth-confirm-password"
                type="password"
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                required
                value={confirmPassword}
                disabled={busy}
                onChange={(event) => {
                  setConfirmPassword(event.target.value);
                  setMismatch(false);
                }}
                aria-invalid={mismatch || undefined}
                aria-describedby={mismatch ? "password-mismatch" : undefined}
              />
              {mismatch && (
                <p id="password-mismatch" role="alert" className="text-sm text-red-800">
                  The passwords do not match. Enter the same password in both fields.
                </p>
              )}
            </div>
          </div>
        )}
        {(requestCode.isError || resetPassword.isError) && (
          <p
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm leading-relaxed text-red-900 motion-safe:animate-rise"
          >
            {resetPassword.error?.message ?? requestCode.error?.message}
          </p>
        )}
        <button type="submit" className={submitClasses} disabled={busy || sessionPending}>
          {busy ? "Please wait…" : sent ? "Save New Password" : "Send reset code"}
          {busy ? (
            <span aria-hidden="true" className={submitSpinnerClasses} />
          ) : (
            <Icon name={sent ? "check_circle" : "arrow_forward"} className={submitArrowClasses} />
          )}
        </button>
      </form>
      <div className="mt-5 flex flex-col items-start gap-1.5">
        {sent && (
          <button
            className={returnClasses}
            type="button"
            disabled={busy}
            onClick={() => {
              setSent(false);
              setOtp("");
              setPassword("");
              setConfirmPassword("");
              setMismatch(false);
              requestCode.reset();
              resetPassword.reset();
            }}
          >
            Request a new code or change email
          </button>
        )}
        <Link className={returnClasses} to={loginUrl} onClick={toLogin}>
          <Icon name="arrow_back" className={returnArrowClasses} />
          Return to Sign In
        </Link>
      </div>
    </AuthLayout>
  );
}
