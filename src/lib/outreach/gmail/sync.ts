import type { SupabaseClient } from "@supabase/supabase-js";
import { classifyProspectReply } from "@/lib/agents/reply-intelligence";
import { detectExecutionSchemaCapabilities } from "@/lib/db/schema-capabilities";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import type { Database, JsonValue, SalesGmailThreadRecord } from "@/types/database";
import { suppressContact } from "../suppression";
import { detectGmailBounceDsn, recordEmailTrackingEvent } from "../tracking";
import {
  extractEmailAddress,
  extractPlainTextFromGmailPayload,
  getGmailHeader,
  getGmailMessage,
  getGmailProfile,
  getGmailThread,
  listGmailHistoryAddedMessages,
  type GmailApiMessage,
} from "./client";
import { getValidGmailAccessToken } from "./store";

export interface GmailReplySyncResult {
  ok: boolean;
  mode: "history_incremental" | "tracked_threads_fallback" | "skipped";
  messagesInspected: number;
  repliesMatched: number;
  suppressedCount: number;
  latestHistoryId: string | null;
  message: string;
}

/**
 * Pure matching helper to link an inbound Gmail message strictly to an existing
 * outbound campaign thread without false positives across unrelated inbox mail.
 */
export function matchInboundMessageToThread(
  inbound: GmailApiMessage,
  connectedEmail: string,
  outboundThreads: Array<Pick<SalesGmailThreadRecord, "id" | "business_id" | "campaign_id" | "prospect_id" | "gmail_message_id" | "gmail_thread_id" | "rfc_message_id" | "recipient_email" | "sender_email" | "subject">>,
): {
  matched: Pick<SalesGmailThreadRecord, "id" | "business_id" | "campaign_id" | "prospect_id" | "gmail_message_id" | "gmail_thread_id" | "rfc_message_id" | "recipient_email" | "sender_email" | "subject">;
  matchReason: "thread_id" | "in_reply_to" | "references" | "recipient_email";
} | null {
  const fromAddr = extractEmailAddress(getGmailHeader(inbound, "From"));
  if (!fromAddr || fromAddr === connectedEmail.toLowerCase()) {
    // Never classify self-sent messages or messages missing a sender
    return null;
  }

  // Skip Gmail drafts or sent copies
  if (inbound.labelIds?.includes("DRAFT") || inbound.labelIds?.includes("SENT")) {
    return null;
  }

  // 1. Exact Gmail threadId match (strongest signal)
  const byThread = outboundThreads.find((t) => t.gmail_thread_id === inbound.threadId);
  if (byThread) {
    return { matched: byThread, matchReason: "thread_id" };
  }

  // 2. Exact RFC In-Reply-To / References header match
  const inReplyTo = getGmailHeader(inbound, "In-Reply-To");
  if (inReplyTo) {
    const byReplyTo = outboundThreads.find(
      (t) => t.rfc_message_id && inReplyTo.includes(t.rfc_message_id),
    );
    if (byReplyTo) {
      return { matched: byReplyTo, matchReason: "in_reply_to" };
    }
  }
  const refs = getGmailHeader(inbound, "References");
  if (refs) {
    const byRef = outboundThreads.find(
      (t) => t.rfc_message_id && refs.includes(t.rfc_message_id),
    );
    if (byRef) {
      return { matched: byRef, matchReason: "references" };
    }
  }

  // 3. Narrow subject + sender match (e.g. "Re: <subject>" from exact recipient email; require >= 8 char subject)
  const inboundSubject = (getGmailHeader(inbound, "Subject") ?? "").toLowerCase();
  if (inboundSubject.startsWith("re:")) {
    const bySenderAndSubject = outboundThreads.find((t) => {
      if (t.recipient_email.toLowerCase() !== fromAddr || !t.subject) return false;
      const cleanRef = t.subject.replace(/^(re:\s*)+/i, "").trim().toLowerCase();
      if (cleanRef.length < 8) return false;
      return inboundSubject.includes(cleanRef.slice(0, 24));
    });
    if (bySenderAndSubject) {
      return { matched: bySenderAndSubject, matchReason: "recipient_email" };
    }
  }

  return null;
}

/**
 * Incrementally syncs replies for a connected Gmail account using Gmail History API.
 * Falls back ONLY to polling already-tracked outbound threads if historyId expires (404),
 * never scanning the entire inbox.
 */
export async function syncGmailRepliesForBusiness(input: {
  businessId: string;
  actorUserId?: string | null;
  supabaseOverride?: SupabaseClient<Database>;
  adminSupabaseOverride?: SupabaseClient<Database>;
  fetchImpl?: typeof fetch;
}): Promise<GmailReplySyncResult> {
  let admin: SupabaseClient<Database>;
  try {
    admin = input.adminSupabaseOverride ?? getSupabaseAdminClient();
  } catch {
    return {
      ok: false,
      mode: "skipped",
      messagesInspected: 0,
      repliesMatched: 0,
      suppressedCount: 0,
      latestHistoryId: null,
      message: "SUPABASE_SERVICE_ROLE_KEY is required for Gmail reply sync.",
    };
  }
  const db = input.supabaseOverride ?? admin;

  const tokenRes = await getValidGmailAccessToken(input.businessId, {
    adminClientOverride: admin,
    fetchImpl: input.fetchImpl,
  });
  if (!tokenRes.ok) {
    return {
      ok: false,
      mode: "skipped",
      messagesInspected: 0,
      repliesMatched: 0,
      suppressedCount: 0,
      latestHistoryId: null,
      message: tokenRes.message,
    };
  }

  const { accessToken, gmailAddress } = tokenRes;
  let startHistoryId = tokenRes.lastHistoryId;

  // Load ONLY tracked outbound Gmail threads for this business
  const { data: outboundRows, error: threadsErr } = await db
    .from("sales_gmail_threads")
    .select("*")
    .eq("business_id", input.businessId)
    .eq("direction", "outbound")
    .order("sent_at", { ascending: false })
    .limit(200);

  if (threadsErr) {
    return {
      ok: false,
      mode: "skipped",
      messagesInspected: 0,
      repliesMatched: 0,
      suppressedCount: 0,
      latestHistoryId: startHistoryId,
      message: "Run docs/migrations/004_gmail_integration.sql to enable Gmail reply tracking.",
    };
  }

  const outboundThreads = (outboundRows ?? []) as SalesGmailThreadRecord[];
  const { data: existingInbound } = await db
    .from("sales_gmail_threads")
    .select("gmail_message_id")
    .eq("business_id", input.businessId)
    .eq("direction", "inbound");
  const seenMessageIds = new Set((existingInbound ?? []).map((r) => r.gmail_message_id));
  for (const t of outboundThreads) seenMessageIds.add(t.gmail_message_id);

  // If no baseline historyId yet, snapshot current mailbox cursor cleanly
  if (!startHistoryId) {
    const profile = await getGmailProfile(accessToken, input.fetchImpl);
    if (profile.ok && profile.historyId) {
      startHistoryId = profile.historyId;
      await admin
        .from("sales_gmail_connections")
        .update({
          last_history_id: startHistoryId,
          last_synced_at: new Date().toISOString(),
          last_sync_error: null,
        })
        .eq("business_id", input.businessId);
    }
  }

  if (outboundThreads.length === 0) {
    await admin
      .from("sales_gmail_connections")
      .update({ last_synced_at: new Date().toISOString(), last_sync_error: null })
      .eq("business_id", input.businessId);
    return {
      ok: true,
      mode: "history_incremental",
      messagesInspected: 0,
      repliesMatched: 0,
      suppressedCount: 0,
      latestHistoryId: startHistoryId,
      message: "No sent Gmail campaign threads to track yet.",
    };
  }

  let mode: GmailReplySyncResult["mode"] = "history_incremental";
  let candidateMessages: GmailApiMessage[] = [];
  let latestHistoryId = startHistoryId;

  if (startHistoryId) {
    const history = await listGmailHistoryAddedMessages({
      accessToken,
      startHistoryId,
      fetchImpl: input.fetchImpl,
    });
    if (history.ok) {
      latestHistoryId = history.latestHistoryId;
      const newIds = history.messageIds.filter((id) => !seenMessageIds.has(id)).slice(0, 40);
      const fetched = await Promise.all(
        newIds.map((id) => getGmailMessage(accessToken, id, input.fetchImpl)),
      );
      candidateMessages = fetched.filter((m): m is GmailApiMessage => m !== null);
    } else if (history.historyExpired) {
      mode = "tracked_threads_fallback";
    } else {
      await admin
        .from("sales_gmail_connections")
        .update({ last_sync_error: history.message })
        .eq("business_id", input.businessId);
      return {
        ok: false,
        mode: "history_incremental",
        messagesInspected: 0,
        repliesMatched: 0,
        suppressedCount: 0,
        latestHistoryId,
        message: history.message,
      };
    }
  } else {
    mode = "tracked_threads_fallback";
  }

  if (mode === "tracked_threads_fallback") {
    // Poll ONLY active (non-unsubscribed) tracked campaign threads — NEVER scan full inbox
    const threadIds = Array.from(
      new Set(
        outboundThreads
          .filter((t) => t.status === "sent" || t.status === "replied")
          .slice(0, 25)
          .map((t) => t.gmail_thread_id),
      ),
    );
    for (const tid of threadIds) {
      const thread = await getGmailThread(accessToken, tid, input.fetchImpl);
      if (!thread) continue;
      for (const m of thread.messages) {
        if (!seenMessageIds.has(m.id)) {
          candidateMessages.push(m);
        }
      }
    }
    const profile = await getGmailProfile(accessToken, input.fetchImpl);
    if (profile.ok && profile.historyId) {
      latestHistoryId = profile.historyId;
    }
  }

  const [{ data: business }, caps] = await Promise.all([
    db.from("sales_businesses").select("name").eq("id", input.businessId).maybeSingle(),
    detectExecutionSchemaCapabilities(db, { adminSupabase: admin }),
  ]);
  const senderBusinessName = business?.name ?? "SalesAgent";

  let repliesMatched = 0;
  let suppressedCount = 0;
  let bouncesDetected = 0;

  for (const msg of candidateMessages) {
    if (seenMessageIds.has(msg.id)) continue;

    // 0. Check deterministically for Delivery Status Notification (DSN) bounces BEFORE reply matching
    const bounce = detectGmailBounceDsn(msg);
    if (bounce.isBounce) {
      const bounceThread =
        outboundThreads.find((t) => t.gmail_thread_id === msg.threadId) ??
        (bounce.failedRecipient
          ? outboundThreads.find(
              (t) => t.recipient_email.toLowerCase() === bounce.failedRecipient,
            )
          : undefined);
      if (bounceThread) {
        seenMessageIds.add(msg.id);
        const bouncedAt = msg.internalDate
          ? new Date(Number(msg.internalDate)).toISOString()
          : new Date().toISOString();

        const { error: bounceInsertErr } = await db.from("sales_gmail_threads").insert({
          business_id: input.businessId,
          campaign_id: bounceThread.campaign_id,
          prospect_id: bounceThread.prospect_id,
          draft_id: bounceThread.draft_id,
          direction: "inbound",
          gmail_message_id: msg.id,
          gmail_thread_id: msg.threadId,
          rfc_message_id: getGmailHeader(msg, "Message-ID"),
          sender_email: extractEmailAddress(getGmailHeader(msg, "From")) ?? "mailer-daemon",
          recipient_email: gmailAddress,
          subject: getGmailHeader(msg, "Subject") ?? bounceThread.subject,
          status: "bounced",
          sent_at: bouncedAt,
          replied_at: bouncedAt,
          created_by: input.actorUserId ?? null,
        });
        if (bounceInsertErr?.code === "23505") continue;

        await db
          .from("sales_gmail_threads")
          .update({ status: "bounced", replied_at: bouncedAt })
          .eq("id", bounceThread.id)
          .eq("business_id", input.businessId);

        if (bounceThread.draft_id) {
          await recordEmailTrackingEvent(db, {
            businessId: input.businessId,
            campaignId: bounceThread.campaign_id,
            prospectId: bounceThread.prospect_id,
            draftId: bounceThread.draft_id,
            trackingId: `gmail-${bounceThread.gmail_message_id}`,
            eventType: "bounced",
            clientCategory: "security_scanner",
            isAutomated: true,
            isProxy: false,
            label: "Gmail DSN Bounce",
            explanation: bounce.reason,
            gmailMessageId: bounceThread.gmail_message_id,
            gmailThreadId: bounceThread.gmail_thread_id,
            provider: "gmail",
            providerEventId: msg.id,
            occurredAt: bouncedAt,
            respectOptOut: false,
          });
        }

        await suppressContact(db, {
          businessId: input.businessId,
          campaignId: bounceThread.campaign_id,
          prospectId: bounceThread.prospect_id,
          email: bounce.failedRecipient ?? bounceThread.recipient_email,
          reason: "bounced",
          source: "gmail_bounce_dsn",
          notes: bounce.reason,
          actorUserId: input.actorUserId ?? null,
        });
        bouncesDetected++;
        suppressedCount++;
        continue;
      }
      // Unmatched DSN bounce (not one of our tracked outbound messages) — skip!
      continue;
    }

    const match = matchInboundMessageToThread(msg, gmailAddress, outboundThreads);
    if (!match) continue;

    seenMessageIds.add(msg.id);
    const senderAddr = extractEmailAddress(getGmailHeader(msg, "From")) ?? match.matched.recipient_email;
    const subject = getGmailHeader(msg, "Subject") ?? match.matched.subject;
    const bodyText = extractPlainTextFromGmailPayload(msg.payload) || msg.snippet || "";
    if (!bodyText.trim()) continue;

    const { data: prospect } = await db
      .from("sales_prospects")
      .select("id, business_name, normalized_domain, public_email")
      .eq("id", match.matched.prospect_id)
      .eq("business_id", input.businessId)
      .maybeSingle();
    if (!prospect) continue;

    const classified = await classifyProspectReply({
      replyBody: bodyText,
      replySubject: subject,
      prospectName: prospect.business_name,
      senderBusinessName,
      channel: "email",
    });

    const receivedAt = msg.internalDate
      ? new Date(Number(msg.internalDate)).toISOString()
      : new Date().toISOString();

    // Persist inbound message record (deduplicated via unique business_id + gmail_message_id)
    const { error: inboundInsertErr } = await db.from("sales_gmail_threads").insert({
      business_id: input.businessId,
      campaign_id: match.matched.campaign_id,
      prospect_id: match.matched.prospect_id,
      direction: "inbound",
      gmail_message_id: msg.id,
      gmail_thread_id: msg.threadId,
      rfc_message_id: getGmailHeader(msg, "Message-ID"),
      sender_email: senderAddr,
      recipient_email: gmailAddress,
      subject,
      status: classified.classification === "unsubscribed" ? "unsubscribed" : "replied",
      sent_at: receivedAt,
      replied_at: receivedAt,
      created_by: input.actorUserId ?? null,
    });
    if (inboundInsertErr?.code === "23505") {
      // Another concurrent sync already processed this inbound Gmail message
      continue;
    }

    await db
      .from("sales_gmail_threads")
      .update({
        status: classified.classification === "unsubscribed" ? "unsubscribed" : "replied",
        replied_at: receivedAt,
      })
      .eq("id", match.matched.id)
      .eq("business_id", input.businessId);

    // Handle suppression & follow-up halting
    if (classified.suppressContact) {
      suppressedCount++;
      await suppressContact(db, {
        businessId: input.businessId,
        campaignId: match.matched.campaign_id,
        prospectId: match.matched.prospect_id,
        email: senderAddr,
        domain: prospect.normalized_domain,
        reason: classified.classification === "unsubscribed" ? "unsubscribed" : "not_interested",
        source: "gmail_reply_sync",
        notes: classified.rationale,
        actorUserId: input.actorUserId ?? null,
      });
    } else if (classified.haltFollowups) {
      await db
        .from("sales_followups")
        .update({
          status: "cancelled",
          outcome_notes: `Halted automatically after Gmail reply (${classified.classification}).`,
        })
        .eq("business_id", input.businessId)
        .eq("prospect_id", match.matched.prospect_id)
        .in("status", ["pending", "rescheduled"]);
    }

    if (classified.classification === "meeting_requested") {
      await db
        .from("sales_prospects")
        .update({ pipeline_stage: "demo_scheduled" })
        .eq("id", prospect.id)
        .eq("business_id", input.businessId);
    } else if (
      classified.classification === "interested" ||
      classified.classification === "needs_more_info"
    ) {
      await db
        .from("sales_prospects")
        .update({ pipeline_stage: "responded" })
        .eq("id", prospect.id)
        .eq("business_id", input.businessId);
    }

    if (caps.migration003Applied) {
      await db.from("sales_conversation_replies").insert({
        business_id: input.businessId,
        campaign_id: match.matched.campaign_id,
        prospect_id: prospect.id,
        channel: "email",
        sender_address: senderAddr,
        subject,
        body: bodyText.slice(0, 6000),
        classification: classified.classification,
        confidence: classified.confidence,
        rationale: classified.rationale,
        objections: classified.objections as unknown as JsonValue,
        recommended_next_action: classified.recommendedNextAction,
        suggested_followup_draft: classified.suggestedFollowupDraft,
        followups_halted: classified.haltFollowups,
        received_at: receivedAt,
        classified_by: classified.classifiedBy,
        created_by: input.actorUserId ?? null,
      });
    }

    await db.from("sales_activities").insert({
      business_id: input.businessId,
      campaign_id: match.matched.campaign_id,
      prospect_id: prospect.id,
      activity_type: "response_received",
      channel: "email",
      summary: `Gmail reply from ${senderAddr} classified as ${classified.classification.replace(/_/g, " ")} (${classified.confidence}). ${classified.recommendedNextAction}`,
      metadata: {
        provider: "gmail",
        gmail_message_id: msg.id,
        gmail_thread_id: msg.threadId,
        match_reason: match.matchReason,
        classification: classified.classification,
        confidence: classified.confidence,
        objections: classified.objections,
        followups_halted: classified.haltFollowups,
        reply_excerpt: bodyText.slice(0, 400),
      } as unknown as JsonValue,
      created_by: input.actorUserId ?? null,
      occurred_at: receivedAt,
    });

    // Generate suggested threaded follow-up draft for human approval (never auto-sent!)
    if (classified.suggestedFollowupDraft && !classified.suppressContact) {
      await db.from("sales_outreach_drafts").insert({
        business_id: input.businessId,
        campaign_id: match.matched.campaign_id,
        prospect_id: prospect.id,
        channel: "email",
        approach: "follow_up",
        subject: subject
          ? `Re: ${subject.replace(/^(re:\s*)+/i, "")}`
          : `Re: ${prospect.business_name}`,
        body: classified.suggestedFollowupDraft,
        verified_detail_referenced: `Gmail thread ${msg.threadId} reply`,
        business_capability_referenced: "Reply Intelligence",
        status: "draft",
        ai_model: classified.model,
        prompt_tokens: classified.promptTokens,
        completion_tokens: classified.completionTokens,
        estimated_cost_usd: classified.estimatedCostUsd,
        created_by: input.actorUserId ?? null,
      });
    }

    repliesMatched++;
  }

  await admin
    .from("sales_gmail_connections")
    .update({
      last_history_id: latestHistoryId,
      last_synced_at: new Date().toISOString(),
      last_sync_error: null,
    })
    .eq("business_id", input.businessId);

  return {
    ok: true,
    mode,
    messagesInspected: candidateMessages.length,
    repliesMatched,
    suppressedCount,
    latestHistoryId,
    message:
      repliesMatched > 0 || bouncesDetected > 0
        ? `Synced ${repliesMatched} new reply/replies and ${bouncesDetected} bounce(s) (${suppressedCount} suppressed) via ${mode === "history_incremental" ? "Gmail History API" : "tracked thread fallback"}.`
        : `Checked ${candidateMessages.length} message(s); no new campaign replies or bounces found.`,
  };
}
