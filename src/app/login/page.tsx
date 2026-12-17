import { Suspense } from "react";
import type { Metadata } from "next";
import { Building2, ShieldCheck, Target } from "lucide-react";
import { LoginForm } from "@/components/auth/LoginForm";
import { BrandLogo } from "@/components/layout/BrandMark";
import { sanitizeRelativePath } from "@/lib/security/redirect";
import { getSupabaseEnv } from "@/lib/supabase/env";

export const metadata: Metadata = {
  title: "Sign In",
};

const HIGHLIGHTS = [
  {
    title: "Multi-Business Profiles",
    description:
      "Manage products, value propositions, pricing summaries, and verified capabilities per venture without mixing contexts.",
    icon: Building2,
  },
  {
    title: "Campaign Isolation",
    description:
      "Scope geographies, industries, ICPs, and outreach strategies cleanly under each parent business profile.",
    icon: Target,
  },
  {
    title: "Dedicated Admin Security",
    description:
      "Independent Supabase project, dedicated administrator allowlist, and strict PostgreSQL Row Level Security.",
    icon: ShieldCheck,
  },
];

async function LoginContent({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const params = await searchParams;
  const { isConfigured } = getSupabaseEnv();
  const nextPath = sanitizeRelativePath(params.next, "/dashboard");
  const initialError =
    params.error === "auth_callback_failed"
      ? "Verification link expired or invalid. Please sign in below."
      : null;

  return (
    <LoginForm
      isSupabaseConfigured={isConfigured}
      nextPath={nextPath}
      initialError={initialError}
    />
  );
}

export default function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-2">
      <div
        style={{ backgroundImage: "var(--sa-sidebar-bg)" }}
        className="hidden flex-col justify-between p-10 text-white lg:flex"
      >
        <BrandLogo variant="light" showSubtitle />

        <div className="max-w-lg space-y-6">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-indigo-300">
              Private Acquisition Platform
            </p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white">
              One workspace for every product, venture, and outreach campaign.
            </h1>
          </div>

          <div className="space-y-4">
            {HIGHLIGHTS.map(({ title, description, icon: Icon }) => (
              <div
                key={title}
                className="flex items-start gap-3.5 rounded-2xl border border-white/10 bg-white/[0.04] p-4"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-300">
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <h2 className="text-sm font-semibold text-white">{title}</h2>
                  <p className="mt-1 text-xs leading-relaxed text-slate-300">
                    {description}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <p className="text-xs text-slate-400">
          Standalone application · Isolated from ClientWeb production systems
        </p>
      </div>

      <div className="flex flex-col items-center justify-center bg-[var(--sa-canvas)] px-4 py-10 sm:px-8">
        <div className="w-full max-w-md space-y-6">
          <div className="flex justify-center lg:hidden">
            <BrandLogo showSubtitle />
          </div>
          <Suspense
            fallback={
              <div className="sa-card h-80 animate-pulse p-8" />
            }
          >
            <LoginContent searchParams={searchParams} />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
