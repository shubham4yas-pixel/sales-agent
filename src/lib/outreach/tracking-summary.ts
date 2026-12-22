import type { SalesActivityRecord, SalesGmailThreadRecord } from "@/types/database";

export type EmailDeliveryState =
  | "submitted_gmail_api"
  | "submitted_resend_api"
  | "delivered_verified"
  | "bounced"
  | "manual_sent"
  | "not_sent";

export interface EmailTrackingTimelineEvent {
  id: string;
  eventType:
    | "sent"
    | "delivered"
    | "opened"
    | "opened_proxy"
    | "opened_automated"
    | "clicked"
    | "clicked_scanner"
    | "replied"
    | "bounced"
    | "unsubscribed";
  label: string;
  detail: string | null;
  url: string | null;
  occurredAt: string;
  automated: boolean;
  proxy: boolean;
}

export interface EmailTrackingSummary {
  draftId: string;
  trackingId: string | null;
  trackingEnabled: boolean;
  linksTrackedCount: number;
  provider: string | null;
  senderEmail: string | null;
  recipientEmail: string | null;
  gmailMessageId: string | null;
  gmailThreadId: string | null;
  sentAt: string | null;
  deliveryState: EmailDeliveryState;
  deliveryLabel: string;
  deliveryNote: string;
  deliveredAt: string | null;
  humanOpenCount: number;
  proxyOpenCount: number;
  automatedOpenCount: number;
  firstOpenedAt: string | null;
  lastOpenedAt: string | null;
  lastOpenLabel: string | null;
  clickCount: number;
  scannerClickCount: number;
  firstClickedAt: string | null;
  lastClickedAt: string | null;
  clickedUrls: string[];
  repliedAt: string | null;
  bouncedAt: string | null;
  bounceReason: string | null;
  unsubscribedAt: string | null;
  events: EmailTrackingTimelineEvent[];
}

export interface ProspectEmailTrackingRollup {
  sentCount: number;
  deliveredVerifiedCount: number;
  humanOpenCount: number;
  proxyOpenCount: number;
  automatedOpenCount: number;
  clickCount: number;
  scannerClickCount: number;
  repliedCount: number;
  bouncedCount: number;
  lastEventAt: string | null;
  summaries: EmailTrackingSummary[];
}

function asMeta(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

function pickEarlier(current: string | null, candidate: string): string {
  if (!current) return candidate;
  return Date.parse(candidate) < Date.parse(current) ? candidate : current;
}

function pickLater(current: string | null, candidate: string): string {
  if (!current) return candidate;
  return Date.parse(candidate) > Date.parse(current) ? candidate : current;
}

/**
 * Aggregates per-draft and per-prospect email tracking state from existing
 * `sales_activities` (migration 001) and `sales_gmail_threads` (migration 004).
 * Clearly separates Gmail API submission from verified SMTP delivery, and
 * separates likely-human opens from image-proxy and automated scanner fetches.
 */
export function buildEmailTrackingSummaries(input: {
  activities: Array<Pick<SalesActivityRecord, "id" | "draft_id" | "activity_type" | "summary" | "metadata" | "occurred_at">>;
  gmailThreads?: Array<Pick<SalesGmailThreadRecord, "draft_id" | "direction" | "gmail_message_id" | "gmail_thread_id" | "sender_email" | "recipient_email" | "status" | "sent_at" | "replied_at">>;
}): {
  byDraftId: Record<string, EmailTrackingSummary>;
  rollup: ProspectEmailTrackingRollup;
} {
  const byDraft = new Map<string, EmailTrackingSummary>();

  const getOrCreate = (draftId: string): EmailTrackingSummary => {
    let existing = byDraft.get(draftId);
    if (!existing) {
      existing = {
        draftId,
        trackingId: null,
        trackingEnabled: false,
        linksTrackedCount: 0,
        provider: null,
        senderEmail: null,
        recipientEmail: null,
        gmailMessageId: null,
        gmailThreadId: null,
        sentAt: null,
        deliveryState: "not_sent",
        deliveryLabel: "Not sent",
        deliveryNote: "",
        deliveredAt: null,
        humanOpenCount: 0,
        proxyOpenCount: 0,
        automatedOpenCount: 0,
        firstOpenedAt: null,
        lastOpenedAt: null,
        lastOpenLabel: null,
        clickCount: 0,
        scannerClickCount: 0,
        firstClickedAt: null,
        lastClickedAt: null,
        clickedUrls: [],
        repliedAt: null,
        bouncedAt: null,
        bounceReason: null,
        unsubscribedAt: null,
        events: [],
      };
      byDraft.set(draftId, existing);
    }
    return existing;
  };

  // Seed outbound Gmail thread metadata first
  const threadToDraft = new Map<string, string>();
  for (const t of input.gmailThreads ?? []) {
    if (t.direction === "outbound" && t.draft_id) {
      threadToDraft.set(t.gmail_thread_id, t.draft_id);
      const s = getOrCreate(t.draft_id);
      s.provider = s.provider ?? "gmail";
      s.gmailMessageId = s.gmailMessageId ?? t.gmail_message_id;
      s.gmailThreadId = s.gmailThreadId ?? t.gmail_thread_id;
      s.senderEmail = s.senderEmail ?? t.sender_email;
      s.recipientEmail = s.recipientEmail ?? t.recipient_email;
      s.sentAt = s.sentAt ?? t.sent_at;
      if (s.deliveryState === "not_sent") {
        s.deliveryState = "submitted_gmail_api";
        s.deliveryLabel = "Submitted via Gmail API";
        s.deliveryNote = "Gmail accepted the send request. Gmail API does not report SMTP delivery confirmation.";
      }
      if (t.status === "replied" && t.replied_at) {
        s.repliedAt = pickLater(s.repliedAt, t.replied_at);
      } else if (t.status === "bounced") {
        s.deliveryState = "bounced";
        s.deliveryLabel = "Bounced";
        s.bouncedAt = s.bouncedAt ?? t.replied_at ?? t.sent_at;
      } else if (t.status === "unsubscribed" && t.replied_at) {
        s.unsubscribedAt = pickLater(s.unsubscribedAt, t.replied_at);
      }
    }
  }

  // Process activities chronologically
  const sorted = [...input.activities].sort(
    (a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at),
  );

  for (const act of sorted) {
    const meta = asMeta(act.metadata);
    let draftId = act.draft_id;
    if (!draftId && typeof meta.gmail_thread_id === "string") {
      draftId = threadToDraft.get(meta.gmail_thread_id) ?? null;
    }
    if (!draftId) continue;

    if (act.activity_type === "outreach_logged") {
      const s = getOrCreate(draftId);
      const provider = typeof meta.provider === "string" ? meta.provider : null;
      s.provider = provider ?? s.provider;
      s.senderEmail = typeof meta.sender_email === "string" ? meta.sender_email : s.senderEmail;
      s.recipientEmail = typeof meta.recipient === "string" ? meta.recipient : s.recipientEmail;
      s.gmailMessageId =
        typeof meta.provider_message_id === "string" && provider === "gmail"
          ? meta.provider_message_id
          : s.gmailMessageId;
      s.gmailThreadId = typeof meta.gmail_thread_id === "string" ? meta.gmail_thread_id : s.gmailThreadId;
      s.trackingId = typeof meta.tracking_id === "string" ? meta.tracking_id : s.trackingId;
      s.trackingEnabled = Boolean(meta.tracking_enabled || s.trackingId);
      s.linksTrackedCount =
        typeof meta.links_tracked_count === "number" ? meta.links_tracked_count : s.linksTrackedCount;
      s.sentAt = s.sentAt ?? act.occurred_at;

      if (s.gmailThreadId) threadToDraft.set(s.gmailThreadId, draftId);

      if (provider === "gmail") {
        if (s.deliveryState === "not_sent") {
          s.deliveryState = "submitted_gmail_api";
          s.deliveryLabel = "Submitted via Gmail API";
          s.deliveryNote = "Accepted by Gmail API. Delivery receipt is not provided by Gmail API.";
        }
      } else if (provider === "resend") {
        if (s.deliveryState === "not_sent") {
          s.deliveryState = "submitted_resend_api";
          s.deliveryLabel = "Submitted via Resend API";
          s.deliveryNote = "Awaiting Resend webhook delivery confirmation.";
        }
      } else if (s.deliveryState === "not_sent") {
        s.deliveryState = "manual_sent";
        s.deliveryLabel = "Marked Sent Manually";
        s.deliveryNote = "Logged manually outside SalesAgent sending API.";
      }

      s.events.push({
        id: act.id,
        eventType: "sent",
        label:
          provider === "gmail"
            ? "Submitted via Gmail API"
            : provider === "resend"
              ? "Submitted via Resend API"
              : "Marked sent manually",
        detail:
          provider === "gmail"
            ? `Accepted by Gmail API (delivery not confirmed)${s.gmailThreadId ? ` · thread ${s.gmailThreadId}` : ""}`
            : act.summary,
        url: null,
        occurredAt: act.occurred_at,
        automated: false,
        proxy: false,
      });
      continue;
    }

    if (act.activity_type === "response_received") {
      const s = getOrCreate(draftId);
      s.repliedAt = pickLater(s.repliedAt, act.occurred_at);
      s.events.push({
        id: act.id,
        eventType: "replied",
        label: "Reply received",
        detail: typeof meta.classification === "string"
          ? `Classified as ${meta.classification.replace(/_/g, " ")}`
          : act.summary,
        url: null,
        occurredAt: act.occurred_at,
        automated: false,
        proxy: false,
      });
      continue;
    }

    if (act.activity_type === "note" && meta.event_kind === "email_tracking") {
      const s = getOrCreate(draftId);
      const tType = typeof meta.tracking_event_type === "string" ? meta.tracking_event_type : "";
      const label = typeof meta.label === "string" ? meta.label : tType;
      const explanation = typeof meta.explanation === "string" ? meta.explanation : null;
      const targetUrl = typeof meta.target_url === "string" ? meta.target_url : null;
      const isAutomated = Boolean(meta.is_automated);
      const isProxy = Boolean(meta.is_proxy);

      if (tType === "opened") {
        s.humanOpenCount++;
        s.firstOpenedAt = pickEarlier(s.firstOpenedAt, act.occurred_at);
        s.lastOpenedAt = pickLater(s.lastOpenedAt, act.occurred_at);
        s.lastOpenLabel = label;
        s.events.push({
          id: act.id,
          eventType: "opened",
          label: "Opened (likely human)",
          detail: explanation,
          url: null,
          occurredAt: act.occurred_at,
          automated: false,
          proxy: false,
        });
      } else if (tType === "opened_proxy") {
        s.proxyOpenCount++;
        s.firstOpenedAt = pickEarlier(s.firstOpenedAt, act.occurred_at);
        s.lastOpenedAt = pickLater(s.lastOpenedAt, act.occurred_at);
        s.lastOpenLabel = label;
        s.events.push({
          id: act.id,
          eventType: "opened_proxy",
          label: `Image loaded via ${label}`,
          detail: explanation,
          url: null,
          occurredAt: act.occurred_at,
          automated: false,
          proxy: true,
        });
      } else if (tType === "opened_automated") {
        s.automatedOpenCount++;
        s.events.push({
          id: act.id,
          eventType: "opened_automated",
          label: `Automated fetch (${label})`,
          detail: explanation,
          url: null,
          occurredAt: act.occurred_at,
          automated: true,
          proxy: isProxy,
        });
      } else if (tType === "clicked") {
        s.clickCount++;
        s.firstClickedAt = pickEarlier(s.firstClickedAt, act.occurred_at);
        s.lastClickedAt = pickLater(s.lastClickedAt, act.occurred_at);
        if (targetUrl && !s.clickedUrls.includes(targetUrl)) {
          s.clickedUrls.push(targetUrl);
        }
        s.events.push({
          id: act.id,
          eventType: "clicked",
          label: "Link clicked (likely human)",
          detail: explanation,
          url: targetUrl,
          occurredAt: act.occurred_at,
          automated: false,
          proxy: false,
        });
      } else if (tType === "clicked_scanner") {
        s.scannerClickCount++;
        s.events.push({
          id: act.id,
          eventType: "clicked_scanner",
          label: `Automated link scan (${label})`,
          detail: explanation,
          url: targetUrl,
          occurredAt: act.occurred_at,
          automated: true,
          proxy: false,
        });
      } else if (tType === "delivered") {
        s.deliveryState = "delivered_verified";
        s.deliveryLabel = "Delivered (verified)";
        s.deliveryNote = "Confirmed by email provider webhook.";
        s.deliveredAt = s.deliveredAt ? pickEarlier(s.deliveredAt, act.occurred_at) : act.occurred_at;
        s.events.push({
          id: act.id,
          eventType: "delivered",
          label: "Delivered (verified)",
          detail: explanation ?? act.summary,
          url: null,
          occurredAt: act.occurred_at,
          automated: false,
          proxy: false,
        });
      } else if (tType === "bounced") {
        s.deliveryState = "bounced";
        s.deliveryLabel = "Bounced (DSN)";
        s.deliveryNote = explanation ?? "Delivery Status Notification bounce received.";
        s.bouncedAt = s.bouncedAt ? pickEarlier(s.bouncedAt, act.occurred_at) : act.occurred_at;
        s.bounceReason = explanation ?? s.bounceReason;
        s.events.push({
          id: act.id,
          eventType: "bounced",
          label: "Bounced (DSN)",
          detail: explanation,
          url: null,
          occurredAt: act.occurred_at,
          automated: isAutomated,
          proxy: false,
        });
      }
    }
  }

  // Sort events newest-first inside each summary & compute rollup
  const summaries: EmailTrackingSummary[] = [];
  const byDraftId: Record<string, EmailTrackingSummary> = {};
  let lastEventAt: string | null = null;

  for (const [id, summary] of byDraft.entries()) {
    summary.events.sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt));
    if (summary.events[0]) {
      lastEventAt = pickLater(lastEventAt, summary.events[0].occurredAt);
    }
    byDraftId[id] = summary;
    summaries.push(summary);
  }

  summaries.sort((a, b) => Date.parse(b.sentAt ?? "0") - Date.parse(a.sentAt ?? "0"));

  return {
    byDraftId,
    rollup: {
      sentCount: summaries.filter((s) => s.deliveryState !== "not_sent").length,
      deliveredVerifiedCount: summaries.filter((s) => s.deliveryState === "delivered_verified").length,
      humanOpenCount: summaries.reduce((acc, s) => acc + s.humanOpenCount, 0),
      proxyOpenCount: summaries.reduce((acc, s) => acc + s.proxyOpenCount, 0),
      automatedOpenCount: summaries.reduce((acc, s) => acc + s.automatedOpenCount, 0),
      clickCount: summaries.reduce((acc, s) => acc + s.clickCount, 0),
      scannerClickCount: summaries.reduce((acc, s) => acc + s.scannerClickCount, 0),
      repliedCount: summaries.filter((s) => Boolean(s.repliedAt)).length,
      bouncedCount: summaries.filter((s) => s.deliveryState === "bounced").length,
      lastEventAt,
      summaries,
    },
  };
}
