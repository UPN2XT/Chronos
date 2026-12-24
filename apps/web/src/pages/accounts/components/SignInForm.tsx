import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { SymbolIcon as Icon } from "./SymbolIcon";
import {
  inputClasses,
  inputIconClasses,
  submitArrowClasses,
  submitClasses,
  submitSpinnerClasses,
} from "./auth-styles";
import { useAuthTransition } from "./auth-transition";
import { AuthLayout } from "./AuthLayout";
import { UniversityEmailField } from "./UniversityEmailField";
import { useSignIn } from "../auth-mutations";
import { validateAuthForm } from "../form-validation";

export function SignInForm({
  returnTo,
  sessionPending,
}: {
  returnTo: string;
  sessionPending: boolean;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const signIn = useSignIn(returnTo);
  const busy = signIn.isPending;
  const resetUrl = `/reset-password?returnTo=${encodeURIComponent(returnTo)}`;
  const toReset = useAuthTransition(resetUrl, "forward");
  const fieldClasses = "grid min-w-0 gap-2";
  function submit(event: FormEvent<HTMLFormElement>) {
    if (validateAuthForm(event) && !busy) signIn.mutate({ email, password });
  }
  return (
    <AuthLayout returnTo={returnTo}>
      <form onSubmit={submit} className="grid gap-6" noValidate>
        <UniversityEmailField email={email} setEmail={setEmail} disabled={busy} />

        <div className={fieldClasses}>
          <div className="flex items-center justify-between gap-3">
            <label className="text-sm font-semibold text-ink" htmlFor="auth-password">
              Password
            </label>
            <Link
              className="inline-flex min-h-8 items-center text-xs font-semibold text-secondary underline decoration-accent/30 underline-offset-4 transition-[color,text-decoration-color] duration-150 hover:text-ink hover:decoration-accent"
              to={resetUrl}
              onClick={toReset}
            >
              Forgot password?
            </Link>
          </div>
          <div className="group relative flex items-center">
            <Icon name="lock" className={inputIconClasses} />
            <input
              className={`${inputClasses} px-11`}
              id="auth-password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              minLength={1}
              maxLength={128}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="••••••••••••"
            />
            <button
              type="button"
              className="absolute right-1 grid size-11 place-items-center rounded-md border-0 bg-transparent text-muted transition-[color,background-color,transform] duration-150 ease-out hover:bg-wash hover:text-secondary active:scale-[0.92] active:duration-75"
              onClick={() => setShowPassword(!showPassword)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
            >
              <Icon name={showPassword ? "visibility_off" : "visibility"} />
            </button>
          </div>
        </div>
        {signIn.isError && (
          <p
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm leading-relaxed text-red-900 motion-safe:animate-rise"
          >
            {signIn.error.message}
          </p>
        )}
        <button type="submit" className={submitClasses} disabled={busy || sessionPending}>
          {busy ? "Please wait…" : "Sign In"}
          {busy ? (
            <span aria-hidden="true" className={submitSpinnerClasses} />
          ) : (
            <Icon name="arrow_forward" className={submitArrowClasses} />
          )}
        </button>
      </form>
    </AuthLayout>
  );
}
