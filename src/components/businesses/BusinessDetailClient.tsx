"use client";

import { useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, CheckCircle2, Loader2, Plus } from "lucide-react";
import {
  updateBusinessAction,
  updateBusinessStatusAction,
} from "@/app/actions/businesses";
import { switchActiveBusinessAction } from "@/app/actions/context";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type {
  SalesBusinessRecord,
  SalesBusinessStatus,
  SalesCampaignRecord,
} from "@/types/database";

function capabilityListToText(raw: SalesBusinessRecord["verified_capabilities"]): string {
  if (!Array.isArray(raw)) return "";
  return raw
    .map((item) => (typeof item === "string" ? item : JSON.stringify(item)))
    .join("\n");
}

export function BusinessDetailClient({
  business,
  campaigns,
  isActiveBusiness,
}: {
  business: SalesBusinessRecord;
  campaigns: SalesCampaignRecord[];
  isActiveBusiness: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);

  const [name, setName] = useState(business.name);
  const [websiteUrl, setWebsiteUrl] = useState(business.website_url ?? "");
  const [industry, setIndustry] = useState(business.industry);
  const [status, setStatus] = useState<SalesBusinessStatus>(business.status);
  const [description, setDescription] = useState(business.description);
  const [productsServices, setProductsServices] = useState(
    business.products_services,
  );
  const [targetCustomers, setTargetCustomers] = useState(
    business.target_customers,
  );
  const [valuePropositions, setValuePropositions] = useState(
    business.value_propositions,
  );
  const [pricingSummary, setPricingSummary] = useState(business.pricing_summary);
  const [usps, setUsps] = useState(business.unique_selling_points);
  const [positioning, setPositioning] = useState(business.positioning);
  const [supportedCountries, setSupportedCountries] = useState(
    business.supported_countries.join(", "),
  );
  const [targetIndustries, setTargetIndustries] = useState(
    business.target_industries.join(", "),
  );
  const [icp, setIcp] = useState(business.ideal_customer_profile);
  const [salesInstructions, setSalesInstructions] = useState(
    business.sales_instructions,
  );
  const [verifiedCapabilities, setVerifiedCapabilities] = useState(
    capabilityListToText(business.verified_capabilities),
  );

  function handleSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFeedback(null);
    startTransition(async () => {
      const res = await updateBusinessAction(business.id, {
        name,
        website_url: websiteUrl,
        industry,
        status,
        description,
        products_services: productsServices,
        target_customers: targetCustomers,
        value_propositions: valuePropositions,
        pricing_summary: pricingSummary,
        unique_selling_points: usps,
        positioning,
        supported_countries: supportedCountries,
        target_industries: targetIndustries,
        ideal_customer_profile: icp,
        sales_instructions: salesInstructions,
        verified_capabilities: verifiedCapabilities,
      });

      setFeedback({ type: res.ok ? "ok" : "error", text: res.message });
      if (res.ok) router.refresh();
    });
  }

  function handleActivate() {
    setFeedback(null);
    startTransition(async () => {
      const res = await switchActiveBusinessAction(business.id);
      setFeedback({ type: res.ok ? "ok" : "error", text: res.message });
      if (res.ok) router.refresh();
    });
  }

  function handleQuickStatus(nextStatus: SalesBusinessStatus) {
    setFeedback(null);
    startTransition(async () => {
      const res = await updateBusinessStatusAction(business.id, nextStatus);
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
        title={business.name}
        description={`Business slug: ${business.slug} · Scoped strictly to its own campaigns and downstream records.`}
        badge={
          <div className="flex items-center gap-2">
            <StatusBadge
              label={status}
              tone={status === "active" ? "success" : "neutral"}
            />
            {isActiveBusiness ? (
              <StatusBadge label="Active Context" tone="info" />
            ) : null}
          </div>
        }
        actions={
          <>
            <Link
              href="/businesses"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3.5 py-2 text-xs font-medium text-[var(--sa-ink-secondary)] hover:bg-[var(--sa-surface-subtle)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>All Businesses</span>
            </Link>
            {!isActiveBusiness ? (
              <button
                type="button"
                disabled={isPending}
                onClick={handleActivate}
                className="sa-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Set Active Business</span>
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
            Business Context &amp; Positioning
          </h2>
          <form onSubmit={handleSave} className="mt-4 grid gap-4 md:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Business Name *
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
                Website URL
              </label>
              <input
                type="url"
                value={websiteUrl}
                onChange={(e) => setWebsiteUrl(e.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Industry
              </label>
              <input
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Status
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as SalesBusinessStatus)}
                className="mt-1 h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-sm"
              >
                <option value="active">Active</option>
                <option value="draft">Draft</option>
                <option value="paused">Paused</option>
                <option value="archived">Archived</option>
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Description
              </label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Products &amp; Services
              </label>
              <textarea
                rows={2}
                value={productsServices}
                onChange={(e) => setProductsServices(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Target Customers
              </label>
              <textarea
                rows={2}
                value={targetCustomers}
                onChange={(e) => setTargetCustomers(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Value Propositions
              </label>
              <textarea
                rows={2}
                value={valuePropositions}
                onChange={(e) => setValuePropositions(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Pricing Information
              </label>
              <textarea
                rows={2}
                value={pricingSummary}
                onChange={(e) => setPricingSummary(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Unique Selling Points
              </label>
              <textarea
                rows={2}
                value={usps}
                onChange={(e) => setUsps(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Business Positioning
              </label>
              <textarea
                rows={2}
                value={positioning}
                onChange={(e) => setPositioning(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Supported Countries (comma-separated)
              </label>
              <input
                value={supportedCountries}
                onChange={(e) => setSupportedCountries(e.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Target Industries (comma-separated)
              </label>
              <input
                value={targetIndustries}
                onChange={(e) => setTargetIndustries(e.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Ideal Customer Profile
              </label>
              <textarea
                rows={2}
                value={icp}
                onChange={(e) => setIcp(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Sales Instructions
              </label>
              <textarea
                rows={2}
                value={salesInstructions}
                onChange={(e) => setSalesInstructions(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-[var(--sa-ink-secondary)]">
                Verified Product / Service Capabilities (one per line)
              </label>
              <textarea
                rows={4}
                value={verifiedCapabilities}
                onChange={(e) => setVerifiedCapabilities(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 font-mono text-xs"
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
                  disabled={isPending || status === "archived"}
                  onClick={() => handleQuickStatus("archived")}
                  className="rounded-xl border border-[var(--sa-border-strong)] px-3 py-2 text-xs font-medium text-[var(--sa-ink-secondary)] hover:bg-[var(--sa-surface-subtle)]"
                >
                  Archive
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
                  <span>Save Business Profile</span>
                )}
              </button>
            </div>
          </form>
        </Card>

        <Card className="p-6">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[var(--sa-ink)]">
              Campaigns ({campaigns.length})
            </h2>
            <Link
              href={`/campaigns?businessId=${encodeURIComponent(business.id)}`}
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-500/15 dark:text-indigo-300"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New</span>
            </Link>
          </div>
          <p className="mt-1 text-xs text-[var(--sa-muted)]">
            Only campaigns belonging strictly to <strong>{business.name}</strong> are listed below.
          </p>

          <div className="mt-4 space-y-2.5">
            {campaigns.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[var(--sa-border-strong)] p-4 text-xs text-[var(--sa-muted)]">
                No campaigns created under this business yet.
              </p>
            ) : (
              campaigns.map((c) => (
                <Link
                  key={c.id}
                  href={`/campaigns/${c.id}`}
                  className="block rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/60 p-3 transition-colors hover:border-indigo-400"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-semibold text-[var(--sa-ink)]">
                      {c.name}
                    </span>
                    <StatusBadge label={c.status} tone="neutral" />
                  </div>
                  <p className="mt-1 line-clamp-1 text-xs text-[var(--sa-muted)]">
                    {[c.target_country, c.target_industry]
                      .filter(Boolean)
                      .join(" · ") || "No geo/industry target set"}
                  </p>
                </Link>
              ))
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
