import type { SalesDiscoveryProviderKind } from "@/types/database";
import type { DiscoveryProvider } from "../types";
import { BraveDiscoveryProvider } from "./brave";
import { SerperDiscoveryProvider } from "./serper";
import { TavilyDiscoveryProvider } from "./tavily";

const searchProviders = new Map<SalesDiscoveryProviderKind, DiscoveryProvider>([
  ["tavily", new TavilyDiscoveryProvider()],
  ["serper", new SerperDiscoveryProvider()],
  ["brave", new BraveDiscoveryProvider()],
]);

export function getSearchDiscoveryProvider(
  kind: SalesDiscoveryProviderKind,
): DiscoveryProvider | null {
  return searchProviders.get(kind) ?? null;
}

export function getFirstConfiguredSearchProvider(): DiscoveryProvider | null {
  for (const provider of searchProviders.values()) {
    if (provider.isConfigured()) return provider;
  }
  return null;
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
