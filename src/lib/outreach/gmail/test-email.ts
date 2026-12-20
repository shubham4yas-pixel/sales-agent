import type { SupabaseClient } from "@supabase/supabase-js";
import { detectExecutionSchemaCapabilities } from "@/lib/db/schema-capabilities";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import type { Database, JsonValue } from "@/types/database";
import { getGmailSendAsSignature, sendGmailMessage } from "./client";
import { getValidGmailAccessToken } from "./store";

export const GMAIL_SELF_TEST_SUBJECT = "SalesAgent Gmail Integration Test";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface GmailSelfTestResult {
  ok: boolean;
  subject: string;
  recipient: string;
  sender: string | null;
  gmailMessageId: string | null;
  gmailThreadId: string | null;
  signatureApplied: boolean;
  signatureStatus: "applied" | "already_present_or_empty" | "unavailable";
  testedAt: string;
  auditRecorded: "agent_logs" | "server_log";
  message: string;
  errorCode?:
    | "confirmation_required"
    | "invalid_recipient"
    | "unconfigured"
    | "not_connected"
    | "revoked"
    | "send_failed";
}

export function buildGmailSelfTestBody(input: {
  senderEmail: string;
  recipientEmail: string;
  businessName: string | null;
  adminEmail: string;
  testedAt: string;
}): string {
  const businessLine = input.businessName ? `Workspace business: ${input.businessName}\n` : "";
  return [
    "This is an automated self-test email from SalesAgent.",
    "",
    "Purpose: Verify that the Gmail OAuth 2.0 integration can send emails.",
    `Connected sender: ${input.senderEmail}`,
    `Recipient: ${input.recipientEmail}`,
    `Triggered by admin: ${input.adminEmail}`,
    businessLine.trimEnd(),
    `Sent at (UTC): ${input.testedAt}`,
    "",
    "Isolation notice: This self-test did not read, modify, or create any prospect, campaign, outreach draft, or prospect outreach event.",
    "",
    "If you received this message, your SalesAgent Gmail OAuth sending integration is working properly.",
  ]
    .filter((line) => line !== undefined)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
}

function tryGetAdmin(override?: SupabaseClient<Database> | null): SupabaseClient<Database> | null {
  if (override !== undefined) return override;
  try {
    return getSupabaseAdminClient();
  } catch {
    return null;
  }
}

/**
 * Sends a clearly labelled self-test email via the existing Gmail OAuth integration.
 * Strict guarantees:
 *   - Requires explicit `confirmed === true`.
 *   - NEVER reads or writes prospects, campaigns, drafts, activities, follow-ups, or Gmail campaign threads.
 *   - Records a non-secret test result (server audit log + `sales_agent_logs` when migration 003 exists, with null campaign_id and prospect_id).
 */
export async function sendGmailSelfTestEmail(input: {
  businessId: string;
  businessName?: string | null;
  adminUserId: string;
  adminEmail: string;
  recipientEmail: string;
  confirmed: boolean;
  adminSupabaseOverride?: SupabaseClient<Database> | null;
  tokenGetterFn?: typeof getValidGmailAccessToken;
  signatureGetterFn?: typeof getGmailSendAsSignature;
  gmailSenderFn?: typeof sendGmailMessage;
}): Promise<GmailSelfTestResult> {
  const testedAt = new Date().toISOString();
  const recipient = input.recipientEmail.trim().toLowerCase();

  if (input.confirmed !== true) {
    return {
      ok: false,
      subject: GMAIL_SELF_TEST_SUBJECT,
      recipient,
      sender: null,
      gmailMessageId: null,
      gmailThreadId: null,
      signatureApplied: false,
      signatureStatus: "unavailable",
      testedAt,
      auditRecorded: "server_log",
      errorCode: "confirmation_required",
      message: "Explicit confirmation is required before sending a test email.",
    };
  }

  if (!recipient || recipient.length > 254 || !EMAIL_PATTERN.test(recipient)) {
    return {
      ok: false,
      subject: GMAIL_SELF_TEST_SUBJECT,
      recipient,
      sender: null,
      gmailMessageId: null,
      gmailThreadId: null,
      signatureApplied: false,
      signatureStatus: "unavailable",
      testedAt,
      auditRecorded: "server_log",
      errorCode: "invalid_recipient",
      message: "Enter a valid recipient email address.",
    };
  }

  const admin = tryGetAdmin(input.adminSupabaseOverride);
  const tokenGetter = input.tokenGetterFn ?? getValidGmailAccessToken;
  const tokenRes = await tokenGetter(input.businessId, {
    adminClientOverride: admin ?? undefined,
  });

  if (!tokenRes.ok) {
    const auditRecorded = await recordSelfTestAudit({
      admin,
      businessId: input.businessId,
      adminUserId: input.adminUserId,
      ok: false,
      sender: null,
      recipient,
      gmailMessageId: null,
      gmailThreadId: null,
      testedAt,
      errorMessage: tokenRes.message,
    });
    return {
      ok: false,
      subject: GMAIL_SELF_TEST_SUBJECT,
      recipient,
      sender: null,
      gmailMessageId: null,
      gmailThreadId: null,
      signatureApplied: false,
      signatureStatus: "unavailable",
      testedAt,
      auditRecorded,
      errorCode:
        tokenRes.code === "unconfigured"
          ? "unconfigured"
          : tokenRes.code === "revoked"
            ? "revoked"
            : "not_connected",
      message: tokenRes.message,
    };
  }

  // Fetch the user's configured Gmail signature (read-only via existing gmail.readonly scope)
  let htmlSignature: string | null = null;
  let plainSignature: string | null = null;
  let fromDisplayName: string | null = null;
  let signatureStatus: GmailSelfTestResult["signatureStatus"] = "unavailable";
  try {
    const sigGetter = input.signatureGetterFn ?? getGmailSendAsSignature;
    const sigRes = await sigGetter(tokenRes.accessToken, tokenRes.gmailAddress);
    if (sigRes.ok) {
      htmlSignature = sigRes.signature.htmlSignature;
      plainSignature = sigRes.signature.plainTextSignature;
      fromDisplayName = sigRes.signature.displayName;
      signatureStatus = htmlSignature || plainSignature ? "applied" : "already_present_or_empty";
    }
  } catch {
    signatureStatus = "unavailable";
  }

  const body = buildGmailSelfTestBody({
    senderEmail: tokenRes.gmailAddress,
    recipientEmail: recipient,
    businessName: input.businessName ?? null,
    adminEmail: input.adminEmail,
    testedAt,
  });

  const senderFn = input.gmailSenderFn ?? sendGmailMessage;
  const sendRes = await senderFn({
    accessToken: tokenRes.accessToken,
    from: tokenRes.gmailAddress,
    fromDisplayName,
    to: recipient,
    subject: GMAIL_SELF_TEST_SUBJECT,
    text: body,
    plainSignature,
    htmlSignature,
    replyTo: tokenRes.gmailAddress,
  });

  if (!sendRes.ok) {
    const auditRecorded = await recordSelfTestAudit({
      admin,
      businessId: input.businessId,
      adminUserId: input.adminUserId,
      ok: false,
      sender: tokenRes.gmailAddress,
      recipient,
      gmailMessageId: null,
      gmailThreadId: null,
      testedAt,
      errorMessage: sendRes.message,
    });
    return {
      ok: false,
      subject: GMAIL_SELF_TEST_SUBJECT,
      recipient,
      sender: tokenRes.gmailAddress,
      gmailMessageId: null,
      gmailThreadId: null,
      signatureApplied: false,
      signatureStatus,
      testedAt,
      auditRecorded,
      errorCode: "send_failed",
      message: sendRes.message,
    };
  }

  const signatureApplied = Boolean(sendRes.signatureAppended);
  if (signatureStatus === "applied" && !signatureApplied) {
    signatureStatus = "already_present_or_empty";
  }

  const auditRecorded = await recordSelfTestAudit({
    admin,
    businessId: input.businessId,
    adminUserId: input.adminUserId,
    ok: true,
    sender: tokenRes.gmailAddress,
    recipient,
    gmailMessageId: sendRes.messageId,
    gmailThreadId: sendRes.threadId,
    testedAt,
    errorMessage: null,
  });

  return {
    ok: true,
    subject: GMAIL_SELF_TEST_SUBJECT,
    recipient,
    sender: tokenRes.gmailAddress,
    gmailMessageId: sendRes.messageId,
    gmailThreadId: sendRes.threadId,
    signatureApplied,
    signatureStatus,
    testedAt,
    auditRecorded,
    message: `Test email sent from ${tokenRes.gmailAddress} to ${recipient} (message ID: ${sendRes.messageId}${signatureApplied ? ", Gmail signature appended" : ""}).`,
  };
}

async function recordSelfTestAudit(input: {
  admin: SupabaseClient<Database> | null;
  businessId: string;
  adminUserId: string;
  ok: boolean;
  sender: string | null;
  recipient: string;
  gmailMessageId: string | null;
  gmailThreadId: string | null;
  testedAt: string;
  errorMessage: string | null;
}): Promise<"agent_logs" | "server_log"> {
  const safeMeta = {
    event: "gmail_self_test",
    ok: input.ok,
    sender: input.sender,
    recipient: input.recipient,
    subject: GMAIL_SELF_TEST_SUBJECT,
    gmail_message_id: input.gmailMessageId,
    gmail_thread_id: input.gmailThreadId,
    tested_at: input.testedAt,
    triggered_by: input.adminUserId,
    error: input.errorMessage,
  };

  // Never logs access/refresh tokens or secrets
  console.info("[gmail/self-test]", JSON.stringify(safeMeta));

  if (input.admin) {
    try {
      const caps = await detectExecutionSchemaCapabilities(input.admin, {
        adminSupabase: input.admin,
      });
      if (caps.migration003Applied) {
        const { error } = await input.admin.from("sales_agent_logs").insert({
          business_id: input.businessId,
          campaign_id: null,
          prospect_id: null,
          job_id: null,
          agent_type: "gmail_self_test",
          level: input.ok ? "info" : "error",
          message: input.ok
            ? `Gmail self-test email sent to ${input.recipient} (msg: ${input.gmailMessageId}).`
            : `Gmail self-test failed for ${input.recipient}: ${input.errorMessage ?? "unknown error"}`,
          metadata: safeMeta as unknown as JsonValue,
        });
        if (!error) return "agent_logs";
      }
    } catch {
      // Non-fatal fallback to structured server log
    }
  }

  return "server_log";
}
