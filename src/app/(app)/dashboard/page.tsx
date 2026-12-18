import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  KeyRound,
  Layers,
  ShieldCheck,
  Target,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { PageSkeleton } from "@/components/ui/Skeletons";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { getSalesAgentRuntimeSummary } from "@/lib/config/env";
import { getAppContext } from "@/lib/data/context";

export const metadata: Metadata = {
  title: "Dashboard",
};

async function DashboardContent() {
  const context = await getAppContext();
  if (!context.access.ok || context.schemaError) {
    return null;
  }

  const runtime = getSalesAgentRuntimeSummary();

  const activeBusinessesCount = context.businesses.filter(
    (b) => b.status === "active",
  ).length;
  const activeCampaignsCount = context.allCampaigns.filter(
    (c) => c.status === "active",
  ).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="SalesAgent Dashboard"
        description="Standalone multi-business command center. Select an active business profile and campaign in the header bar before running discovery, research, or outreach in future phases."
        badge={<StatusBadge label="Standalone Multi-Business Foundation" tone="info" />}
        actions={
          <>
            <Link
              href="/discover"
              className="sa-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
            >
              <Target className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Discover Prospects</span>
            </Link>
            <Link
              href="/prospects"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3.5 py-2 text-xs font-medium text-[var(--sa-ink-secondary)] hover:bg-[var(--sa-surface-subtle)]"
            >
              <span>Review Queue</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
            <Link
              href="/businesses"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3.5 py-2 text-xs font-medium text-[var(--sa-ink-secondary)] hover:bg-[var(--sa-surface-subtle)]"
            >
              <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Businesses</span>
            </Link>
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sa-muted)]">
            Business Profiles
          </p>
          <p className="mt-2 text-2xl font-semibold text-[var(--sa-ink)]">
            {context.businesses.length}
          </p>
          <p className="mt-1 text-xs text-[var(--sa-muted)]">
            {activeBusinessesCount} active profile
            {activeBusinessesCount === 1 ? "" : "s"}
          </p>
        </Card>

        <Card className="p-5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sa-muted)]">
            Campaigns (Selected Business)
          </p>
          <p className="mt-2 text-2xl font-semibold text-[var(--sa-ink)]">
            {context.businessCampaigns.length}
          </p>
          <p className="mt-1 text-xs text-[var(--sa-muted)]">
            {context.allCampaigns.length} total ({activeCampaignsCount} active)
          </p>
        </Card>

        <Card className="p-5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sa-muted)]">
            AI Key Status
          </p>
          <div className="mt-2.5">
            <StatusBadge
              label={
                runtime.aiConfigured
                  ? "SALES_AGENT_GROQ_API_KEY ready"
                  : "Groq key not configured"
              }
              tone={runtime.aiConfigured ? "success" : "warning"}
            />
          </div>
          <p className="mt-2 text-xs text-[var(--sa-muted)]">
            Model: <code className="font-mono">{runtime.aiModel}</code>
          </p>
        </Card>

        <Card className="p-5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sa-muted)]">
            Outreach Policy
          </p>
          <div className="mt-2.5">
            <StatusBadge label="Manual Send Only" tone="info" />
          </div>
          <p className="mt-2 text-xs text-[var(--sa-muted)]">
            Automated external sending is disabled by design.
          </p>
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)] text-indigo-600 dark:text-indigo-400">
                <Building2 className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <h2 className="text-base font-semibold text-[var(--sa-ink)]">
                  Active Context Snapshot
                </h2>
                <p className="mt-0.5 text-xs text-[var(--sa-muted)]">
                  AI research, scoring, and outreach will read strictly from this isolated business + campaign pair.
                </p>
              </div>
            </div>
          </div>

          {context.activeBusiness ? (
            <div className="mt-5 space-y-4">
              <div className="rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/65 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[var(--sa-muted)]">
                    Business Profile
                  </span>
                  <Link
                    href={`/businesses/${context.activeBusiness.id}`}
                    className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                  >
                    <span>Edit profile</span>
                    <ArrowRight className="h-3 w-3" aria-hidden="true" />
                  </Link>
                </div>
                <p className="mt-1 text-sm font-semibold text-[var(--sa-ink)]">
                  {context.activeBusiness.name}
                </p>
                <p className="mt-1 text-xs text-[var(--sa-ink-secondary)]">
                  {context.activeBusiness.description ||
                    "No description added yet."}
                </p>
              </div>

              <div className="rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/65 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[var(--sa-muted)]">
                    Active Campaign
                  </span>
                  {context.activeCampaign ? (
                    <Link
                      href={`/campaigns/${context.activeCampaign.id}`}
                      className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      <span>Edit campaign</span>
                      <ArrowRight className="h-3 w-3" aria-hidden="true" />
                    </Link>
                  ) : null}
                </div>
                {context.activeCampaign ? (
                  <>
                    <p className="mt-1 text-sm font-semibold text-[var(--sa-ink)]">
                      {context.activeCampaign.name}
                    </p>
                    <p className="mt-1 text-xs text-[var(--sa-ink-secondary)]">
                      {context.activeCampaign.objective ||
                        "No campaign objective set yet."}
                    </p>
                  </>
                ) : (
                  <p className="mt-1 text-xs text-[var(--sa-muted)]">
                    No campaign exists yet for{" "}
                    <strong>{context.activeBusiness.name}</strong>.{" "}
                    <Link
                      href={`/campaigns?businessId=${encodeURIComponent(context.activeBusiness.id)}`}
                      className="font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      Create one in Campaigns
                    </Link>
                    .
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div className="mt-5 rounded-xl border border-dashed border-[var(--sa-border-strong)] p-5 text-center">
              <p className="text-sm font-medium text-[var(--sa-ink)]">
                No business profiles configured yet
              </p>
              <p className="mt-1 text-xs text-[var(--sa-muted)]">
                Create your first business profile (for example ClientWeb, a SaaS product, or an agency) to establish isolated campaigns.
              </p>
              <Link
                href="/businesses"
                className="sa-btn-primary mt-4 inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
              >
                <span>Create Business Profile</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          )}
        </Card>

        <Card className="p-6">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)] text-emerald-600 dark:text-emerald-400">
              <Layers className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-[var(--sa-ink)]">
                Foundation Guardrails &amp; Next Phases
              </h2>
              <p className="mt-0.5 text-xs text-[var(--sa-muted)]">
                Independent infrastructure verified before enabling AI acquisition modules.
              </p>
            </div>
          </div>

          <ul className="mt-5 space-y-2.5 text-xs text-[var(--sa-ink-secondary)]">
            <li className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              <span>
                Zero ClientWeb coupling: uses dedicated Supabase auth,{" "}
                <code className="font-mono">public.sales_admins</code>, and{" "}
                <code className="font-mono">SALES_AGENT_ADMIN_EMAILS</code>.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
              <span>
                Strict database separation via composite keys{" "}
                <code className="font-mono">(campaign_id, business_id)</code>{" "}
                across downstream tables.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              <span>
                Active Phase 3: Checkpointed Prospect Discovery (CSV, URL Batch, Manual, Tavily) and Approval Queue. Next phases: AI Research, Lead Scoring, Manual Outreach Drafts, CRM, Follow-ups, and Analytics.
              </span>
            </li>
          </ul>
        </Card>
      </div>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <Suspense fallback={<PageSkeleton cards={4} rows={3} />}>
      <DashboardContent />
    </Suspense>
  );
}
