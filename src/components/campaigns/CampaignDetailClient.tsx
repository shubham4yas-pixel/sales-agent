"use client";

import { useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Building2, CheckCircle2, Loader2 } from "lucide-react";
import {
  updateCampaignAction,
  updateCampaignStatusAction,
} from "@/app/actions/campaigns";
import { switchActiveCampaignAction } from "@/app/actions/context";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type {
  SalesBusinessRecord,
  SalesCampaignRecord,
  SalesCampaignStatus,
} from "@/types/database";

export function CampaignDetailClient({
  campaign,
  business,
  isActiveCampaign,
}: {
  campaign: SalesCampaignRecord;
  business: SalesBusinessRecord | null;
  isActiveCampaign: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);

  const [name, setName] = useState(campaign.name);
  const [status, setStatus] = useState<SalesCampaignStatus>(campaign.status);
  const [objective, setObjective] = useState(campaign.objective);
  const [targetCountry, setTargetCountry] = useState(
    campaign.target_country ?? "",
  );
  const [targetLocation, setTargetLocation] = useState(
    campaign.target_location ?? "",
  );
  const [targetIndustry, setTargetIndustry] = useState(
    campaign.target_industry ?? "",
  );
  const [targetBusinessType, setTargetBusinessType] = useState(
    campaign.target_business_type ?? "",
  );
  const [searchKeywords, setSearchKeywords] = useState(
    campaign.search_keywords.join(", "),
  );
  const [icp, setIcp] = useState(campaign.ideal_customer_profile);
  const [qualificationCriteria, setQualificationCriteria] = useState(
    campaign.qualification_criteria,
  );
  const [outreachStrategy, setOutreachStrategy] = useState(
    campaign.outreach_strategy,
  );
  const [notes, setNotes] = useState(campaign.notes ?? "");

  function handleSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFeedback(null);
    startTransition(async () => {
      const res = await updateCampaignAction(campaign.id, {
        name,
        status,
        objective,
        target_country: targetCountry,
        target_location: targetLocation,
        target_industry: targetIndustry,
        target_business_type: targetBusinessType,
        search_keywords: searchKeywords,
        ideal_customer_profile: icp,
        qualification_criteria: qualificationCriteria,
        outreach_strategy: outreachStrategy,
        notes,
      });

      setFeedback({ type: res.ok ? "ok" : "error", text: res.message });
      if (res.ok) router.refresh();
    });
  }

  function handleActivatePair() {
    setFeedback(null);
    startTransition(async () => {
      const res = await switchActiveCampaignAction(campaign.id, {
        syncBusinessIfNeeded: true,
      });
      setFeedback({ type: res.ok ? "ok" : "error", text: res.message });
      if (res.ok) router.refresh();
    });
  }

  function handleQuickStatus(nextStatus: SalesCampaignStatus) {
    setFeedback(null);
    startTransition(async () => {
      const res = await updateCampaignStatusAction(campaign.id, nextStatus);
      setFeedback({ type: res.ok ? "ok" : "error", text: res.message });
      if (res.ok) {
        setStatus(nextStatus);
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={campaign.name}
        description={`Parent Business: ${business?.name ?? campaign.business_id} · Context separation prevents mixing campaigns across businesses.`}
        badge={
          <div className="flex items-center gap-2">
            <StatusBadge
              label={status}
              tone={status === "active" ? "success" : "neutral"}
            />
            {isActiveCampaign ? (
              <StatusBadge label="Active Campaign" tone="info" />
            ) : null}
          </div>
        }
        actions={
          <>
            <Link
              href="/campaigns"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3.5 py-2 text-xs font-medium text-[var(--sa-ink-secondary)] hover:bg-[var(--sa-surface-subtle)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>All Campaigns</span>
            </Link>
            <Link
              href={`/outreach?campaign=${encodeURIComponent(campaign.id)}`}
              className="sa-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-white"
            >
              <span>Open Outreach Workspace</span>
            </Link>
            <Link
              href={`/pipeline?campaign=${encodeURIComponent(campaign.id)}`}
              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-3.5 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-500/15 dark:text-indigo-300"
            >
              <span>Open Sales Pipeline ({campaign.prospects_created})</span>
            </Link>
            {!isActiveCampaign ? (
              <button
                type="button"
                disabled={isPending}
                onClick={handleActivatePair}
                className="sa-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Activate Context</span>
              </button>
            ) : null}
          </>
        }
      />

      {feedback ? (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={`rounded-xl border px-4 py-3 text-xs font-medium ${
            feedback.type === "error"
              ? "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-500/30 dark:bg-rose-950/35 dark:text-rose-200"
              : "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-950/35 dark:text-emerald-200"
          }`}
        >
          {feedback.text}
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="p-6 lg:col-span-2">
          <h2 className="text-base font-semibold text-[var(--sa-ink)]">
            Campaign Parameters &amp; Playbook
          </h2>

          <form onSubmit={handleSave} className="mt-4 grid gap-4 md:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Campaign Name *
              </label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Status
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as SalesCampaignStatus)}
                className="mt-1 h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-sm"
              >
                <option value="draft">Draft</option>
                <option value="active">Active</option>
                <option value="paused">Paused</option>
                <option value="completed">Completed</option>
                <option value="archived">Archived</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Target Country
              </label>
              <input
                value={targetCountry}
                onChange={(e) => setTargetCountry(e.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Target Location
              </label>
              <input
                value={targetLocation}
                onChange={(e) => setTargetLocation(e.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Target Industry
              </label>
              <input
                value={targetIndustry}
                onChange={(e) => setTargetIndustry(e.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Target Business Type
              </label>
              <input
                value={targetBusinessType}
                onChange={(e) => setTargetBusinessType(e.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-sm"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Search Keywords (comma-separated)
              </label>
              <input
                value={searchKeywords}
                onChange={(e) => setSearchKeywords(e.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-sm"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Objective
              </label>
              <textarea
                rows={2}
                value={objective}
                onChange={(e) => setObjective(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Ideal Customer Profile
              </label>
              <textarea
                rows={3}
                value={icp}
                onChange={(e) => setIcp(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Qualification Criteria
              </label>
              <textarea
                rows={3}
                value={qualificationCriteria}
                onChange={(e) => setQualificationCriteria(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Outreach Strategy
              </label>
              <textarea
                rows={3}
                value={outreachStrategy}
                onChange={(e) => setOutreachStrategy(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Notes
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 md:col-span-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isPending || status === "paused"}
                  onClick={() => handleQuickStatus("paused")}
                  className="rounded-xl border border-[var(--sa-border-strong)] px-3 py-2 text-xs font-medium text-[var(--sa-ink-secondary)] hover:bg-[var(--sa-surface-subtle)]"
                >
                  Pause
                </button>
                <button
                  type="button"
                  disabled={isPending || status === "completed"}
                  onClick={() => handleQuickStatus("completed")}
                  className="rounded-xl border border-[var(--sa-border-strong)] px-3 py-2 text-xs font-medium text-[var(--sa-ink-secondary)] hover:bg-[var(--sa-surface-subtle)]"
                >
                  Mark Completed
                </button>
              </div>
              <button
                type="submit"
                disabled={isPending}
                className="sa-btn-primary inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-semibold"
              >
                {isPending ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <span>Save Campaign</span>
                )}
              </button>
            </div>
          </form>
        </Card>

        <Card className="p-6">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)] text-indigo-600 dark:text-indigo-400">
              <Building2 className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-[var(--sa-ink)]">
                Locked Parent Business
              </h2>
              <p className="mt-0.5 text-xs text-[var(--sa-muted)]">
                Context binding cannot drift across businesses.
              </p>
            </div>
          </div>

          {business ? (
            <div className="mt-4 space-y-3 text-xs">
              <p className="text-sm font-semibold text-[var(--sa-ink)]">
                {business.name}
              </p>
              <p className="text-[var(--sa-ink-secondary)]">
                {business.description || "No business description."}
              </p>
              <Link
                href={`/businesses/${business.id}`}
                className="inline-block font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
              >
                View / edit business profile
              </Link>
            </div>
          ) : (
            <p className="mt-4 text-xs text-[var(--sa-muted)]">
              Parent business record unavailable.
            </p>
          )}
        </Card>
      </div>
    </div>
  );
}
