"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  ExternalLink,
  Send,
  ShieldAlert,
  Sparkles,
  UserCheck,
} from "lucide-react";
import { markProspectContactedAction } from "@/app/actions/outreach";
import {
  prepareDraftsAction,
  researchProspectAction,
} from "@/app/actions/research";
import { EmailComposer } from "@/components/outreach/EmailComposer";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { EmailTrackingSummary, ProspectEmailTrackingRollup } from "@/lib/outreach/tracking-summary";
import type {
  JsonValue,
  SalesActivityRecord,
  SalesDecisionMakerRecord,
  SalesFollowupRecord,
  SalesOutreachDraftRecord,
  SalesProspectRecord,
  SalesResearchRecord,
  SalesScoreRecord,
} from "@/types/database";

type Scope = { businessId: string; campaignId: string; prospectId: string };

function asRecord(value: JsonValue | undefined): Record<string, JsonValue | undefined> {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function asStrings(value: JsonValue | undefined): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

export interface DraftComposerMeta {
  originalSubject: string | null;
  originalBody: string | null;
  originalBodyHtml: string | null;
  bodyHtml: string | null;
  recipientOverride: string | null;
  cc: string[];
  bcc: string[];
}

export function ProspectResearchClient({
  scope,
  prospect,
  research,
  score,
  decisionMakers,
  drafts,
  activities,
  followups,
  trackingByDraft,
  trackingRollup,
  draftMetaById,
  senderBusinessName = "ClientWeb",
  emailProviderConfigured,
  gmailConnected,
  gmailAddress,
  defaultEmailProvider,
}: {
  scope: Scope;
  prospect: SalesProspectRecord;
  research: SalesResearchRecord | null;
  score: SalesScoreRecord | null;
  decisionMakers: SalesDecisionMakerRecord[];
  drafts: SalesOutreachDraftRecord[];
  activities: SalesActivityRecord[];
  followups: SalesFollowupRecord[];
  trackingByDraft?: Record<string, EmailTrackingSummary>;
  trackingRollup?: ProspectEmailTrackingRollup;
  draftMetaById?: Record<string, DraftComposerMeta>;
  senderBusinessName?: string;
  emailProviderConfigured: boolean;
  gmailConnected: boolean;
  gmailAddress: string | null;
  defaultEmailProvider: "gmail" | "resend";
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState("");
  const [rewriteNote, setRewriteNote] = useState("");

  const snapshot = asRecord(score?.weights_snapshot);
  const components = asRecord(snapshot.components);
  const reasons = asRecord(snapshot.reasons);
  const weights = asRecord(snapshot.weights);
  const meta = asRecord(research?.raw_sources_metadata);
  const facts = Array.isArray(research?.verified_facts) ? research.verified_facts.map(asRecord) : [];
  const primaryContact = decisionMakers.find((d) => d.is_primary) ?? decisionMakers[0] ?? null;
  const primaryEmail = primaryContact?.public_business_email ?? prospect.public_email ?? null;
  const suppressed = Boolean(prospect.notes?.includes("[SUPPRESSED:"));

  function run(action: () => Promise<{ ok: boolean; message: string }>) {
    setMessage("");
    startTransition(async () => {
      const result = await action();
      setMessage(result.message);
      if (result.ok) router.refresh();
    });
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <Link href={`/outreach?campaign=${encodeURIComponent(scope.campaignId)}`} className="font-medium text-indigo-600 hover:underline dark:text-indigo-400">
            ← Outreach Workspace
          </Link>
          <Link href={`/pipeline?campaign=${encodeURIComponent(scope.campaignId)}`} className="text-[var(--sa-muted)] hover:text-[var(--sa-ink)]">
            Sales Pipeline
          </Link>
        </div>
        {prospect.website_url ? (
          <a
            href={prospect.website_url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-indigo-600 hover:underline dark:text-indigo-400"
          >
            {prospect.website_url} <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        ) : null}
      </div>

      <PageHeader
        title={prospect.business_name}
        description={`${prospect.industry ?? "D2C Brand"} · ${prospect.country ?? "Unknown"} · Stage: ${prospect.pipeline_stage.replace(/_/g, " ")}`}
        badge={
          <div className="flex gap-1.5">
            {score ? <StatusBadge label={`Score ${score.total_score}/100`} tone={score.total_score >= 75 ? "success" : "info"} /> : null}
            {suppressed ? <StatusBadge label="Suppressed" tone="danger" /> : null}
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-2.5">
        <Link
          href={`/outreach?campaign=${encodeURIComponent(scope.campaignId)}&prospect=${encodeURIComponent(scope.prospectId)}`}
          className="sa-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white"
        >
          <Send className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Open in Quick-Send</span>
        </Link>
        <button
          type="button"
          disabled={pending || prospect.pipeline_stage === "contacted"}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3.5 py-2 text-xs font-medium text-[var(--sa-ink)] disabled:opacity-50"
          onClick={() => run(() => markProspectContactedAction(scope))}
        >
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Mark as Contacted</span>
        </button>
        <button
          type="button"
          disabled={pending}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface)] px-3.5 py-2 text-xs font-medium text-[var(--sa-ink-secondary)] disabled:opacity-50"
          onClick={() => run(() => researchProspectAction(scope))}
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{research ? "Re-run Research" : "Run Research & Scoring"}</span>
        </button>
        {research ? (
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={rewriteNote}
              onChange={(e) => setRewriteNote(e.target.value)}
              placeholder='Optional tone/rewrite instruction (e.g. "shorter")'
              className="w-64 rounded-xl border border-[var(--sa-border)] bg-[var(--sa-canvas)] px-3 py-1.5 text-xs text-[var(--sa-ink)]"
            />
            <button
              type="button"
              disabled={pending}
              className="rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-50"
              onClick={() =>
                run(() =>
                  prepareDraftsAction({
                    ...scope,
                    rewriteInstruction: rewriteNote.trim() || null,
                    replaceUnapproved: drafts.length > 0,
                  }),
                )
              }
            >
              {drafts.length > 0 ? "Regenerate Unapproved Drafts" : "Generate Personalised Drafts"}
            </button>
          </div>
        ) : null}
      </div>

      {message ? (
        <p role="status" className="flex items-center gap-2 rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface)] px-3.5 py-2 text-xs text-[var(--sa-ink-secondary)]">
          <ShieldAlert className="h-4 w-4 shrink-0 text-indigo-500" aria-hidden="true" />
          <span>{message}</span>
        </p>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-2">
        {/* Decision Makers */}
        <Card className="space-y-3 p-5">
          <h2 className="text-sm font-semibold text-[var(--sa-ink)]">
            Decision-Makers &amp; Public Contacts ({decisionMakers.length})
          </h2>
          {decisionMakers.length > 0 ? (
            <ul className="space-y-2.5 text-xs">
              {decisionMakers.map((dm) => (
                <li key={dm.id} className="rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/55 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 font-semibold text-[var(--sa-ink)]">
                      <UserCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                      {dm.full_name ?? "Unnamed contact route"}
                    </span>
                    <StatusBadge
                      label={dm.confidence}
                      tone={dm.confidence === "high" ? "success" : dm.confidence === "medium" ? "info" : "warning"}
                    />
                  </div>
                  <p className="mt-0.5 text-[var(--sa-ink-secondary)]">{dm.designation}</p>
                  {dm.public_business_email ? (
                    <p className="mt-1 font-mono text-[11px] text-[var(--sa-ink)]">
                      {dm.public_business_email} ({dm.verification_status})
                    </p>
                  ) : null}
                  {dm.public_profile_url ? (
                    <a
                      href={dm.public_profile_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1 inline-flex items-center gap-1 text-[11px] text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      Public profile <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  ) : null}
                  {dm.source_url ? (
                    <p className="mt-1 break-all text-[10px] text-[var(--sa-muted)]">
                      Source: {dm.source_url}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-[var(--sa-muted)]">
              No decision-maker records yet. Run research to scan public company pages.
            </p>
          )}
        </Card>

        {/* Transparent Score Breakdown */}
        <Card className="space-y-3 p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[var(--sa-ink)]">
              Qualification Score Breakdown
            </h2>
            {score ? (
              <span className="font-mono text-lg font-semibold text-indigo-600 dark:text-indigo-400">
                {score.total_score}/100
              </span>
            ) : null}
          </div>
          {score ? (
            <>
              <p className="text-xs text-[var(--sa-muted)]">
                Confidence: <strong>{String(snapshot.confidence ?? "medium")}</strong> · Next action: {String(snapshot.next_action ?? "")}
              </p>
              <div className="space-y-2 text-xs">
                {Object.entries(components).map(([key, value]) => (
                  <div key={key} className="rounded-lg border border-[var(--sa-border)] px-3 py-2">
                    <div className="flex items-center justify-between font-medium text-[var(--sa-ink)]">
                      <span className="capitalize">{key.replace(/_/g, " ")}</span>
                      <span className="font-mono">
                        {String(value)}
                        {weights[key] !== undefined ? ` / ${String(weights[key])}` : ""}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-[var(--sa-muted)]">{String(reasons[key] ?? "")}</p>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className="text-xs text-[var(--sa-muted)]">Not scored yet.</p>
          )}
        </Card>
      </div>

      {/* Multi-Page Research Evidence Report */}
      {research ? (
        <Card className="space-y-4 p-5">
          <div>
            <h2 className="text-sm font-semibold text-[var(--sa-ink)]">Research Report &amp; Verified Evidence</h2>
            {research.business_fit_summary ? (
              <p className="mt-1 text-xs text-[var(--sa-ink-secondary)]">{research.business_fit_summary}</p>
            ) : null}
            <div className="mt-2 flex flex-wrap gap-1.5">
              {asStrings(meta.ecommerce_stack).map((tech) => (
                <StatusBadge key={tech} label={tech} tone="info" />
              ))}
              {asStrings(meta.support_channels).map((ch) => (
                <StatusBadge key={ch} label={ch} tone="neutral" />
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--sa-muted)]">
              Verified Facts ({facts.length})
            </h3>
            {facts.map((fact, idx) => (
              <div key={idx} className="rounded-lg border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/40 p-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold capitalize text-[var(--sa-ink)]">
                    {String(fact.topic ?? "").replace(/_/g, " ")}
                  </span>
                  {typeof fact.page_type === "string" ? (
                    <span className="font-mono text-[10px] text-[var(--sa-muted)]">{fact.page_type}</span>
                  ) : null}
                </div>
                <p className="mt-0.5 text-[var(--sa-ink-secondary)]">“{String(fact.quote ?? fact.claim ?? "")}”</p>
                {typeof fact.url === "string" ? (
                  <a href={fact.url} target="_blank" rel="noopener noreferrer" className="mt-0.5 block break-all text-[11px] text-indigo-600 hover:underline dark:text-indigo-400">
                    {fact.url}
                  </a>
                ) : null}
              </div>
            ))}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--sa-muted)]">
                Inferences &amp; Opportunities (Hypotheses)
              </h3>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-[var(--sa-ink-secondary)]">
                {asStrings(research.automation_opportunities).map((h, i) => <li key={i}>{h}</li>)}
                {asStrings(research.reasonable_hypotheses).map((h, i) => <li key={`r${i}`}>{h}</li>)}
              </ul>
            </div>
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--sa-muted)]">
                Unknowns / Missing Evidence
              </h3>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-[var(--sa-muted)]">
                {asStrings(research.unknown_information).map((u, i) => <li key={i}>{u}</li>)}
              </ul>
            </div>
          </div>
          <p className="text-[11px] text-[var(--sa-muted)]">
            Model: {research.ai_model ?? "deterministic"} · Tokens: {research.prompt_tokens ?? 0} in / {research.completion_tokens ?? 0} out · Est. cost: {research.estimated_cost_usd !== null ? `$${research.estimated_cost_usd}` : "n/a"} · Search: {String(meta.search_status ?? "not recorded")}
          </p>
        </Card>
      ) : null}

      {/* Inline Outreach Composers (placed right near the top for fast edit & send!) */}
      {drafts.length > 0 ? (
        <div className="space-y-3">
          <h2 className="text-sm font-semibold text-[var(--sa-ink)]">
            Edit &amp; Send Outreach ({drafts.length})
          </h2>
          <div className="grid gap-4">
            {drafts.map((draft) => {
              const meta = draftMetaById?.[draft.id];
              return (
                <EmailComposer
                  key={`${draft.id}-${draft.status}-${draft.body.length}-${meta?.bodyHtml?.length ?? 0}`}
                  draft={{
                    id: draft.id,
                    businessId: scope.businessId,
                    campaignId: scope.campaignId,
                    prospectId: scope.prospectId,
                    prospectName: prospect.business_name,
                    channel: draft.channel,
                    approach: draft.approach,
                    subject: draft.subject,
                    body: draft.body,
                    bodyHtml: meta?.bodyHtml ?? null,
                    status: draft.status,
                    verifiedDetailReferenced: draft.verified_detail_referenced,
                    recipientEmail: meta?.recipientOverride ?? primaryEmail,
                    recipientEmailVerified: Boolean(
                      primaryContact?.verification_status === "verified" &&
                        primaryContact?.public_business_email,
                    ),
                    savedCc: meta?.cc ?? [],
                    savedBcc: meta?.bcc ?? [],
                    originalSubject: meta?.originalSubject ?? null,
                    originalBody: meta?.originalBody ?? null,
                    originalBodyHtml: meta?.originalBodyHtml ?? null,
                    profileUrl: primaryContact?.public_profile_url ?? null,
                    suppressed,
                    tracking: trackingByDraft?.[draft.id] ?? null,
                  }}
                  gmailConnected={gmailConnected}
                  gmailAddress={gmailAddress}
                  resendConfigured={emailProviderConfigured}
                  defaultEmailProvider={defaultEmailProvider}
                  senderBusinessName={senderBusinessName}
                />
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Email Tracking & Delivery Summary */}
      {trackingRollup && trackingRollup.sentCount > 0 ? (
        <Card className="space-y-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[var(--sa-ink)]">Email Tracking &amp; Delivery</h2>
            {trackingRollup.lastEventAt ? (
              <span className="font-mono text-[10px] text-[var(--sa-muted)]">
                Last event: {new Date(trackingRollup.lastEventAt).toLocaleString()}
              </span>
            ) : null}
          </div>
          <div className="grid gap-2 sm:grid-cols-4 lg:grid-cols-7 text-xs">
            <div className="rounded-lg border border-[var(--sa-border)] p-2.5">
              <p className="text-[10px] text-[var(--sa-muted)]">Submitted</p>
              <p className="font-semibold text-[var(--sa-ink)]">{trackingRollup.sentCount}</p>
            </div>
            <div className="rounded-lg border border-[var(--sa-border)] p-2.5">
              <p className="text-[10px] text-[var(--sa-muted)]">Delivered (verified)</p>
              <p className="font-semibold text-[var(--sa-ink)]">{trackingRollup.deliveredVerifiedCount}</p>
            </div>
            <div className="rounded-lg border border-[var(--sa-border)] p-2.5">
              <p className="text-[10px] text-[var(--sa-muted)]">Opens (likely human)</p>
              <p className="font-semibold text-emerald-700 dark:text-emerald-400">{trackingRollup.humanOpenCount}</p>
            </div>
            <div className="rounded-lg border border-[var(--sa-border)] p-2.5">
              <p className="text-[10px] text-[var(--sa-muted)]">Image proxy loads</p>
              <p className="font-semibold text-[var(--sa-ink)]">{trackingRollup.proxyOpenCount}</p>
            </div>
            <div className="rounded-lg border border-[var(--sa-border)] p-2.5">
              <p className="text-[10px] text-[var(--sa-muted)]">Automated / MPP</p>
              <p className="font-semibold text-[var(--sa-muted)]">{trackingRollup.automatedOpenCount}</p>
            </div>
            <div className="rounded-lg border border-[var(--sa-border)] p-2.5">
              <p className="text-[10px] text-[var(--sa-muted)]">Clicks</p>
              <p className="font-semibold text-emerald-700 dark:text-emerald-400">{trackingRollup.clickCount}</p>
            </div>
            <div className="rounded-lg border border-[var(--sa-border)] p-2.5">
              <p className="text-[10px] text-[var(--sa-muted)]">Bounces</p>
              <p className="font-semibold text-rose-600 dark:text-rose-400">{trackingRollup.bouncedCount}</p>
            </div>
          </div>
          <p className="text-[11px] text-[var(--sa-muted)]">
            Gmail API acceptance confirms submission only — not inbox delivery. Opens fetched via Apple Mail Privacy
            Protection, security scanners, or image proxies are separated from likely-human opens and should not be
            treated as guaranteed proof of reading.
          </p>
        </Card>
      ) : null}

      {/* History & Follow-ups */}
      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="text-sm font-semibold text-[var(--sa-ink)]">Outreach &amp; Activity History</h2>
          <ul className="mt-3 space-y-2 text-xs">
            {activities.map((a) => (
              <li key={a.id} className="border-b border-[var(--sa-border)] pb-2 last:border-b-0">
                <p className="text-[var(--sa-ink-secondary)]">{a.summary}</p>
                <p className="font-mono text-[10px] text-[var(--sa-muted)]">{new Date(a.occurred_at).toLocaleString()}</p>
              </li>
            ))}
            {activities.length === 0 ? <li className="text-[var(--sa-muted)]">No activity yet.</li> : null}
          </ul>
        </Card>
        <Card className="p-5">
          <h2 className="text-sm font-semibold text-[var(--sa-ink)]">Follow-up Status</h2>
          <ul className="mt-3 space-y-2 text-xs">
            {followups.map((f) => (
              <li key={f.id} className="rounded-lg border border-[var(--sa-border)] p-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-[var(--sa-ink)]">Due {new Date(f.due_at).toLocaleDateString()}</span>
                  <StatusBadge label={f.status} tone={f.status === "pending" ? "warning" : "neutral"} />
                </div>
                <p className="mt-0.5 text-[var(--sa-muted)]">{f.recommendation_reason ?? ""}</p>
              </li>
            ))}
            {followups.length === 0 ? <li className="text-[var(--sa-muted)]">No follow-ups scheduled.</li> : null}
          </ul>
        </Card>
      </div>
    </div>
  );
}
