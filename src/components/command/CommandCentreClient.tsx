"use client";

import { useCallback, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  CheckCircle2,
  CirclePause,
  CirclePlay,
  ExternalLink,
  Loader2,
  OctagonX,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { CampaignExecutionSnapshot } from "@/lib/data/execution";

interface RuntimeFlags {
  aiConfigured: boolean;
  externalSearchConfigured: boolean;
  configuredSearchProviders: string[];
  emailProviderConfigured: boolean;
  gmailConnected: boolean;
  gmailAddress: string | null;
  browserProviderConfigured: boolean;
  migration003Applied: boolean;
}

const EXAMPLE_PROMPTS = [
  "Find 30 healthcare businesses and 30 real estate companies in India that could benefit from ClientWeb. Research their operations, identify founders and relevant decision-makers, find verified business emails, score their potential and prepare personalised sales emails.",
  "Find 50 coaching institutes in Delhi NCR and prepare personalised outreach explaining how ClientWeb can help manage admission enquiries and prospective student communication.",
  "Find 25 hotels in Bangalore that receive substantial customer enquiries and prepare customised pitches.",
];

const PIPELINE_STAGES: Array<{
  key: keyof CampaignExecutionSnapshot["pipeline"];
  label: string;
  href: string;
}> = [
  { key: "discovered", label: "Discovered", href: "/prospects?filter=all" },
  { key: "researched", label: "Researched", href: "/prospects?filter=approved" },
  { key: "qualified", label: "Qualified", href: "/prospects?filter=approved" },
  { key: "contactIdentified", label: "Contact Found", href: "/prospects?filter=approved" },
  { key: "draftGenerated", label: "Drafts Ready", href: "/outreach" },
  { key: "approved", label: "Approved", href: "/outreach?tab=approved" },
  { key: "sent", label: "Sent", href: "/outreach?tab=sent" },
  { key: "replied", label: "Replied", href: "/followups" },
  { key: "converted", label: "Converted", href: "/followups" },
];

export function CommandCentreClient({
  businessId,
  businessName,
  initialSnapshot,
  runtime,
}: {
  businessId: string | null;
  businessName: string | null;
  initialSnapshot: CampaignExecutionSnapshot | null;
  runtime: RuntimeFlags;
}) {
  const router = useRouter();
  const [snapshot, setSnapshot] = useState<CampaignExecutionSnapshot | null>(initialSnapshot);
  const [prompt, setPrompt] = useState("");
  const [followUp, setFollowUp] = useState("");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [industryFilter, setIndustryFilter] = useState<string>("");
  const [expandedDraftId, setExpandedDraftId] = useState<string | null>(null);
  const [isRunningLoop, setIsRunningLoop] = useState(false);
  const [isPending, startTransition] = useTransition();

  const [prevInitialSnapshot, setPrevInitialSnapshot] = useState(initialSnapshot);
  if (initialSnapshot !== prevInitialSnapshot) {
    setPrevInitialSnapshot(initialSnapshot);
    setSnapshot(initialSnapshot);
  }

  const refreshSnapshot = useCallback(async (campaignId: string) => {
    if (!businessId) return null;
    try {
      const res = await fetch(
        `/api/campaigns/${encodeURIComponent(campaignId)}/status?businessId=${encodeURIComponent(businessId)}`,
        { cache: "no-store" },
      );
      if (!res.ok) return null;
      const json = (await res.json()) as { ok: boolean; snapshot?: CampaignExecutionSnapshot };
      if (json.ok && json.snapshot) {
        setSnapshot(json.snapshot);
        return json.snapshot;
      }
    } catch {
      // Transient refresh error ignored cleanly
    }
    return null;
  }, [businessId]);

  function launchCampaignFromPrompt() {
    if (!businessId || prompt.trim().length < 5) return;
    setErrorMessage(null);
    setStatusMessage("Planning campaign with AI...");
    startTransition(async () => {
      try {
        const res = await fetch("/api/command", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            businessId,
            prompt: prompt.trim(),
            mode: "new_campaign",
            autoStart: true,
          }),
        });
        const json = (await res.json()) as {
          ok: boolean;
          error?: string;
          campaignId?: string;
          campaignName?: string;
          searchProviderUsed?: string | null;
          usedAi?: boolean;
          discoveryError?: string | null;
        };
        if (!res.ok || !json.ok || !json.campaignId) {
          setErrorMessage(json.error ?? "Unable to start campaign.");
          setStatusMessage(null);
          return;
        }
        setPrompt("");
        const plannerNote = json.usedAi ? "AI-planned" : "deterministic fallback planner (check Groq key in Settings)";
        if (json.discoveryError) {
          setErrorMessage(`Campaign "${json.campaignName}" created, but discovery failed to queue: ${json.discoveryError}`);
          setStatusMessage(null);
        } else if (json.searchProviderUsed) {
          setStatusMessage(
            `Campaign "${json.campaignName}" created (${plannerNote}). Starting discovery via ${json.searchProviderUsed}…`,
          );
          await refreshSnapshot(json.campaignId);
          router.refresh();
          await runExecutionStepsForCampaign(json.campaignId);
          return;
        } else {
          setStatusMessage(
            `Campaign "${json.campaignName}" created (${plannerNote}). No live web search key detected in this runtime — check Settings → Live Provider Check, or import URLs/CSV in Discover.`,
          );
        }
        await refreshSnapshot(json.campaignId);
        router.refresh();
      } catch {
        setErrorMessage("Network error while creating campaign.");
        setStatusMessage(null);
      }
    });
  }

  function submitFollowUpInstruction() {
    if (!businessId || !snapshot || followUp.trim().length < 3) return;
    setErrorMessage(null);
    setStatusMessage(null);
    startTransition(async () => {
      try {
        const res = await fetch("/api/command", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            businessId,
            campaignId: snapshot.campaignId,
            prompt: followUp.trim(),
            mode: "followup",
          }),
        });
        const json = (await res.json()) as {
          ok: boolean;
          summary?: string;
          error?: string;
          needsExecutionStep?: boolean;
        };
        if (!res.ok || !json.ok) {
          setErrorMessage(json.error ?? "Could not apply instruction.");
          return;
        }
        setFollowUp("");
        setStatusMessage(json.summary ?? "Instruction applied.");
        await refreshSnapshot(snapshot.campaignId);
        router.refresh();
      } catch {
        setErrorMessage("Network error applying instruction.");
      }
    });
  }

  async function controlExecution(action: "pause" | "resume" | "cancel") {
    if (!businessId || !snapshot) return;
    setErrorMessage(null);
    if (action === "pause" || action === "cancel") setIsRunningLoop(false);
    try {
      const res = await fetch(`/api/campaigns/${encodeURIComponent(snapshot.campaignId)}/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ businessId, action }),
      });
      const json = (await res.json()) as { ok: boolean; summary?: string; error?: string };
      if (!res.ok || !json.ok) {
        setErrorMessage(json.error ?? `Could not ${action} campaign.`);
        return;
      }
      setStatusMessage(json.summary ?? `Campaign ${action} requested.`);
      await refreshSnapshot(snapshot.campaignId);
      router.refresh();
    } catch {
      setErrorMessage(`Network error during ${action}.`);
    }
  }

  async function runExecutionStepsForCampaign(campaignId: string) {
    if (!businessId || isRunningLoop) return;
    setErrorMessage(null);
    setIsRunningLoop(true);
    setStatusMessage("Executing checkpointed AI discovery, research, scoring, and outreach drafting...");
    try {
      // Bounded loop inside the open session; state checkpoints after every step in PostgreSQL
      for (let i = 0; i < 30; i++) {
        const res = await fetch(`/api/campaigns/${encodeURIComponent(campaignId)}/execute`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ businessId, action: "step", maxProspectsInStep: 2 }),
        });
        const json = (await res.json()) as {
          ok: boolean;
          message?: string;
          status?: string;
          done?: boolean;
        };
        if (!res.ok || !json.ok) {
          setErrorMessage(json.message ?? "Execution step failed.");
          setStatusMessage(null);
          break;
        }
        setStatusMessage(json.message ?? "Step completed.");
        await refreshSnapshot(campaignId);
        if (json.done || json.status === "paused" || json.status === "cancelled" || json.status === "awaiting_approval") {
          break;
        }
      }
      router.refresh();
    } catch {
      setErrorMessage("Execution paused due to a network interruption. Click Run Next Steps to resume from checkpoint.");
    } finally {
      setIsRunningLoop(false);
    }
  }

  async function runExecutionSteps() {
    if (!snapshot) return;
    await runExecutionStepsForCampaign(snapshot.campaignId);
  }

  const executionStatus = snapshot?.plan?.executionStatus ?? (snapshot ? "active" : "idle");

  return (
    <div className="space-y-6">
      {/* Primary Natural-Language Command Bar */}
      <Card className="border-indigo-500/25 bg-[var(--sa-surface)] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-lg font-semibold text-[var(--sa-ink)]">
                AI Sales Command Centre
              </h1>
              <p className="text-xs text-[var(--sa-muted)]">
                {businessName
                  ? `Operating for ${businessName} · Tell SalesAgent who to find, what to research, and what outreach to prepare.`
                  : "Create or select a business profile first."}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge
              label={runtime.aiConfigured ? "AI Ready" : "AI Key Missing"}
              tone={runtime.aiConfigured ? "success" : "warning"}
            />
            <StatusBadge
              label={
                runtime.externalSearchConfigured
                  ? `Search: ${runtime.configuredSearchProviders.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join("/")}`
                  : "Search Key Needed"
              }
              tone={runtime.externalSearchConfigured ? "success" : "warning"}
            />
            <StatusBadge
              label={
                runtime.gmailConnected && runtime.emailProviderConfigured
                  ? "Gmail & Resend Ready"
                  : runtime.gmailConnected
                    ? `Gmail Connected`
                    : runtime.emailProviderConfigured
                      ? "Resend Connected"
                      : "Email Setup Needed"
              }
              tone={runtime.gmailConnected || runtime.emailProviderConfigured ? "success" : "warning"}
            />
            <StatusBadge label="Approval Gate On" tone="info" />
          </div>
        </div>

        <div className="mt-4">
          <label htmlFor="sales-command-input" className="sr-only">
            Natural-language campaign instruction
          </label>
          <textarea
            id="sales-command-input"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={4}
            maxLength={4000}
            disabled={!businessId || isPending}
            placeholder="Describe the companies you want to target, what you're selling and who you want to reach..."
            className="w-full resize-y rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-canvas)] p-3.5 text-sm text-[var(--sa-ink)] placeholder:text-[var(--sa-muted)] focus:border-indigo-500 focus:outline-none"
          />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {EXAMPLE_PROMPTS.map((ex, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setPrompt(ex)}
                  className="rounded-lg border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)] px-2.5 py-1 text-[11px] text-[var(--sa-ink-secondary)] hover:border-indigo-400"
                >
                  Use example {idx + 1}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={!businessId || prompt.trim().length < 5 || isPending}
              onClick={launchCampaignFromPrompt}
              className="sa-btn-primary inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold disabled:opacity-50"
            >
              {isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="h-4 w-4" aria-hidden="true" />
              )}
              <span>Launch AI Campaign</span>
            </button>
          </div>
        </div>

        {statusMessage ? (
          <p role="status" className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{statusMessage}</span>
          </p>
        ) : null}
        {errorMessage ? (
          <p role="alert" className="mt-3 rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            {errorMessage}
          </p>
        ) : null}
      </Card>

      {!snapshot ? (
        <Card className="p-6 text-center text-sm text-[var(--sa-muted)]">
          No active campaign selected yet. Enter a natural-language instruction above to plan and launch your first autonomous campaign.
        </Card>
      ) : (
        <>
          {/* Active Campaign Control & Contextual Refinement Bar */}
          <Card className="p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-semibold text-[var(--sa-ink)]">
                    {snapshot.campaignName}
                  </h2>
                  <StatusBadge
                    label={executionStatus.replace(/_/g, " ")}
                    tone={
                      executionStatus === "awaiting_approval" || executionStatus === "completed"
                        ? "success"
                        : executionStatus === "running"
                          ? "info"
                          : executionStatus === "paused"
                            ? "warning"
                            : "neutral"
                    }
                  />
                </div>
                <p className="mt-1 text-xs text-[var(--sa-muted)]">
                  {snapshot.plan?.summary ?? snapshot.objective}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isRunningLoop}
                  onClick={runExecutionSteps}
                  className="sa-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  {isRunningLoop ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <CirclePlay className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{isRunningLoop ? "Executing…" : "Run Next Steps"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => controlExecution("pause")}
                  className="inline-flex items-center gap-1 rounded-xl border border-[var(--sa-border-strong)] px-3 py-2 text-xs font-medium text-[var(--sa-ink-secondary)] hover:bg-[var(--sa-surface-subtle)]"
                >
                  <CirclePause className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Pause</span>
                </button>
                <button
                  type="button"
                  onClick={() => controlExecution("resume")}
                  className="inline-flex items-center gap-1 rounded-xl border border-[var(--sa-border-strong)] px-3 py-2 text-xs font-medium text-[var(--sa-ink-secondary)] hover:bg-[var(--sa-surface-subtle)]"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Resume</span>
                </button>
                <button
                  type="button"
                  onClick={() => controlExecution("cancel")}
                  className="inline-flex items-center gap-1 rounded-xl border border-rose-500/30 px-3 py-2 text-xs font-medium text-rose-600 hover:bg-rose-500/10 dark:text-rose-300"
                >
                  <OctagonX className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Cancel</span>
                </button>
              </div>
            </div>

            {/* Blocked discovery recovery banner */}
            {snapshot.plan?.steps?.some((s) => s.key === "discover" && s.status === "blocked") ? (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
                <div className="space-y-0.5">
                  <p className="font-semibold">
                    {runtime.externalSearchConfigured
                      ? `Live search (${runtime.configuredSearchProviders.join(", ")}) is now detected — this campaign can be unblocked.`
                      : "Prospect Discovery is blocked: no live web search API key is present in this runtime."}
                  </p>
                  <p className="text-[11px] opacity-90">
                    {runtime.externalSearchConfigured
                      ? "Click Unblock & Start Discovery to clear the stale checkpoint and begin searching."
                      : "Confirm SALES_AGENT_TAVILY_API_KEY is enabled for Vercel Production and redeploy, then check Settings."}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {runtime.externalSearchConfigured ? (
                    <button
                      type="button"
                      disabled={isRunningLoop}
                      onClick={async () => {
                        await controlExecution("resume");
                        await runExecutionSteps();
                      }}
                      className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-500 disabled:opacity-50"
                    >
                      Unblock &amp; Start Discovery
                    </button>
                  ) : (
                    <Link
                      href="/settings"
                      className="rounded-lg border border-amber-600/40 px-3 py-1.5 text-xs font-semibold hover:bg-amber-500/15"
                    >
                      Check Provider Readiness →
                    </Link>
                  )}
                </div>
              </div>
            ) : null}

            {/* Contextual follow-up command bar */}
            <div className="mt-4 flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={followUp}
                onChange={(e) => setFollowUp(e.target.value)}
                placeholder='Give a follow-up instruction, e.g. "Find founders instead", "Prepare outreach only above 75", or "Rewrite pitches shorter"'
                className="flex-1 rounded-xl border border-[var(--sa-border)] bg-[var(--sa-canvas)] px-3 py-2 text-xs text-[var(--sa-ink)] placeholder:text-[var(--sa-muted)] focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="button"
                disabled={isPending || followUp.trim().length < 3}
                onClick={submitFollowUpInstruction}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3.5 py-2 text-xs font-medium text-[var(--sa-ink)] hover:bg-[var(--sa-surface-subtle)] disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Apply Instruction</span>
              </button>
            </div>

            {/* Agent Execution Plan Steps */}
            {snapshot.plan?.steps?.length ? (
              <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {snapshot.plan.steps.map((step) => (
                  <div
                    key={step.key}
                    className="rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/60 p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--sa-ink)]">{step.label}</span>
                      <StatusBadge
                        label={step.status}
                        tone={
                          step.status === "completed"
                            ? "success"
                            : step.status === "running"
                              ? "info"
                              : step.status === "blocked" || step.status === "paused"
                                ? "warning"
                                : "neutral"
                        }
                      />
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] text-[var(--sa-muted)]">{step.detail}</p>
                  </div>
                ))}
              </div>
            ) : null}
          </Card>

          {/* 9-Stage Campaign Pipeline */}
          <Card className="p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[var(--sa-ink)]">Campaign Pipeline</h2>
              <span className="text-[11px] text-[var(--sa-muted)]">
                Click any stage to inspect records
              </span>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-9">
              {PIPELINE_STAGES.map((stage) => (
                <Link
                  key={stage.key}
                  href={stage.href}
                  className="rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/70 p-2.5 text-center transition-colors hover:border-indigo-400"
                >
                  <p className="text-lg font-semibold text-[var(--sa-ink)]">
                    {snapshot.pipeline[stage.key]}
                  </p>
                  <p className="mt-0.5 text-[10px] font-medium text-[var(--sa-muted)]">
                    {stage.label}
                  </p>
                </Link>
              ))}
            </div>
          </Card>

          {/* Execution KPI Strip */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Card className="p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sa-muted)]">Decision-Makers</p>
              <p className="mt-1 text-2xl font-semibold text-[var(--sa-ink)]">{snapshot.metrics.decisionMakersIdentified}</p>
              <p className="mt-0.5 text-[11px] text-[var(--sa-muted)]">Public contacts recorded</p>
            </Card>
            <Card className="p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sa-muted)]">Awaiting Approval</p>
              <p className="mt-1 text-2xl font-semibold text-amber-600 dark:text-amber-300">{snapshot.metrics.messagesAwaitingApproval}</p>
              <Link href="/outreach" className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:underline dark:text-indigo-400">
                Review drafts <ArrowRight className="h-3 w-3" aria-hidden="true" />
              </Link>
            </Card>
            <Card className="p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sa-muted)]">Messages Sent</p>
              <p className="mt-1 text-2xl font-semibold text-[var(--sa-ink)]">{snapshot.metrics.messagesSent}</p>
              <p className="mt-0.5 text-[11px] text-[var(--sa-muted)]">{snapshot.metrics.messagesApproved} approved ready</p>
            </Card>
            <Card className="p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sa-muted)]">Replies / Meetings</p>
              <p className="mt-1 text-2xl font-semibold text-[var(--sa-ink)]">
                {snapshot.metrics.repliesReceived} / {snapshot.metrics.meetingsBooked}
              </p>
              <p className="mt-0.5 text-[11px] text-[var(--sa-muted)]">
                {snapshot.metrics.conversionRatePct}% conversion rate
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sa-muted)]">Est. AI Cost</p>
              <p className="mt-1 text-2xl font-semibold text-[var(--sa-ink)]">
                ${snapshot.metrics.estimatedAiCostUsd.toFixed(4)}
              </p>
              <p className="mt-0.5 text-[11px] text-[var(--sa-muted)]">
                {runtime.migration003Applied ? "Schema 003 active" : "Schema 001/002 mode"}
              </p>
            </Card>
          </div>

          {/* Ranked Prospects Execution Table */}
          {(() => {
            const visibleProspects = snapshot.topProspects.filter((p) =>
              industryFilter ? (p.industry ?? "").toLowerCase() === industryFilter.toLowerCase() : true,
            );
            return (
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sa-border)] px-5 py-3.5">
              <div>
                <h2 className="text-sm font-semibold text-[var(--sa-ink)]">
                  Ranked Prospects ({visibleProspects.length})
                </h2>
                <p className="text-xs text-[var(--sa-muted)]">
                  Ordered by commercial fit &amp; evidence-backed score out of 100 across industries.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {snapshot.industries.length > 0 ? (
                  <select
                    aria-label="Filter ranked prospects by industry"
                    value={industryFilter}
                    onChange={(e) => setIndustryFilter(e.target.value)}
                    className="rounded-lg border border-[var(--sa-border)] bg-[var(--sa-canvas)] px-2.5 py-1.5 text-xs text-[var(--sa-ink)]"
                  >
                    <option value="">All industries ({snapshot.industries.length})</option>
                    {snapshot.industries.map((ind) => (
                      <option key={ind} value={ind}>
                        {ind}
                      </option>
                    ))}
                  </select>
                ) : null}
                <Link
                  href="/outreach"
                  className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
                >
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Approval Queue</span>
                </Link>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/60 text-[11px] uppercase tracking-wider text-[var(--sa-muted)]">
                  <tr>
                    <th className="px-4 py-2.5">Company &amp; Industry</th>
                    <th className="px-4 py-2.5">Opportunity &amp; Evidence</th>
                    <th className="px-4 py-2.5">Score</th>
                    <th className="px-4 py-2.5">Decision-Maker / Contact</th>
                    <th className="px-4 py-2.5">Draft / Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--sa-border)]">
                  {visibleProspects.slice(0, 40).map((p) => (
                    <tr key={p.id} className="align-top hover:bg-[var(--sa-surface-subtle)]/40">
                      <td className="max-w-[230px] px-4 py-2.5">
                        <Link
                          href={`/prospects/${p.id}`}
                          className="font-semibold text-[var(--sa-ink)] hover:text-indigo-600 dark:hover:text-indigo-400"
                        >
                          {p.business_name}
                        </Link>
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          <StatusBadge label={p.industry ?? "Unclassified"} tone="info" />
                        </div>
                        {p.description ? (
                          <p className="mt-1 line-clamp-2 text-[11px] text-[var(--sa-muted)]">
                            {p.description}
                          </p>
                        ) : null}
                      </td>
                      <td className="max-w-[280px] px-4 py-2.5">
                        <p className="line-clamp-2 text-[11px] font-medium text-[var(--sa-ink-secondary)]">
                          {p.business_opportunity ?? "Pending research assessment"}
                        </p>
                        <p className="mt-1 text-[10px] text-[var(--sa-muted)]">
                          {p.evidence_count > 0
                            ? `${p.evidence_count} verified evidence item(s)`
                            : "No research evidence yet"}
                          {p.verified_fact_sample ? ` · “${p.verified_fact_sample.slice(0, 75)}${p.verified_fact_sample.length > 75 ? "…" : ""}”` : ""}
                        </p>
                      </td>
                      <td className="px-4 py-2.5 font-mono font-semibold text-[var(--sa-ink)]">
                        <div>{p.latest_score !== null ? `${p.latest_score}/100` : "—"}</div>
                        <div className="mt-1 font-sans">
                          <StatusBadge
                            label={p.pipeline_stage.replace(/_/g, " ")}
                            tone={
                              p.pipeline_stage === "qualified" || p.pipeline_stage === "responded" || p.pipeline_stage === "demo_scheduled"
                                ? "success"
                                : p.pipeline_stage === "contacted" || p.pipeline_stage === "researched"
                                  ? "info"
                                  : "neutral"
                            }
                          />
                        </div>
                      </td>
                      <td className="px-4 py-2.5">
                        {p.primary_contact_name ? (
                          <div className="flex items-center gap-1 font-medium text-[var(--sa-ink)]">
                            <UserCheck className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                            <span>{p.primary_contact_name}</span>
                          </div>
                        ) : null}
                        <div className="text-[11px] text-[var(--sa-muted)]">
                          {p.primary_contact_role ?? "Pending lookup"}
                        </div>
                        {p.primary_contact_email ? (
                          <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px]">
                            <span className="text-[var(--sa-ink-secondary)]">{p.primary_contact_email}</span>
                            <StatusBadge
                              label={p.primary_contact_email_verified ? "Verified" : "Unverified"}
                              tone={p.primary_contact_email_verified ? "success" : "warning"}
                            />
                          </div>
                        ) : (
                          <div className="mt-0.5 text-[10px] text-[var(--sa-muted)]">No public email</div>
                        )}
                        {p.primary_profile_url ? (
                          <a
                            href={p.primary_profile_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-indigo-600 hover:underline dark:text-indigo-400"
                          >
                            Profile <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                          </a>
                        ) : null}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex flex-col items-start gap-1">
                          <span className="font-mono text-[11px] text-[var(--sa-ink-secondary)]">
                            {p.draft_count} draft(s) ({p.approved_draft_count} ok)
                          </span>
                          {p.email_draft_preview ? (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedDraftId(expandedDraftId === p.id ? null : p.id)
                              }
                              className="text-[11px] font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                            >
                              {expandedDraftId === p.id ? "Hide email draft" : "Preview email"}
                            </button>
                          ) : null}
                          <Link
                            href={`/prospects/${p.id}`}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                          >
                            Dossier <ArrowRight className="h-3 w-3" aria-hidden="true" />
                          </Link>
                        </div>
                        {expandedDraftId === p.id && p.email_draft_preview ? (
                          <div className="mt-2 max-w-[280px] rounded-lg border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)] p-2 text-[11px] text-[var(--sa-ink-secondary)]">
                            {p.email_draft_subject ? (
                              <p className="font-semibold text-[var(--sa-ink)]">
                                {p.email_draft_subject}
                              </p>
                            ) : null}
                            <p className="mt-1 whitespace-pre-wrap leading-relaxed">
                              {p.email_draft_preview}
                            </p>
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                  {visibleProspects.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-[var(--sa-muted)]">
                        {industryFilter
                          ? `No prospects found in ${industryFilter}.`
                          : "No prospects discovered yet for this campaign."}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </Card>
            );
          })()}

          {/* Recent Execution Activity Log */}
          {snapshot.recentActivities.length > 0 ? (
            <Card className="p-5">
              <h2 className="text-sm font-semibold text-[var(--sa-ink)]">Recent Agent Execution Log</h2>
              <ul className="mt-3 space-y-2 text-xs">
                {snapshot.recentActivities.slice(0, 8).map((a) => (
                  <li key={a.id} className="flex items-start justify-between gap-3 border-b border-[var(--sa-border)] pb-2 last:border-b-0">
                    <span className="text-[var(--sa-ink-secondary)]">{a.summary}</span>
                    <span className="shrink-0 font-mono text-[10px] text-[var(--sa-muted)]">
                      {new Date(a.occurred_at).toLocaleString()}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </>
      )}
    </div>
  );
}
