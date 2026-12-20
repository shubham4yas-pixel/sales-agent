"use client";

import { useState, useTransition } from "react";
import { Activity, CheckCircle2, Loader2, ShieldAlert, XCircle } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { LiveReadinessReport, ProviderCheckState } from "@/lib/server/readiness";

function stateTone(status: ProviderCheckState): "success" | "warning" | "danger" | "info" | "neutral" {
  if (status === "ok") return "success";
  if (status === "warning" || status === "rate_limited" || status === "not_connected") return "warning";
  if (status === "invalid_key" || status === "quota_exceeded" || status === "model_missing" || status === "missing_key" || status === "error") {
    return "danger";
  }
  return "neutral";
}

function stateLabel(status: ProviderCheckState): string {
  switch (status) {
    case "ok":
      return "Live OK";
    case "missing_key":
      return "Missing Env";
    case "invalid_key":
      return "Invalid Key";
    case "rate_limited":
      return "Rate Limited";
    case "quota_exceeded":
      return "Quota Limit";
    case "model_missing":
      return "Model Missing";
    case "not_connected":
      return "Not Connected";
    case "warning":
      return "Partial";
    case "error":
      return "Error";
    case "skipped":
      return "Optional";
  }
}

export function ProviderReadinessPanel({ businessId }: { businessId: string | null }) {
  const [report, setReport] = useState<LiveReadinessReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function runCheck(checkSearchApis: boolean) {
    setError(null);
    startTransition(async () => {
      try {
        const res = await fetch("/api/integrations/readiness", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ businessId, checkSearchApis }),
        });
        const json = (await res.json()) as {
          ok: boolean;
          report?: LiveReadinessReport;
          error?: string;
        };
        if (!res.ok || !json.ok || !json.report) {
          setError(json.error ?? "Unable to run live provider readiness check.");
          return;
        }
        setReport(json.report);
      } catch {
        setError("Network error while testing live provider APIs.");
      }
    });
  }

  return (
    <Card className="p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)] text-indigo-600 dark:text-indigo-400">
            <Activity className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-base font-semibold text-[var(--sa-ink)]">
              Live Provider Connectivity Check
            </h2>
            <p className="mt-0.5 text-xs text-[var(--sa-muted)]">
              Tests real API availability (Groq models, Tavily/Serper/Brave search, Gmail profile &amp; signature, Supabase migrations) instead of only checking if env variables exist. Never sends email or reveals secrets.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isPending}
            onClick={() => runCheck(true)}
            className="sa-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-50"
          >
            {isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Activity className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>Run Full Live Check</span>
          </button>
          <button
            type="button"
            disabled={isPending}
            onClick={() => runCheck(false)}
            className="rounded-xl border border-[var(--sa-border-strong)] px-3 py-2 text-xs font-medium text-[var(--sa-ink-secondary)] hover:bg-[var(--sa-surface-subtle)] disabled:opacity-50"
          >
            Check Without Search Credit
          </button>
        </div>
      </div>

      {error ? (
        <p role="alert" className="mt-4 flex items-center gap-2 rounded-xl border border-rose-500/25 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
          <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : null}

      {report ? (
        <div className="mt-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/60 px-3.5 py-2.5 text-xs">
            <div className="flex items-center gap-2">
              {report.overallStatus === "ready" ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
              ) : report.overallStatus === "blocked" ? (
                <XCircle className="h-4 w-4 text-rose-600" aria-hidden="true" />
              ) : (
                <ShieldAlert className="h-4 w-4 text-amber-600" aria-hidden="true" />
              )}
              <span className="font-semibold text-[var(--sa-ink)]">
                Overall Status: {report.overallStatus.toUpperCase()}
              </span>
            </div>
            <span className="font-mono text-[11px] text-[var(--sa-muted)]">
              Checked {new Date(report.checkedAt).toLocaleTimeString()}
            </span>
          </div>

          <div className="space-y-2">
            {report.checks.map((c) => (
              <div
                key={c.id}
                className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-[var(--sa-border)] px-3.5 py-2.5 text-xs"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[var(--sa-ink)]">{c.label}</span>
                    {c.latencyMs !== null ? (
                      <span className="font-mono text-[10px] text-[var(--sa-muted)]">{c.latencyMs}ms</span>
                    ) : null}
                  </div>
                  <p className="text-[11px] text-[var(--sa-ink-secondary)]">{c.detail}</p>
                  <p className="font-mono text-[10px] text-[var(--sa-muted)]">
                    Vars: {c.envVars.join(", ")}
                  </p>
                </div>
                <StatusBadge label={stateLabel(c.status)} tone={stateTone(c.status)} />
              </div>
            ))}
          </div>

          {report.envHints.length > 0 ? (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-800 dark:text-amber-200">
              <p className="font-semibold">Actionable Hints</p>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[11px]">
                {report.envHints.map((hint, idx) => (
                  <li key={idx}>{hint}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}
