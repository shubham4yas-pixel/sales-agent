import { Suspense } from "react";
import type { Metadata } from "next";
import { CommandCentreClient } from "@/components/command/CommandCentreClient";
import { PageSkeleton } from "@/components/ui/Skeletons";
import { getSalesAgentRuntimeSummary } from "@/lib/config/env";
import { getAppContext } from "@/lib/data/context";
import { getCampaignExecutionSnapshot } from "@/lib/data/execution";
import { detectExecutionSchemaCapabilities } from "@/lib/db/schema-capabilities";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Command Centre",
};

async function DashboardContent() {
  const context = await getAppContext();
  if (!context.access.ok || context.schemaError) {
    return null;
  }

  const runtime = getSalesAgentRuntimeSummary();
  const supabase = await createServerSupabaseClient();
  const caps = await detectExecutionSchemaCapabilities(supabase);

  const snapshot =
    context.activeBusiness && context.activeCampaign
      ? await getCampaignExecutionSnapshot(
          supabase,
          context.activeBusiness.id,
          context.activeCampaign.id,
        )
      : null;

  return (
    <CommandCentreClient
      businessId={context.activeBusiness?.id ?? null}
      businessName={context.activeBusiness?.name ?? null}
      initialSnapshot={snapshot}
      runtime={{
        aiConfigured: runtime.aiConfigured,
        externalSearchConfigured: runtime.externalSearchConfigured,
        emailProviderConfigured: runtime.emailProviderConfigured,
        browserProviderConfigured: runtime.browserProviderConfigured,
        migration003Applied: caps.migration003Applied,
      }}
    />
  );
}

export default function DashboardPage() {
  return (
    <Suspense fallback={<PageSkeleton cards={4} rows={5} />}>
      <DashboardContent />
    </Suspense>
  );
}
