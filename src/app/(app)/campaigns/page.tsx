import { Suspense } from "react";
import type { Metadata } from "next";
import { CampaignsClient } from "@/components/campaigns/CampaignsClient";
import { PageSkeleton } from "@/components/ui/Skeletons";
import { getAppContext } from "@/lib/data/context";

export const metadata: Metadata = {
  title: "Campaigns",
};

async function CampaignsContent({
  searchParams,
}: {
  searchParams: Promise<{ businessId?: string }>;
}) {
  const context = await getAppContext();
  if (!context.access.ok || context.schemaError) {
    return null;
  }

  const params = await searchParams;

  return (
    <CampaignsClient
      businesses={context.businesses}
      campaigns={context.allCampaigns}
      activeBusinessId={context.activeBusiness?.id ?? null}
      activeCampaignId={context.activeCampaign?.id ?? null}
      initialBusinessFilterId={params.businessId?.trim() || null}
    />
  );
}

export default function CampaignsPage({
  searchParams,
}: {
  searchParams: Promise<{ businessId?: string }>;
}) {
  return (
    <Suspense fallback={<PageSkeleton cards={0} rows={5} />}>
      <CampaignsContent searchParams={searchParams} />
    </Suspense>
  );
}
