import Link from "next/link";
import { BrandLogo } from "@/components/layout/BrandMark";

export default function NotFoundPage() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-[var(--sa-canvas)] px-4 text-center">
      <BrandLogo />
      <h1 className="mt-6 text-2xl font-semibold tracking-tight text-[var(--sa-ink)]">
        Page not found
      </h1>
      <p className="mt-2 max-w-md text-sm text-[var(--sa-muted)]">
        The requested resource does not exist or is restricted to authorized SalesAgent administrators.
      </p>
      <Link
        href="/dashboard"
        className="sa-btn-primary mt-6 inline-flex items-center rounded-xl px-4 py-2 text-sm font-medium"
      >
        Go to Dashboard
      </Link>
    </div>
  );
}
