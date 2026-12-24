import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { apiClient } from "../../shared/api/client";
import type { paths } from "../../shared/api/schema";
import { notify } from "../../shared/ui/messages";

type SignIn = NonNullable<
  paths["/api/auth/sign-in/email"]["post"]["requestBody"]
>["content"]["application/json"];
type PasswordReset = NonNullable<
  paths["/api/auth/email-otp/reset-password"]["post"]["requestBody"]
>["content"]["application/json"];

function normalizeEmail(email: string) {
  const value = email.trim().toLowerCase();
  if (!/^[^@\s]+@(student\.)?chronos\.example$/.test(value))
    throw new Error("Enter your university email address.");
  return value;
}

export function useSignIn(returnTo: string) {
  const cache = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: async (body: SignIn) => {
      const { response } = await apiClient.POST("/api/auth/sign-in/email", {
        body: { ...body, email: normalizeEmail(body.email) },
      });
      if (!response.ok)
        throw new Error(
          response.status === 429
            ? "Too many attempts. Please wait a minute."
            : "Incorrect email or password, or your account is inactive.",
        );
    },
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: ["account"] });
      navigate(returnTo, { replace: true });
    },
    onError: (error) => notify.error(error.message),
  });
}

export function useRequestResetCode() {
  return useMutation({
    mutationFn: async (email: string) => {
      const { response } = await apiClient.POST("/api/auth/email-otp/request-password-reset", {
        body: { email: normalizeEmail(email) },
      });
      if (!response.ok) throw new Error("Could not send a code. Please try again later.");
    },
    onSuccess: () =>
      notify.info(
        "If an active account exists, a code has been sent to your university email. It expires in 5 minutes.",
      ),
    onError: (error) => notify.error(error.message),
  });
}

export function useResetPassword(returnTo: string) {
  const navigate = useNavigate();
  return useMutation({
    mutationFn: async (body: PasswordReset) => {
      const { response } = await apiClient.POST("/api/auth/email-otp/reset-password", {
        body: { ...body, email: normalizeEmail(body.email) },
      });
      if (!response.ok)
        throw new Error("The code is invalid or expired. Request a new code and try again.");
    },
    onSuccess: () => {
      notify.success("Password reset. Sign in with your new password.");
      navigate(`/login?returnTo=${encodeURIComponent(returnTo)}`, { replace: true });
    },
    onError: (error) => notify.error(error.message),
  });
}
