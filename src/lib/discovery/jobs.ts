import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  Database,
  JsonValue,
  SalesDiscoveryJobRecord,
  SalesDiscoveryJobStatus,
  SalesDiscoveryProviderKind,
} from "@/types/database";
import { findDuplicateProspectForBusiness } from "./dedup";
import { normalizeProspectCandidate } from "./normalizer";
import {
  getSearchDiscoveryProvider,
  isLiveSearchProvider,
  listConfiguredSearchProviders,
} from "./providers/index";
import { fetchPublicWebsite } from "./public-fetcher";
import {
  UUID_REGEX,
  type DiscoveryCandidate,
  type DiscoveryFailureEntry,
  type DiscoveryJobCursorState,
  type DiscoveryJobSummary,
  type DiscoveryQueryPlan,
  type ExtractedWebsiteInfo,
} from "./types";

const DEFAULT_BATCH_SIZE = 5;
const STEP_LOCK_TTL_MS = 45_000;
const MAX_FAILURE_LOG_ENTRIES = 60;

export type WebsiteFetcherFn = (url: string) => Promise<ExtractedWebsiteInfo>;

function parseCursorState(raw: JsonValue): DiscoveryJobCursorState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      stage: "processing",
      pendingItems: [],
      processedKeys: [],
      batchSize: DEFAULT_BATCH_SIZE,
      searchQueries: [],
      searchExecuted: false,
      warnings: [],
    };
  }
  const obj = raw as Record<string, unknown>;
  const stage =
    obj.stage === "searching" || obj.stage === "processing" || obj.stage === "completed"
      ? obj.stage
      : "processing";

  return {
    stage,
    pendingItems: Array.isArray(obj.pendingItems)
      ? (obj.pendingItems as DiscoveryCandidate[])
      : [],
    processedKeys: Array.isArray(obj.processedKeys)
      ? obj.processedKeys.filter((item): item is string => typeof item === "string")
      : [],
    batchSize:
      typeof obj.batchSize === "number" && obj.batchSize >= 1 && obj.batchSize <= 10
        ? obj.batchSize
        : DEFAULT_BATCH_SIZE,
    searchQueries: Array.isArray(obj.searchQueries)
      ? obj.searchQueries.filter((item): item is string => typeof item === "string")
      : [],
    searchExecuted: Boolean(obj.searchExecuted),
    warnings: Array.isArray(obj.warnings)
      ? obj.warnings.filter((item): item is string => typeof item === "string")
      : [],
  };
}

function parseFailureDetails(raw: JsonValue): DiscoveryFailureEntry[] {
  if (!Array.isArray(raw)) return [];
  const entries: DiscoveryFailureEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    if (
      typeof obj.key === "string" &&
      typeof obj.target === "string" &&
      (obj.stage === "search" ||
        obj.stage === "fetch" ||
        obj.stage === "normalize" ||
        obj.stage === "persist") &&
      typeof obj.message === "string" &&
      typeof obj.at === "string"
    ) {
      entries.push({
        key: obj.key,
        target: obj.target,
        stage: obj.stage,
        message: obj.message,
        at: obj.at,
      });
    }
  }
  return entries;
}

export function toDiscoveryJobSummary(row: SalesDiscoveryJobRecord): DiscoveryJobSummary {
  return {
    id: row.id,
    business_id: row.business_id,
    campaign_id: row.campaign_id,
    provider: row.provider,
    status: row.status,
    total_items: row.total_items,
    processed_items: row.processed_items,
    candidates_found: row.candidates_found,
    prospects_created: row.prospects_created,
    duplicates_flagged: row.duplicates_flagged,
    failed_items: row.failed_items,
    failure_details: parseFailureDetails(row.failure_details),
    estimated_cost_usd: Number(row.estimated_cost_usd ?? 0),
    error_message: row.error_message,
    started_at: row.started_at,
    paused_at: row.paused_at,
    finished_at: row.finished_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function isSecurityOrValidationBlock(reason: string | null): boolean {
  if (!reason) return false;
  return /private|loopback|reserved|internal|restricted social|invalid|credentials|ports|dns resolution|did not resolve/i.test(
    reason,
  );
}

export async function listDiscoveryJobs(
  supabase: SupabaseClient<Database>,
  businessId: string,
  campaignId?: string | null,
  limit = 15,
): Promise<DiscoveryJobSummary[]> {
  if (!UUID_REGEX.test(businessId)) return [];

  let query = supabase
    .from("sales_discovery_jobs")
    .select("*")
    .eq("business_id", businessId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (campaignId && UUID_REGEX.test(campaignId)) {
    query = query.eq("campaign_id", campaignId);
  }

  const { data, error } = await query;
  if (error || !data) {
    return [];
  }

  return data.map(toDiscoveryJobSummary);
}

export async function getDiscoveryJobForBusiness(
  supabase: SupabaseClient<Database>,
  jobId: string,
  businessId: string,
): Promise<DiscoveryJobSummary | null> {
  if (!UUID_REGEX.test(jobId) || !UUID_REGEX.test(businessId)) return null;

  const { data, error } = await supabase
    .from("sales_discovery_jobs")
    .select("*")
    .eq("id", jobId)
    .eq("business_id", businessId)
    .maybeSingle();

  if (error || !data) return null;
  return toDiscoveryJobSummary(data);
}

export async function createDiscoveryJob(input: {
  supabase: SupabaseClient<Database>;
  adminUserId: string;
  businessId: string;
  campaignId: string;
  provider: SalesDiscoveryProviderKind;
  candidates?: DiscoveryCandidate[];
  customQuery?: string | null;
  searchQueries?: string[];
  queryPlans?: DiscoveryQueryPlan[];
  maxResults?: number;
  enableAiEnrichment?: boolean;
}): Promise<
  | { ok: true; job: DiscoveryJobSummary }
  | { ok: false; status: number; message: string }
> {
  if (!UUID_REGEX.test(input.businessId) || !UUID_REGEX.test(input.campaignId)) {
    return { ok: false, status: 400, message: "Valid business and campaign IDs are required." };
  }

  // Verify strict business + campaign ownership
  const [{ data: business, error: bizErr }, { data: campaign, error: campErr }] =
    await Promise.all([
      input.supabase
        .from("sales_businesses")
        .select("id, name, industry, status")
        .eq("id", input.businessId)
        .maybeSingle(),
      input.supabase
        .from("sales_campaigns")
        .select("id, business_id, name, status, candidates_found")
        .eq("id", input.campaignId)
        .eq("business_id", input.businessId)
        .maybeSingle(),
    ]);

  if (bizErr || !business) {
    return { ok: false, status: 404, message: "Selected business profile was not found." };
  }
  if (campErr || !campaign) {
    return {
      ok: false,
      status: 404,
      message: "Selected campaign does not belong to the active business profile.",
    };
  }

  let initialCursor: DiscoveryJobCursorState;
  let initialTotal = 0;

  if (isLiveSearchProvider(input.provider)) {
    const providerImpl = getSearchDiscoveryProvider(input.provider);
    if (!providerImpl || !providerImpl.isConfigured()) {
      const envHint =
        input.provider === "tavily"
          ? "SALES_AGENT_TAVILY_API_KEY"
          : input.provider === "serper"
            ? "SALES_AGENT_SERPER_API_KEY"
            : "SALES_AGENT_BRAVE_API_KEY";
      return {
        ok: false,
        status: 400,
        message: `${input.provider} web search requires ${envHint} in the server environment. Use CSV Import or URL Batch in the meantime.`,
      };
    }

    initialCursor = {
      stage: "searching",
      pendingItems: [],
      processedKeys: [],
      batchSize: DEFAULT_BATCH_SIZE,
      searchQueries: [],
      searchExecuted: false,
      warnings: [],
    };
  } else {
    const deduped = new Map<string, DiscoveryCandidate>();
    for (const candidate of input.candidates ?? []) {
      if (!deduped.has(candidate.dedupeKey)) {
        deduped.set(candidate.dedupeKey, candidate);
      }
    }
    const items = Array.from(deduped.values());
    if (items.length === 0) {
      return {
        ok: false,
        status: 400,
        message: "Provide at least one valid prospect or website URL.",
      };
    }
    initialTotal = items.length;
    initialCursor = {
      stage: "processing",
      pendingItems: items,
      processedKeys: [],
      batchSize: DEFAULT_BATCH_SIZE,
      searchQueries: [],
      searchExecuted: true,
      warnings: [],
    };
  }

  const maxResults = Math.max(1, Math.min(input.maxResults ?? 30, 80));
  const normalizedQueries = (input.searchQueries ?? [])
    .map((q) => q.trim())
    .filter((q) => q.length > 0)
    .slice(0, 6);
  const normalizedPlans = (input.queryPlans ?? [])
    .filter((p) => p.query.trim().length > 0 && p.industry.trim().length > 0)
    .slice(0, 6);

  const { data: inserted, error: insertError } = await input.supabase
    .from("sales_discovery_jobs")
    .insert({
      business_id: input.businessId,
      campaign_id: input.campaignId,
      provider: input.provider,
      status: "queued",
      query_params: {
        customQuery: input.customQuery?.trim() || null,
        searchQueries: normalizedQueries,
        queryPlans: normalizedPlans,
        maxResults,
        enableAiEnrichment: input.enableAiEnrichment !== false,
      } as unknown as JsonValue,
      cursor_state: initialCursor as unknown as JsonValue,
      total_items: initialTotal,
      candidates_found: initialTotal,
      processed_items: 0,
      prospects_created: 0,
      duplicates_flagged: 0,
      failed_items: 0,
      failure_details: [] as JsonValue,
      created_by: input.adminUserId,
    })
    .select("*")
    .single();

  if (insertError || !inserted) {
    return {
      ok: false,
      status: 500,
      message: "Unable to create discovery job in the database.",
    };
  }

  if (initialTotal > 0) {
    await input.supabase
      .from("sales_campaigns")
      .update({
        candidates_found: (campaign.candidates_found ?? 0) + initialTotal,
      })
      .eq("id", campaign.id)
      .eq("business_id", business.id);
  }

  return { ok: true, job: toDiscoveryJobSummary(inserted) };
}

export async function controlDiscoveryJob(input: {
  supabase: SupabaseClient<Database>;
  jobId: string;
  businessId: string;
  action: "pause" | "resume" | "cancel";
}): Promise<
  | { ok: true; job: DiscoveryJobSummary }
  | { ok: false; status: number; message: string }
> {
  if (!UUID_REGEX.test(input.jobId) || !UUID_REGEX.test(input.businessId)) {
    return { ok: false, status: 400, message: "Invalid job or business identifier." };
  }

  const { data: existing, error } = await input.supabase
    .from("sales_discovery_jobs")
    .select("*")
    .eq("id", input.jobId)
    .eq("business_id", input.businessId)
    .maybeSingle();

  if (error || !existing) {
    return { ok: false, status: 404, message: "Discovery job not found for the active business." };
  }

  const nowIso = new Date().toISOString();
  let updatePayload: Database["public"]["Tables"]["sales_discovery_jobs"]["Update"] = {};

  if (input.action === "pause") {
    if (existing.status !== "queued" && existing.status !== "running") {
      return {
        ok: false,
        status: 409,
        message: `Cannot pause a job with status "${existing.status}".`,
      };
    }
    updatePayload = {
      status: "paused",
      paused_at: nowIso,
      step_lock_token: null,
      step_locked_until: null,
    };
  } else if (input.action === "resume") {
    if (existing.status !== "paused") {
      return {
        ok: false,
        status: 409,
        message: `Only paused jobs can be resumed (current status: "${existing.status}").`,
      };
    }
    const cursor = parseCursorState(existing.cursor_state);
    if (cursor.stage === "completed" && cursor.pendingItems.length === 0 && cursor.searchExecuted) {
      updatePayload = {
        status: "completed",
        paused_at: null,
        finished_at: existing.finished_at ?? nowIso,
        step_lock_token: null,
        step_locked_until: null,
      };
    } else {
      updatePayload = {
        status: "queued",
        paused_at: null,
        step_lock_token: null,
        step_locked_until: null,
      };
    }
  } else if (input.action === "cancel") {
    if (
      existing.status !== "queued" &&
      existing.status !== "running" &&
      existing.status !== "paused"
    ) {
      return {
        ok: false,
        status: 409,
        message: `Cannot cancel a job with status "${existing.status}".`,
      };
    }
    updatePayload = {
      status: "cancelled",
      finished_at: nowIso,
      step_lock_token: null,
      step_locked_until: null,
    };
  }

  const { data: updated, error: updateError } = await input.supabase
    .from("sales_discovery_jobs")
    .update(updatePayload)
    .eq("id", input.jobId)
    .eq("business_id", input.businessId)
    .select("*")
    .single();

  if (updateError || !updated) {
    return { ok: false, status: 500, message: "Failed to update discovery job status." };
  }

  return { ok: true, job: toDiscoveryJobSummary(updated) };
}

export async function advanceDiscoveryJobStep(input: {
  supabase: SupabaseClient<Database>;
  adminUserId: string;
  jobId: string;
  businessId: string;
  fetchWebsiteFn?: WebsiteFetcherFn;
}): Promise<
  | {
      ok: true;
      job: DiscoveryJobSummary;
      processedInStep: number;
      skippedReason: string | null;
    }
  | { ok: false; status: number; message: string }
> {
  if (!UUID_REGEX.test(input.jobId) || !UUID_REGEX.test(input.businessId)) {
    return { ok: false, status: 400, message: "Invalid job or business identifier." };
  }

  const { data: current, error: loadError } = await input.supabase
    .from("sales_discovery_jobs")
    .select("*")
    .eq("id", input.jobId)
    .eq("business_id", input.businessId)
    .maybeSingle();

  if (loadError || !current) {
    return { ok: false, status: 404, message: "Discovery job not found." };
  }

  if (current.status === "paused") {
    return {
      ok: true,
      job: toDiscoveryJobSummary(current),
      processedInStep: 0,
      skippedReason: "Job is paused.",
    };
  }

  if (
    current.status === "completed" ||
    current.status === "cancelled" ||
    current.status === "failed"
  ) {
    return {
      ok: true,
      job: toDiscoveryJobSummary(current),
      processedInStep: 0,
      skippedReason: `Job is already ${current.status}.`,
    };
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const lockToken = crypto.randomUUID();
  const lockUntilIso = new Date(nowMs + STEP_LOCK_TTL_MS).toISOString();

  // Acquire exclusive short-lived lease lock so concurrent/retried steps do not duplicate work
  const { data: locked, error: lockError } = await input.supabase
    .from("sales_discovery_jobs")
    .update({
      step_lock_token: lockToken,
      step_locked_until: lockUntilIso,
      status: "running",
      started_at: current.started_at ?? nowIso,
      attempt_count: current.attempt_count + 1,
    })
    .eq("id", input.jobId)
    .eq("business_id", input.businessId)
    .in("status", ["queued", "running"])
    .or(`step_locked_until.is.null,step_locked_until.lt.${nowIso}`)
    .select("*")
    .maybeSingle();

  if (lockError) {
    return { ok: false, status: 500, message: "Unable to acquire discovery job step lock." };
  }

  if (!locked) {
    const { data: refreshed } = await input.supabase
      .from("sales_discovery_jobs")
      .select("*")
      .eq("id", input.jobId)
      .eq("business_id", input.businessId)
      .single();

    return {
      ok: true,
      job: toDiscoveryJobSummary(refreshed ?? current),
      processedInStep: 0,
      skippedReason: "Step lock is currently held or status changed.",
    };
  }

  const fetcher = input.fetchWebsiteFn ?? ((url: string) => fetchPublicWebsite(url));

  try {
    const cursor = parseCursorState(locked.cursor_state);
    const failures = parseFailureDetails(locked.failure_details);
    const queryParams =
      locked.query_params &&
      typeof locked.query_params === "object" &&
      !Array.isArray(locked.query_params)
        ? (locked.query_params as Record<string, unknown>)
        : {};

    const enableAiEnrichment = queryParams.enableAiEnrichment !== false;

    const [{ data: business }, { data: campaign }] = await Promise.all([
      input.supabase
        .from("sales_businesses")
        .select("id, name, industry, supported_countries, target_industries")
        .eq("id", locked.business_id)
        .single(),
      input.supabase
        .from("sales_campaigns")
        .select(
          "id, business_id, target_country, target_location, target_industry, target_business_type, search_keywords, candidates_found, prospects_created",
        )
        .eq("id", locked.campaign_id)
        .eq("business_id", locked.business_id)
        .single(),
    ]);

    if (!business || !campaign) {
      const { data: failedJob } = await input.supabase
        .from("sales_discovery_jobs")
        .update({
          status: "failed",
          error_message: "Associated business or campaign no longer exists.",
          finished_at: new Date().toISOString(),
          step_lock_token: null,
          step_locked_until: null,
        })
        .eq("id", locked.id)
        .eq("business_id", locked.business_id)
        .select("*")
        .single();

      return {
        ok: true,
        job: toDiscoveryJobSummary(failedJob ?? locked),
        processedInStep: 0,
        skippedReason: null,
      };
    }

    // Stage 1: Execute provider search once with fallback across configured live search providers
    if (cursor.stage === "searching" && !cursor.searchExecuted) {
      const configuredProviders = listConfiguredSearchProviders(locked.provider);
      if (configuredProviders.length === 0) {
        const { data: failedSearchJob } = await input.supabase
          .from("sales_discovery_jobs")
          .update({
            status: "failed",
            error_message: `No live web search provider is configured (requested "${locked.provider}"). Add SALES_AGENT_TAVILY_API_KEY, SALES_AGENT_SERPER_API_KEY, or SALES_AGENT_BRAVE_API_KEY in Vercel Production and redeploy.`,
            finished_at: new Date().toISOString(),
            step_lock_token: null,
            step_locked_until: null,
          })
          .eq("id", locked.id)
          .eq("business_id", locked.business_id)
          .select("*")
          .single();

        return {
          ok: true,
          job: toDiscoveryJobSummary(failedSearchJob ?? locked),
          processedInStep: 0,
          skippedReason: null,
        };
      }

      const maxResults =
        typeof queryParams.maxResults === "number" ? queryParams.maxResults : 30;
      const customQuery =
        typeof queryParams.customQuery === "string" ? queryParams.customQuery : null;
      const searchQueries = Array.isArray(queryParams.searchQueries)
        ? queryParams.searchQueries.filter((q): q is string => typeof q === "string" && q.trim().length > 0)
        : undefined;
      const queryPlans = Array.isArray(queryParams.queryPlans)
        ? (queryParams.queryPlans as DiscoveryQueryPlan[]).filter(
            (p) => p && typeof p.query === "string" && typeof p.industry === "string",
          )
        : undefined;

      // Load existing domains across ALL campaigns of this business to prevent cross-campaign repeats!
      const { data: existingDomainsRows } = await input.supabase
        .from("sales_prospects")
        .select("normalized_domain")
        .eq("business_id", business.id)
        .not("normalized_domain", "is", null)
        .limit(500);
      const excludeDomains = Array.from(
        new Set(
          (existingDomainsRows ?? [])
            .map((r) => r.normalized_domain?.trim().toLowerCase())
            .filter((d): d is string => Boolean(d)),
        ),
      );

      const providerErrors: string[] = [];
      let searchResult: Awaited<ReturnType<typeof configuredProviders[number]["search"]>> | null = null;
      let providerUsed = locked.provider;

      for (const providerImpl of configuredProviders) {
        try {
          searchResult = await providerImpl.search({
            businessName: business.name,
            businessIndustry: business.industry,
            targetCountries: business.supported_countries ?? [],
            targetIndustries: business.target_industries ?? [],
            targetCountry: campaign.target_country,
            targetLocation: campaign.target_location,
            targetIndustry: campaign.target_industry,
            targetBusinessType: campaign.target_business_type,
            keywords: campaign.search_keywords ?? [],
            maxResults,
            customQuery,
            searchQueries,
            queryPlans,
            excludeDomains,
          });
          providerUsed = providerImpl.kind;
          if (searchResult.candidates.length > 0 || configuredProviders.length === 1) {
            break;
          }
          providerErrors.push(`${providerImpl.kind} returned 0 candidates`);
        } catch (err) {
          providerErrors.push(
            err instanceof Error ? err.message : `${providerImpl.kind} search failed.`,
          );
        }
      }

      if (!searchResult) {
        const message = providerErrors.join(" | ") || "Public search provider failed.";
        const { data: failedSearchJob } = await input.supabase
          .from("sales_discovery_jobs")
          .update({
            status: "failed",
            error_message: message.slice(0, 350),
            finished_at: new Date().toISOString(),
            step_lock_token: null,
            step_locked_until: null,
          })
          .eq("id", locked.id)
          .eq("business_id", locked.business_id)
          .select("*")
          .single();

        return {
          ok: true,
          job: toDiscoveryJobSummary(failedSearchJob ?? locked),
          processedInStep: 0,
          skippedReason: null,
        };
      }

      const fallbackWarnings =
        providerUsed !== locked.provider && providerErrors.length > 0
          ? [`Primary provider failed (${providerErrors[0]}); fell back to ${providerUsed}.`]
          : [];

      const nextStage =
        searchResult.candidates.length > 0 ? "processing" : "completed";
      const nextStatus: SalesDiscoveryJobStatus =
        searchResult.candidates.length > 0 ? "running" : "completed";

      const nextCursor: DiscoveryJobCursorState = {
        stage: nextStage,
        pendingItems: searchResult.candidates,
        processedKeys: [],
        batchSize: cursor.batchSize,
        searchQueries: searchResult.queriesExecuted,
        searchExecuted: true,
        warnings: [...cursor.warnings, ...fallbackWarnings, ...searchResult.warnings].slice(0, 20),
      };

      const { data: latestBeforeCommit } = await input.supabase
        .from("sales_discovery_jobs")
        .select("status")
        .eq("id", locked.id)
        .single();

      const preserveInterruptStatus =
        latestBeforeCommit?.status === "paused" ||
        latestBeforeCommit?.status === "cancelled"
          ? latestBeforeCommit.status
          : nextStatus;

      const { data: savedSearchJob } = await input.supabase
        .from("sales_discovery_jobs")
        .update({
          provider: providerUsed,
          status: preserveInterruptStatus,
          cursor_state: nextCursor as unknown as JsonValue,
          total_items: searchResult.candidates.length,
          candidates_found: searchResult.candidates.length,
          error_message: fallbackWarnings.length > 0 ? fallbackWarnings[0].slice(0, 300) : null,
          finished_at:
            preserveInterruptStatus === "completed" ? new Date().toISOString() : null,
          step_lock_token: null,
          step_locked_until: null,
        })
        .eq("id", locked.id)
        .eq("business_id", locked.business_id)
        .select("*")
        .single();

      await input.supabase
        .from("sales_campaigns")
        .update({
          candidates_found:
            (campaign.candidates_found ?? 0) + searchResult.candidates.length,
        })
        .eq("id", campaign.id)
        .eq("business_id", business.id);

      return {
        ok: true,
        job: toDiscoveryJobSummary(savedSearchJob ?? locked),
        processedInStep: 0,
        skippedReason: null,
      };
    }

    // Stage 2: Process next chunk of pending candidates
    const processedSet = new Set(cursor.processedKeys);
    const unAttemptedPending = cursor.pendingItems.filter(
      (item) => !processedSet.has(item.dedupeKey),
    );

    if (unAttemptedPending.length === 0) {
      const doneCursor: DiscoveryJobCursorState = {
        ...cursor,
        stage: "completed",
        pendingItems: [],
      };
      const { data: completedJob } = await input.supabase
        .from("sales_discovery_jobs")
        .update({
          status: "completed",
          cursor_state: doneCursor as unknown as JsonValue,
          finished_at: new Date().toISOString(),
          step_lock_token: null,
          step_locked_until: null,
        })
        .eq("id", locked.id)
        .eq("business_id", locked.business_id)
        .select("*")
        .single();

      return {
        ok: true,
        job: toDiscoveryJobSummary(completedJob ?? locked),
        processedInStep: 0,
        skippedReason: null,
      };
    }

    const batch = unAttemptedPending.slice(0, cursor.batchSize);
    const remainingPending = unAttemptedPending.slice(cursor.batchSize);

    let stepProcessed = 0;
    let stepCreated = 0;
    let stepDuplicates = 0;
    let stepFailed = 0;
    let stepCostUsd = 0;
    const stepFailures: DiscoveryFailureEntry[] = [];

    for (const candidate of batch) {
      stepProcessed++;
      processedSet.add(candidate.dedupeKey);

      try {
        let extractedWebsite: ExtractedWebsiteInfo | null = null;

        if (candidate.website) {
          extractedWebsite = await fetcher(candidate.website);
          if (extractedWebsite.fetchError) {
            const blockedForSecurity = isSecurityOrValidationBlock(
              extractedWebsite.fetchError,
            );
            const strictWebsiteRequired =
              candidate.sourceType === "url_batch" || !candidate.companyName;

            if (blockedForSecurity || strictWebsiteRequired) {
              stepFailed++;
              stepFailures.push({
                key: candidate.dedupeKey,
                target: candidate.website,
                stage: "fetch",
                message: extractedWebsite.fetchError,
                at: new Date().toISOString(),
              });
              continue;
            }
          }
        }

        const { prospect, aiCostUsd } = await normalizeProspectCandidate({
          candidate,
          extractedWebsite,
          campaignContext: {
            targetCountry: campaign.target_country,
            targetIndustry: campaign.target_industry,
            targetLocation: campaign.target_location,
            targetBusinessType: campaign.target_business_type,
          },
          enableAiEnrichment,
        });

        stepCostUsd += aiCostUsd;

        const duplicateCheck = await findDuplicateProspectForBusiness(
          input.supabase,
          business.id,
          {
            normalizedDomain: prospect.normalized_domain,
            normalizedName: prospect.normalized_name,
            country: prospect.country,
          },
        );

        // Live web search campaigns skip exact cross-campaign duplicates to keep prospects diverse & fresh.
        // Manual / CSV / URL batch imports still insert and flag duplicates for explicit human review.
        if (duplicateCheck.matchedProspectId && isLiveSearchProvider(candidate.sourceType)) {
          stepDuplicates++;
          continue;
        }

        const { data: insertedProspect, error: insertProspectError } =
          await input.supabase
            .from("sales_prospects")
            .insert({
              business_id: business.id,
              campaign_id: campaign.id,
              discovery_job_id: locked.id,
              business_name: prospect.business_name,
              normalized_name: prospect.normalized_name,
              website_url: prospect.website_url,
              normalized_domain: prospect.normalized_domain,
              industry: prospect.industry,
              business_type: prospect.business_type,
              country: prospect.country,
              location: prospect.location,
              company_size: prospect.company_size,
              description: prospect.description,
              products_services: prospect.products_services,
              public_email: prospect.public_email,
              public_phone: prospect.public_phone,
              social_profiles: prospect.social_profiles as unknown as JsonValue,
              channel_signals: prospect.channel_signals as unknown as JsonValue,
              pipeline_stage: "new",
              priority: "medium",
              review_status: "pending_review",
              source: prospect.source,
              source_url: prospect.source_url,
              discovered_at: prospect.discovered_at,
              discovery_metadata: prospect.discovery_metadata as unknown as JsonValue,
              possible_duplicate_of: duplicateCheck.matchedProspectId,
              duplicate_business_id: duplicateCheck.matchedProspectId
                ? business.id
                : null,
              duplicate_dismissed: false,
              created_by: input.adminUserId,
            })
            .select("id")
            .single();

        if (insertProspectError || !insertedProspect) {
          stepFailed++;
          stepFailures.push({
            key: candidate.dedupeKey,
            target: candidate.website ?? candidate.companyName ?? candidate.dedupeKey,
            stage: "persist",
            message: "Unable to save normalized prospect to database.",
            at: new Date().toISOString(),
          });
          continue;
        }

        stepCreated++;
        if (duplicateCheck.matchedProspectId) {
          stepDuplicates++;
        }

        await input.supabase.from("sales_activities").insert({
          business_id: business.id,
          campaign_id: campaign.id,
          prospect_id: insertedProspect.id,
          activity_type: "prospect_created",
          summary: duplicateCheck.matchedProspectId
            ? `Discovered via ${prospect.source} and queued for review (possible ${duplicateCheck.matchedReason} duplicate flagged).`
            : `Discovered via ${prospect.source} and queued for review.`,
          metadata: {
            discovery_job_id: locked.id,
            source_url: prospect.source_url,
            possible_duplicate_of: duplicateCheck.matchedProspectId,
          } as unknown as JsonValue,
          created_by: input.adminUserId,
        });
      } catch (err) {
        stepFailed++;
        stepFailures.push({
          key: candidate.dedupeKey,
          target: candidate.website ?? candidate.companyName ?? candidate.dedupeKey,
          stage: "normalize",
          message: err instanceof Error ? err.message.slice(0, 200) : "Unexpected processing failure.",
          at: new Date().toISOString(),
        });
      }
    }

    const updatedFailures = [...failures, ...stepFailures].slice(-MAX_FAILURE_LOG_ENTRIES);
    const isFinished = remainingPending.length === 0;
    const nextCursor: DiscoveryJobCursorState = {
      ...cursor,
      stage: isFinished ? "completed" : "processing",
      pendingItems: remainingPending,
      processedKeys: Array.from(processedSet),
    };

    const { data: latestBeforeCommit } = await input.supabase
      .from("sales_discovery_jobs")
      .select("status")
      .eq("id", locked.id)
      .single();

    const finalStatus: SalesDiscoveryJobStatus =
      latestBeforeCommit?.status === "paused" ||
      latestBeforeCommit?.status === "cancelled"
        ? latestBeforeCommit.status
        : isFinished
          ? "completed"
          : "running";

    const { data: updatedJob } = await input.supabase
      .from("sales_discovery_jobs")
      .update({
        status: finalStatus,
        cursor_state: nextCursor as unknown as JsonValue,
        processed_items: locked.processed_items + stepProcessed,
        prospects_created: locked.prospects_created + stepCreated,
        duplicates_flagged: locked.duplicates_flagged + stepDuplicates,
        failed_items: locked.failed_items + stepFailed,
        failure_details: updatedFailures as unknown as JsonValue,
        estimated_cost_usd: Number(
          (Number(locked.estimated_cost_usd ?? 0) + stepCostUsd).toFixed(6),
        ),
        finished_at: finalStatus === "completed" ? new Date().toISOString() : locked.finished_at,
        step_lock_token: null,
        step_locked_until: null,
      })
      .eq("id", locked.id)
      .eq("business_id", locked.business_id)
      .select("*")
      .single();

    if (stepCreated > 0) {
      await input.supabase
        .from("sales_campaigns")
        .update({
          prospects_created: (campaign.prospects_created ?? 0) + stepCreated,
        })
        .eq("id", campaign.id)
        .eq("business_id", business.id);
    }

    return {
      ok: true,
      job: toDiscoveryJobSummary(updatedJob ?? locked),
      processedInStep: stepProcessed,
      skippedReason: null,
    };
  } finally {
    // Ensure lock is released if an unexpected exception occurs before commit
    await input.supabase
      .from("sales_discovery_jobs")
      .update({
        step_lock_token: null,
        step_locked_until: null,
      })
      .eq("id", locked.id)
      .eq("business_id", locked.business_id)
      .eq("step_lock_token", lockToken);
  }
}
