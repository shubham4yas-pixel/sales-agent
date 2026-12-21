"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ExternalLink,
  Mail,
  MessageSquare,
  Phone,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import {
  bulkApproveProspectsAction,
  reviewProspectAction,
} from "@/app/actions/prospects";
import { prepareDraftsAction, researchProspectAction } from "@/app/actions/research";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { ProspectQueueItem } from "@/lib/data/prospects";
import type {
  ProspectQueueFilter,
  ProspectReviewCounts,
  ReviewDecisionAction,
} from "@/lib/discovery/types";
import type { SalesBusinessRecord, SalesCampaignRecord } from "@/types/database";

function reviewBadgeTone(status: ProspectQueueItem["review_status"]) {
  if (status === "approved") return "success";
  if (status === "rejected") return "danger";
  return "warning";
}

function reviewLabel(status: ProspectQueueItem["review_status"]): string {
  if (status === "approved") return "Approved";
  if (status === "rejected") return "Rejected";
  return "Pending Review";
}

export function ProspectsReviewClient({
  activeBusiness,
  activeCampaign,
  scopeAllCampaigns,
  initialFilter,
  initialSearch,
  initialIndustry = "",
  availableIndustries = [],
  initialItems,
  initialCounts,
}: {
  activeBusiness: SalesBusinessRecord | null;
  activeCampaign: SalesCampaignRecord | null;
  scopeAllCampaigns: boolean;
  initialFilter: ProspectQueueFilter;
  initialSearch: string;
  initialIndustry?: string;
  availableIndustries?: string[];
  initialItems: ProspectQueueItem[];
  initialCounts: ProspectReviewCounts;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState("");
  const [searchInput, setSearchInput] = useState(initialSearch);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);

  function navigateWithParams(next: {
    filter?: ProspectQueueFilter;
    q?: string;
    scope?: "campaign" | "business";
    industry?: string;
  }) {
    const params = new URLSearchParams();
    const targetFilter = next.filter ?? initialFilter;
    const targetQuery = next.q !== undefined ? next.q : searchInput;
    const targetIndustry = next.industry !== undefined ? next.industry : initialIndustry;
    const targetScope =
      next.scope ?? (scopeAllCampaigns ? "business" : "campaign");

    params.set("filter", targetFilter);
    if (targetQuery.trim()) {
      params.set("q", targetQuery.trim());
    }
    if (targetIndustry.trim()) {
      params.set("industry", targetIndustry.trim());
    }
    if (targetScope === "business") {
      params.set("scope", "business");
    }

    setSelectedIds([]);
    router.push(`/prospects?${params.toString()}`);
  }

  function handleDecision(
    prospectId: string,
    decision: ReviewDecisionAction,
    reason?: string,
  ) {
    if (!activeBusiness) return;
    setFeedbackError(null);
    setFeedbackSuccess(null);

    startTransition(async () => {
      const result = await reviewProspectAction({
        prospectId,
        businessId: activeBusiness.id,
        decision,
        rejectionReason: reason ?? null,
      });

      if (!result.ok) {
        setFeedbackError(result.error ?? "Failed to update prospect status.");
        return;
      }

      setRejectingId(null);
      setRejectionReason("");
      setSelectedIds((prev) => prev.filter((id) => id !== prospectId));
      setFeedbackSuccess(
        decision === "approve"
          ? "Prospect approved for future AI research."
          : decision === "reject"
            ? "Prospect rejected and removed from pending queue."
            : "Duplicate warning dismissed.",
      );
      router.refresh();
    });
  }

  function handleBulkApprove() {
    if (!activeBusiness || selectedIds.length === 0) return;
    setFeedbackError(null);
    setFeedbackSuccess(null);

    startTransition(async () => {
      const result = await bulkApproveProspectsAction({
        prospectIds: selectedIds,
        businessId: activeBusiness.id,
        campaignId: scopeAllCampaigns ? null : (activeCampaign?.id ?? null),
      });

      if (!result.ok) {
        setFeedbackError(result.error ?? "Bulk approval failed.");
        return;
      }

      setSelectedIds([]);
      setFeedbackSuccess(
        `Approved ${result.updatedCount ?? 0} selected prospect(s).`,
      );
      router.refresh();
    });
  }

  const awaitingResearch = initialItems.filter(item =>
    item.review_status === "approved" && item.latest_score === null && item.campaign_id === activeCampaign?.id
  ).slice(0, 40);

  function researchApproved() {
    if (!activeBusiness || !activeCampaign || scopeAllCampaigns || !awaitingResearch.length) return;
    setFeedbackError(null);
    setFeedbackSuccess(null);
    startTransition(async () => {
      let researched = 0;
      let drafted = 0;
      let failed = 0;
      for (const item of awaitingResearch) {
        const scope = { businessId: activeBusiness.id, campaignId: item.campaign_id, prospectId: item.id };
        try {
          const result = await researchProspectAction(scope);
          if (!result.ok) { failed++; continue; }
          researched++;
          if (result.qualified) {
            const drafts = await prepareDraftsAction(scope);
            if (drafts.ok) drafted++;
            else failed++;
          }
        } catch { failed++; }
        setFeedbackSuccess("Researched " + researched + " of " + awaitingResearch.length + " prospects.");
      }
      setFeedbackSuccess("Researched " + researched + " prospects and prepared drafts for " + drafted + ".");
      if (failed) setFeedbackError(failed + " research or draft steps failed. Open the prospect to retry.");
      router.refresh();
    });
  }

  function toggleSelection(prospectId: string) {
    setSelectedIds((prev) =>
      prev.includes(prospectId)
        ? prev.filter((id) => id !== prospectId)
        : [...prev, prospectId],
    );
  }

  function toggleSelectAllVisible() {
    if (selectedIds.length === initialItems.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(initialItems.map((item) => item.id));
    }
  }

  const filterTabs: Array<{
    key: ProspectQueueFilter;
    label: string;
    count: number;
  }> = [
    {
      key: "pending_review",
      label: "Pending Review",
      count: initialCounts.pending_review,
    },
    { key: "approved", label: "Approved", count: initialCounts.approved },
    { key: "rejected", label: "Rejected", count: initialCounts.rejected },
    { key: "duplicates", label: "Duplicates", count: initialCounts.duplicates },
    { key: "all", label: "All", count: initialCounts.all },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Prospect Review Queue"
        description="Verify source evidence, check WhatsApp signals and duplicates, and explicitly approve prospects before AI research or outreach."
        badge={
          activeCampaign && !scopeAllCampaigns ? (
            <StatusBadge label={`Campaign: ${activeCampaign.name}`} tone="info" />
          ) : activeBusiness ? (
            <StatusBadge
              label={`Business: ${activeBusiness.name} (All campaigns)`}
              tone="neutral"
            />
          ) : null
        }
        actions={
          <Link
            href="/discover"
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white transition hover:bg-indigo-500"
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            Discover More
          </Link>
        }
      />
      {initialFilter === "approved" && !scopeAllCampaigns && awaitingResearch.length > 0 && (
        <button type="button" disabled={isPending} onClick={researchApproved}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
          Research {awaitingResearch.length} approved prospects and prepare qualified drafts
        </button>
      )}

      {!activeBusiness ? (
        <Card className="p-6 text-sm text-[var(--sa-muted)]">
          Select an active Business Profile in the top bar to review discovered prospects.
        </Card>
      ) : (
        <>
          {feedbackError ? (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-200"
            >
              {feedbackError}
            </div>
          ) : null}

          {feedbackSuccess ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-200">
              {feedbackSuccess}
            </div>
          ) : null}

          <Card className="p-4">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-wrap gap-2">
                {filterTabs.map((tab) => {
                  const active = initialFilter === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => navigateWithParams({ filter: tab.key })}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                        active
                          ? "border-indigo-500 bg-indigo-600 text-white"
                          : "border-[var(--sa-border)] bg-[var(--sa-surface-subtle)] text-[var(--sa-ink-secondary)] hover:bg-[var(--sa-surface)]"
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span
                        className={`rounded-full px-1.5 py-0.2 font-mono text-[10px] ${
                          active
                            ? "bg-white/20 text-white"
                            : "bg-[var(--sa-surface)] text-[var(--sa-muted)]"
                        }`}
                      >
                        {tab.count}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {availableIndustries.length > 0 ? (
                  <select
                    aria-label="Filter prospects by industry"
                    value={initialIndustry}
                    onChange={(e) => navigateWithParams({ industry: e.target.value })}
                    className="rounded-lg border border-[var(--sa-border)] bg-[var(--sa-surface)] px-2.5 py-1.5 text-xs text-[var(--sa-ink)] focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="">All industries</option>
                    {availableIndustries.map((ind) => (
                      <option key={ind} value={ind}>
                        {ind}
                      </option>
                    ))}
                  </select>
                ) : null}

                {activeCampaign ? (
                  <button
                    type="button"
                    onClick={() =>
                      navigateWithParams({
                        scope: scopeAllCampaigns ? "campaign" : "business",
                      })
                    }
                    className="rounded-lg border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--sa-ink-secondary)] hover:bg-[var(--sa-surface)]"
                  >
                    {scopeAllCampaigns
                      ? `Filter: Active Campaign (${activeCampaign.name})`
                      : `Show All ${activeBusiness.name} Campaigns`}
                  </button>
                ) : null}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    navigateWithParams({ q: searchInput });
                  }}
                  className="flex items-center gap-1.5"
                >
                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--sa-muted)]"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={searchInput}
                      onChange={(e) => setSearchInput(e.target.value)}
                      placeholder="Search name, domain, city..."
                      className="rounded-lg border border-[var(--sa-border)] bg-[var(--sa-surface)] py-1.5 pl-8 pr-3 text-xs text-[var(--sa-ink)] focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    className="rounded-lg border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--sa-ink)]"
                  >
                    Filter
                  </button>
                </form>
              </div>
            </div>

            {initialItems.length > 0 && initialFilter === "pending_review" ? (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--sa-border)] pt-3 text-xs">
                <label className="flex items-center gap-2 text-[var(--sa-ink-secondary)]">
                  <input
                    type="checkbox"
                    checked={
                      initialItems.length > 0 &&
                      selectedIds.length === initialItems.length
                    }
                    onChange={toggleSelectAllVisible}
                  />
                  <span>Select all visible ({initialItems.length})</span>
                </label>

                {selectedIds.length > 0 ? (
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={handleBulkApprove}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Approve Selected ({selectedIds.length})
                  </button>
                ) : null}
              </div>
            ) : null}
          </Card>

          {initialItems.length === 0 ? (
            <Card className="p-8 text-center text-sm text-[var(--sa-muted)]">
              No prospects match this filter for the current business/campaign scope.{" "}
              <Link href="/discover" className="text-indigo-600 underline dark:text-indigo-400">
                Run Prospect Discovery
              </Link>{" "}
              to add candidates.
            </Card>
          ) : (
            <div className="space-y-3">
              {initialItems.map((item) => {
                const isRejectingThis = rejectingId === item.id;
                const hasActiveDuplicate =
                  item.possible_duplicate_of !== null && !item.duplicate_dismissed;

                return (
                  <Card key={item.id} className="p-5">
                    <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                      <div className="flex min-w-0 flex-1 items-start gap-3">
                        {item.review_status === "pending_review" ? (
                          <input
                            type="checkbox"
                            checked={selectedIds.includes(item.id)}
                            onChange={() => toggleSelection(item.id)}
                            aria-label={`Select ${item.business_name}`}
                            className="mt-1 h-4 w-4 shrink-0"
                          />
                        ) : null}

                        <div className="min-w-0 flex-1 space-y-2.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-base font-semibold text-[var(--sa-ink)]">
                              {item.business_name}
                            </h3>
                            <StatusBadge
                              label={reviewLabel(item.review_status)}
                              tone={reviewBadgeTone(item.review_status)}
                            />
                            <StatusBadge label={`Source: ${item.source}`} tone="neutral" />
                            {item.industry ? (
                              <StatusBadge label={item.industry} tone="info" />
                            ) : null}
                            {item.whatsapp_detected ? (
                              <StatusBadge label="WhatsApp Signal" tone="success" />
                            ) : null}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--sa-muted)]">
                            {item.normalized_domain ? (
                              <span className="font-mono text-[var(--sa-ink-secondary)]">
                                {item.normalized_domain}
                              </span>
                            ) : null}
                            {item.industry ? <span>Industry: {item.industry}</span> : null}
                            {item.location || item.country ? (
                              <span>
                                Location:{" "}
                                {[item.location, item.country].filter(Boolean).join(", ")}
                              </span>
                            ) : null}
                            {item.company_size ? (
                              <span>Size: {item.company_size}</span>
                            ) : null}
                          </div>

                          {item.description ? (
                            <p className="text-xs leading-relaxed text-[var(--sa-ink-secondary)]">
                              {item.description}
                            </p>
                          ) : null}

                          {hasActiveDuplicate ? (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-200">
                              <div className="flex items-center gap-2">
                                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                                <span>
                                  Possible duplicate of{" "}
                                  <strong>
                                    {item.duplicate_target_name ?? "existing prospect"}
                                  </strong>
                                  {item.duplicate_target_domain
                                    ? ` (${item.duplicate_target_domain})`
                                    : ""}
                                </span>
                              </div>
                              <button
                                type="button"
                                disabled={isPending}
                                onClick={() =>
                                  handleDecision(item.id, "keep_duplicate")
                                }
                                className="rounded-lg border border-amber-400/70 bg-white/70 px-2.5 py-1 text-[11px] font-medium text-amber-950 hover:bg-white dark:bg-black/20 dark:text-amber-100"
                              >
                                Not a Duplicate
                              </button>
                            </div>
                          ) : null}

                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                            {item.review_status === "approved" && (
                              <Link href={"/prospects/" + item.id} className="inline-flex items-center gap-1 text-indigo-600 hover:underline dark:text-indigo-400">
                                Research and drafts <Sparkles className="h-3 w-3" aria-hidden="true" />
                              </Link>
                            )}
                            {item.website_url ? (
                              <a
                                href={item.website_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-indigo-600 hover:underline dark:text-indigo-400"
                              >
                                Website
                                <ExternalLink className="h-3 w-3" aria-hidden="true" />
                              </a>
                            ) : null}
                            {item.source_url && item.source_url !== item.website_url ? (
                              <a
                                href={item.source_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-indigo-600 hover:underline dark:text-indigo-400"
                              >
                                Discovery Source
                                <ExternalLink className="h-3 w-3" aria-hidden="true" />
                              </a>
                            ) : null}
                            {item.public_email ? (
                              <span className="inline-flex items-center gap-1 text-[var(--sa-ink-secondary)]">
                                <Mail className="h-3 w-3" aria-hidden="true" />
                                {item.public_email}
                              </span>
                            ) : null}
                            {item.public_phone ? (
                              <span className="inline-flex items-center gap-1 text-[var(--sa-ink-secondary)]">
                                <Phone className="h-3 w-3" aria-hidden="true" />
                                {item.public_phone}
                              </span>
                            ) : null}
                          </div>

                          {item.whatsapp_signals.length > 0 ? (
                            <div className="flex items-start gap-1.5 text-xs text-emerald-700 dark:text-emerald-300">
                              <MessageSquare className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span>{item.whatsapp_signals.join(" · ")}</span>
                            </div>
                          ) : null}
                          {item.source_evidence && (
                            <p className="text-xs text-[var(--sa-muted)]">Source excerpts · {item.source_evidence}</p>
                          )}

                          <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--sa-muted)]">
                            <span>
                              Discovered:{" "}
                              {new Date(item.discovered_at).toLocaleString()}
                            </span>
                            {item.extraction_method ? (
                              <span>Extraction: {item.extraction_method}</span>
                            ) : null}
                            {item.fetch_error ? (
                              <span className="text-amber-600 dark:text-amber-400">
                                Fetch note: {item.fetch_error}
                              </span>
                            ) : null}
                            {item.rejection_reason ? (
                              <span className="text-rose-600 dark:text-rose-400">
                                Rejection reason: {item.rejection_reason}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        {item.review_status !== "approved" ? (
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => handleDecision(item.id, "approve")}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-emerald-500 disabled:opacity-50"
                          >
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            Approve
                          </button>
                        ) : null}

                        {item.review_status !== "rejected" ? (
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => {
                              if (isRejectingThis) {
                                setRejectingId(null);
                                setRejectionReason("");
                              } else {
                                setRejectingId(item.id);
                                setRejectionReason(
                                  hasActiveDuplicate ? "Duplicate prospect" : "",
                                );
                              }
                            }}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 px-3 py-1.5 text-xs font-medium text-rose-700 transition hover:bg-rose-50 disabled:opacity-50 dark:border-rose-500/40 dark:text-rose-300 dark:hover:bg-rose-500/15"
                          >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                            Reject
                          </button>
                        ) : null}
                      </div>
                    </div>

                    {isRejectingThis ? (
                      <div className="mt-3 flex flex-col gap-2 border-t border-[var(--sa-border)] pt-3 sm:flex-row sm:items-center">
                        <input
                          type="text"
                          value={rejectionReason}
                          onChange={(e) => setRejectionReason(e.target.value)}
                          placeholder="Optional rejection reason (e.g., Outside ICP, Duplicate, Enterprise)"
                          className="flex-1 rounded-lg border border-[var(--sa-border)] bg-[var(--sa-surface)] px-3 py-1.5 text-xs text-[var(--sa-ink)]"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() =>
                              handleDecision(item.id, "reject", rejectionReason)
                            }
                            className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-50"
                          >
                            Confirm Reject
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRejectingId(null);
                              setRejectionReason("");
                            }}
                            className="rounded-lg border border-[var(--sa-border)] px-3 py-1.5 text-xs text-[var(--sa-muted)]"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </Card>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
