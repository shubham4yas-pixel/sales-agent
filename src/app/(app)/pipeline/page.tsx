import { Suspense } from "react";
import type { Metadata } from "next";
import { PipelineWorkspaceClient } from "@/components/pipeline/PipelineWorkspaceClient";
import { Card } from "@/components/ui/Card";
import { PageSkeleton } from "@/components/ui/Skeletons";
import { getAppContext } from "@/lib/data/context";
import { getCampaignPipelineWorkspace } from "@/lib/data/pipeline";
import { UUID_REGEX } from "@/lib/discovery/types";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Sales Pipeline",
};

async function PipelineContent({
  searchParams,
}: {
  searchParams: Promise<{ campaign?: string }>;
}) {
  const context = await getAppContext();
  if (!context.access.ok || context.schemaError) {
    return null;
  }

  if (!context.activeBusiness) {
    return (
      <Card className="p-6 text-sm text-[var(--sa-muted)]">
        Select a business profile to view its campaigns and sales pipeline.
      </Card>
    );
  }

  const params = await searchParams;
  const requestedCampaignId = params.campaign?.trim() ?? "";
  const matchedRequested = UUID_REGEX.test(requestedCampaignId)
    ? context.businessCampaigns.find((c) => c.id === requestedCampaignId)
    : undefined;

  const targetCampaign = matchedRequested ?? context.activeCampaign ?? context.businessCampaigns[0] ?? null;
  if (!targetCampaign) {
    return (
      <Card className="p-6 text-sm text-[var(--sa-muted)]">
        No campaigns found in this business profile yet. Create one in Command Centre or Campaigns.
      </Card>
    );
  }

  const supabase = await createServerSupabaseClient();
  const workspace = await getCampaignPipelineWorkspace(
    supabase,
    context.activeBusiness.id,
    targetCampaign.id,
  );

  if (!workspace) {
    return (
      <Card className="p-6 text-sm text-[var(--sa-muted)]">
        Selected campaign could not be loaded inside this business profile.
      </Card>
    );
  }

  return (
    <PipelineWorkspaceClient
      businessId={context.activeBusiness.id}
      availableCampaigns={context.businessCampaigns.map((c) => ({
        id: c.id,
        name: c.name,
        prospects_created: c.prospects_created,
        status: c.status,
      }))}
      data={workspace}
    />
  );
}

export default function PipelinePage({
  searchParams,
}: {
  searchParams: Promise<{ campaign?: string }>;
}) {
  return (
    <Suspense fallback={<PageSkeleton cards={4} rows={8} />}>
      <PipelineContent searchParams={searchParams} />
    </Suspense>
  );
}
