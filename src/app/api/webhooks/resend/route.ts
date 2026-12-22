import { NextRequest, NextResponse } from "next/server";
import { detectExecutionSchemaCapabilities } from "@/lib/db/schema-capabilities";
import { verifyResendWebhookSignature } from "@/lib/outreach/email-provider";
import { suppressContact } from "@/lib/outreach/suppression";
import { recordEmailTrackingEvent } from "@/lib/outreach/tracking";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import type { JsonValue } from "@/types/database";

const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  const verified = verifyResendWebhookSignature({
    rawBody,
    svixId: request.headers.get("svix-id"),
    svixTimestamp: request.headers.get("svix-timestamp"),
    svixSignature: request.headers.get("svix-signature"),
  });

  if (!verified) {
    return NextResponse.json(
      { ok: false, error: "Invalid or unconfigured webhook signature." },
      { status: 401, headers: NO_STORE },
    );
  }

  let event: { type?: string; data?: { email_id?: string; to?: string[]; tags?: Record<string, string> } };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ ok: false, error: "Malformed JSON payload." }, { status: 400, headers: NO_STORE });
  }

  let supabase;
  try {
    supabase = getSupabaseAdminClient();
  } catch {
    return NextResponse.json({ ok: false, error: "Database service unavailable." }, { status: 503, headers: NO_STORE });
  }

  const caps = await detectExecutionSchemaCapabilities(supabase);
  const emailId = event.data?.email_id;
  if (!emailId || !caps.migration003Applied) {
    return NextResponse.json({ ok: true, ignored: true }, { status: 200, headers: NO_STORE });
  }

  const { data: msg } = await supabase
    .from("sales_outreach_messages")
    .select("*")
    .eq("provider", "resend")
    .eq("provider_message_id", emailId)
    .maybeSingle();

  if (!msg) {
    return NextResponse.json({ ok: true, matched: false }, { status: 200, headers: NO_STORE });
  }

  const eventType = event.type ?? "";
  let mappedEvent: string | null = null;
  if (eventType === "email.delivered") mappedEvent = "delivered";
  else if (eventType === "email.bounced") mappedEvent = "bounced";
  else if (eventType === "email.complained") mappedEvent = "complained";
  else if (eventType === "email.opened") mappedEvent = "opened";
  else if (eventType === "email.clicked") mappedEvent = "clicked";

  if (mappedEvent) {
    await supabase.from("sales_outreach_events").insert({
      business_id: msg.business_id,
      campaign_id: msg.campaign_id,
      prospect_id: msg.prospect_id,
      message_id: msg.id,
      event_type: mappedEvent,
      provider_event_id: request.headers.get("svix-id"),
      payload: event.data as unknown as JsonValue,
    });

    if (
      msg.draft_id &&
      (mappedEvent === "delivered" ||
        mappedEvent === "bounced" ||
        mappedEvent === "opened" ||
        mappedEvent === "clicked")
    ) {
      await recordEmailTrackingEvent(supabase, {
        businessId: msg.business_id,
        campaignId: msg.campaign_id,
        prospectId: msg.prospect_id,
        draftId: msg.draft_id,
        trackingId: `resend-${emailId}`,
        eventType: mappedEvent === "opened" ? "opened_proxy" : mappedEvent,
        clientCategory: "standard_client",
        isAutomated: false,
        isProxy: mappedEvent === "opened",
        label: `Resend (${mappedEvent})`,
        explanation:
          mappedEvent === "delivered"
            ? "SMTP delivery confirmed via Resend webhook."
            : mappedEvent === "bounced"
              ? "Bounce reported by Resend webhook."
              : mappedEvent === "opened"
                ? "Open reported by Resend webhook (proxy/MPP caveats still apply)."
                : "Click reported by Resend webhook.",
        provider: "resend",
        providerEventId: request.headers.get("svix-id") ?? `${emailId}-${mappedEvent}`,
        respectOptOut: mappedEvent === "opened" || mappedEvent === "clicked",
      });
    }
  }

  if (mappedEvent === "delivered") {
    await supabase
      .from("sales_outreach_messages")
      .update({ delivery_status: "delivered", delivered_at: new Date().toISOString() })
      .eq("id", msg.id)
      .eq("business_id", msg.business_id);
  } else if (mappedEvent === "bounced" || mappedEvent === "complained") {
    await supabase
      .from("sales_outreach_messages")
      .update({ delivery_status: mappedEvent })
      .eq("id", msg.id)
      .eq("business_id", msg.business_id);
    await suppressContact(supabase, {
      businessId: msg.business_id,
      campaignId: msg.campaign_id,
      prospectId: msg.prospect_id,
      email: msg.recipient_address,
      reason: mappedEvent === "complained" ? "complaint" : "bounced",
      source: "resend_webhook",
    });
  }

  return NextResponse.json({ ok: true, processed: mappedEvent }, { status: 200, headers: NO_STORE });
}
