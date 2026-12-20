import { Suspense } from "react";
import type { Metadata } from "next";
import { DiscoverClient } from "@/components/discover/DiscoverClient";
import { PageSkeleton } from "@/components/ui/Skeletons";
import { getSalesAgentRuntimeSummary } from "@/lib/config/env";
import { getAppContext } from "@/lib/data/context";
import { listDiscoveryJobs } from "@/lib/discovery/jobs";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Discover Prospects",
};

async function DiscoverContent() {
  const context = await getAppContext();
  if (!context.access.ok || context.schemaError) {
    return null;
  }

  const runtime = getSalesAgentRuntimeSummary();
  const activeBusiness = context.activeBusiness;
  const activeCampaign = context.activeCampaign;

  let initialJobs: Awaited<ReturnType<typeof listDiscoveryJobs>> = [];
  if (activeBusiness) {
    const supabase = await createServerSupabaseClient();
    initialJobs = await listDiscoveryJobs(
      supabase,
      activeBusiness.id,
      activeCampaign?.id ?? null,
      15,
    );
  }

  return (
    <DiscoverClient
      key={`${activeBusiness?.id ?? "none"}-${activeCampaign?.id ?? "none"}`}
      activeBusiness={activeBusiness}
      activeCampaign={activeCampaign}
      initialJobs={initialJobs}
      tavilyConfigured={runtime.externalSearchConfigured}
      configuredSearchProviders={runtime.configuredSearchProviders}
      aiConfigured={runtime.aiConfigured}
    />
  );
}

export default function DiscoverPage() {
  return (
    <Suspense fallback={<PageSkeleton cards={1} rows={5} />}>
      <DiscoverContent />
    </Suspense>
  );
}
