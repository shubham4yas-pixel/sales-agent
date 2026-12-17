import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BusinessDetailClient } from "@/components/businesses/BusinessDetailClient";
import { PageSkeleton } from "@/components/ui/Skeletons";
import { getBusinessDetail } from "@/lib/data/businesses";
import { getAppContext } from "@/lib/data/context";

export const metadata: Metadata = {
  title: "Business Profile",
};

async function BusinessDetailContent({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const context = await getAppContext();
  if (!context.access.ok || context.schemaError) {
    return null;
  }

  const { id } = await params;
  const detail = await getBusinessDetail(id);

  if (!detail.business) {
    notFound();
  }

  return (
    <BusinessDetailClient
      business={detail.business}
      campaigns={detail.campaigns}
      isActiveBusiness={context.activeBusiness?.id === detail.business.id}
    />
  );
}

export default function BusinessDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<PageSkeleton cards={0} rows={6} />}>
      <BusinessDetailContent params={params} />
    </Suspense>
  );
}
