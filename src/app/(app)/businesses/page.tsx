import { Suspense } from "react";
import type { Metadata } from "next";
import { BusinessesClient } from "@/components/businesses/BusinessesClient";
import { PageSkeleton } from "@/components/ui/Skeletons";
import { getAppContext } from "@/lib/data/context";

export const metadata: Metadata = {
  title: "Business Profiles",
};

async function BusinessesContent() {
  const context = await getAppContext();
  if (!context.access.ok || context.schemaError) {
    return null;
  }

  return (
    <BusinessesClient
      businesses={context.businesses}
      campaigns={context.allCampaigns}
      activeBusinessId={context.activeBusiness?.id ?? null}
    />
  );
}

export default function BusinessesPage() {
  return (
    <Suspense fallback={<PageSkeleton cards={0} rows={5} />}>
      <BusinessesContent />
    </Suspense>
  );
}
