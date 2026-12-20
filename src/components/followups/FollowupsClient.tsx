"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, MessageSquareReply, RefreshCw, ShieldAlert, Sparkles } from "lucide-react";
import { completeFollowupAction } from "@/app/actions/outreach";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";

interface FollowupRow {
  id: string;
  prospect_id: string;
  prospect_name: string;
  due_at: string;
  status: string;
  recommendation_reason: string | null;
}

interface ReplyActivityRow {
  id: string;
  prospect_id: string;
  prospect_name: string;
  summary: string;
  channel: string | null;
  occurred_at: string;
}

export function FollowupsClient({
  businessId,
  campaignId,
  prospects,
  followups,
  replies,
  gmailConnected,
  gmailAddress,
}: {
  businessId: string;
  campaignId: string;
  prospects: Array<{ id: string; business_name: string }>;
  followups: FollowupRow[];
  replies: ReplyActivityRow[];
  gmailConnected: boolean;
  gmailAddress: string | null;
}) {
  const router = useRouter();
  const [prospectId, setProspectId] = useState(prospects[0]?.id ?? "");
  const [channel, setChannel] = useState<"email" | "linkedin" | "whatsapp" | "other">("email");
  const [replySubject, setReplySubject] = useState("");
  const [replyBody, setReplyBody] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function classifyReply() {
    if (!prospectId || !replyBody.trim()) return;
    setError(null);
    setFeedback(null);
    startTransition(async () => {
      try {
        const res = await fetch("/api/outreach/replies", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            businessId,
            campaignId,
            prospectId,
            channel,
            replySubject: replySubject || null,
            replyBody,
          }),
        });
        const json = (await res.json()) as {
          ok: boolean;
          error?: string;
          result?: {
            classification: string;
            confidence: string;
            recommendedNextAction: string;
            suppressContact: boolean;
            haltFollowups: boolean;
          };
        };
        if (!res.ok || !json.ok || !json.result) {
          setError(json.error ?? "Failed to classify reply.");
          return;
        }
        setReplyBody("");
        setReplySubject("");
        setFeedback(
          `Classified as ${json.result.classification.replace(/_/g, " ")} (${json.result.confidence}). ${
            json.result.suppressContact
              ? "Contact suppressed and follow-ups halted."
              : json.result.haltFollowups
                ? "Pending follow-ups halted."
                : ""
          } Next: ${json.result.recommendedNextAction}`,
        );
        router.refresh();
      } catch {
        setError("Network error classifying reply.");
      }
    });
  }

  function syncGmailReplies() {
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
          setFeedback(json.message ?? "Gmail reply sync completed.");
          router.refresh();
        } else {
          setError(json.message ?? "Gmail reply sync failed.");
        }
      } catch {
        setError("Network error syncing Gmail replies.");
      }
    });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Replies & Follow-up Intelligence"
        description="Log and AI-classify replies across 8 categories, or sync incremental replies directly from connected Gmail threads. Opt-outs and negative responses immediately halt follow-ups."
        actions={
          gmailConnected ? (
            <button
              type="button"
              disabled={isPending}
              onClick={syncGmailReplies}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3.5 py-2 text-xs font-medium text-[var(--sa-ink)] hover:bg-[var(--sa-surface-subtle)] disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sync Gmail Replies ({gmailAddress})</span>
            </button>
          ) : null
        }
      />

      <Card className="space-y-4 p-5">
        <div className="flex items-center gap-2">
          <MessageSquareReply className="h-4 w-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-[var(--sa-ink)]">Log &amp; Classify Inbound Reply</h2>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-xs text-[var(--sa-muted)]">
            Prospect
            <select
              value={prospectId}
              onChange={(e) => setProspectId(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[var(--sa-border)] bg-[var(--sa-canvas)] px-3 py-2 text-xs text-[var(--sa-ink)]"
            >
              {prospects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.business_name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs text-[var(--sa-muted)]">
            Channel
            <select
              value={channel}
              onChange={(e) => setChannel(e.target.value as typeof channel)}
              className="mt-1 w-full rounded-xl border border-[var(--sa-border)] bg-[var(--sa-canvas)] px-3 py-2 text-xs text-[var(--sa-ink)]"
            >
              <option value="email">Email</option>
              <option value="linkedin">LinkedIn</option>
              <option value="whatsapp">WhatsApp</option>
              <option value="other">Other</option>
            </select>
          </label>
        </div>

        <input
          type="text"
          value={replySubject}
          onChange={(e) => setReplySubject(e.target.value)}
          placeholder="Subject (optional)"
          className="w-full rounded-xl border border-[var(--sa-border)] bg-[var(--sa-canvas)] px-3 py-2 text-xs text-[var(--sa-ink)]"
        />
        <textarea
          value={replyBody}
          onChange={(e) => setReplyBody(e.target.value)}
          rows={4}
          placeholder="Paste the prospect's reply here..."
          className="w-full rounded-xl border border-[var(--sa-border)] bg-[var(--sa-canvas)] p-3 text-xs text-[var(--sa-ink)]"
        />
        <button
          type="button"
          disabled={isPending || !prospectId || !replyBody.trim()}
          onClick={classifyReply}
          className="sa-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50"
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Classify Reply &amp; Update Follow-ups</span>
        </button>

        {feedback ? (
          <p role="status" className="flex items-center gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{feedback}</span>
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="flex items-center gap-2 rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </p>
        ) : null}
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="text-sm font-semibold text-[var(--sa-ink)]">
            Scheduled Follow-ups ({followups.filter((f) => f.status === "pending").length} pending)
          </h2>
          <ul className="mt-3 space-y-2.5 text-xs">
            {followups.map((fu) => (
              <li key={fu.id} className="rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/55 p-3">
                <div className="flex items-center justify-between gap-2">
                  <Link href={`/prospects/${fu.prospect_id}`} className="font-semibold text-[var(--sa-ink)] hover:underline">
                    {fu.prospect_name}
                  </Link>
                  <StatusBadge
                    label={fu.status}
                    tone={fu.status === "pending" ? "warning" : fu.status === "completed" ? "success" : "neutral"}
                  />
                </div>
                <p className="mt-1 text-[var(--sa-muted)]">
                  Due {new Date(fu.due_at).toLocaleDateString()} · {fu.recommendation_reason ?? "Follow-up task"}
                </p>
                {fu.status === "pending" ? (
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() =>
                      startTransition(async () => {
                        await completeFollowupAction({ businessId, followupId: fu.id });
                        router.refresh();
                      })
                    }
                    className="mt-2 rounded-lg border border-[var(--sa-border-strong)] px-2.5 py-1 text-[11px] font-medium text-[var(--sa-ink)]"
                  >
                    Mark Complete
                  </button>
                ) : null}
              </li>
            ))}
            {followups.length === 0 ? (
              <li className="py-4 text-center text-[var(--sa-muted)]">No follow-ups scheduled yet.</li>
            ) : null}
          </ul>
        </Card>

        <Card className="p-5">
          <h2 className="text-sm font-semibold text-[var(--sa-ink)]">
            Recent Classified Replies ({replies.length})
          </h2>
          <ul className="mt-3 space-y-2.5 text-xs">
            {replies.map((r) => (
              <li key={r.id} className="rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/55 p-3">
                <div className="flex items-center justify-between gap-2">
                  <Link href={`/prospects/${r.prospect_id}`} className="font-semibold text-[var(--sa-ink)] hover:underline">
                    {r.prospect_name}
                  </Link>
                  <span className="font-mono text-[10px] text-[var(--sa-muted)]">
                    {new Date(r.occurred_at).toLocaleString()}
                  </span>
                </div>
                <p className="mt-1 text-[var(--sa-ink-secondary)]">{r.summary}</p>
              </li>
            ))}
            {replies.length === 0 ? (
              <li className="py-4 text-center text-[var(--sa-muted)]">No replies logged yet.</li>
            ) : null}
          </ul>
        </Card>
      </div>
    </div>
  );
}
