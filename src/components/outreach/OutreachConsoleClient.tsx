"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Ban,
  CheckCheck,
  CheckCircle2,
  ClipboardCopy,
  ExternalLink,
  Eye,
  Info,
  Mail,
  MousePointerClick,
  Send,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import {
  bulkApproveDraftsAction,
  rejectDraftAction,
  suppressProspectAction,
} from "@/app/actions/outreach";
import { approveDraftAction } from "@/app/actions/research";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { EmailTrackingSummary } from "@/lib/outreach/tracking-summary";

export interface OutreachQueueRow {
  id: string;
  prospect_id: string;
  prospect_name: string;
  prospect_score: number | null;
  prospect_domain: string | null;
  channel: string;
  approach: string;
  subject: string | null;
  body: string;
  status: string;
  verified_detail_referenced: string | null;
  business_capability_referenced: string | null;
  contact_name: string | null;
  contact_role: string | null;
  contact_email: string | null;
  contact_email_verified: boolean;
  contact_profile_url: string | null;
  suppressed: boolean;
  sent_provider?: string | null;
  sent_message_id?: string | null;
  gmail_thread_id?: string | null;
  tracking?: EmailTrackingSummary | null;
}

export function OutreachConsoleClient({
  businessId,
  campaignId,
  campaignName,
  rows,
  emailProviderConfigured,
  gmailConnected,
  gmailAddress,
  defaultEmailProvider,
  linkedinNote,
  whatsappConfigured,
}: {
  businessId: string;
  campaignId: string;
  campaignName: string;
  rows: OutreachQueueRow[];
  emailProviderConfigured: boolean;
  gmailConnected: boolean;
  gmailAddress: string | null;
  defaultEmailProvider: "gmail" | "resend";
  linkedinNote: string;
  whatsappConfigured: boolean;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"pending" | "approved" | "sent" | "rejected">("pending");
  const [emailProvider, setEmailProvider] = useState<"gmail" | "resend">(defaultEmailProvider);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const filtered = rows.filter((r) => {
    if (tab === "pending") return r.status === "draft" || r.status === "edited";
    if (tab === "approved") return r.status === "approved";
    if (tab === "sent") return r.status === "copied";
    return r.status === "rejected";
  });

  const pendingCount = rows.filter((r) => r.status === "draft" || r.status === "edited").length;
  const approvedCount = rows.filter((r) => r.status === "approved").length;
  const sentCount = rows.filter((r) => r.status === "copied").length;

  function toggleSelect(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function handleBulkApprove() {
    if (!selectedIds.length) return;
    setError(null);
    startTransition(async () => {
      const res = await bulkApproveDraftsAction({
        businessId,
        campaignId,
        draftIds: selectedIds,
      });
      if (res.ok) {
        setFeedback(res.message);
        setSelectedIds([]);
        router.refresh();
      } else {
        setError(res.message);
      }
    });
  }

  function handleDispatch(row: OutreachQueueRow, mode: "send_email" | "confirm_manual_sent") {
    setError(null);
    setFeedback(null);
    startTransition(async () => {
      try {
        const res = await fetch("/api/outreach/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            businessId,
            campaignId,
            prospectId: row.prospect_id,
            draftId: row.id,
            mode,
            emailProvider,
            recipientEmail: row.contact_email,
          }),
        });
        const json = (await res.json()) as { ok: boolean; message?: string };
        if (json.ok) {
          setFeedback(json.message ?? "Updated.");
          router.refresh();
        } else {
          setError(json.message ?? "Unable to dispatch message.");
        }
      } catch {
        setError("Network error while dispatching message.");
      }
    });
  }

  function handleSyncGmailReplies() {
    setError(null);
    setFeedback(null);
    startTransition(async () => {
      try {
        const res = await fetch("/api/integrations/gmail/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ businessId }),
        });
        const json = (await res.json()) as { ok: boolean; message?: string };
        if (json.ok) {
          setFeedback(json.message ?? "Gmail replies synced.");
          router.refresh();
        } else {
          setError(json.message ?? "Reply sync failed.");
        }
      } catch {
        setError("Network error syncing Gmail replies.");
      }
    });
  }

  const selectedProviderReady =
    emailProvider === "gmail" ? gmailConnected : emailProviderConfigured;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Approval & Outreach Console"
        description={`Campaign: ${campaignName} · External messages are never sent silently. Review, approve, and execute through compliant channels.`}
        badge={<StatusBadge label={`${pendingCount} awaiting approval`} tone={pendingCount > 0 ? "warning" : "success"} />}
      />

      <div className="grid gap-3 md:grid-cols-3">
        <Card className="space-y-2 p-4 text-xs">
          <div className="flex items-center justify-between gap-2 font-semibold text-[var(--sa-ink)]">
            <span>Email Sending Provider</span>
            <StatusBadge
              label={gmailConnected || emailProviderConfigured ? "Ready" : "Configure"}
              tone={gmailConnected || emailProviderConfigured ? "success" : "warning"}
            />
          </div>
          <label className="block text-[var(--sa-muted)]">
            Send approved emails via
            <select
              value={emailProvider}
              onChange={(e) => setEmailProvider(e.target.value as "gmail" | "resend")}
              className="mt-1 w-full rounded-lg border border-[var(--sa-border)] bg-[var(--sa-canvas)] px-2.5 py-1.5 text-xs text-[var(--sa-ink)]"
            >
              <option value="gmail">
                Gmail OAuth {gmailConnected ? `(${gmailAddress})` : "(connect in Settings)"}
              </option>
              <option value="resend">
                Resend API {emailProviderConfigured ? "(configured)" : "(key missing)"}
              </option>
            </select>
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Link href="/settings" className="text-[11px] font-medium text-indigo-600 hover:underline dark:text-indigo-400">
              Manage Gmail / Resend →
            </Link>
            {gmailConnected ? (
              <button
                type="button"
                disabled={isPending}
                onClick={handleSyncGmailReplies}
                className="text-[11px] font-medium text-emerald-700 hover:underline disabled:opacity-50 dark:text-emerald-400"
              >
                Sync Gmail Replies
              </button>
            ) : null}
          </div>
        </Card>
        <Card className="p-4 text-xs">
          <div className="flex items-center justify-between gap-2 font-semibold text-[var(--sa-ink)]">
            <span>LinkedIn Workflow</span>
            <StatusBadge label="Manual-Assisted" tone="info" />
          </div>
          <p className="mt-1.5 text-[var(--sa-muted)]">{linkedinNote}</p>
        </Card>
        <Card className="p-4 text-xs">
          <div className="flex items-center justify-between gap-2 font-semibold text-[var(--sa-ink)]">
            <span>WhatsApp Platform</span>
            <StatusBadge
              label={whatsappConfigured ? "Opt-in Template Only" : "Policy Gated"}
              tone="info"
            />
          </div>
          <p className="mt-1.5 text-[var(--sa-muted)]">
            Cold WhatsApp blasting is disabled. Approved templates + verified opt-in consent are required for business-initiated messaging.
          </p>
        </Card>
      </div>

      <Card className="flex items-start gap-2.5 border-indigo-500/20 bg-indigo-500/5 p-3.5 text-xs text-[var(--sa-ink-secondary)]">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
        <p className="leading-relaxed">
          <strong className="text-[var(--sa-ink)]">Native SalesAgent Email Tracking:</strong>{" "}
          Browser extensions only see emails sent inside the Gmail web UI DOM and cannot track Gmail API sends.
          SalesAgent embeds its own signed 1×1 open pixel and HMAC-signed link redirects in the HTML part of outgoing messages
          (unsubscribe links stay unwrapped). <strong>Gmail API submission does not confirm SMTP delivery</strong>;
          verified delivery is shown only when a provider webhook (e.g. Resend) confirms it. Apple Mail Privacy Protection,
          image proxies (Google/Yahoo), and security scanners are separated from likely-human opens and never counted as confirmed human reads.
        </p>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: "pending" as const, label: `Awaiting Approval (${pendingCount})` },
            { id: "approved" as const, label: `Approved Ready (${approvedCount})` },
            { id: "sent" as const, label: `Sent (${sentCount})` },
            { id: "rejected" as const, label: "Rejected" },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                setSelectedIds([]);
              }}
              className={`rounded-xl px-3.5 py-2 text-xs font-medium ${
                tab === item.id
                  ? "sa-btn-primary text-white"
                  : "border border-[var(--sa-border)] bg-[var(--sa-surface)] text-[var(--sa-ink-secondary)] hover:bg-[var(--sa-surface-subtle)]"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {tab === "pending" && filtered.length > 0 ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setSelectedIds(
                  selectedIds.length === filtered.length ? [] : filtered.map((r) => r.id),
                )
              }
              className="rounded-lg border border-[var(--sa-border)] px-3 py-1.5 text-xs text-[var(--sa-ink-secondary)]"
            >
              {selectedIds.length === filtered.length ? "Clear all" : "Select all"}
            </button>
            <button
              type="button"
              disabled={!selectedIds.length || isPending}
              onClick={handleBulkApprove}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
            >
              <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Approve Selected ({selectedIds.length})</span>
            </button>
          </div>
        ) : null}
      </div>

      {feedback ? (
        <p role="status" className="flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{feedback}</span>
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="flex items-center gap-2 rounded-xl border border-rose-500/25 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
          <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : null}

      <div className="space-y-3">
        {filtered.map((row) => (
          <Card key={row.id} className="space-y-3 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                {tab === "pending" ? (
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(row.id)}
                    onChange={() => toggleSelect(row.id)}
                    aria-label={`Select draft for ${row.prospect_name}`}
                    className="mt-1 h-4 w-4"
                  />
                ) : null}
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/prospects/${row.prospect_id}`}
                      className="text-sm font-semibold text-[var(--sa-ink)] hover:text-indigo-600 dark:hover:text-indigo-400"
                    >
                      {row.prospect_name}
                    </Link>
                    {row.prospect_score !== null ? (
                      <StatusBadge label={`Score ${row.prospect_score}/100`} tone="info" />
                    ) : null}
                    <StatusBadge label={row.channel} tone="neutral" />
                    <StatusBadge label={row.approach.replace(/_/g, " ")} tone="neutral" />
                    {row.suppressed ? <StatusBadge label="Suppressed" tone="danger" /> : null}
                  </div>
                  <p className="mt-0.5 text-xs text-[var(--sa-muted)]">
                    {row.contact_name ? `${row.contact_name} · ` : ""}
                    {row.contact_role ?? "No named role yet"}
                    {row.contact_email
                      ? ` · ${row.contact_email} (${row.contact_email_verified ? "public verified" : "unverified"})`
                      : " · No email recorded"}
                  </p>
                </div>
              </div>
              {row.contact_profile_url ? (
                <a
                  href={row.contact_profile_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--sa-border)] px-2.5 py-1 text-xs text-indigo-600 hover:bg-[var(--sa-surface-subtle)] dark:text-indigo-400"
                >
                  Open Profile <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              ) : null}
            </div>

            {row.subject ? (
              <p className="text-xs font-medium text-[var(--sa-ink)]">
                Subject: {row.subject}
              </p>
            ) : null}
            <pre className="whitespace-pre-wrap rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/55 p-3 font-sans text-xs leading-relaxed text-[var(--sa-ink-secondary)]">
              {row.body}
            </pre>
            {row.verified_detail_referenced ? (
              <p className="text-[11px] text-[var(--sa-muted)]">
                Grounded evidence: “{row.verified_detail_referenced}”
              </p>
            ) : null}
            {row.sent_provider || row.gmail_thread_id || row.tracking ? (
              <div className="space-y-2 rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/40 p-3 text-[11px]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge
                    label={
                      row.tracking?.deliveryLabel ??
                      (row.sent_provider === "gmail"
                        ? "Submitted via Gmail API"
                        : row.sent_provider === "resend"
                          ? "Submitted via Resend API"
                          : "Marked sent manually")
                    }
                    tone={
                      row.tracking?.deliveryState === "bounced"
                        ? "danger"
                        : row.tracking?.deliveryState === "delivered_verified"
                          ? "success"
                          : "info"
                    }
                  />
                  {row.tracking?.humanOpenCount ? (
                    <StatusBadge label={`Opened (${row.tracking.humanOpenCount} likely human)`} tone="success" />
                  ) : null}
                  {row.tracking?.proxyOpenCount ? (
                    <StatusBadge label={`Image proxy (${row.tracking.proxyOpenCount})`} tone="info" />
                  ) : null}
                  {row.tracking?.automatedOpenCount ? (
                    <StatusBadge label={`Automated fetch (${row.tracking.automatedOpenCount})`} tone="neutral" />
                  ) : null}
                  {row.tracking?.clickCount ? (
                    <StatusBadge label={`Clicked (${row.tracking.clickCount})`} tone="success" />
                  ) : null}
                  {row.tracking?.scannerClickCount ? (
                    <StatusBadge label={`Link scan (${row.tracking.scannerClickCount})`} tone="neutral" />
                  ) : null}
                  {row.tracking?.repliedAt ? (
                    <StatusBadge label="Replied" tone="success" />
                  ) : null}
                  {row.tracking?.unsubscribedAt ? (
                    <StatusBadge label="Unsubscribed" tone="danger" />
                  ) : null}
                </div>
                <p className="font-mono text-[10px] text-[var(--sa-muted)]">
                  Provider: {row.tracking?.provider ?? row.sent_provider ?? "manual"}
                  {row.tracking?.deliveryState === "submitted_gmail_api"
                    ? " · delivery not confirmed by Gmail API"
                    : ""}
                  {row.tracking?.sentAt
                    ? ` · sent ${new Date(row.tracking.sentAt).toLocaleString()}`
                    : ""}
                  {row.tracking?.gmailThreadId || row.gmail_thread_id
                    ? ` · thread: ${row.tracking?.gmailThreadId ?? row.gmail_thread_id}`
                    : ""}
                  {row.tracking?.gmailMessageId || row.sent_message_id
                    ? ` · msg: ${row.tracking?.gmailMessageId ?? row.sent_message_id}`
                    : ""}
                </p>
                {row.tracking && (row.tracking.firstOpenedAt || row.tracking.firstClickedAt || row.tracking.bouncedAt) ? (
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[var(--sa-ink-secondary)]">
                    {row.tracking.firstOpenedAt ? (
                      <span className="inline-flex items-center gap-1">
                        <Eye className="h-3 w-3" aria-hidden="true" />
                        First open/proxy: {new Date(row.tracking.firstOpenedAt).toLocaleString()}
                      </span>
                    ) : null}
                    {row.tracking.firstClickedAt ? (
                      <span className="inline-flex items-center gap-1">
                        <MousePointerClick className="h-3 w-3" aria-hidden="true" />
                        First click: {new Date(row.tracking.firstClickedAt).toLocaleString()}
                      </span>
                    ) : null}
                    {row.tracking.bouncedAt ? (
                      <span className="text-rose-600 dark:text-rose-400">
                        Bounced: {new Date(row.tracking.bouncedAt).toLocaleString()}
                        {row.tracking.bounceReason ? ` (${row.tracking.bounceReason})` : ""}
                      </span>
                    ) : null}
                  </p>
                ) : null}
                {row.tracking && row.tracking.events.length > 0 ? (
                  <details className="pt-0.5">
                    <summary className="cursor-pointer font-medium text-indigo-600 hover:underline dark:text-indigo-400">
                      View tracking timeline ({row.tracking.events.length} events)
                    </summary>
                    <ul className="mt-1.5 space-y-1 border-t border-[var(--sa-border)] pt-1.5 text-[10px]">
                      {row.tracking.events.map((ev) => (
                        <li key={ev.id} className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className={ev.automated ? "text-[var(--sa-muted)]" : "text-[var(--sa-ink-secondary)]"}>
                            <strong>{ev.label}</strong>
                            {ev.url ? ` — ${ev.url}` : ev.detail ? ` — ${ev.detail}` : ""}
                          </span>
                          <span className="font-mono text-[var(--sa-muted)]">
                            {new Date(ev.occurredAt).toLocaleString()}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-2">
              {tab === "pending" ? (
                <>
                  <button
                    type="button"
                    disabled={isPending || row.suppressed}
                    onClick={() =>
                      startTransition(async () => {
                        const res = await approveDraftAction({
                          businessId,
                          campaignId,
                          prospectId: row.prospect_id,
                          draftId: row.id,
                          subject: row.subject ?? "",
                          body: row.body,
                        });
                        if (res.ok) {
                          setFeedback(res.message);
                          router.refresh();
                        } else {
                          setError(res.message);
                        }
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Approve</span>
                  </button>
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() =>
                      startTransition(async () => {
                        const res = await rejectDraftAction({
                          businessId,
                          campaignId,
                          draftId: row.id,
                        });
                        if (res.ok) {
                          setFeedback(res.message);
                          router.refresh();
                        } else {
                          setError(res.message);
                        }
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 px-3 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-300"
                  >
                    <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Reject</span>
                  </button>
                </>
              ) : null}

              {tab === "approved" ? (
                <>
                  {row.channel === "email" && row.contact_email && !row.suppressed ? (
                    <button
                      type="button"
                      disabled={isPending || !selectedProviderReady}
                      onClick={() => handleDispatch(row, "send_email")}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                    >
                      <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {selectedProviderReady
                          ? `Send via ${emailProvider === "gmail" ? "Gmail" : "Resend"}`
                          : emailProvider === "gmail"
                            ? "Connect Gmail in Settings"
                            : "Configure Resend to Send"}
                      </span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={async () => {
                      const text = row.subject ? `${row.subject}\n\n${row.body}` : row.body;
                      try {
                        await navigator.clipboard.writeText(text);
                        setFeedback("Copied approved message to clipboard.");
                      } catch {
                        setError("Clipboard unavailable.");
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--sa-border-strong)] px-3 py-1.5 text-xs font-medium text-[var(--sa-ink)]"
                  >
                    <ClipboardCopy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Copy</span>
                  </button>
                  <button
                    type="button"
                    disabled={isPending || row.suppressed}
                    onClick={() => handleDispatch(row, "confirm_manual_sent")}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Mark Sent Manually</span>
                  </button>
                </>
              ) : null}

              {!row.suppressed ? (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() =>
                    startTransition(async () => {
                      const res = await suppressProspectAction({
                        businessId,
                        campaignId,
                        prospectId: row.prospect_id,
                        email: row.contact_email,
                        domain: row.prospect_domain,
                        reason: "manual",
                      });
                      if (res.ok) {
                        setFeedback(res.message);
                        router.refresh();
                      } else {
                        setError(res.message);
                      }
                    })
                  }
                  className="ml-auto inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] text-[var(--sa-muted)] hover:text-rose-600"
                >
                  <Ban className="h-3 w-3" aria-hidden="true" />
                  <span>Suppress</span>
                </button>
              ) : null}
            </div>
          </Card>
        ))}

        {filtered.length === 0 ? (
          <Card className="p-8 text-center text-sm text-[var(--sa-muted)]">
            No messages in this queue.
          </Card>
        ) : null}
      </div>
    </div>
  );
}
