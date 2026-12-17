"use client";

import { useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Globe,
  Loader2,
  Plus,
} from "lucide-react";
import { createBusinessAction } from "@/app/actions/businesses";
import { switchActiveBusinessAction } from "@/app/actions/context";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";
import type {
  SalesBusinessRecord,
  SalesBusinessStatus,
  SalesCampaignRecord,
} from "@/types/database";

function statusTone(status: SalesBusinessStatus): BadgeTone {
  if (status === "active") return "success";
  if (status === "paused") return "warning";
  if (status === "archived") return "neutral";
  return "info";
}

interface BusinessesClientProps {
  businesses: SalesBusinessRecord[];
  campaigns: SalesCampaignRecord[];
  activeBusinessId: string | null;
}

export function BusinessesClient({
  businesses,
  campaigns,
  activeBusinessId,
}: BusinessesClientProps) {
  const router = useRouter();
  const [showForm, setShowForm] = useState(businesses.length === 0);
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);

  const [name, setName] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [industry, setIndustry] = useState("");
  const [status, setStatus] = useState<SalesBusinessStatus>("active");
  const [description, setDescription] = useState("");
  const [productsServices, setProductsServices] = useState("");
  const [targetCustomers, setTargetCustomers] = useState("");
  const [valuePropositions, setValuePropositions] = useState("");
  const [pricingSummary, setPricingSummary] = useState("");
  const [usps, setUsps] = useState("");
  const [positioning, setPositioning] = useState("");
  const [supportedCountries, setSupportedCountries] = useState("India");
  const [targetIndustries, setTargetIndustries] = useState("");
  const [icp, setIcp] = useState("");
  const [salesInstructions, setSalesInstructions] = useState("");
  const [verifiedCapabilities, setVerifiedCapabilities] = useState("");

  function handleCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFeedback(null);
    startTransition(async () => {
      const res = await createBusinessAction({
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

      if (!res.ok) {
        setFeedback({ type: "error", text: res.message });
        return;
      }

      setFeedback({ type: "ok", text: res.message });
      setName("");
      setWebsiteUrl("");
      setIndustry("");
      setDescription("");
      setProductsServices("");
      setTargetCustomers("");
      setValuePropositions("");
      setPricingSummary("");
      setUsps("");
      setPositioning("");
      setTargetIndustries("");
      setIcp("");
      setSalesInstructions("");
      setVerifiedCapabilities("");
      setShowForm(false);
      router.refresh();
    });
  }

  function handleActivate(businessId: string) {
    setFeedback(null);
    startTransition(async () => {
      const res = await switchActiveBusinessAction(businessId);
      if (!res.ok) {
        setFeedback({ type: "error", text: res.message });
        return;
      }
      setFeedback({ type: "ok", text: res.message });
      router.refresh();
    });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Business Profiles"
        description="Define isolated product, service, agency, or consulting profiles. Each profile stores its own positioning, pricing, ICP, and verified capabilities."
        badge={
          <StatusBadge
            label={`${businesses.length} Profile${businesses.length === 1 ? "" : "s"}`}
            tone="info"
          />
        }
        actions={
          <button
            type="button"
            onClick={() => setShowForm((prev) => !prev)}
            className="sa-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>{showForm ? "Hide Form" : "New Business Profile"}</span>
          </button>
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

      {showForm ? (
        <Card className="p-6">
          <h2 className="text-base font-semibold text-[var(--sa-ink)]">
            Create Business Profile
          </h2>
          <p className="mt-1 text-xs text-[var(--sa-muted)]">
            Store factual capabilities, positioning, and offer context so AI modules never mix services across businesses.
          </p>

          <form onSubmit={handleCreate} className="mt-5 grid gap-4 md:grid-cols-2">
            <div>
              <label
                htmlFor="biz-name"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Business Name *
              </label>
              <input
                id="biz-name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., ClientWeb, Acme Growth Studio"
                className="mt-1 h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="biz-website"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Website URL
              </label>
              <input
                id="biz-website"
                type="url"
                value={websiteUrl}
                onChange={(e) => setWebsiteUrl(e.target.value)}
                placeholder="https://example.com"
                className="mt-1 h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="biz-industry"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Primary Industry / Category
              </label>
              <input
                id="biz-industry"
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                placeholder="B2B SaaS, Performance Marketing, Advisory"
                className="mt-1 h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="biz-status"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Status
              </label>
              <select
                id="biz-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as SalesBusinessStatus)}
                className="mt-1 h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-sm"
              >
                <option value="active">Active</option>
                <option value="draft">Draft</option>
                <option value="paused">Paused</option>
              </select>
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="biz-desc"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Business Description
              </label>
              <textarea
                id="biz-desc"
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Concise summary of what this business offers and how it helps buyers."
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="biz-products"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Products &amp; Services
              </label>
              <textarea
                id="biz-products"
                rows={2}
                value={productsServices}
                onChange={(e) => setProductsServices(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="biz-customers"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Target Customers
              </label>
              <textarea
                id="biz-customers"
                rows={2}
                value={targetCustomers}
                onChange={(e) => setTargetCustomers(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="biz-value"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Value Propositions
              </label>
              <textarea
                id="biz-value"
                rows={2}
                value={valuePropositions}
                onChange={(e) => setValuePropositions(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="biz-pricing"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Pricing Information / Commercial Notes
              </label>
              <textarea
                id="biz-pricing"
                rows={2}
                value={pricingSummary}
                onChange={(e) => setPricingSummary(e.target.value)}
                placeholder="Avoid inventing unverified tiers; document actual pricing or custom-quoted terms."
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="biz-usps"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Unique Selling Points
              </label>
              <textarea
                id="biz-usps"
                rows={2}
                value={usps}
                onChange={(e) => setUsps(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="biz-positioning"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Business Positioning
              </label>
              <textarea
                id="biz-positioning"
                rows={2}
                value={positioning}
                onChange={(e) => setPositioning(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="biz-countries"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Supported Countries (comma-separated)
              </label>
              <input
                id="biz-countries"
                value={supportedCountries}
                onChange={(e) => setSupportedCountries(e.target.value)}
                placeholder="India, UAE, UK, USA"
                className="mt-1 h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="biz-industries"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Target Industries (comma-separated)
              </label>
              <input
                id="biz-industries"
                value={targetIndustries}
                onChange={(e) => setTargetIndustries(e.target.value)}
                placeholder="D2C Brands, Real Estate, Clinics"
                className="mt-1 h-10 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="biz-icp"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Ideal Customer Profile (ICP)
              </label>
              <textarea
                id="biz-icp"
                rows={2}
                value={icp}
                onChange={(e) => setIcp(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="biz-instructions"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Sales Instructions &amp; Tone Guardrails
              </label>
              <textarea
                id="biz-instructions"
                rows={2}
                value={salesInstructions}
                onChange={(e) => setSalesInstructions(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 text-sm"
              />
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="biz-capabilities"
                className="block text-xs font-medium text-[var(--sa-ink-secondary)]"
              >
                Verified Product / Service Capabilities (one per line)
              </label>
              <textarea
                id="biz-capabilities"
                rows={3}
                value={verifiedCapabilities}
                onChange={(e) => setVerifiedCapabilities(e.target.value)}
                placeholder={"WhatsApp Cloud API AI support automation\nBusiness Knowledge Base + FAQ answers\nIsolated business workspaces"}
                className="mt-1 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] p-3 font-mono text-xs"
              />
            </div>

            <div className="flex justify-end gap-2.5 md:col-span-2">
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
                  <span>Create Business Profile</span>
                )}
              </button>
            </div>
          </form>
        </Card>
      ) : null}

      {businesses.length === 0 ? (
        <Card className="p-8 text-center">
          <Building2 className="mx-auto h-8 w-8 text-[var(--sa-muted)]" aria-hidden="true" />
          <h2 className="mt-3 text-base font-semibold text-[var(--sa-ink)]">
            No business profiles yet
          </h2>
          <p className="mt-1 text-sm text-[var(--sa-muted)]">
            Create a business profile above to begin organizing isolated campaigns.
          </p>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {businesses.map((business) => {
            const isActive = business.id === activeBusinessId;
            const campaignCount = campaigns.filter(
              (c) => c.business_id === business.id,
            ).length;

            return (
              <Card key={business.id} className="flex flex-col justify-between p-5">
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="truncate text-base font-semibold text-[var(--sa-ink)]">
                          {business.name}
                        </h2>
                        {isActive ? (
                          <StatusBadge label="Active Context" tone="info" />
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-xs text-[var(--sa-muted)]">
                        {business.industry || "General"} · {campaignCount}{" "}
                        campaign{campaignCount === 1 ? "" : "s"}
                      </p>
                    </div>
                    <StatusBadge
                      label={business.status}
                      tone={statusTone(business.status)}
                    />
                  </div>

                  <p className="mt-3 line-clamp-2 text-xs text-[var(--sa-ink-secondary)]">
                    {business.description || "No description provided."}
                  </p>

                  <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-[var(--sa-muted)]">
                    {business.website_url ? (
                      <span className="inline-flex items-center gap-1">
                        <Globe className="h-3 w-3" aria-hidden="true" />
                        {business.website_url}
                      </span>
                    ) : null}
                    {business.supported_countries.length > 0 ? (
                      <span>
                        Markets: {business.supported_countries.join(", ")}
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--sa-border)] pt-3">
                  <button
                    type="button"
                    disabled={isActive || isPending}
                    onClick={() => handleActivate(business.id)}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-colors ${
                      isActive
                        ? "border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        : "border border-[var(--sa-border-strong)] bg-[var(--sa-surface-subtle)] text-[var(--sa-ink)] hover:border-indigo-400"
                    }`}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{isActive ? "Selected" : "Set Active"}</span>
                  </button>

                  <div className="flex items-center gap-3">
                    <Link
                      href={`/campaigns?businessId=${encodeURIComponent(business.id)}`}
                      className="text-xs font-medium text-[var(--sa-muted)] hover:text-[var(--sa-ink)]"
                    >
                      Campaigns
                    </Link>
                    <Link
                      href={`/businesses/${business.id}`}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      <span>Open</span>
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
