"use client";

import { useMemo, useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Loader2,
  Plus,
  Target,
} from "lucide-react";
import { createCampaignAction } from "@/app/actions/campaigns";
import { switchActiveCampaignAction } from "@/app/actions/context";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";
import type {
  SalesBusinessRecord,
  SalesCampaignRecord,
  SalesCampaignStatus,
} from "@/types/database";

function campaignTone(status: SalesCampaignStatus): BadgeTone {
  if (status === "active") return "success";
  if (status === "paused") return "warning";
  if (status === "completed") return "info";
  return "neutral";
}

export function CampaignsClient({
  businesses,
  campaigns,
  activeBusinessId,
  activeCampaignId,
  initialBusinessFilterId,
}: {
  businesses: SalesBusinessRecord[];
  campaigns: SalesCampaignRecord[];
  activeBusinessId: string | null;
  activeCampaignId: string | null;
  initialBusinessFilterId: string | null;
}) {
  const router = useRouter();
  const [scopeFilter, setScopeFilter] = useState<string>(
    initialBusinessFilterId || activeBusinessId || "all",
  );
  const [showForm, setShowForm] = useState(campaigns.length === 0 && businesses.length > 0);
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);

  const defaultFormBusinessId =
    (initialBusinessFilterId &&
      businesses.some((b) => b.id === initialBusinessFilterId) &&
      initialBusinessFilterId) ||
    activeBusinessId ||
    businesses[0]?.id ||
    "";

  const [businessId, setBusinessId] = useState(defaultFormBusinessId);
  const [name, setName] = useState("");
  const [status, setStatus] = useState<SalesCampaignStatus>("active");
  const [objective, setObjective] = useState("");
  const [targetCountry, setTargetCountry] = useState("");
  const [targetLocation, setTargetLocation] = useState("");
  const [targetIndustry, setTargetIndustry] = useState("");
  const [targetBusinessType, setTargetBusinessType] = useState("");
  const [searchKeywords, setSearchKeywords] = useState("");
  const [icp, setIcp] = useState("");
  const [qualificationCriteria, setQualificationCriteria] = useState("");
  const [outreachStrategy, setOutreachStrategy] = useState("");
  const [notes, setNotes] = useState("");

  const businessLookup = useMemo(() => {
    const map = new Map<string, SalesBusinessRecord>();
    businesses.forEach((b) => map.set(b.id, b));
    return map;
  }, [businesses]);

  const visibleCampaigns = useMemo(() => {
    if (scopeFilter === "all") return campaigns;
    return campaigns.filter((c) => c.business_id === scopeFilter);
  }, [campaigns, scopeFilter]);

  function handleCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFeedback(null);
    startTransition(async () => {
      const res = await createCampaignAction({
        business_id: businessId,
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

      if (!res.ok) {
        setFeedback({ type: "error", text: res.message });
        return;
      }

      setFeedback({ type: "ok", text: res.message });
      setName("");
      setObjective("");
      setTargetCountry("");
      setTargetLocation("");
      setTargetIndustry("");
      setTargetBusinessType("");
      setSearchKeywords("");
      setIcp("");
      setQualificationCriteria("");
      setOutreachStrategy("");
      setNotes("");
      setShowForm(false);
      router.refresh();
    });
  }

  function handleActivateCampaign(campaignId: string) {
    setFeedback(null);
    startTransition(async () => {
      const res = await switchActiveCampaignAction(campaignId, {
        syncBusinessIfNeeded: true,
      });
      setFeedback({ type: res.ok ? "ok" : "error", text: res.message });
      if (res.ok) router.refresh();
    });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Campaigns"
        description="Every campaign belongs strictly to one parent business profile with isolated criteria, ICPs, and outreach strategy."
        badge={
          <StatusBadge
            label={`${visibleCampaigns.length} Campaign${visibleCampaigns.length === 1 ? "" : "s"}`}
            tone="info"
          />
        }
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            {businesses.length > 0 ? (
              <select
                aria-label="Filter campaigns by business"
                value={scopeFilter}
                onChange={(e) => setScopeFilter(e.target.value)}
                className="h-9 rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-xs font-medium text-[var(--sa-ink)]"
              >
                <option value="all">All Businesses ({campaigns.length})</option>
                {businesses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            ) : null}
            <button
              type="button"
              disabled={businesses.length === 0}
              onClick={() => setShowForm((prev) => !prev)}
              className="sa-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{showForm ? "Hide Form" : "New Campaign"}</span>
            </button>
          </div>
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

      {businesses.length === 0 ? (
        <Card className="p-8 text-center">
          <Building2 className="mx-auto h-8 w-8 text-[var(--sa-muted)]" aria-hidden="true" />
          <h2 className="mt-3 text-base font-semibold text-[var(--sa-ink)]">
            Create a business profile first
          </h2>
          <p className="mt-1 text-sm text-[var(--sa-muted)]">
            Campaigns must belong to a specific business profile so context stays strictly isolated.
          </p>
          <Link
            href="/businesses"
            className="sa-btn-primary mt-4 inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
          >
            <span>Go to Business Profiles</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </Card>
      ) : null}

      {showForm && businesses.length > 0 ? (
        <Card className="p-6">
          <h2 className="text-base font-semibold text-[var(--sa-ink)]">
            Create Business-Scoped Campaign
          </h2>
          <p className="mt-1 text-xs text-[var(--sa-muted)]">
            Defines target markets, keywords, ICP, and outreach playbook strictly for the selected business profile.
          </p>

          <form onSubmit={handleCreate} className="mt-5 grid gap-4 md:grid-cols-2">
            <div>
              <label
                htmlFor="camp-biz"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Business Profile *
              </label>
              <select
                id="camp-biz"
                required
                value={businessId}
                onChange={(e) => setBusinessId(e.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-sm"
              >
                {businesses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.status})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="camp-name"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Campaign Name *
              </label>
              <input
                id="camp-name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., India D2C WhatsApp Pilots Q1"
                className="mt-1 h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="camp-status"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Status
              </label>
              <select
                id="camp-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as SalesCampaignStatus)}
                className="mt-1 h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-sm"
              >
                <option value="active">Active</option>
                <option value="draft">Draft</option>
                <option value="paused">Paused</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="camp-country"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Target Country
              </label>
              <input
                id="camp-country"
                value={targetCountry}
                onChange={(e) => setTargetCountry(e.target.value)}
                placeholder="India, UAE, UK, USA..."
                className="mt-1 h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="camp-location"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Target Location / Region
              </label>
              <input
                id="camp-location"
                value={targetLocation}
                onChange={(e) => setTargetLocation(e.target.value)}
                placeholder="Bengaluru, Mumbai, Dubai..."
                className="mt-1 h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="camp-industry"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Target Industry
              </label>
              <input
                id="camp-industry"
                value={targetIndustry}
                onChange={(e) => setTargetIndustry(e.target.value)}
                placeholder="E-commerce & D2C, Real Estate, Clinics"
                className="mt-1 h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="camp-biz-type"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Target Business Type
              </label>
              <input
                id="camp-biz-type"
                value={targetBusinessType}
                onChange={(e) => setTargetBusinessType(e.target.value)}
                placeholder="Shopify D2C Store, Multi-clinic Practice"
                className="mt-1 h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="camp-keywords"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Search Keywords (comma-separated)
              </label>
              <input
                id="camp-keywords"
                value={searchKeywords}
                onChange={(e) => setSearchKeywords(e.target.value)}
                placeholder="WhatsApp order support, booking inquiries"
                className="mt-1 h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-sm"
              />
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="camp-objective"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Campaign Objective
              </label>
              <textarea
                id="camp-objective"
                rows={2}
                value={objective}
                onChange={(e) => setObjective(e.target.value)}
                placeholder="Acquire 3 paying pilot customers with high inbound WhatsApp inquiry volume."
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="camp-icp"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Campaign ICP
              </label>
              <textarea
                id="camp-icp"
                rows={2}
                value={icp}
                onChange={(e) => setIcp(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="camp-qual"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Qualification Criteria
              </label>
              <textarea
                id="camp-qual"
                rows={2}
                value={qualificationCriteria}
                onChange={(e) => setQualificationCriteria(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="camp-outreach"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Outreach Strategy
              </label>
              <textarea
                id="camp-outreach"
                rows={2}
                value={outreachStrategy}
                onChange={(e) => setOutreachStrategy(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="camp-notes"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Notes
              </label>
              <textarea
                id="camp-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div className="flex justify-end md:col-span-2">
              <button
                type="submit"
                disabled={isPending}
                className="sa-btn-primary inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-semibold"
              >
                {isPending ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    <span>Creating...</span>
                  </>
                ) : (
                  <span>Create Campaign</span>
                )}
              </button>
            </div>
          </form>
        </Card>
      ) : null}

      {visibleCampaigns.length === 0 && businesses.length > 0 ? (
        <Card className="p-8 text-center">
          <Target className="mx-auto h-8 w-8 text-[var(--sa-muted)]" aria-hidden="true" />
          <h2 className="mt-3 text-base font-semibold text-[var(--sa-ink)]">
            No campaigns match this filter
          </h2>
          <p className="mt-1 text-sm text-[var(--sa-muted)]">
            Create a campaign tied to one of your business profiles to define target geography, ICP, and outreach strategy.
          </p>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {visibleCampaigns.map((campaign) => {
            const parentBiz = businessLookup.get(campaign.business_id);
            const isActive = campaign.id === activeCampaignId;

            return (
              <Card key={campaign.id} className="flex flex-col justify-between p-5">
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="truncate text-base font-semibold text-[var(--sa-ink)]">
                          {campaign.name}
                        </h2>
                        {isActive ? (
                          <StatusBadge label="Active Campaign" tone="info" />
                        ) : null}
                      </div>
                      <p className="mt-1 text-xs font-medium text-indigo-600 dark:text-indigo-400">
                        Business: {parentBiz?.name ?? "Unknown"}
                      </p>
                    </div>
                    <StatusBadge
                      label={campaign.status}
                      tone={campaignTone(campaign.status)}
                    />
                  </div>

                  <p className="mt-3 line-clamp-2 text-xs text-[var(--sa-ink-secondary)]">
                    {campaign.objective || "No campaign objective documented."}
                  </p>

                  <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-[var(--sa-muted)]">
                    {campaign.target_country ? (
                      <span>Country: {campaign.target_country}</span>
                    ) : null}
                    {campaign.target_industry ? (
                      <span>Industry: {campaign.target_industry}</span>
                    ) : null}
                  </div>
                </div>

                <div className="mt-5 flex items-center justify-between gap-2 border-t border-[var(--sa-border)] pt-3">
                  <button
                    type="button"
                    disabled={isActive || isPending}
                    onClick={() => handleActivateCampaign(campaign.id)}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-colors ${
                      isActive
                        ? "border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        : "border border-[var(--sa-border-strong)] bg-[var(--sa-surface-subtle)] text-[var(--sa-ink)] hover:border-sky-400"
                    }`}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{isActive ? "Active Context" : "Set Active"}</span>
                  </button>

                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/outreach?campaign=${encodeURIComponent(campaign.id)}`}
                      className="sa-btn-primary inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-semibold text-white"
                    >
                      <span>Outreach</span>
                    </Link>
                    <Link
                      href={`/pipeline?campaign=${encodeURIComponent(campaign.id)}`}
                      className="inline-flex items-center gap-1 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-500/15 dark:text-indigo-300"
                    >
                      <span>Pipeline ({campaign.prospects_created})</span>
                    </Link>
                    <Link
                      href={`/campaigns/${campaign.id}`}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      <span>Details</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
