"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileSpreadsheet,
  Globe,
  Loader2,
  Pause,
  Play,
  PlusCircle,
  SearchCheck,
  ShieldAlert,
  Square,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { DiscoveryJobSummary } from "@/lib/discovery/types";
import type { SalesBusinessRecord, SalesCampaignRecord } from "@/types/database";

type DiscoverTab = "tavily" | "csv" | "url_batch" | "manual";

function statusTone(status: DiscoveryJobSummary["status"]) {
  if (status === "completed") return "success";
  if (status === "running" || status === "queued") return "info";
  if (status === "paused") return "warning";
  if (status === "failed") return "danger";
  return "neutral";
}

function providerLabel(provider: DiscoveryJobSummary["provider"]): string {
  switch (provider) {
    case "tavily":
      return "Tavily Web Search";
    case "serper":
      return "Serper Web Search";
    case "brave":
      return "Brave Web Search";
    case "csv":
      return "CSV Import";
    case "url_batch":
      return "URL Batch";
    case "manual":
      return "Manual Entry";
    default:
      return provider;
  }
}

export function DiscoverClient({
  activeBusiness,
  activeCampaign,
  initialJobs,
  tavilyConfigured,
  configuredSearchProviders = [],
  aiConfigured,
}: {
  activeBusiness: SalesBusinessRecord | null;
  activeCampaign: SalesCampaignRecord | null;
  initialJobs: DiscoveryJobSummary[];
  tavilyConfigured: boolean;
  configuredSearchProviders?: string[];
  aiConfigured: boolean;
}) {
  const router = useRouter();
  const primarySearchMode =
    configuredSearchProviders[0] === "serper" || configuredSearchProviders[0] === "brave"
      ? configuredSearchProviders[0]
      : "tavily";

  const [activeTab, setActiveTab] = useState<DiscoverTab>(
    tavilyConfigured ? "tavily" : "csv",
  );
  const [jobs, setJobs] = useState<DiscoveryJobSummary[]>(initialJobs);
  const [activeJobId, setActiveJobId] = useState<string | null>(
    () =>
      initialJobs.find(
        (j) =>
          j.status === "queued" || j.status === "running" || j.status === "paused",
      )?.id ??
      initialJobs[0]?.id ??
      null,
  );
  const activeJob =
    jobs.find((j) => j.id === activeJobId) ??
    jobs.find(
      (j) =>
        j.status === "queued" || j.status === "running" || j.status === "paused",
    ) ??
    jobs[0] ??
    null;
  const [isStepping, setIsStepping] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [parseWarnings, setParseWarnings] = useState<string[]>([]);
  const [enableAiEnrichment, setEnableAiEnrichment] = useState<boolean>(aiConfigured);

  // Tavily search fields
  const [customQuery, setCustomQuery] = useState("");
  const [maxResults, setMaxResults] = useState(30);

  // CSV fields
  const [csvText, setCsvText] = useState("");

  // URL batch fields
  const [rawUrls, setRawUrls] = useState("");

  // Manual entry fields
  const [manualName, setManualName] = useState("");
  const [manualWebsite, setManualWebsite] = useState("");
  const [manualIndustry, setManualIndustry] = useState(
    activeCampaign?.target_industry ?? "",
  );
  const [manualCountry, setManualCountry] = useState(
    activeCampaign?.target_country ?? "",
  );
  const [manualLocation, setManualLocation] = useState(
    activeCampaign?.target_location ?? "",
  );
  const [manualEmail, setManualEmail] = useState("");
  const [manualPhone, setManualPhone] = useState("");
  const [manualSourceUrl, setManualSourceUrl] = useState("");
  const [manualDescription, setManualDescription] = useState("");

  const stopLoopRef = useRef(false);
  const activeBusinessId = activeBusiness?.id ?? null;

  useEffect(() => {
    return () => {
      stopLoopRef.current = true;
    };
  }, []);

  const mergeJobUpdate = useCallback((updated: DiscoveryJobSummary) => {
    setActiveJobId(updated.id);
    setJobs((prev) => {
      const idx = prev.findIndex((item) => item.id === updated.id);
      if (idx === -1) return [updated, ...prev];
      const next = [...prev];
      next[idx] = updated;
      return next;
    });
  }, []);

  const runJobLoop = useCallback(
    async (startingJob: DiscoveryJobSummary, businessId: string) => {
      stopLoopRef.current = false;
      setIsStepping(true);
      let current = startingJob;

      try {
        while (
          !stopLoopRef.current &&
          (current.status === "queued" || current.status === "running")
        ) {
          const response = await fetch(`/api/discovery/jobs/${current.id}/step`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ businessId }),
          });

          const data = (await response.json()) as {
            ok: boolean;
            job?: DiscoveryJobSummary;
            error?: string;
          };

          if (!response.ok || !data.ok || !data.job) {
            setErrorBanner(data.error ?? "Discovery step failed.");
            break;
          }

          current = data.job;
          mergeJobUpdate(current);

          if (
            current.status !== "queued" &&
            current.status !== "running"
          ) {
            break;
          }

          await new Promise((resolve) => setTimeout(resolve, 250));
        }
      } catch {
        setErrorBanner("Network error while advancing discovery job. You can safely Resume from the last checkpoint.");
      } finally {
        setIsStepping(false);
        router.refresh();
      }
    },
    [mergeJobUpdate, router],
  );

  async function handleStartJob(mode: DiscoverTab) {
    if (!activeBusinessId || !activeCampaign) {
      setErrorBanner("Select both a business profile and a campaign in the top bar first.");
      return;
    }

    setErrorBanner(null);
    setParseWarnings([]);
    setIsSubmitting(true);

    try {
      const payload: Record<string, unknown> = {
        businessId: activeBusinessId,
        campaignId: activeCampaign.id,
        mode: mode === "tavily" ? primarySearchMode : mode,
        enableAiEnrichment,
      };

      if (mode === "tavily") {
        payload.customQuery = customQuery.trim() || null;
        payload.maxResults = maxResults;
      } else if (mode === "csv") {
        payload.csvText = csvText;
        payload.defaultCountry = activeCampaign.target_country;
        payload.defaultIndustry = activeCampaign.target_industry;
        payload.defaultLocation = activeCampaign.target_location;
      } else if (mode === "url_batch") {
        payload.rawUrls = rawUrls;
        payload.defaultCountry = activeCampaign.target_country;
        payload.defaultIndustry = activeCampaign.target_industry;
        payload.defaultLocation = activeCampaign.target_location;
      } else if (mode === "manual") {
        payload.prospect = {
          businessName: manualName,
          websiteUrl: manualWebsite || null,
          industry: manualIndustry || null,
          country: manualCountry || null,
          location: manualLocation || null,
          publicEmail: manualEmail || null,
          publicPhone: manualPhone || null,
          sourceUrl: manualSourceUrl || null,
          description: manualDescription || null,
        };
      }

      const response = await fetch("/api/discovery/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = (await response.json()) as {
        ok: boolean;
        job?: DiscoveryJobSummary;
        parseWarnings?: string[];
        error?: string;
      };

      if (Array.isArray(data.parseWarnings) && data.parseWarnings.length > 0) {
        setParseWarnings(data.parseWarnings);
      }

      if (!response.ok || !data.ok || !data.job) {
        setErrorBanner(data.error ?? "Unable to create discovery job.");
        return;
      }

      mergeJobUpdate(data.job);
      if (mode === "manual") {
        setManualName("");
        setManualWebsite("");
        setManualEmail("");
        setManualPhone("");
        setManualSourceUrl("");
        setManualDescription("");
      }

      void runJobLoop(data.job, activeBusinessId);
    } catch {
      setErrorBanner("Failed to communicate with discovery API.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleJobControl(
    jobId: string,
    action: "pause" | "resume" | "cancel",
  ) {
    if (!activeBusinessId) return;
    setErrorBanner(null);

    if (action === "pause" || action === "cancel") {
      stopLoopRef.current = true;
    }

    try {
      const response = await fetch(`/api/discovery/jobs/${jobId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ businessId: activeBusinessId, action }),
      });

      const data = (await response.json()) as {
        ok: boolean;
        job?: DiscoveryJobSummary;
        error?: string;
      };

      if (!response.ok || !data.ok || !data.job) {
        setErrorBanner(data.error ?? `Unable to ${action} job.`);
        return;
      }

      mergeJobUpdate(data.job);
      if (action === "resume" && (data.job.status === "queued" || data.job.status === "running")) {
        void runJobLoop(data.job, activeBusinessId);
      } else {
        router.refresh();
      }
    } catch {
      setErrorBanner(`Failed to ${action} discovery job.`);
    }
  }

  async function handleCsvFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 512 * 1024) {
      setErrorBanner("CSV file exceeds 512 KB maximum size.");
      return;
    }
    const content = await file.text();
    setCsvText(content);
    setErrorBanner(null);
  }

  const contextReady = Boolean(activeBusiness && activeCampaign);
  const progressPct =
    activeJob && activeJob.total_items > 0
      ? Math.min(100, Math.round((activeJob.processed_items / activeJob.total_items) * 100))
      : activeJob?.status === "completed"
        ? 100
        : 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Discover Prospects"
        description="Find, fetch, normalize, and deduplicate public business websites into your approval queue without ever sending automated outreach."
        badge={
          activeCampaign ? (
            <StatusBadge label={`Campaign: ${activeCampaign.name}`} tone="info" />
          ) : (
            <StatusBadge label="No active campaign" tone="warning" />
          )
        }
        actions={
          <Link
            href="/prospects"
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface)] px-3.5 py-2 text-xs font-medium text-[var(--sa-ink)] transition hover:bg-[var(--sa-surface-subtle)]"
          >
            Review Queue
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        }
      />

      {!contextReady ? (
        <Card className="p-6">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" aria-hidden="true" />
            <div className="space-y-2 text-sm">
              <p className="font-semibold text-[var(--sa-ink)]">
                Select an active Business Profile and Campaign first
              </p>
              <p className="text-[var(--sa-muted)]">
                Every discovered prospect is strictly isolated to one Business Profile and Campaign. Choose a Business and Campaign in the top bar or create one in{" "}
                <Link href="/campaigns" className="text-indigo-600 underline dark:text-indigo-400">
                  Campaigns
                </Link>
                .
              </p>
            </div>
          </div>
        </Card>
      ) : null}

      <div className="rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)] px-4 py-3 text-xs text-[var(--sa-muted)]">
        <strong className="font-semibold text-[var(--sa-ink)]">
          Checkpointed execution &amp; safety policy:
        </strong>{" "}
        Jobs run in server-side chunks while this browser tab stays open. Closing this tab pauses safely at the last saved checkpoint — click <strong>Resume</strong> later without duplicating already processed domains. Restricted platforms (LinkedIn, Instagram, Facebook, X) and private network IPs are never scraped.
      </div>

      {errorBanner ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-200"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorBanner}</span>
        </div>
      ) : null}

      {parseWarnings.length > 0 ? (
        <Card className="border-amber-300/60 bg-amber-50/60 p-4 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <p className="font-semibold">Input parsing notes ({parseWarnings.length})</p>
          <ul className="mt-1.5 list-disc space-y-1 pl-4">
            {parseWarnings.slice(0, 10).map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="p-5 lg:col-span-7">
          <div className="flex flex-wrap gap-2 border-b border-[var(--sa-border)] pb-4">
            {(
              [
                { id: "tavily", label: "Tavily Web Search", Icon: SearchCheck },
                { id: "csv", label: "CSV Import", Icon: FileSpreadsheet },
                { id: "url_batch", label: "URL Batch", Icon: Globe },
                { id: "manual", label: "Manual Entry", Icon: PlusCircle },
              ] as const
            ).map(({ id, label, Icon }) => {
              const selected = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                    selected
                      ? "border-indigo-500 bg-indigo-600 text-white"
                      : "border-[var(--sa-border)] bg-[var(--sa-surface-subtle)] text-[var(--sa-ink-secondary)] hover:bg-[var(--sa-surface)]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          <div className="mt-5 space-y-4">
            {activeTab === "tavily" ? (
              <div className="space-y-4">
                {!tavilyConfigured ? (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-200">
                    <p className="font-semibold">Live Web Search API Key Not Configured</p>
                    <p className="mt-1">
                      Add <code className="font-mono">SALES_AGENT_TAVILY_API_KEY</code> (or optional{" "}
                      <code className="font-mono">SALES_AGENT_SERPER_API_KEY</code> /{" "}
                      <code className="font-mono">SALES_AGENT_BRAVE_API_KEY</code>) to Vercel Production (and redeploy) or{" "}
                      <code className="font-mono">.env.local</code>. CSV Import, URL Batch, and Manual Entry are available right now.
                    </p>
                  </div>
                ) : null}

                {activeCampaign ? (
                  <div className="rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)] p-3.5 text-xs">
                    <p className="font-medium text-[var(--sa-ink)]">
                      Active Campaign Criteria
                    </p>
                    <div className="mt-1.5 grid gap-1 text-[var(--sa-muted)] sm:grid-cols-2">
                      <span>
                        Industry: <strong className="text-[var(--sa-ink)]">{activeCampaign.target_industry ?? "Any"}</strong>
                      </span>
                      <span>
                        Country: <strong className="text-[var(--sa-ink)]">{activeCampaign.target_country ?? "Any"}</strong>
                      </span>
                      <span>
                        Location: <strong className="text-[var(--sa-ink)]">{activeCampaign.target_location ?? "Any"}</strong>
                      </span>
                      <span>
                        Keywords:{" "}
                        <strong className="text-[var(--sa-ink)]">
                          {activeCampaign.search_keywords.length > 0
                            ? activeCampaign.search_keywords.join(", ")
                            : "Default"}
                        </strong>
                      </span>
                    </div>
                  </div>
                ) : null}

                <div>
                  <label className="block text-xs font-medium text-[var(--sa-ink)]">
                    Optional Custom Search Query Override
                  </label>
                  <input
                    type="text"
                    value={customQuery}
                    onChange={(e) => setCustomQuery(e.target.value)}
                    placeholder="Leave blank to auto-generate queries from campaign targets"
                    className="mt-1.5 w-full rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface)] px-3 py-2 text-sm text-[var(--sa-ink)] focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4">
                  <label className="flex items-center gap-2 text-xs text-[var(--sa-ink-secondary)]">
                    <span>Target count:</span>
                    <select
                      value={maxResults}
                      onChange={(e) => setMaxResults(Number(e.target.value))}
                      className="rounded-lg border border-[var(--sa-border)] bg-[var(--sa-surface)] px-2.5 py-1 text-xs text-[var(--sa-ink)]"
                    >
                      <option value={10}>10 websites</option>
                      <option value={20}>20 websites</option>
                      <option value={30}>30 websites</option>
                    </select>
                  </label>

                  <label className="flex items-center gap-2 text-xs text-[var(--sa-ink-secondary)]">
                    <input
                      type="checkbox"
                      checked={enableAiEnrichment}
                      disabled={!aiConfigured}
                      onChange={(e) => setEnableAiEnrichment(e.target.checked)}
                    />
                    <span>Use Groq to normalize fetched website text</span>
                  </label>
                </div>

                <button
                  type="button"
                  disabled={!contextReady || !tavilyConfigured || isSubmitting || isStepping}
                  onClick={() => void handleStartJob("tavily")}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isSubmitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <SearchCheck className="h-4 w-4" aria-hidden="true" />
                  )}
                  Start Tavily Discovery
                </button>
              </div>
            ) : null}

            {activeTab === "csv" ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--sa-muted)]">
                  <span>
                    Supported columns:{" "}
                    <code className="font-mono text-[var(--sa-ink)]">
                      business_name, website, industry, country, location, description, public_email, public_phone
                    </code>
                  </span>
                  <label className="cursor-pointer rounded-lg border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--sa-ink)] hover:bg-[var(--sa-surface)]">
                    Upload .csv File
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      onChange={(e) => void handleCsvFileChange(e)}
                      className="sr-only"
                    />
                  </label>
                </div>

                <textarea
                  rows={7}
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  placeholder={
                    "business_name,website,industry,country,location\nExample Skincare Brand,https://examplebrand.in,D2C Skincare,India,Mumbai"
                  }
                  className="w-full rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface)] p-3 font-mono text-xs text-[var(--sa-ink)] focus:border-indigo-500 focus:outline-none"
                />

                <label className="flex items-center gap-2 text-xs text-[var(--sa-ink-secondary)]">
                  <input
                    type="checkbox"
                    checked={enableAiEnrichment}
                    disabled={!aiConfigured}
                    onChange={(e) => setEnableAiEnrichment(e.target.checked)}
                  />
                  <span>Fetch website metadata &amp; structure with Groq when available</span>
                </label>

                <button
                  type="button"
                  disabled={!contextReady || !csvText.trim() || isSubmitting || isStepping}
                  onClick={() => void handleStartJob("csv")}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isSubmitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
                  )}
                  Import CSV &amp; Verify Websites
                </button>
              </div>
            ) : null}

            {activeTab === "url_batch" ? (
              <div className="space-y-4">
                <p className="text-xs text-[var(--sa-muted)]">
                  Paste one public website URL per line, or{" "}
                  <code className="font-mono text-[var(--sa-ink)]">Brand Name | https://brand.in</code>{" "}
                  (up to 100 URLs). Each page is checked for WhatsApp signals and public contact links.
                </p>

                <textarea
                  rows={7}
                  value={rawUrls}
                  onChange={(e) => setRawUrls(e.target.value)}
                  placeholder={"https://brandone.in\nBrand Two | https://brandtwo.com"}
                  className="w-full rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface)] p-3 font-mono text-xs text-[var(--sa-ink)] focus:border-indigo-500 focus:outline-none"
                />

                <label className="flex items-center gap-2 text-xs text-[var(--sa-ink-secondary)]">
                  <input
                    type="checkbox"
                    checked={enableAiEnrichment}
                    disabled={!aiConfigured}
                    onChange={(e) => setEnableAiEnrichment(e.target.checked)}
                  />
                  <span>Use Groq to structure public website excerpts</span>
                </label>

                <button
                  type="button"
                  disabled={!contextReady || !rawUrls.trim() || isSubmitting || isStepping}
                  onClick={() => void handleStartJob("url_batch")}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isSubmitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Globe className="h-4 w-4" aria-hidden="true" />
                  )}
                  Fetch &amp; Normalize URL Batch
                </button>
              </div>
            ) : null}

            {activeTab === "manual" ? (
              <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-[var(--sa-ink)]">
                      Business Name *
                    </label>
                    <input
                      type="text"
                      value={manualName}
                      onChange={(e) => setManualName(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface)] px-3 py-2 text-sm text-[var(--sa-ink)]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--sa-ink)]">
                      Website URL
                    </label>
                    <input
                      type="url"
                      value={manualWebsite}
                      onChange={(e) => setManualWebsite(e.target.value)}
                      placeholder="https://example.in"
                      className="mt-1 w-full rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface)] px-3 py-2 text-sm text-[var(--sa-ink)]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--sa-ink)]">
                      Industry
                    </label>
                    <input
                      type="text"
                      value={manualIndustry}
                      onChange={(e) => setManualIndustry(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface)] px-3 py-2 text-sm text-[var(--sa-ink)]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--sa-ink)]">
                      Country
                    </label>
                    <input
                      type="text"
                      value={manualCountry}
                      onChange={(e) => setManualCountry(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface)] px-3 py-2 text-sm text-[var(--sa-ink)]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--sa-ink)]">
                      Location / City
                    </label>
                    <input
                      type="text"
                      value={manualLocation}
                      onChange={(e) => setManualLocation(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface)] px-3 py-2 text-sm text-[var(--sa-ink)]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--sa-ink)]">
                      Public Business Email
                    </label>
                    <input
                      type="email"
                      value={manualEmail}
                      onChange={(e) => setManualEmail(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface)] px-3 py-2 text-sm text-[var(--sa-ink)]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--sa-ink)]">
                      Public Business Phone
                    </label>
                    <input
                      type="text"
                      value={manualPhone}
                      onChange={(e) => setManualPhone(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface)] px-3 py-2 text-sm text-[var(--sa-ink)]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--sa-ink)]">
                      Source URL
                    </label>
                    <input
                      type="url"
                      value={manualSourceUrl}
                      onChange={(e) => setManualSourceUrl(e.target.value)}
                      placeholder="Defaults to Website URL"
                      className="mt-1 w-full rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface)] px-3 py-2 text-sm text-[var(--sa-ink)]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--sa-ink)]">
                    Description / Observed Notes
                  </label>
                  <textarea
                    rows={2}
                    value={manualDescription}
                    onChange={(e) => setManualDescription(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface)] p-2.5 text-sm text-[var(--sa-ink)]"
                  />
                </div>

                <button
                  type="button"
                  disabled={
                    !contextReady ||
                    (!manualName.trim() && !manualWebsite.trim()) ||
                    isSubmitting ||
                    isStepping
                  }
                  onClick={() => void handleStartJob("manual")}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isSubmitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <PlusCircle className="h-4 w-4" aria-hidden="true" />
                  )}
                  Add Prospect to Review Queue
                </button>
              </div>
            ) : null}
          </div>
        </Card>

        <Card className="p-5 lg:col-span-5">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--sa-border)] pb-3">
            <div>
              <h2 className="text-sm font-semibold text-[var(--sa-ink)]">
                Active Discovery Job Monitor
              </h2>
              <p className="text-xs text-[var(--sa-muted)]">
                Checkpoint progress, controls, and extraction failures.
              </p>
            </div>
            {activeJob ? (
              <StatusBadge
                label={activeJob.status.toUpperCase()}
                tone={statusTone(activeJob.status)}
              />
            ) : null}
          </div>

          {!activeJob ? (
            <div className="py-10 text-center text-xs text-[var(--sa-muted)]">
              No discovery job run yet for this campaign. Launch one on the left.
            </div>
          ) : (
            <div className="mt-4 space-y-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[var(--sa-ink)]">
                  {providerLabel(activeJob.provider)}
                </span>
                <span className="font-mono text-[var(--sa-muted)]">
                  {activeJob.processed_items} / {activeJob.total_items} processed ({progressPct}%)
                </span>
              </div>

              <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--sa-surface-subtle)]">
                <div
                  className="h-full rounded-full bg-indigo-600 transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
                <div className="rounded-lg border border-[var(--sa-border)] p-2.5">
                  <span className="block text-[var(--sa-muted)]">Found</span>
                  <span className="font-mono text-sm font-semibold text-[var(--sa-ink)]">
                    {activeJob.candidates_found}
                  </span>
                </div>
                <div className="rounded-lg border border-[var(--sa-border)] p-2.5">
                  <span className="block text-[var(--sa-muted)]">Queued</span>
                  <span className="font-mono text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                    {activeJob.prospects_created}
                  </span>
                </div>
                <div className="rounded-lg border border-[var(--sa-border)] p-2.5">
                  <span className="block text-[var(--sa-muted)]">Duplicates</span>
                  <span className="font-mono text-sm font-semibold text-amber-600 dark:text-amber-400">
                    {activeJob.duplicates_flagged}
                  </span>
                </div>
                <div className="rounded-lg border border-[var(--sa-border)] p-2.5">
                  <span className="block text-[var(--sa-muted)]">Failed</span>
                  <span className="font-mono text-sm font-semibold text-rose-600 dark:text-rose-400">
                    {activeJob.failed_items}
                  </span>
                </div>
              </div>

              {activeJob.error_message ? (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-200">
                  {activeJob.error_message}
                </div>
              ) : null}

              <div className="flex flex-wrap gap-2">
                {(activeJob.status === "queued" || activeJob.status === "running") ? (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleJobControl(activeJob.id, "pause")}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--sa-ink)] hover:bg-[var(--sa-surface)]"
                    >
                      <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                      Pause
                    </button>
                    {!isStepping && activeBusinessId ? (
                      <button
                        type="button"
                        onClick={() => void runJobLoop(activeJob, activeBusinessId)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
                      >
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        Continue Stepping
                      </button>
                    ) : null}
                  </>
                ) : null}

                {activeJob.status === "paused" ? (
                  <button
                    type="button"
                    onClick={() => void handleJobControl(activeJob.id, "resume")}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    Resume
                  </button>
                ) : null}

                {(activeJob.status === "queued" ||
                  activeJob.status === "running" ||
                  activeJob.status === "paused") ? (
                  <button
                    type="button"
                    onClick={() => void handleJobControl(activeJob.id, "cancel")}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 dark:border-rose-500/40 dark:text-rose-300 dark:hover:bg-rose-500/15"
                  >
                    <Square className="h-3 w-3" aria-hidden="true" />
                    Cancel
                  </button>
                ) : null}

                {activeJob.status === "completed" ? (
                  <Link
                    href="/prospects"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Open Prospect Review Queue
                  </Link>
                ) : null}
              </div>

              {activeJob.failure_details.length > 0 ? (
                <div className="space-y-1.5 rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)] p-3 text-xs">
                  <p className="font-semibold text-[var(--sa-ink)]">
                    Item Failures ({activeJob.failure_details.length})
                  </p>
                  <ul className="max-h-36 space-y-1 overflow-y-auto text-[var(--sa-muted)]">
                    {activeJob.failure_details.map((failure, index) => (
                      <li key={`${failure.key}-${index}`} className="break-all">
                        <span className="font-medium text-[var(--sa-ink)]">
                          {failure.target}
                        </span>{" "}
                        [{failure.stage}]: {failure.message}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {activeJob.estimated_cost_usd > 0 ? (
                <p className="font-mono text-[11px] text-[var(--sa-muted)]">
                  Estimated Groq normalization cost: \${activeJob.estimated_cost_usd.toFixed(6)}
                </p>
              ) : null}
            </div>
          )}
        </Card>
      </div>

      {jobs.length > 0 ? (
        <Card className="p-5">
          <h2 className="text-sm font-semibold text-[var(--sa-ink)]">
            Recent Discovery Jobs
          </h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--sa-border)] text-[var(--sa-muted)]">
                  <th className="py-2 pr-3 font-medium">Source</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 pr-3 font-medium">Progress</th>
                  <th className="py-2 pr-3 font-medium">Created / Dups / Failed</th>
                  <th className="py-2 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sa-border)]">
                {jobs.map((job) => (
                  <tr key={job.id}>
                    <td className="py-2.5 pr-3 font-medium text-[var(--sa-ink)]">
                      {providerLabel(job.provider)}
                    </td>
                    <td className="py-2.5 pr-3">
                      <StatusBadge label={job.status} tone={statusTone(job.status)} />
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[var(--sa-muted)]">
                      {job.processed_items}/{job.total_items}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[var(--sa-muted)]">
                      {job.prospects_created} created · {job.duplicates_flagged} dup · {job.failed_items} failed
                    </td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => setActiveJobId(job.id)}
                        className="text-indigo-600 hover:underline dark:text-indigo-400"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
