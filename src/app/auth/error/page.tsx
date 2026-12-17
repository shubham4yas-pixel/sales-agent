import Link from "next/link";
import { BrandLogo } from "@/components/layout/BrandMark";

export default function AuthErrorPage() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-[var(--sa-canvas)] px-4 text-center">
      <BrandLogo />
      <h1 className="mt-6 text-xl font-semibold text-[var(--sa-ink)]">
        Authentication Error
      </h1>
      <p className="mt-2 max-w-md text-sm text-[var(--sa-muted)]">
        The sign-in or password recovery link could not be verified. Please try signing in again.
      </p>
      <Link
        href="/login"
        className="sa-btn-primary mt-6 inline-flex items-center rounded-xl px-4 py-2 text-sm font-medium"
      >
        Return to Sign In
      </Link>
    </div>
  );
}
