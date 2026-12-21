import { Suspense } from "react";
import type { Metadata } from "next";
import { ProspectsReviewClient } from "@/components/prospects/ProspectsReviewClient";
import { PageSkeleton } from "@/components/ui/Skeletons";
import { getAppContext } from "@/lib/data/context";
import { listProspectsForReview } from "@/lib/data/prospects";
import type { ProspectQueueFilter } from "@/lib/discovery/types";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Prospect Review",
};
export const maxDuration = 60;

const VALID_FILTERS = new Set<ProspectQueueFilter>([
  "pending_review",
  "approved",
  "rejected",
  "duplicates",
  "all",
]);

async function ProspectsContent({
  searchParams,
}: {
  searchParams: Promise<{
    filter?: string;
    q?: string;
    scope?: string;
    industry?: string;
  }>;
}) {
  const context = await getAppContext();
  if (!context.access.ok || context.schemaError) {
    return null;
  }

  const params = await searchParams;
  const rawFilter = params.filter?.trim() ?? "pending_review";
  const activeFilter: ProspectQueueFilter = VALID_FILTERS.has(
    rawFilter as ProspectQueueFilter,
  )
    ? (rawFilter as ProspectQueueFilter)
    : "pending_review";

  const scopeAllCampaigns = params.scope === "business";
  const activeBusiness = context.activeBusiness;
  const activeCampaign = context.activeCampaign;
  const searchQuery = params.q?.trim() ?? "";
  const industryFilter = params.industry?.trim() ?? "";

  let initialData: Awaited<ReturnType<typeof listProspectsForReview>> = {
    items: [],
    counts: {
      all: 0,
      pending_review: 0,
      approved: 0,
      rejected: 0,
      duplicates: 0,
    },
    industries: [],
  };

  if (activeBusiness) {
    const supabase = await createServerSupabaseClient();
    initialData = await listProspectsForReview(supabase, {
      businessId: activeBusiness.id,
      campaignId: scopeAllCampaigns ? null : (activeCampaign?.id ?? null),
      filter: activeFilter,
      search: searchQuery,
      industry: industryFilter,
    });
  }

  return (
    <ProspectsReviewClient
      activeBusiness={activeBusiness}
      activeCampaign={activeCampaign}
      scopeAllCampaigns={scopeAllCampaigns}
      initialFilter={activeFilter}
      initialSearch={searchQuery}
      initialIndustry={industryFilter}
      availableIndustries={initialData.industries}
      initialItems={initialData.items}
      initialCounts={initialData.counts}
    />
  );
}

export default function ProspectsPage({
  searchParams,
}: {
  searchParams: Promise<{
    filter?: string;
    q?: string;
    scope?: string;
    industry?: string;
  }>;
}) {
  return (
    <Suspense fallback={<PageSkeleton cards={1} rows={6} />}>
      <ProspectsContent searchParams={searchParams} />
    </Suspense>
  );
}
