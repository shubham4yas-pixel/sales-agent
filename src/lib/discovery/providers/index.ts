import type { SalesDiscoveryProviderKind } from "@/types/database";
import type { DiscoveryProvider } from "../types";
import { TavilyDiscoveryProvider } from "./tavily";

const searchProviders = new Map<SalesDiscoveryProviderKind, DiscoveryProvider>([
  ["tavily", new TavilyDiscoveryProvider()],
]);

export function getSearchDiscoveryProvider(
  kind: SalesDiscoveryProviderKind,
): DiscoveryProvider | null {
  return searchProviders.get(kind) ?? null;
}

export function listSearchProviderStatuses(): Array<{
  kind: SalesDiscoveryProviderKind;
  configured: boolean;
}> {
  return Array.from(searchProviders.entries()).map(([kind, provider]) => ({
    kind,
    configured: provider.isConfigured(),
  }));
}
