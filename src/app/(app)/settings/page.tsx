import { Suspense } from "react";
import type { Metadata } from "next";
import { KeyRound, Scale, ShieldCheck } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { PageSkeleton } from "@/components/ui/Skeletons";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { getSalesAgentRuntimeSummary } from "@/lib/config/env";
import { sumScoringWeights } from "@/lib/config/rubric";
import { getAppContext } from "@/lib/data/context";

export const metadata: Metadata = {
  title: "Settings",
};

async function SettingsContent() {
  const context = await getAppContext();
  if (!context.access.ok || context.schemaError) {
    return null;
  }

  const runtime = getSalesAgentRuntimeSummary();
  const weights = context.globalSettings.scoringWeights;
  const totalWeight = sumScoringWeights(weights);

  const weightRows = [
    { label: "Industry relevance", value: weights.industry_relevance },
    {
      label: "Communication / WhatsApp automation need",
      value: weights.whatsapp_automation_need,
    },
    { label: "Business size and activity", value: weights.business_size_activity },
    {
      label: "Identifiable automation opportunity",
      value: weights.identifiable_opportunity,
    },
    {
      label: "Decision-maker accessibility",
      value: weights.decision_maker_accessibility,
    },
    {
      label: "Geographic and commercial suitability",
      value: weights.geographic_commercial_suitability,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings & System Status"
        description="Standalone runtime readiness, administrator authorization state, and evidence-based scoring defaults."
        badge={<StatusBadge label="Standalone Configuration" tone="info" />}
      />

      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-6">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)] text-indigo-600 dark:text-indigo-400">
              <KeyRound className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-[var(--sa-ink)]">
                Environment &amp; Integration Readiness
              </h2>
              <p className="mt-0.5 text-xs text-[var(--sa-muted)]">
                Credentials remain server-only and are never printed in UI responses.
              </p>
            </div>
          </div>

          <dl className="mt-5 space-y-3 text-sm">
            <div className="flex items-center justify-between gap-4 border-b border-[var(--sa-border)] pb-2.5">
              <dt className="text-[var(--sa-muted)]">Supabase Connection</dt>
              <dd>
                <StatusBadge
                  label={runtime.supabaseConfigured ? "Configured" : "Missing"}
                  tone={runtime.supabaseConfigured ? "success" : "danger"}
                />
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 border-b border-[var(--sa-border)] pb-2.5">
              <dt className="text-[var(--sa-muted)]">SALES_AGENT_ADMIN_EMAILS</dt>
              <dd>
                <StatusBadge
                  label={
                    runtime.adminAllowlistConfigured
                      ? `${runtime.adminAllowlistCount} admin email(s)`
                      : "Unconfigured (fail-closed)"
                  }
                  tone={runtime.adminAllowlistConfigured ? "success" : "danger"}
                />
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 border-b border-[var(--sa-border)] pb-2.5">
              <dt className="text-[var(--sa-muted)]">SALES_AGENT_GROQ_API_KEY</dt>
              <dd>
                <StatusBadge
                  label={runtime.aiConfigured ? "Configured" : "Not set yet"}
                  tone={runtime.aiConfigured ? "success" : "warning"}
                />
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 border-b border-[var(--sa-border)] pb-2.5">
              <dt className="text-[var(--sa-muted)]">SALES_AGENT_GROQ_MODEL</dt>
              <dd className="font-mono text-xs text-[var(--sa-ink)]">
                {runtime.aiModel}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 border-b border-[var(--sa-border)] pb-2.5">
              <dt className="text-[var(--sa-muted)]">Discovery Modes</dt>
              <dd className="font-mono text-xs text-[var(--sa-ink)]">
                {runtime.supportedDiscoveryModes.join(", ")}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 border-b border-[var(--sa-border)] pb-2.5">
              <dt className="text-[var(--sa-muted)]">SALES_AGENT_TAVILY_API_KEY</dt>
              <dd>
                <StatusBadge
                  label={
                    runtime.tavilyConfigured
                      ? "Configured (Tavily active)"
                      : "Missing (add key in .env.local)"
                  }
                  tone={runtime.tavilyConfigured ? "success" : "warning"}
                />
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-[var(--sa-muted)]">Automated Outreach Send</dt>
              <dd>
                <StatusBadge label="Hard-Disabled" tone="info" />
              </dd>
            </div>
          </dl>
        </Card>

        <Card className="p-6">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)] text-emerald-600 dark:text-emerald-400">
              <Scale className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-[var(--sa-ink)]">
                Default Qualification Rubric
              </h2>
              <p className="mt-0.5 text-xs text-[var(--sa-muted)]">
                Stored in <code className="font-mono">sales_settings</code>. Missing attributes always receive zero credit.
              </p>
            </div>
          </div>

          <div className="mt-5 space-y-2.5">
            {weightRows.map((row) => (
              <div
                key={row.label}
                className="flex items-center justify-between gap-4 rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/65 px-3.5 py-2 text-sm"
              >
                <span className="text-[var(--sa-ink-secondary)]">
                  {row.label}
                </span>
                <span className="font-mono font-semibold text-[var(--sa-ink)]">
                  {row.value}
                </span>
              </div>
            ))}
            <div className="flex items-center justify-between gap-4 border-t border-[var(--sa-border)] pt-3 text-sm font-semibold">
              <span className="text-[var(--sa-ink)]">Total Rubric Weight</span>
              <span className="font-mono text-indigo-600 dark:text-indigo-400">
                {totalWeight} / 100
              </span>
            </div>
          </div>
        </Card>
      </div>

      <Card className="p-6">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)] text-indigo-600 dark:text-indigo-400">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-base font-semibold text-[var(--sa-ink)]">
              Standalone Database &amp; Auth Bootstrap Checklist
            </h2>
            <ol className="mt-2 list-decimal space-y-1.5 pl-4 text-xs text-[var(--sa-ink-secondary)]">
              <li>
                Create a dedicated Supabase project separate from ClientWeb.
              </li>
              <li>
                Review and execute{" "}
                <code className="font-mono">
                  docs/migrations/001_sales_agent_standalone.sql
                </code>{" "}
                in the Supabase SQL Editor.
              </li>
              <li>
                Create your admin login user in Supabase Authentication and insert its UUID + email into{" "}
                <code className="font-mono">public.sales_admins</code>.
              </li>
              <li>
                Add matching email(s) to <code className="font-mono">SALES_AGENT_ADMIN_EMAILS</code> in{" "}
                <code className="font-mono">.env.local</code> and Vercel.
              </li>
            </ol>
          </div>
        </div>
      </Card>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<PageSkeleton cards={2} rows={5} />}>
      <SettingsContent />
    </Suspense>
  );
}
