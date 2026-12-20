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

export const LIVE_SEARCH_PROVIDERS: readonly SalesDiscoveryProviderKind[] = Object.freeze([
  "tavily",
  "serper",
  "brave",
]);

export function isLiveSearchProvider(
  kind: SalesDiscoveryProviderKind,
): kind is "tavily" | "serper" | "brave" {
  return kind === "tavily" || kind === "serper" || kind === "brave";
}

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

export function listConfiguredSearchProviders(
  preferred?: SalesDiscoveryProviderKind,
): DiscoveryProvider[] {
  const ordered: DiscoveryProvider[] = [];
  if (preferred) {
    const first = searchProviders.get(preferred);
    if (first && first.isConfigured()) ordered.push(first);
  }
  for (const provider of searchProviders.values()) {
    if (provider.isConfigured() && !ordered.includes(provider)) {
      ordered.push(provider);
    }
  }
  return ordered;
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
