import { Suspense } from "react";
import type { Metadata } from "next";
import { CommandCentreClient } from "@/components/command/CommandCentreClient";
import { PageSkeleton } from "@/components/ui/Skeletons";
import { getSalesAgentRuntimeSummary } from "@/lib/config/env";
import { getAppContext } from "@/lib/data/context";
import { getCampaignExecutionSnapshot } from "@/lib/data/execution";
import { detectExecutionSchemaCapabilities } from "@/lib/db/schema-capabilities";
import { getSafeGmailConnectionStatus } from "@/lib/outreach/gmail/store";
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
  const [caps, gmailStatus] = await Promise.all([
    detectExecutionSchemaCapabilities(supabase),
    context.activeBusiness
      ? getSafeGmailConnectionStatus(context.activeBusiness.id)
      : Promise.resolve(null),
  ]);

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
        configuredSearchProviders: runtime.configuredSearchProviders,
        emailProviderConfigured: runtime.resendConfigured,
        gmailConnected: Boolean(gmailStatus?.connected),
        gmailAddress: gmailStatus?.gmailAddress ?? null,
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
