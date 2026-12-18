"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
} from "lucide-react";
import { clearContextCookiesAction } from "@/app/actions/auth";
import { sanitizeRelativePath } from "@/lib/security/redirect";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";

export function LoginForm({
  isSupabaseConfigured,
  nextPath,
  initialError = null,
}: {
  isSupabaseConfigured: boolean;
  nextPath: string;
  initialError?: string | null;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"signin" | "reset">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(initialError);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  async function handleSignIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isSupabaseConfigured) return;

    setErrorMessage(null);
    setStatusMessage(null);
    setSubmitting(true);

    try {
      const supabase = createBrowserSupabaseClient();
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error) {
        setErrorMessage(error.message);
        return;
      }

      try {
        await clearContextCookiesAction();
      } catch {
        // Server context resolver also enforces valid business ownership.
      }

      const target = sanitizeRelativePath(nextPath, "/dashboard");
      router.replace(target);
      router.refresh();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Unable to sign in right now.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePasswordReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isSupabaseConfigured) return;

    setErrorMessage(null);
    setStatusMessage(null);
    setSubmitting(true);

    try {
      const supabase = createBrowserSupabaseClient();
      const redirectTo = `${window.location.origin}/auth/callback?next=/settings`;
      const { error } = await supabase.auth.resetPasswordForEmail(
        email.trim(),
        { redirectTo },
      );

      if (error) {
        setErrorMessage(error.message);
        return;
      }

      setStatusMessage(
        "If an authorized account matches this email, a password reset link has been sent.",
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Unable to request reset email.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="sa-card p-6 sm:p-8">
      <div className="mb-6">
        <h2 className="text-xl font-semibold tracking-tight text-[var(--sa-ink)]">
          {mode === "signin" ? "Sign in to SalesAgent" : "Reset password"}
        </h2>
        <p className="mt-1 text-sm text-[var(--sa-muted)]">
          {mode === "signin"
            ? "Authorized SalesAgent administrators only."
            : "Enter your verified administrator email address."}
        </p>
      </div>

      {!isSupabaseConfigured ? (
        <div
          role="alert"
          className="mb-5 flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-amber-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Supabase credentials are not configured. Set{" "}
            <code className="font-mono">NEXT_PUBLIC_SUPABASE_URL</code> and{" "}
            <code className="font-mono">NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code> in{" "}
            <code className="font-mono">.env.local</code>.
          </span>
        </div>
      ) : null}

      {errorMessage ? (
        <div
          role="alert"
          className="mb-5 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-950/35 dark:text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      ) : null}

      {statusMessage ? (
        <div
          role="status"
          className="mb-5 flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-950/35 dark:text-emerald-200"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{statusMessage}</span>
        </div>
      ) : null}

      <form
        onSubmit={mode === "signin" ? handleSignIn : handlePasswordReset}
        className="space-y-4"
      >
        <div>
          <label
            htmlFor="login-email"
            className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
          >
            Administrator Email
          </label>
          <div className="relative mt-1.5">
            <Mail
              className="pointer-events-none absolute top-3 left-3 h-4 w-4 text-[var(--sa-muted)]"
              aria-hidden="true"
            />
            <input
              id="login-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="founder@example.com"
              className="h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] pr-3 pl-9 text-sm text-[var(--sa-ink)] placeholder:text-[var(--sa-muted)]"
            />
          </div>
        </div>

        {mode === "signin" ? (
          <div>
            <label
              htmlFor="login-password"
              className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
            >
              Password
            </label>
            <div className="relative mt-1.5">
              <Lock
                className="pointer-events-none absolute top-3 left-3 h-4 w-4 text-[var(--sa-muted)]"
                aria-hidden="true"
              />
              <input
                id="login-password"
                type={showPassword ? "text" : "password"}
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] pr-10 pl-9 text-sm text-[var(--sa-ink)] placeholder:text-[var(--sa-muted)]"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute top-2.5 right-2.5 rounded-lg p-1 text-[var(--sa-muted)] hover:text-[var(--sa-ink)]"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
        ) : null}

        <button
          type="submit"
          disabled={!isSupabaseConfigured || submitting}
          className="sa-btn-primary flex h-10 w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Please wait...</span>
            </>
          ) : mode === "signin" ? (
            <span>Sign in</span>
          ) : (
            <span>Send reset link</span>
          )}
        </button>
      </form>

      <div className="mt-4 text-center">
        <button
          type="button"
          onClick={() => {
            setMode((prev) => (prev === "signin" ? "reset" : "signin"));
            setErrorMessage(null);
            setStatusMessage(null);
          }}
          className="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
        >
          {mode === "signin" ? "Forgot password?" : "Back to sign in"}
        </button>
      </div>
    </div>
  );
}
