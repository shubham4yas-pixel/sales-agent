import { NextRequest, NextResponse } from "next/server";
import { verifySalesAgentAdminAccess } from "@/lib/auth/admin";
import { createDiscoveryJob, listDiscoveryJobs } from "@/lib/discovery/jobs";
import { parseProspectCsv } from "@/lib/discovery/providers/csv";
import { buildManualCandidate, parseUrlBatchInput } from "@/lib/discovery/providers/url-batch";
import { UUID_REGEX } from "@/lib/discovery/types";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

export async function GET(request: NextRequest) {
  const access = await verifySalesAgentAdminAccess();
  if (!access.ok) {
    return NextResponse.json(
      { ok: false, error: access.message },
      { status: access.status, headers: NO_STORE_HEADERS },
    );
  }

  const businessId = request.nextUrl.searchParams.get("businessId")?.trim() ?? "";
  const campaignId = request.nextUrl.searchParams.get("campaignId")?.trim() ?? null;

  if (!UUID_REGEX.test(businessId)) {
    return NextResponse.json(
      { ok: false, error: "Valid businessId query parameter is required." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const supabase = await createServerSupabaseClient();
  const jobs = await listDiscoveryJobs(supabase, businessId, campaignId);

  return NextResponse.json(
    { ok: true, jobs },
    { status: 200, headers: NO_STORE_HEADERS },
  );
}

export async function POST(request: NextRequest) {
  const access = await verifySalesAgentAdminAccess();
  if (!access.ok) {
    return NextResponse.json(
      { ok: false, error: access.message },
      { status: access.status, headers: NO_STORE_HEADERS },
    );
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json(
        { ok: false, error: "Request body must be a JSON object." },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Malformed JSON request body." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const businessId = typeof body.businessId === "string" ? body.businessId.trim() : "";
  const campaignId = typeof body.campaignId === "string" ? body.campaignId.trim() : "";
  const mode = typeof body.mode === "string" ? body.mode.trim() : "";
  const enableAiEnrichment = body.enableAiEnrichment !== false;

  if (!UUID_REGEX.test(businessId) || !UUID_REGEX.test(campaignId)) {
    return NextResponse.json(
      { ok: false, error: "Select an active business and campaign before launching discovery." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const supabase = await createServerSupabaseClient();

  try {
    if (mode === "tavily" || mode === "serper" || mode === "brave") {
      const customQuery = typeof body.customQuery === "string" ? body.customQuery : null;
      const maxResults =
        typeof body.maxResults === "number" && Number.isFinite(body.maxResults)
          ? Math.round(body.maxResults)
          : 30;

      const created = await createDiscoveryJob({
        supabase,
        adminUserId: access.user.id,
        businessId,
        campaignId,
        provider: mode,
        customQuery,
        maxResults,
        enableAiEnrichment,
      });

      if (!created.ok) {
        return NextResponse.json(
          { ok: false, error: created.message },
          { status: created.status, headers: NO_STORE_HEADERS },
        );
      }

      return NextResponse.json(
        { ok: true, job: created.job, parseWarnings: [] },
        { status: 201, headers: NO_STORE_HEADERS },
      );
    }

    if (mode === "csv") {
      const csvText = typeof body.csvText === "string" ? body.csvText : "";
      const parsed = parseProspectCsv(csvText, {
        country: typeof body.defaultCountry === "string" ? body.defaultCountry : null,
        industry: typeof body.defaultIndustry === "string" ? body.defaultIndustry : null,
        location: typeof body.defaultLocation === "string" ? body.defaultLocation : null,
      });

      if (parsed.candidates.length === 0) {
        return NextResponse.json(
          {
            ok: false,
            error: "No valid prospect rows were found in the CSV.",
            parseWarnings: parsed.warnings,
          },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }

      const created = await createDiscoveryJob({
        supabase,
        adminUserId: access.user.id,
        businessId,
        campaignId,
        provider: "csv",
        candidates: parsed.candidates,
        enableAiEnrichment,
      });

      if (!created.ok) {
        return NextResponse.json(
          { ok: false, error: created.message },
          { status: created.status, headers: NO_STORE_HEADERS },
        );
      }

      return NextResponse.json(
        { ok: true, job: created.job, parseWarnings: parsed.warnings },
        { status: 201, headers: NO_STORE_HEADERS },
      );
    }

    if (mode === "url_batch") {
      const rawUrls = typeof body.rawUrls === "string" ? body.rawUrls : "";
      const parsed = parseUrlBatchInput(rawUrls, {
        country: typeof body.defaultCountry === "string" ? body.defaultCountry : null,
        industry: typeof body.defaultIndustry === "string" ? body.defaultIndustry : null,
        location: typeof body.defaultLocation === "string" ? body.defaultLocation : null,
      });

      const created = await createDiscoveryJob({
        supabase,
        adminUserId: access.user.id,
        businessId,
        campaignId,
        provider: "url_batch",
        candidates: parsed.candidates,
        enableAiEnrichment,
      });

      if (!created.ok) {
        return NextResponse.json(
          { ok: false, error: created.message },
          { status: created.status, headers: NO_STORE_HEADERS },
        );
      }

      return NextResponse.json(
        { ok: true, job: created.job, parseWarnings: parsed.warnings },
        { status: 201, headers: NO_STORE_HEADERS },
      );
    }

    if (mode === "manual") {
      const prospectObj =
        body.prospect && typeof body.prospect === "object" && !Array.isArray(body.prospect)
          ? (body.prospect as Record<string, unknown>)
          : {};

      const candidate = buildManualCandidate({
        businessName:
          typeof prospectObj.businessName === "string" ? prospectObj.businessName : "",
        websiteUrl:
          typeof prospectObj.websiteUrl === "string" ? prospectObj.websiteUrl : null,
        industry:
          typeof prospectObj.industry === "string" ? prospectObj.industry : null,
        country: typeof prospectObj.country === "string" ? prospectObj.country : null,
        location:
          typeof prospectObj.location === "string" ? prospectObj.location : null,
        description:
          typeof prospectObj.description === "string" ? prospectObj.description : null,
        publicEmail:
          typeof prospectObj.publicEmail === "string" ? prospectObj.publicEmail : null,
        publicPhone:
          typeof prospectObj.publicPhone === "string" ? prospectObj.publicPhone : null,
        sourceUrl:
          typeof prospectObj.sourceUrl === "string" ? prospectObj.sourceUrl : null,
      });

      const created = await createDiscoveryJob({
        supabase,
        adminUserId: access.user.id,
        businessId,
        campaignId,
        provider: "manual",
        candidates: [candidate],
        enableAiEnrichment,
      });

      if (!created.ok) {
        return NextResponse.json(
          { ok: false, error: created.message },
          { status: created.status, headers: NO_STORE_HEADERS },
        );
      }

      return NextResponse.json(
        { ok: true, job: created.job, parseWarnings: [] },
        { status: 201, headers: NO_STORE_HEADERS },
      );
    }

    return NextResponse.json(
      { ok: false, error: "Unsupported discovery mode requested." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Unable to start discovery job.";
    return NextResponse.json(
      { ok: false, error: message },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }
}
