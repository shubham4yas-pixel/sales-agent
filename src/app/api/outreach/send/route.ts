import { revalidatePath } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import { verifySalesAgentAdminAccess } from "@/lib/auth/admin";
import { UUID_REGEX } from "@/lib/discovery/types";
import { normalizeEditableEmailBody, parseEmailAddressList } from "@/lib/outreach/email-format";
import { dispatchApprovedDraft } from "@/lib/outreach/executor";
import {
  MAX_EMAIL_HTML_LENGTH,
  emailHtmlToPlainText,
  sanitizeEmailHtml,
} from "@/lib/outreach/rich-text";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { JsonValue } from "@/types/database";

const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function POST(request: NextRequest) {
  const access = await verifySalesAgentAdminAccess();
  if (!access.ok) {
    return NextResponse.json({ ok: false, error: access.message }, { status: access.status, headers: NO_STORE });
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    body = parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return NextResponse.json({ ok: false, error: "Malformed JSON body." }, { status: 400, headers: NO_STORE });
  }

  const businessId = typeof body.businessId === "string" ? body.businessId.trim() : "";
  const campaignId = typeof body.campaignId === "string" ? body.campaignId.trim() : "";
  const prospectId = typeof body.prospectId === "string" ? body.prospectId.trim() : "";
  const draftId = typeof body.draftId === "string" ? body.draftId.trim() : "";
  const mode = body.mode === "send_email" ? "send_email" : "confirm_manual_sent";
  const approveAndSend = body.approveAndSend === true;
  const emailProvider =
    body.emailProvider === "gmail" || body.emailProvider === "resend" || body.emailProvider === "auto"
      ? body.emailProvider
      : "auto";

  if (![businessId, campaignId, prospectId, draftId].every((id) => UUID_REGEX.test(id))) {
    return NextResponse.json(
      { ok: false, error: "Valid business, campaign, prospect, and draft IDs are required." },
      { status: 400, headers: NO_STORE },
    );
  }

  const parsedTo = parseEmailAddressList(
    typeof body.recipientEmail === "string" ? body.recipientEmail : null,
    1,
  );
  if (parsedTo.invalid.length > 0) {
    return NextResponse.json(
      { ok: false, message: `Invalid recipient email address: ${parsedTo.invalid[0]}` },
      { status: 400, headers: NO_STORE },
    );
  }
  const parsedCc = parseEmailAddressList(
    typeof body.cc === "string" || Array.isArray(body.cc) ? (body.cc as string | string[]) : null,
    10,
  );
  if (parsedCc.invalid.length > 0) {
    return NextResponse.json(
      { ok: false, message: `Invalid CC email address: ${parsedCc.invalid[0]}` },
      { status: 400, headers: NO_STORE },
    );
  }
  const parsedBcc = parseEmailAddressList(
    typeof body.bcc === "string" || Array.isArray(body.bcc) ? (body.bcc as string | string[]) : null,
    10,
  );
  if (parsedBcc.invalid.length > 0) {
    return NextResponse.json(
      { ok: false, message: `Invalid BCC email address: ${parsedBcc.invalid[0]}` },
      { status: 400, headers: NO_STORE },
    );
  }

  const sanitizedHtmlBody =
    typeof body.htmlBody === "string" && body.htmlBody.trim()
      ? sanitizeEmailHtml(body.htmlBody)
      : null;
  if (sanitizedHtmlBody && sanitizedHtmlBody.length > MAX_EMAIL_HTML_LENGTH) {
    return NextResponse.json(
      { ok: false, message: `Formatted email HTML exceeds ${MAX_EMAIL_HTML_LENGTH.toLocaleString()} characters.` },
      { status: 400, headers: NO_STORE },
    );
  }

  const supabase = await createServerSupabaseClient();
  let resolvedHtmlBody: string | null = sanitizedHtmlBody;

  // Single-step human approval + inline edit persistence when operator clicks Send Email
  if (approveAndSend) {
    const { data: existingDraft, error: draftErr } = await supabase
      .from("sales_outreach_drafts")
      .select("id, subject, body, status")
      .eq("id", draftId)
      .eq("business_id", businessId)
      .eq("campaign_id", campaignId)
      .eq("prospect_id", prospectId)
      .maybeSingle();

    if (draftErr || !existingDraft) {
      return NextResponse.json(
        { ok: false, message: "Draft not found inside this business/campaign." },
        { status: 404, headers: NO_STORE },
      );
    }
    if (existingDraft.status === "copied") {
      return NextResponse.json(
        { ok: false, status: "duplicate_prevented", message: "This message was already sent. Duplicate send blocked." },
        { status: 409, headers: NO_STORE },
      );
    }

    const { data: priorEdits } = await supabase
      .from("sales_activities")
      .select("id, metadata, occurred_at")
      .eq("business_id", businessId)
      .eq("draft_id", existingDraft.id)
      .eq("activity_type", "draft_edited")
      .order("occurred_at", { ascending: false })
      .limit(10);

    const priorEdit = (priorEdits ?? [])[0] ?? null;
    let latestSavedHtml: string | null = null;
    for (const row of priorEdits ?? []) {
      const m =
        row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
          ? (row.metadata as Record<string, unknown>)
          : null;
      if (m && typeof m.body_html === "string" && m.body_html.trim()) {
        latestSavedHtml = sanitizeEmailHtml(m.body_html);
        break;
      }
    }
    if (!resolvedHtmlBody && latestSavedHtml) {
      resolvedHtmlBody = latestSavedHtml;
    }

    const editedSubject =
      typeof body.subject === "string"
        ? body.subject.replace(/[\r\n\0]+/g, " ").trim().slice(0, 200)
        : existingDraft.subject ?? "";
    const editedBody =
      typeof body.body === "string"
        ? normalizeEditableEmailBody(
            body.body.trim()
              ? body.body
              : resolvedHtmlBody
                ? emailHtmlToPlainText(resolvedHtmlBody)
                : "",
          )
        : existingDraft.body;

    if (!editedBody || editedBody.length > 6000) {
      return NextResponse.json(
        { ok: false, message: "Email body must be between 1 and 6,000 characters." },
        { status: 400, headers: NO_STORE },
      );
    }

    const contentChanged =
      editedBody !== existingDraft.body ||
      (editedSubject || null) !== (existingDraft.subject ?? null) ||
      (Boolean(resolvedHtmlBody) && resolvedHtmlBody !== latestSavedHtml);

    if (contentChanged) {
      await supabase.from("sales_activities").insert({
        business_id: businessId,
        campaign_id: campaignId,
        prospect_id: prospectId,
        draft_id: existingDraft.id,
        activity_type: "draft_edited",
        channel: "email",
        summary: "Edited email draft before approving & sending.",
        metadata: {
          ...(!priorEdit
            ? {
                is_first_edit: true,
                original_subject: existingDraft.subject,
                original_body: existingDraft.body,
              }
            : {}),
          ...(resolvedHtmlBody ? { body_html: resolvedHtmlBody } : {}),
          recipient_override: parsedTo.emails[0] ?? null,
          cc: parsedCc.emails,
          bcc: parsedBcc.emails,
        } as unknown as JsonValue,
        created_by: access.user.id,
      });
    }

    const { error: approveErr } = await supabase
      .from("sales_outreach_drafts")
      .update({
        subject: editedSubject || null,
        body: editedBody,
        status: "approved",
        approved_at: new Date().toISOString(),
      })
      .eq("id", existingDraft.id)
      .eq("business_id", businessId)
      .eq("campaign_id", campaignId)
      .eq("prospect_id", prospectId);

    if (approveErr) {
      return NextResponse.json(
        { ok: false, message: "Unable to save and approve edited draft." },
        { status: 500, headers: NO_STORE },
      );
    }
  }

  let adminSupabase = null;
  try {
    adminSupabase = getSupabaseAdminClient();
  } catch {
    adminSupabase = null;
  }

  const result = await dispatchApprovedDraft({
    supabase,
    adminSupabase,
    businessId,
    campaignId,
    prospectId,
    draftId,
    actorUserId: access.user.id,
    mode,
    emailProvider,
    recipientEmailOverride: parsedTo.emails[0] ?? null,
    cc: parsedCc.emails,
    bcc: parsedBcc.emails,
    htmlBody: resolvedHtmlBody,
  });

  if (result.ok) {
    revalidatePath("/outreach");
    revalidatePath("/pipeline");
    revalidatePath("/dashboard");
    revalidatePath("/followups");
    revalidatePath(`/prospects/${prospectId}`);
  }

  return NextResponse.json(result, { status: result.ok ? 200 : 400, headers: NO_STORE });
}
