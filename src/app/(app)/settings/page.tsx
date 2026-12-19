import { Suspense } from "react";
import type { Metadata } from "next";
import { KeyRound, Scale, ShieldCheck } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { PageSkeleton } from "@/components/ui/Skeletons";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { getSalesAgentRuntimeSummary } from "@/lib/config/env";
import { DEFAULT_EXECUTION_SCORING_WEIGHTS } from "@/lib/config/rubric";
import { getAppContext } from "@/lib/data/context";
import { detectExecutionSchemaCapabilities } from "@/lib/db/schema-capabilities";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Settings",
};

async function SettingsContent() {
  const context = await getAppContext();
  if (!context.access.ok || context.schemaError) {
    return null;
  }

  const runtime = getSalesAgentRuntimeSummary();
  const supabase = await createServerSupabaseClient();
  const caps = await detectExecutionSchemaCapabilities(supabase, { bypassCache: true });

  const statusRows: Array<{ label: string; badge: string; tone: "success" | "warning" | "info" | "danger" }> = [
    {
      label: "Supabase Database (Independent)",
      badge: runtime.supabaseConfigured ? "Connected" : "Missing",
      tone: runtime.supabaseConfigured ? "success" : "danger",
    },
    {
      label: "Migration 003 (Normalized Execution Tables)",
      badge: caps.migration003Applied ? "Applied" : "Optional SQL pending (001/002 active)",
      tone: caps.migration003Applied ? "success" : "warning",
    },
    {
      label: "SALES_AGENT_ADMIN_EMAILS",
      badge: runtime.adminAllowlistConfigured
        ? `${runtime.adminAllowlistCount} admin(s)`
        : "Unconfigured (fail-closed)",
      tone: runtime.adminAllowlistConfigured ? "success" : "danger",
    },
    {
      label: "Groq AI (Strong / Fast Models)",
      badge: runtime.aiConfigured ? `${runtime.aiModelStrong} / ${runtime.aiModelFast}` : "Not set",
      tone: runtime.aiConfigured ? "success" : "warning",
    },
    {
      label: "Search Providers (Tavily / Serper / Brave)",
      badge: runtime.externalSearchConfigured
        ? [
            runtime.tavilyConfigured ? "Tavily" : null,
            runtime.serperConfigured ? "Serper" : null,
            runtime.braveConfigured ? "Brave" : null,
          ]
            .filter(Boolean)
            .join(", ")
        : "None set (CSV & URL batch active)",
      tone: runtime.externalSearchConfigured ? "success" : "warning",
    },
    {
      label: "Browser Research Runtime",
      badge: runtime.browserProviderConfigured
        ? "SSRF-safe HTTP + Remote Browser"
        : "SSRF-safe Multi-Page HTTP",
      tone: runtime.browserProviderConfigured ? "success" : "info",
    },
    {
      label: "Email Sending Provider (Resend)",
      badge: runtime.emailProviderConfigured ? "Configured (approval gated)" : "Needs RESEND_API_KEY + FROM",
      tone: runtime.emailProviderConfigured ? "success" : "warning",
    },
    {
      label: "Resend Delivery Webhook Secret",
      badge: runtime.resendWebhookConfigured ? "Configured (HMAC verified)" : "Not set",
      tone: runtime.resendWebhookConfigured ? "success" : "warning",
    },
    {
      label: "Unsubscribe Token Secret",
      badge: runtime.unsubscribeSecretConfigured ? "Configured (RFC 8058)" : "Not set",
      tone: runtime.unsubscribeSecretConfigured ? "success" : "warning",
    },
    {
      label: "LinkedIn Workflow",
      badge: "Compliant manual-assisted",
      tone: "info",
    },
    {
      label: "WhatsApp Business Platform",
      badge: runtime.whatsappConfigured ? "Configured (opt-in template only)" : "Policy gated",
      tone: "info",
    },
    {
      label: "Silent Automated Sending",
      badge: "Disabled (human approval default)",
      tone: "info",
    },
  ];

  const weightRows = Object.entries(DEFAULT_EXECUTION_SCORING_WEIGHTS).map(([k, v]) => ({
    label: k.replace(/_/g, " "),
    value: v,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings & Provider Readiness"
        description="Server-only integration readiness, schema status, and transparent 100-point qualification weights. Secret values are never exposed."
        badge={<StatusBadge label="Standalone Execution Platform" tone="info" />}
      />

      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-6">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)] text-indigo-600 dark:text-indigo-400">
              <KeyRound className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-[var(--sa-ink)]">
                Integrations &amp; Security Controls
              </h2>
              <p className="mt-0.5 text-xs text-[var(--sa-muted)]">
                All credentials stay server-side in environment variables.
              </p>
            </div>
          </div>
          <dl className="mt-5 space-y-2.5 text-xs">
            {statusRows.map((row) => (
              <div
                key={row.label}
                className="flex items-center justify-between gap-3 border-b border-[var(--sa-border)] pb-2 last:border-b-0"
              >
                <dt className="text-[var(--sa-muted)]">{row.label}</dt>
                <dd className="shrink-0">
                  <StatusBadge label={row.badge} tone={row.tone} />
                </dd>
              </div>
            ))}
          </dl>
        </Card>

        <Card className="p-6">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)] text-emerald-600 dark:text-emerald-400">
              <Scale className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-[var(--sa-ink)]">
                Autonomous Qualification Rubric (100 pts)
              </h2>
              <p className="mt-0.5 text-xs text-[var(--sa-muted)]">
                Every dimension requires cited public evidence; missing evidence receives zero credit. Weights can be customized per campaign prompt.
              </p>
            </div>
          </div>
          <div className="mt-5 space-y-2">
            {weightRows.map((row) => (
              <div
                key={row.label}
                className="flex items-center justify-between rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/60 px-3.5 py-2 text-xs"
              >
                <span className="capitalize text-[var(--sa-ink-secondary)]">{row.label}</span>
                <span className="font-mono font-semibold text-[var(--sa-ink)]">{row.value} pts</span>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <Card className="p-6">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)] text-indigo-600 dark:text-indigo-400">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="space-y-1.5 text-xs text-[var(--sa-ink-secondary)]">
            <h2 className="text-base font-semibold text-[var(--sa-ink)]">
              Migration 003 (Optional Relational Upgrade)
            </h2>
            <p>
              Core execution works immediately on migrations 001 and 002. To enable dedicated normalized tables for outreach events, webhook logs, conversation replies, suppression registry, provider usage telemetry, and agent audit logs, review and run{" "}
              <code className="font-mono">docs/migrations/003_autonomous_execution_platform.sql</code>{" "}
              in the independent SalesAgent Supabase SQL Editor. Never rerun 001 or 002.
            </p>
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
