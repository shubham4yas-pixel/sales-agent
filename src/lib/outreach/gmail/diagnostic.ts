import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import {
  extractEmailAddress,
  extractPlainTextFromGmailPayload,
  getGmailHeader,
  getGmailProfile,
  getGmailThread,
  listGmailHistoryAddedMessages,
} from "./client";
import { getValidGmailAccessToken } from "./store";

const THREAD_ID_REGEX = /^[a-zA-Z0-9_-]{4,64}$/;

export interface DetectedDiagnosticReply {
  gmailMessageId: string;
  gmailThreadId: string;
  from: string;
  subject: string | null;
  receivedAt: string | null;
  snippet: string;
}

export interface GmailReplySyncDiagnosticResult {
  ok: boolean;
  checkedAt: string;
  gmailAddress: string | null;
  storedHistoryId: string | null;
  currentProfileHistoryId: string | null;
  historyApiStatus: "ok" | "expired" | "no_baseline" | "error" | "skipped";
  historyAddedMessageCount: number;
  testThreadId: string | null;
  threadLookupStatus: "not_requested" | "found" | "not_found" | "invalid_id" | "skipped";
  totalMessagesInThread: number;
  inboundRepliesDetected: boolean;
  replies: DetectedDiagnosticReply[];
  sideEffects: "none_read_only";
  message: string;
}

/**
 * Isolated, strictly read-only Gmail reply-sync diagnostic.
 * - Verifies Gmail API profile & History API access without mutating `last_history_id`.
 * - Optionally inspects a designated test thread ID to detect inbound replies.
 * - NEVER reads or modifies prospects, campaigns, drafts, activities, follow-ups, or `sales_gmail_threads`.
 * - NEVER sends any emails.
 */
export async function runGmailReplySyncDiagnostic(input: {
  businessId: string;
  adminUserId: string;
  testThreadId?: string | null;
  adminSupabaseOverride?: SupabaseClient<Database>;
  tokenGetterFn?: typeof getValidGmailAccessToken;
  fetchImpl?: typeof fetch;
}): Promise<GmailReplySyncDiagnosticResult> {
  const checkedAt = new Date().toISOString();
  const rawThreadId = input.testThreadId?.trim() || null;

  if (rawThreadId && !THREAD_ID_REGEX.test(rawThreadId)) {
    return {
      ok: false,
      checkedAt,
      gmailAddress: null,
      storedHistoryId: null,
      currentProfileHistoryId: null,
      historyApiStatus: "skipped",
      historyAddedMessageCount: 0,
      testThreadId: rawThreadId,
      threadLookupStatus: "invalid_id",
      totalMessagesInThread: 0,
      inboundRepliesDetected: false,
      replies: [],
      sideEffects: "none_read_only",
      message: "Invalid Gmail thread ID format. Paste the thread ID from your self-test result.",
    };
  }

  const tokenGetter = input.tokenGetterFn ?? getValidGmailAccessToken;
  const tokenRes = await tokenGetter(input.businessId, {
    adminClientOverride: input.adminSupabaseOverride,
    fetchImpl: input.fetchImpl,
  });

  if (!tokenRes.ok) {
    return {
      ok: false,
      checkedAt,
      gmailAddress: null,
      storedHistoryId: null,
      currentProfileHistoryId: null,
      historyApiStatus: "skipped",
      historyAddedMessageCount: 0,
      testThreadId: rawThreadId,
      threadLookupStatus: "skipped",
      totalMessagesInThread: 0,
      inboundRepliesDetected: false,
      replies: [],
      sideEffects: "none_read_only",
      message: tokenRes.message,
    };
  }

  const { accessToken, gmailAddress, lastHistoryId } = tokenRes;
  const profile = await getGmailProfile(accessToken, input.fetchImpl);
  const currentProfileHistoryId = profile.ok ? profile.historyId : null;

  // 1. Verify Gmail History API access (strictly read-only; never advances stored cursor)
  let historyApiStatus: GmailReplySyncDiagnosticResult["historyApiStatus"] = "no_baseline";
  let historyAddedMessageCount = 0;
  let historyDetail = "";

  if (lastHistoryId) {
    const history = await listGmailHistoryAddedMessages({
      accessToken,
      startHistoryId: lastHistoryId,
      fetchImpl: input.fetchImpl,
    });
    if (history.ok) {
      historyApiStatus = "ok";
      historyAddedMessageCount = history.messageIds.length;
      historyDetail = `History API OK (${historyAddedMessageCount} added message(s) since historyId ${lastHistoryId}).`;
    } else if (history.historyExpired) {
      historyApiStatus = "expired";
      historyDetail = `Stored historyId ${lastHistoryId} expired (HTTP 404). Campaign sync would fall back to tracked threads.`;
    } else {
      historyApiStatus = "error";
      historyDetail = history.message;
    }
  } else {
    historyDetail = "No baseline historyId stored yet; current profile historyId is readable.";
  }

  // 2. Optionally inspect a designated test thread to verify inbound reply detection
  let threadLookupStatus: GmailReplySyncDiagnosticResult["threadLookupStatus"] = "not_requested";
  let totalMessagesInThread = 0;
  const replies: DetectedDiagnosticReply[] = [];

  if (rawThreadId) {
    const thread = await getGmailThread(accessToken, rawThreadId, input.fetchImpl);
    if (!thread) {
      threadLookupStatus = "not_found";
    } else {
      threadLookupStatus = "found";
      totalMessagesInThread = thread.messages.length;
      const connectedLower = gmailAddress.toLowerCase();

      for (const msg of thread.messages) {
        const fromAddr = extractEmailAddress(getGmailHeader(msg, "From"));
        const isSelf = !fromAddr || fromAddr === connectedLower;
        const isDraftOrSent = Boolean(
          msg.labelIds?.includes("DRAFT") || msg.labelIds?.includes("SENT"),
        );
        if (isSelf || isDraftOrSent) continue;

        const subject = getGmailHeader(msg, "Subject");
        const body = extractPlainTextFromGmailPayload(msg.payload) || msg.snippet || "";
        const receivedAt = msg.internalDate
          ? new Date(Number(msg.internalDate)).toISOString()
          : null;

        replies.push({
          gmailMessageId: msg.id,
          gmailThreadId: msg.threadId,
          from: fromAddr,
          subject,
          receivedAt,
          snippet: body.replace(/\s+/g, " ").trim().slice(0, 280),
        });
      }
    }
  }

  const inboundRepliesDetected = replies.length > 0;
  const threadSummary =
    threadLookupStatus === "not_requested"
      ? "No test thread ID provided."
      : threadLookupStatus === "not_found"
        ? `Test thread ${rawThreadId} was not found in ${gmailAddress}.`
        : inboundRepliesDetected
          ? `Detected ${replies.length} inbound reply/replies across ${totalMessagesInThread} message(s) in thread ${rawThreadId}.`
          : `Inspected ${totalMessagesInThread} message(s) in thread ${rawThreadId}; no external reply detected yet.`;

  const overallOk = historyApiStatus !== "error" && threadLookupStatus !== "not_found";

  console.info(
    "[gmail/sync-diagnostic]",
    JSON.stringify({
      ok: overallOk,
      triggered_by: input.adminUserId,
      gmail_address: gmailAddress,
      history_api_status: historyApiStatus,
      history_added_count: historyAddedMessageCount,
      test_thread_id: rawThreadId,
      thread_lookup_status: threadLookupStatus,
      replies_detected: replies.length,
      checked_at: checkedAt,
    }),
  );

  return {
    ok: overallOk,
    checkedAt,
    gmailAddress,
    storedHistoryId: lastHistoryId,
    currentProfileHistoryId,
    historyApiStatus,
    historyAddedMessageCount,
    testThreadId: rawThreadId,
    threadLookupStatus,
    totalMessagesInThread,
    inboundRepliesDetected,
    replies,
    sideEffects: "none_read_only",
    message: `${historyDetail} ${threadSummary} Zero prospect, campaign, draft, activity, or follow-up records were modified.`,
  };
}
