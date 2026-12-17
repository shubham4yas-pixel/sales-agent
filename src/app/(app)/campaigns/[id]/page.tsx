import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CampaignDetailClient } from "@/components/campaigns/CampaignDetailClient";
import { PageSkeleton } from "@/components/ui/Skeletons";
import { getCampaignDetail } from "@/lib/data/campaigns";
import { getAppContext } from "@/lib/data/context";

export const metadata: Metadata = {
  title: "Campaign Details",
};

async function CampaignDetailContent({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const context = await getAppContext();
  if (!context.access.ok || context.schemaError) {
    return null;
  }

  const { id } = await params;
  const detail = await getCampaignDetail(id);

  if (!detail.campaign) {
    notFound();
  }

  return (
    <CampaignDetailClient
      campaign={detail.campaign}
      business={detail.business}
      isActiveCampaign={context.activeCampaign?.id === detail.campaign.id}
    />
  );
}

export default function CampaignDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<PageSkeleton cards={0} rows={6} />}>
      <CampaignDetailContent params={params} />
    </Suspense>
  );
}
