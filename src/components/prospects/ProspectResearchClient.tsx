"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  ClipboardCopy,
  ExternalLink,
  Mail,
  Send,
  ShieldAlert,
  Sparkles,
  UserCheck,
} from "lucide-react";
import {
  approveDraftAction,
  prepareDraftsAction,
  researchProspectAction,
} from "@/app/actions/research";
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

function DraftEditor({
  draft,
  scope,
  tracking,
  emailProviderConfigured,
  gmailConnected,
  gmailAddress,
  defaultEmailProvider,
  primaryEmail,
}: {
  draft: SalesOutreachDraftRecord;
  scope: Scope;
  tracking?: EmailTrackingSummary | null;
  emailProviderConfigured: boolean;
  gmailConnected: boolean;
  gmailAddress: string | null;
  defaultEmailProvider: "gmail" | "resend";
  primaryEmail: string | null;
}) {
  const router = useRouter();
  const [subject, setSubject] = useState(draft.subject ?? "");
  const [body, setBody] = useState(draft.body);
  const [emailProvider, setEmailProvider] = useState<"gmail" | "resend">(defaultEmailProvider);
  const [approved, setApproved] = useState(draft.status === "approved" || draft.status === "copied");
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();

  const label =
    draft.channel === "linkedin"
      ? draft.approach === "follow_up"
        ? "LinkedIn follow-up"
        : `LinkedIn connection note (${body.length}/300)`
      : draft.channel === "email"
        ? draft.approach === "follow_up"
          ? "Follow-up email"
          : "Cold email"
        : "Business enquiry";

  async function dispatch(mode: "send_email" | "confirm_manual_sent") {
    startTransition(async () => {
      try {
        const res = await fetch("/api/outreach/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...scope,
            draftId: draft.id,
            mode,
            emailProvider,
            recipientEmail: primaryEmail,
          }),
        });
        const json = (await res.json()) as { ok: boolean; message?: string };
        setMessage(json.message ?? (json.ok ? "Dispatched." : "Failed."));
        if (json.ok) router.refresh();
      } catch {
        setMessage("Network error dispatching draft.");
      }
    });
  }

  const providerReady = emailProvider === "gmail" ? gmailConnected : emailProviderConfigured;

  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-[var(--sa-ink)]">{label}</h3>
        <StatusBadge
          label={draft.status === "copied" ? "sent / logged" : draft.status}
          tone={
            draft.status === "copied"
              ? "success"
              : draft.status === "approved"
                ? "info"
                : draft.status === "rejected"
                  ? "danger"
                  : "warning"
          }
        />
      </div>
      {draft.subject !== null ? (
        <label className="block text-xs text-[var(--sa-muted)]">
          Subject
          <input
            className="mt-1 w-full rounded-lg border border-[var(--sa-border)] bg-transparent p-2 text-xs text-[var(--sa-ink)]"
            value={subject}
            maxLength={200}
            onChange={(e) => {
              setSubject(e.target.value);
              setApproved(false);
            }}
          />
        </label>
      ) : null}
      <label className="block text-xs text-[var(--sa-muted)]">
        Message
        <textarea
          className="mt-1 min-h-32 w-full rounded-lg border border-[var(--sa-border)] bg-transparent p-2 text-xs text-[var(--sa-ink)]"
          value={body}
          maxLength={6000}
          onChange={(e) => {
            setBody(e.target.value);
            setApproved(false);
          }}
        />
      </label>
      {draft.verified_detail_referenced ? (
        <p className="text-[11px] text-[var(--sa-muted)]">
          Evidence cited: “{draft.verified_detail_referenced}”
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={pending || !body.trim()}
          className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
          onClick={() =>
            startTransition(async () => {
              const result = await approveDraftAction({ ...scope, draftId: draft.id, subject, body });
              setMessage(result.message);
              if (result.ok) {
                setApproved(true);
                router.refresh();
              }
            })
          }
        >
          <CheckCircle2 className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
          Approve
        </button>
        <button
          type="button"
          disabled={!approved}
          className="rounded-lg border border-[var(--sa-border)] px-3 py-1.5 text-xs font-medium disabled:opacity-50"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText((subject ? `${subject}\n\n` : "") + body);
              setMessage("Copied to clipboard.");
            } catch {
              setMessage("Clipboard unavailable.");
            }
          }}
        >
          <ClipboardCopy className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
          Copy
        </button>
        {approved && draft.status !== "copied" && draft.channel === "email" && primaryEmail ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <select
              value={emailProvider}
              onChange={(e) => setEmailProvider(e.target.value as "gmail" | "resend")}
              aria-label="Email sending provider"
              className="rounded-lg border border-[var(--sa-border)] bg-[var(--sa-canvas)] px-2 py-1.5 text-xs text-[var(--sa-ink)]"
            >
              <option value="gmail">
                Gmail {gmailConnected ? `(${gmailAddress})` : "(disconnected)"}
              </option>
              <option value="resend">
                Resend {emailProviderConfigured ? "" : "(missing key)"}
              </option>
            </select>
            <button
              type="button"
              disabled={pending || !providerReady}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
              onClick={() => dispatch("send_email")}
            >
              <Mail className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
              {providerReady
                ? `Send via ${emailProvider === "gmail" ? "Gmail" : "Resend"}`
                : emailProvider === "gmail"
                  ? "Connect Gmail"
                  : "Resend missing"}
            </button>
          </div>
        ) : null}
        {approved ? (
          <button
            type="button"
            disabled={pending}
            className="rounded-lg border border-indigo-500/40 px-3 py-1.5 text-xs font-medium text-indigo-600 dark:text-indigo-400"
            onClick={() => dispatch("confirm_manual_sent")}
          >
            <Send className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
            Mark Sent
          </button>
        ) : null}
      </div>
      {tracking && tracking.deliveryState !== "not_sent" ? (
        <div className="space-y-1.5 rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/40 p-2.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge
              label={tracking.deliveryLabel}
              tone={
                tracking.deliveryState === "bounced"
                  ? "danger"
                  : tracking.deliveryState === "delivered_verified"
                    ? "success"
                    : "info"
              }
            />
            {tracking.humanOpenCount > 0 ? (
              <StatusBadge label={`Opened (${tracking.humanOpenCount} likely human)`} tone="success" />
            ) : null}
            {tracking.proxyOpenCount > 0 ? (
              <StatusBadge label={`Image proxy (${tracking.proxyOpenCount})`} tone="info" />
            ) : null}
            {tracking.automatedOpenCount > 0 ? (
              <StatusBadge label={`Automated fetch (${tracking.automatedOpenCount})`} tone="neutral" />
            ) : null}
            {tracking.clickCount > 0 ? (
              <StatusBadge label={`Clicked (${tracking.clickCount})`} tone="success" />
            ) : null}
            {tracking.repliedAt ? <StatusBadge label="Replied" tone="success" /> : null}
          </div>
          {tracking.deliveryNote ? (
            <p className="text-[10px] text-[var(--sa-muted)]">{tracking.deliveryNote}</p>
          ) : null}
          {tracking.gmailThreadId ? (
            <p className="font-mono text-[10px] text-[var(--sa-muted)]">
              Gmail thread: {tracking.gmailThreadId}
              {tracking.gmailMessageId ? ` · msg: ${tracking.gmailMessageId}` : ""}
            </p>
          ) : null}
          {tracking.events.length > 0 ? (
            <ul className="space-y-0.5 border-t border-[var(--sa-border)] pt-1.5 text-[10px]">
              {tracking.events.slice(0, 6).map((ev) => (
                <li key={ev.id} className="flex flex-wrap justify-between gap-2">
                  <span className={ev.automated ? "text-[var(--sa-muted)]" : "text-[var(--sa-ink-secondary)]"}>
                    <strong>{ev.label}</strong>
                    {ev.url ? ` — ${ev.url}` : ""}
                  </span>
                  <span className="font-mono text-[var(--sa-muted)]">{new Date(ev.occurredAt).toLocaleString()}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {message ? (
        <p role="status" className="text-xs text-[var(--sa-muted)]">
          {message}
        </p>
      ) : null}
    </Card>
  );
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
        <Link href="/dashboard" className="text-indigo-600 hover:underline dark:text-indigo-400">
          ← Back to Command Centre
        </Link>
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
        <button
          type="button"
          disabled={pending}
          className="sa-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50"
          onClick={() => run(() => researchProspectAction(scope))}
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{research ? "Re-run Multi-Page Research" : "Run Research & Scoring"}</span>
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

      {/* Outreach Drafts */}
      {drafts.length > 0 ? (
        <div className="space-y-3">
          <h2 className="text-sm font-semibold text-[var(--sa-ink)]">Outreach Drafts ({drafts.length})</h2>
          <div className="grid gap-3 lg:grid-cols-2">
            {drafts.map((draft) => (
              <DraftEditor
                key={draft.id}
                draft={draft}
                scope={scope}
                tracking={trackingByDraft?.[draft.id] ?? null}
                emailProviderConfigured={emailProviderConfigured}
                gmailConnected={gmailConnected}
                gmailAddress={gmailAddress}
                defaultEmailProvider={defaultEmailProvider}
                primaryEmail={primaryEmail}
              />
            ))}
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
