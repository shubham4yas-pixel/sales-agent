"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Building2, ChevronDown, Target } from "lucide-react";
import {
  switchActiveBusinessAction,
  switchActiveCampaignAction,
} from "@/app/actions/context";
import type { SalesBusinessRecord, SalesCampaignRecord } from "@/types/database";

interface ContextSelectorsProps {
  businesses: SalesBusinessRecord[];
  activeBusiness: SalesBusinessRecord | null;
  businessCampaigns: SalesCampaignRecord[];
  activeCampaign: SalesCampaignRecord | null;
}

export function ContextSelectors({
  businesses,
  activeBusiness,
  businessCampaigns,
  activeCampaign,
}: ContextSelectorsProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<string | null>(null);

  function handleBusinessChange(businessId: string) {
    setFeedback(null);
    startTransition(async () => {
      const res = await switchActiveBusinessAction(businessId);
      if (!res.ok) {
        setFeedback(res.message);
        return;
      }
      router.refresh();
    });
  }

  function handleCampaignChange(campaignId: string) {
    setFeedback(null);
    startTransition(async () => {
      const res = await switchActiveCampaignAction(campaignId);
      if (!res.ok) {
        setFeedback(res.message);
        return;
      }
      router.refresh();
    });
  }

  const nonArchivedBusinesses = businesses.filter(
    (b) => b.status !== "archived",
  );
  const businessList =
    nonArchivedBusinesses.length > 0 ? nonArchivedBusinesses : businesses;

  return (
    <div className="border-b border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/75 px-4 py-2.5 sm:px-6 lg:px-8">
      <div className="mx-auto flex max-w-7xl flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          {/* Active Business Selector */}
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--sa-muted)]">
              <Building2 className="h-3.5 w-3.5 text-indigo-500" aria-hidden="true" />
              Business
            </span>
            {businessList.length > 0 ? (
              <div className="relative">
                <select
                  aria-label="Active business profile"
                  value={activeBusiness?.id ?? ""}
                  disabled={isPending}
                  onChange={(e) => handleBusinessChange(e.target.value)}
                  className="h-8 appearance-none rounded-lg border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] pr-8 pl-2.5 text-xs font-semibold text-[var(--sa-ink)] transition-colors hover:border-indigo-400 disabled:opacity-60"
                >
                  {businessList.map((business) => (
                    <option key={business.id} value={business.id}>
                      {business.name} ({business.status})
                    </option>
                  ))}
                </select>
                <ChevronDown
                  className="pointer-events-none absolute top-2 right-2 h-4 w-4 text-[var(--sa-muted)]"
                  aria-hidden="true"
                />
              </div>
            ) : (
              <Link
                href="/businesses"
                className="rounded-lg border border-dashed border-indigo-400/60 bg-indigo-50/70 px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100/80 dark:bg-indigo-500/10 dark:text-indigo-300"
              >
                + Create first business profile
              </Link>
            )}
          </div>

          <span className="hidden text-[var(--sa-border-strong)] sm:inline">/</span>

          {/* Active Campaign Selector (strictly filtered to activeBusiness) */}
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--sa-muted)]">
              <Target className="h-3.5 w-3.5 text-sky-500" aria-hidden="true" />
              Campaign
            </span>
            {activeBusiness ? (
              businessCampaigns.length > 0 ? (
                <div className="relative">
                  <select
                    aria-label="Active campaign"
                    value={activeCampaign?.id ?? ""}
                    disabled={isPending}
                    onChange={(e) => handleCampaignChange(e.target.value)}
                    className="h-8 appearance-none rounded-lg border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] pr-8 pl-2.5 text-xs font-semibold text-[var(--sa-ink)] transition-colors hover:border-sky-400 disabled:opacity-60"
                  >
                    {businessCampaigns.map((campaign) => (
                      <option key={campaign.id} value={campaign.id}>
                        {campaign.name} ({campaign.status})
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute top-2 right-2 h-4 w-4 text-[var(--sa-muted)]"
                    aria-hidden="true"
                  />
                </div>
              ) : (
                <Link
                  href={`/campaigns?businessId=${encodeURIComponent(activeBusiness.id)}`}
                  className="rounded-lg border border-dashed border-sky-400/60 bg-sky-50/70 px-2.5 py-1 text-xs font-medium text-sky-800 hover:bg-sky-100/80 dark:bg-sky-500/10 dark:text-sky-300"
                >
                  + Create campaign for {activeBusiness.name}
                </Link>
              )
            ) : (
              <span className="text-xs text-[var(--sa-muted)]">
                Select a business first
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3">
          {feedback ? (
            <span className="text-xs font-medium text-rose-600 dark:text-rose-400">
              {feedback}
            </span>
          ) : activeBusiness ? (
            <div className="flex items-center gap-2 text-[11px] text-[var(--sa-muted)]">
              <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
              <span>
                Context locked to{" "}
                <strong className="font-medium text-[var(--sa-ink)]">
                  {activeBusiness.name}
                </strong>
                {activeCampaign ? (
                  <>
                    {" · "}
                    <strong className="font-medium text-[var(--sa-ink)]">
                      {activeCampaign.name}
                    </strong>
                  </>
                ) : null}
              </span>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
