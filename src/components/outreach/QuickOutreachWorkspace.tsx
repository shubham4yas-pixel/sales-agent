"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Ban,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Mail,
  RefreshCw,
  Search,
  Sparkles,
  UserCheck,
} from "lucide-react";
import {
  markProspectContactedAction,
  suppressProspectAction,
} from "@/app/actions/outreach";
import { updateProspectFollowupDateAction } from "@/app/actions/pipeline";
import { prepareDraftsAction } from "@/app/actions/research";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { EmailTrackingSummary } from "@/lib/outreach/tracking-summary";
import { getPipelineStageDefinition, resolvePipelineStage13 } from "@/lib/pipeline/stages";
import type { SalesPipelineStage } from "@/types/database";
import { EmailComposer } from "./EmailComposer";

export interface WorkspaceDraftItem {
  id: string;
  channel: string;
  approach: string;
  subject: string | null;
  body: string;
  body_html: string | null;
  status: string;
  verified_detail_referenced: string | null;
  created_at: string;
  recipient_override: string | null;
  saved_cc: string[];
  saved_bcc: string[];
  original_subject: string | null;
  original_body: string | null;
  original_body_html: string | null;
  tracking: EmailTrackingSummary | null;
}

export interface WorkspaceProspectItem {
  id: string;
  business_name: string;
  website_url: string | null;
  normalized_domain: string | null;
  industry: string | null;
  location: string | null;
  country: string | null;
  latest_score: number | null;
  priority: string;
  pipeline_stage: SalesPipelineStage;
  lost_reason: string | null;
  discovery_metadata: unknown;
  description: string | null;
  business_opportunity: string | null;
  contact_name: string | null;
  contact_role: string | null;
  contact_email: string | null;
  contact_email_verified: boolean;
  contact_phone: string | null;
  contact_profile_url: string | null;
  suppressed: boolean;
  last_interaction_at: string | null;
  followup_due_at: string | null;
  next_action: string;
  has_research: boolean;
  verified_facts: Array<{ topic: string; quote: string; url: string | null }>;
  decision_makers: Array<{
    id: string;
    full_name: string | null;
    designation: string;
    public_business_email: string | null;
    verification_status: string;
  }>;
  drafts: WorkspaceDraftItem[];
  recent_activities: Array<{ id: string; summary: string; occurred_at: string }>;
}

function shortDate(value: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function QuickOutreachWorkspace({
  businessId,
  senderBusinessName,
  campaignId,
  campaignName,
  availableCampaigns,
  prospects,
  initialProspectId,
  gmailConnected,
  gmailAddress,
  resendConfigured,
  defaultEmailProvider,
}: {
  businessId: string;
  senderBusinessName: string;
  campaignId: string;
  campaignName: string;
  availableCampaigns: Array<{ id: string; name: string; prospects_created: number }>;
  prospects: WorkspaceProspectItem[];
  initialProspectId?: string | null;
  gmailConnected: boolean;
  gmailAddress: string | null;
  resendConfigured: boolean;
  defaultEmailProvider: "gmail" | "resend";
}) {
  const router = useRouter();
  const [queueTab, setQueueTab] = useState<"ready" | "sent" | "all">("ready");
  const [search, setSearch] = useState("");
  const [industryFilter, setIndustryFilter] = useState("all");
  const [selectedProspectId, setSelectedProspectId] = useState<string | null>(() => {
    if (initialProspectId && prospects.some((p) => p.id === initialProspectId)) {
      return initialProspectId;
    }
    const firstReady = prospects.find(
      (p) => !p.suppressed && p.drafts.some((d) => d.channel === "email" && d.status !== "copied" && d.status !== "rejected"),
    );
    return firstReady?.id ?? prospects[0]?.id ?? null;
  });
  const [selectedDraftId, setSelectedDraftId] = useState<string | null>(null);
  const [composerDirty, setComposerDirty] = useState(false);
  const [showFollowupPicker, setShowFollowupPicker] = useState(false);
  const [followupDate, setFollowupDate] = useState("");
  const [statusNotice, setStatusNotice] = useState<{ type: "ok" | "error"; text: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  const industries = useMemo(
    () =>
      Array.from(
        new Set(prospects.map((p) => p.industry?.trim()).filter((x): x is string => Boolean(x))),
      ).sort((a, b) => a.localeCompare(b)),
    [prospects],
  );

  const counts = useMemo(() => {
    const ready = prospects.filter(
      (p) =>
        !p.suppressed &&
        p.drafts.some((d) => d.channel === "email" && d.status !== "copied" && d.status !== "rejected"),
    ).length;
    const sent = prospects.filter((p) =>
      p.drafts.some((d) => d.status === "copied") ||
      ["contacted", "responded", "demo_scheduled", "demo_completed", "proposal_sent", "negotiation", "won"].includes(
        p.pipeline_stage,
      ),
    ).length;
    return { ready, sent, all: prospects.length };
  }, [prospects]);

  const filteredQueue = useMemo(() => {
    const q = search.trim().toLowerCase();
    return prospects.filter((p) => {
      if (industryFilter !== "all" && (p.industry ?? "") !== industryFilter) return false;
      if (queueTab === "ready") {
        const hasPendingEmail =
          !p.suppressed &&
          p.drafts.some((d) => d.channel === "email" && d.status !== "copied" && d.status !== "rejected");
        if (!hasPendingEmail) return false;
      } else if (queueTab === "sent") {
        const wasContacted =
          p.drafts.some((d) => d.status === "copied") ||
          ["contacted", "responded", "demo_scheduled", "demo_completed", "proposal_sent", "negotiation", "won"].includes(
            p.pipeline_stage,
          );
        if (!wasContacted) return false;
      }
      if (q) {
        const hay = [
          p.business_name,
          p.normalized_domain ?? "",
          p.industry ?? "",
          p.location ?? "",
          p.country ?? "",
          p.contact_name ?? "",
          p.contact_email ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [prospects, queueTab, industryFilter, search]);

  const activeProspect = useMemo(() => {
    if (selectedProspectId) {
      const exact = prospects.find((p) => p.id === selectedProspectId);
      if (exact) return exact;
    }
    return filteredQueue[0] ?? prospects[0] ?? null;
  }, [selectedProspectId, prospects, filteredQueue]);

  const activeDraft = useMemo(() => {
    if (!activeProspect || activeProspect.drafts.length === 0) return null;
    if (selectedDraftId) {
      const hit = activeProspect.drafts.find((d) => d.id === selectedDraftId);
      if (hit) return hit;
    }
    // Default to initial email draft (unsent first), then any email, then first draft
    return (
      activeProspect.drafts.find((d) => d.channel === "email" && d.approach !== "follow_up" && d.status !== "copied") ??
      activeProspect.drafts.find((d) => d.channel === "email" && d.status !== "copied") ??
      activeProspect.drafts.find((d) => d.channel === "email") ??
      activeProspect.drafts[0]
    );
  }, [activeProspect, selectedDraftId]);

  const currentIndex = activeProspect
    ? filteredQueue.findIndex((p) => p.id === activeProspect.id)
    : -1;
  const prevProspect = currentIndex > 0 ? filteredQueue[currentIndex - 1] : null;
  const nextProspect =
    currentIndex >= 0 && currentIndex < filteredQueue.length - 1
      ? filteredQueue[currentIndex + 1]
      : currentIndex === -1 && filteredQueue.length > 0
        ? filteredQueue[0]
        : null;

  function selectProspect(nextId: string) {
    if (nextId === activeProspect?.id) return;
    if (composerDirty && !window.confirm("You have unsaved edits in this email. Switch prospect anyway?")) {
      return;
    }
    setSelectedProspectId(nextId);
    setSelectedDraftId(null);
    setComposerDirty(false);
    setStatusNotice(null);
    setShowFollowupPicker(false);
    const hit = prospects.find((p) => p.id === nextId);
    setFollowupDate(hit?.followup_due_at ? hit.followup_due_at.slice(0, 10) : "");
  }

  function handleSyncReplies() {
    setStatusNotice(null);
    startTransition(async () => {
      try {
        const res = await fetch("/api/integrations/gmail/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ businessId }),
        });
        const json = (await res.json()) as { ok: boolean; message?: string };
        setStatusNotice({
          type: json.ok ? "ok" : "error",
          text: json.message ?? (json.ok ? "Gmail replies synced." : "Reply sync failed."),
        });
        if (json.ok) router.refresh();
      } catch {
        setStatusNotice({ type: "error", text: "Network error syncing Gmail replies." });
      }
    });
  }

  function handleMarkContacted() {
    if (!activeProspect) return;
    setStatusNotice(null);
    startTransition(async () => {
      const res = await markProspectContactedAction({
        businessId,
        campaignId,
        prospectId: activeProspect.id,
      });
      setStatusNotice({ type: res.ok ? "ok" : "error", text: res.message });
      if (res.ok) router.refresh();
    });
  }

  function handleSaveFollowup() {
    if (!activeProspect) return;
    setStatusNotice(null);
    startTransition(async () => {
      const res = await updateProspectFollowupDateAction({
        businessId,
        campaignId,
        prospectId: activeProspect.id,
        dueDate: followupDate || null,
      });
      setStatusNotice({ type: res.ok ? "ok" : "error", text: res.message });
      if (res.ok) {
        setShowFollowupPicker(false);
        router.refresh();
      }
    });
  }

  function handleGenerateDraftForProspect() {
    if (!activeProspect) return;
    setStatusNotice(null);
    startTransition(async () => {
      const res = await prepareDraftsAction({
        businessId,
        campaignId,
        prospectId: activeProspect.id,
        replaceUnapproved: false,
      });
      setStatusNotice({ type: res.ok ? "ok" : "error", text: res.message });
      if (res.ok) router.refresh();
    });
  }

  const stageDef = activeProspect
    ? getPipelineStageDefinition(
        resolvePipelineStage13({
          pipeline_stage: activeProspect.pipeline_stage,
          lost_reason: activeProspect.lost_reason,
          discovery_metadata: activeProspect.discovery_metadata as never,
        }),
      )
    : null;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Outreach Workspace"
        description={`${campaignName} · Select a prospect, review research, edit the email inline, and send via Gmail — all on one page.`}
        badge={
          <StatusBadge
            label={
              gmailConnected
                ? `Gmail ready · ${gmailAddress}`
                : resendConfigured
                  ? "Resend ready"
                  : "Connect Gmail in Settings"
            }
            tone={gmailConnected || resendConfigured ? "success" : "warning"}
          />
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Select campaign"
              value={campaignId}
              onChange={(e) => {
                if (composerDirty && !window.confirm("Switch campaign and discard unsaved edits?")) return;
                router.push(`/outreach?campaign=${encodeURIComponent(e.target.value)}`);
              }}
              className="h-9 max-w-64 rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-xs font-medium text-[var(--sa-ink)]"
            >
              {availableCampaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.prospects_created})
                </option>
              ))}
            </select>
            {gmailConnected ? (
              <button
                type="button"
                disabled={isPending}
                onClick={handleSyncReplies}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-xs font-medium text-[var(--sa-ink)] hover:bg-[var(--sa-surface-subtle)] disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isPending ? "animate-spin" : ""}`} aria-hidden="true" />
                <span>Sync Replies</span>
              </button>
            ) : null}
            <Link
              href={`/pipeline?campaign=${encodeURIComponent(campaignId)}`}
              className="inline-flex h-9 items-center gap-1 rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface)] px-3 text-xs font-medium text-[var(--sa-ink-secondary)] hover:text-[var(--sa-ink)]"
            >
              <span>Pipeline View</span>
            </Link>
          </div>
        }
      />

      {statusNotice ? (
        <p
          role={statusNotice.type === "error" ? "alert" : "status"}
          className={`flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs ${
            statusNotice.type === "error"
              ? "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300"
              : "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
          }`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{statusNotice.text}</span>
        </p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
        {/* LEFT PANE: Clean, Scannable Prospect Queue */}
        <Card className="flex max-h-[calc(100dvh-210px)] flex-col overflow-hidden">
          <div className="space-y-2.5 border-b border-[var(--sa-border)] p-3">
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--sa-surface-subtle)] p-1 text-[11px] font-medium">
              {[
                { id: "ready" as const, label: `Ready (${counts.ready})` },
                { id: "sent" as const, label: `Sent (${counts.sent})` },
                { id: "all" as const, label: `All (${counts.all})` },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setQueueTab(t.id)}
                  className={`rounded-lg py-1.5 transition-colors ${
                    queueTab === t.id
                      ? "bg-[var(--sa-surface)] text-[var(--sa-ink)] shadow-2xs"
                      : "text-[var(--sa-muted)] hover:text-[var(--sa-ink)]"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-[var(--sa-muted)]" aria-hidden="true" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search company, email, role…"
                className="h-8 w-full rounded-lg border border-[var(--sa-border)] bg-[var(--sa-canvas)] pr-2.5 pl-8 text-xs text-[var(--sa-ink)]"
              />
            </div>

            {industries.length > 1 ? (
              <select
                aria-label="Filter queue by industry"
                value={industryFilter}
                onChange={(e) => setIndustryFilter(e.target.value)}
                className="h-8 w-full rounded-lg border border-[var(--sa-border)] bg-[var(--sa-canvas)] px-2 text-xs text-[var(--sa-ink)]"
              >
                <option value="all">All Industries ({filteredQueue.length})</option>
                {industries.map((ind) => (
                  <option key={ind} value={ind}>{ind}</option>
                ))}
              </select>
            ) : null}
          </div>

          <ul className="divide-y divide-[var(--sa-border)] overflow-y-auto">
            {filteredQueue.map((p) => {
              const selected = activeProspect?.id === p.id;
              const pStage = getPipelineStageDefinition(
                resolvePipelineStage13({
                  pipeline_stage: p.pipeline_stage,
                  lost_reason: p.lost_reason,
                  discovery_metadata: p.discovery_metadata as never,
                }),
              );
              const hasEmailDraft = p.drafts.some((d) => d.channel === "email");
              const hasSent = p.drafts.some((d) => d.status === "copied");

              return (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => selectProspect(p.id)}
                    className={`w-full px-3 py-3 text-left transition-colors ${
                      selected
                        ? "border-l-2 border-indigo-600 bg-indigo-500/8"
                        : "hover:bg-[var(--sa-surface-subtle)]/60"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-[var(--sa-ink)]">
                        {p.business_name}
                      </span>
                      {p.latest_score !== null ? (
                        <span className="shrink-0 font-mono text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                          {p.latest_score}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-[var(--sa-muted)]">
                      {p.industry ?? "Business"}
                      {p.country || p.location ? ` · ${p.location || p.country}` : ""}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[10px]">
                      <StatusBadge label={pStage.shortLabel} tone={pStage.tone} />
                      {p.contact_email ? (
                        <StatusBadge
                          label={p.contact_email_verified ? "Verified email" : "Unverified"}
                          tone={p.contact_email_verified ? "success" : "warning"}
                        />
                      ) : (
                        <StatusBadge label="No email" tone="neutral" />
                      )}
                      {hasSent ? (
                        <StatusBadge label="Sent" tone="success" />
                      ) : hasEmailDraft ? (
                        <StatusBadge label="Draft" tone="info" />
                      ) : null}
                    </div>
                    <p className="mt-1 truncate text-[10px] text-[var(--sa-muted)]">
                      {p.contact_name ? `${p.contact_name} · ` : ""}
                      {p.last_interaction_at ? `Last: ${shortDate(p.last_interaction_at)} · ` : ""}
                      {p.next_action}
                    </p>
                  </button>
                </li>
              );
            })}

            {filteredQueue.length === 0 ? (
              <li className="px-4 py-10 text-center text-xs text-[var(--sa-muted)]">
                No prospects match this queue filter.
              </li>
            ) : null}
          </ul>
        </Card>

        {/* RIGHT PANE: All-in-One Prospect Context + Inline Email Composer */}
        <div className="min-w-0 space-y-4">
          {activeProspect ? (
            <>
              {/* Prospect Header + Quick Actions */}
              <Card className="space-y-3 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-semibold text-[var(--sa-ink)]">
                        {activeProspect.business_name}
                      </h2>
                      {activeProspect.latest_score !== null ? (
                        <StatusBadge
                          label={`Score ${activeProspect.latest_score}/100`}
                          tone={activeProspect.latest_score >= 60 ? "success" : "info"}
                        />
                      ) : null}
                      {stageDef ? <StatusBadge label={stageDef.label} tone={stageDef.tone} /> : null}
                      {activeProspect.suppressed ? <StatusBadge label="Suppressed" tone="danger" /> : null}
                    </div>
                    <p className="mt-0.5 text-xs text-[var(--sa-muted)]">
                      {activeProspect.industry ?? "Unspecified industry"}
                      {activeProspect.location || activeProspect.country
                        ? ` · ${[activeProspect.location, activeProspect.country].filter(Boolean).join(", ")}`
                        : ""}
                      {activeProspect.website_url ? (
                        <>
                          {" · "}
                          <a
                            href={activeProspect.website_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-0.5 text-indigo-600 hover:underline dark:text-indigo-400"
                          >
                            {activeProspect.normalized_domain ?? activeProspect.website_url}
                            <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                          </a>
                        </>
                      ) : null}
                    </p>
                  </div>

                  {/* Prev / Next Navigation */}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={!prevProspect}
                      onClick={() => prevProspect && selectProspect(prevProspect.id)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--sa-border)] px-2.5 text-xs text-[var(--sa-ink-secondary)] hover:bg-[var(--sa-surface-subtle)] disabled:opacity-40"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Prev</span>
                    </button>
                    <button
                      type="button"
                      disabled={!nextProspect}
                      onClick={() => nextProspect && selectProspect(nextProspect.id)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--sa-border)] px-2.5 text-xs text-[var(--sa-ink-secondary)] hover:bg-[var(--sa-surface-subtle)] disabled:opacity-40"
                    >
                      <span>Next</span>
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {/* Visible Quick Actions */}
                <div className="flex flex-wrap items-center gap-2 border-t border-[var(--sa-border)] pt-2.5 text-xs">
                  <Link
                    href={`/prospects/${activeProspect.id}`}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--sa-border)] px-2.5 py-1.5 font-medium text-[var(--sa-ink-secondary)] hover:text-[var(--sa-ink)]"
                  >
                    <span>View Full Dossier</span>
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </Link>
                  <button
                    type="button"
                    disabled={isPending || activeProspect.pipeline_stage === "contacted"}
                    onClick={handleMarkContacted}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--sa-border)] px-2.5 py-1.5 font-medium text-[var(--sa-ink-secondary)] hover:text-emerald-700 disabled:opacity-50 dark:hover:text-emerald-400"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Mark as Contacted</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFollowupDate(activeProspect.followup_due_at ? activeProspect.followup_due_at.slice(0, 10) : "");
                      setShowFollowupPicker((v) => !v);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--sa-border)] px-2.5 py-1.5 font-medium text-[var(--sa-ink-secondary)] hover:text-[var(--sa-ink)]"
                  >
                    <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {activeProspect.followup_due_at
                        ? `Follow-up: ${shortDate(activeProspect.followup_due_at)}`
                        : "Schedule Follow-up"}
                    </span>
                  </button>
                  {!activeProspect.suppressed ? (
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() =>
                        startTransition(async () => {
                          const res = await suppressProspectAction({
                            businessId,
                            campaignId,
                            prospectId: activeProspect.id,
                            email: activeProspect.contact_email,
                            domain: activeProspect.normalized_domain,
                            reason: "manual",
                          });
                          setStatusNotice({ type: res.ok ? "ok" : "error", text: res.message });
                          if (res.ok) router.refresh();
                        })
                      }
                      className="ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] text-[var(--sa-muted)] hover:text-rose-600"
                    >
                      <Ban className="h-3 w-3" aria-hidden="true" />
                      <span>Suppress</span>
                    </button>
                  ) : null}
                </div>

                {showFollowupPicker ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/50 p-2.5 text-xs">
                    <label className="text-[var(--sa-muted)]">
                      Follow-up due:
                      <input
                        type="date"
                        value={followupDate}
                        onChange={(e) => setFollowupDate(e.target.value)}
                        className="ml-2 h-8 rounded-lg border border-[var(--sa-border-strong)] bg-[var(--sa-canvas)] px-2 text-xs text-[var(--sa-ink)]"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={handleSaveFollowup}
                      className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      Save
                    </button>
                  </div>
                ) : null}

                {/* Concise Company Research & Contact Strip */}
                <div className="grid gap-3 border-t border-[var(--sa-border)] pt-3 text-xs md:grid-cols-2">
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sa-muted)]">
                      Opportunity &amp; Research
                    </p>
                    <p className="text-[var(--sa-ink-secondary)]">
                      {activeProspect.business_opportunity ??
                        activeProspect.description ??
                        "Run research on the prospect dossier to surface business opportunities."}
                    </p>
                    {activeProspect.verified_facts.length > 0 ? (
                      <details className="text-[11px]">
                        <summary className="cursor-pointer font-medium text-indigo-600 hover:underline dark:text-indigo-400">
                          View verified evidence ({activeProspect.verified_facts.length})
                        </summary>
                        <ul className="mt-1.5 space-y-1">
                          {activeProspect.verified_facts.slice(0, 4).map((f, i) => (
                            <li key={i} className="rounded-lg border border-[var(--sa-border)] bg-[var(--sa-canvas)] p-2">
                              <span className="text-[var(--sa-ink-secondary)]">“{f.quote}”</span>
                              {f.url ? (
                                <a
                                  href={f.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="mt-0.5 block truncate text-[10px] text-indigo-600 hover:underline dark:text-indigo-400"
                                >
                                  {f.url}
                                </a>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      </details>
                    ) : null}
                  </div>
                  <div className="space-y-1">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sa-muted)]">
                      Contact Person
                    </p>
                    <p className="flex items-center gap-1.5 font-medium text-[var(--sa-ink)]">
                      <UserCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                      <span>
                        {activeProspect.contact_name ?? "Role contact"} ·{" "}
                        {activeProspect.contact_role ?? "Enquiry team"}
                      </span>
                    </p>
                    <p className="font-mono text-[11px] text-[var(--sa-ink-secondary)]">
                      {activeProspect.contact_email
                        ? `${activeProspect.contact_email} (${activeProspect.contact_email_verified ? "verified" : "unverified"})`
                        : "No email found on website — enter manually in To field below if verified"}
                    </p>
                    {activeProspect.contact_phone ? (
                      <p className="font-mono text-[11px] text-[var(--sa-muted)]">
                        {activeProspect.contact_phone}
                      </p>
                    ) : null}
                  </div>
                </div>
              </Card>

              {/* Draft Tabs (Initial / Follow-up / LinkedIn) */}
              {activeProspect.drafts.length > 1 ? (
                <div className="flex flex-wrap gap-1.5">
                  {activeProspect.drafts.map((d) => {
                    const active = activeDraft?.id === d.id;
                    const label =
                      d.channel === "linkedin"
                        ? d.approach === "follow_up"
                          ? "LinkedIn Follow-up"
                          : "LinkedIn Note"
                        : d.approach === "follow_up"
                          ? "Follow-up Email"
                          : "Initial Email";
                    return (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => {
                          if (composerDirty && !window.confirm("Switch draft and discard unsaved edits?")) return;
                          setSelectedDraftId(d.id);
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium ${
                          active
                            ? "border-indigo-500 bg-indigo-600 text-white"
                            : "border-[var(--sa-border)] bg-[var(--sa-surface)] text-[var(--sa-ink-secondary)] hover:bg-[var(--sa-surface-subtle)]"
                        }`}
                      >
                        <Mail className="h-3 w-3" aria-hidden="true" />
                        <span>{label}</span>
                        {d.status === "copied" ? <span className="text-[10px] opacity-85">✓</span> : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {/* Inline Gmail-Style Email Composer */}
              {activeDraft ? (
                <EmailComposer
                  key={`${activeDraft.id}-${activeDraft.status}-${activeDraft.body.length}-${activeDraft.body_html?.length ?? 0}`}
                  draft={{
                    id: activeDraft.id,
                    businessId,
                    campaignId,
                    prospectId: activeProspect.id,
                    prospectName: activeProspect.business_name,
                    channel: activeDraft.channel,
                    approach: activeDraft.approach,
                    subject: activeDraft.subject,
                    body: activeDraft.body,
                    bodyHtml: activeDraft.body_html,
                    status: activeDraft.status,
                    verifiedDetailReferenced: activeDraft.verified_detail_referenced,
                    recipientEmail: activeDraft.recipient_override ?? activeProspect.contact_email,
                    recipientEmailVerified: activeProspect.contact_email_verified,
                    savedCc: activeDraft.saved_cc,
                    savedBcc: activeDraft.saved_bcc,
                    originalSubject: activeDraft.original_subject,
                    originalBody: activeDraft.original_body,
                    originalBodyHtml: activeDraft.original_body_html,
                    profileUrl: activeProspect.contact_profile_url,
                    suppressed: activeProspect.suppressed,
                    tracking: activeDraft.tracking,
                  }}
                  gmailConnected={gmailConnected}
                  gmailAddress={gmailAddress}
                  resendConfigured={resendConfigured}
                  defaultEmailProvider={defaultEmailProvider}
                  senderBusinessName={senderBusinessName}
                  onDirtyChange={setComposerDirty}
                  nextProspectLabel={nextProspect?.business_name ?? null}
                  onGoNextProspect={nextProspect ? () => selectProspect(nextProspect.id) : undefined}
                />
              ) : (
                <Card className="flex flex-col items-center justify-center gap-3 p-8 text-center text-xs">
                  <p className="text-[var(--sa-muted)]">
                    No outreach draft generated yet for {activeProspect.business_name}.
                  </p>
                  {activeProspect.has_research ? (
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={handleGenerateDraftForProspect}
                      className="sa-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white"
                    >
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Generate Personalised Draft</span>
                    </button>
                  ) : (
                    <Link
                      href={`/prospects/${activeProspect.id}`}
                      className="font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      Open Prospect Dossier to run research first →
                    </Link>
                  )}
                </Card>
              )}

              {/* Compact Recent Activity */}
              {activeProspect.recent_activities.length > 0 ? (
                <Card className="p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--sa-muted)]">
                    Recent Activity ({activeProspect.recent_activities.length})
                  </h3>
                  <ul className="mt-2 space-y-1.5 text-xs">
                    {activeProspect.recent_activities.slice(0, 5).map((a) => (
                      <li key={a.id} className="flex flex-wrap justify-between gap-2 border-b border-[var(--sa-border)] pb-1.5 last:border-b-0 last:pb-0">
                        <span className="text-[var(--sa-ink-secondary)]">{a.summary}</span>
                        <span className="font-mono text-[10px] text-[var(--sa-muted)]">
                          {new Date(a.occurred_at).toLocaleString()}
                        </span>
                      </li>
                    ))}
                  </ul>
                </Card>
              ) : null}
            </>
          ) : (
            <Card className="p-10 text-center text-sm text-[var(--sa-muted)]">
              Select a prospect from the left queue to review research, edit their email, and send.
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
